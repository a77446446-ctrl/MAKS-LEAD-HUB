"""Изолированный worker глобального поиска публичных чатов и каналов внутри web.max.ru.

Не изменяет файл сессии основного парсера (только чтение) и не меняет работу parser_worker.py.
"""

import json
import os
import random
import re
import signal
import sys
import time
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit


def _handle_sigterm(*args):
    sys.exit(0)


signal.signal(signal.SIGTERM, _handle_sigterm)

from playwright.sync_api import TimeoutError as PlaywrightTimeoutError
from playwright.sync_api import sync_playwright

from proxy_runtime import build_playwright_proxy

SESSION_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,80}$")
MAX_SESSION_BYTES = 10 * 1024 * 1024
ALLOWED_MAX_HOSTS = {"max.ru", "web.max.ru"}
BLOCKED_PATHS = {"login", "download", "support", "privacy", "terms", "about", "a", "u", "settings", "calls", "contacts"}
MAX_URL_RE = re.compile(r"https?://(?:web\.)?max\.ru/[A-Za-z0-9_./?=&%+-]{2,200}", re.IGNORECASE)


def result(status, candidates=None, error=None, queries_run=0):
    payload = {
        "status": status,
        "queries_run": queries_run,
        "candidates": candidates or [],
    }
    if error:
        payload["error"] = str(error).replace("\r", " ").replace("\n", " ")[:500]
    return payload


def session_path(session_id):
    if not SESSION_ID_RE.fullmatch(session_id):
        raise ValueError("Некорректный идентификатор сессии")
    directory = Path(os.environ.get("PARSER_SESSIONS_DIR") or Path.cwd() / "sessions").resolve()
    target = (directory / f"{session_id}.json").resolve()
    if target.parent != directory:
        raise ValueError("Некорректный путь сессии")
    return target


def load_session_readonly(session_id):
    target = session_path(session_id)
    size = target.stat().st_size
    if size <= 0 or size > MAX_SESSION_BYTES:
        raise ValueError("Некорректный размер файла сессии")
    with target.open("r", encoding="utf-8") as handle:
        document = json.load(handle)
    storage = document.get("storage") if isinstance(document, dict) and "storage" in document else document
    meta = document.get("meta", {}) if isinstance(document, dict) else {}
    return storage, meta


def normalize_public_max_url(raw_url):
    if not isinstance(raw_url, str):
        return None
    candidate = raw_url.strip().rstrip(".,;!?)\"'")
    if not candidate:
        return None
    if candidate.startswith("@"):
        candidate = "https://max.ru/" + candidate[1:]
    elif candidate.startswith("/"):
        candidate = "https://max.ru" + candidate
    elif re.match(r"^(?:web\.)?max\.ru/", candidate, re.IGNORECASE):
        candidate = "https://" + candidate
    try:
        parsed = urlsplit(candidate)
    except Exception:
        return None
    hostname = (parsed.hostname or "").lower()
    if parsed.scheme.lower() != "https" or hostname not in ALLOWED_MAX_HOSTS or parsed.port is not None:
        return None
    path = parsed.path or ""
    fragment = parsed.fragment or ""
    if fragment:
        ident = fragment[1:] if fragment.startswith(("@", "/")) else fragment
        if ident:
            path = "/" + ident
            fragment = ""
    segments = [seg for seg in path.split("/") if seg]
    if not segments:
        return None
    first = segments[0].lower()
    if first in BLOCKED_PATHS:
        return None
    if first == "join" and len(segments) >= 2:
        clean_path = f"/join/{segments[1]}"
    else:
        slug = segments[0].lstrip("@")
        if not slug or len(slug) < 3 or slug.lower() in BLOCKED_PATHS:
            return None
        # Пропускаем ботов и чисто числовые профили личных чатов.
        if slug.lower().endswith("_bot") or slug.lower().endswith("bot") and slug.lower().startswith("id"):
            return None
        if re.fullmatch(r"-?\d+", slug):
            return None
        clean_path = f"/{slug}"
    return urlunsplit(("https", "max.ru", clean_path, "", ""))


def _extract_candidates_from_payload(obj, query, found_map, depth=0):
    if depth > 9 or obj is None:
        return
    if isinstance(obj, list):
        for item in obj[:200]:
            _extract_candidates_from_payload(item, query, found_map, depth + 1)
        return
    if not isinstance(obj, dict):
        return

    chat_type = str(obj.get("type") or obj.get("chatType") or "").upper()
    if chat_type in {"DIALOG", "PRIVATE_USER", "BOT"}:
        return
    if obj.get("isBot") is True or obj.get("bot") is True:
        return

    raw_link = (
        obj.get("link")
        or obj.get("url")
        or obj.get("publicLink")
        or obj.get("publicUrl")
        or obj.get("channelLink")
        or obj.get("inviteLink")
        or obj.get("username")
        or obj.get("alias")
        or obj.get("shortName")
        or obj.get("domain")
    )
    title = obj.get("title") or obj.get("name") or obj.get("fullName") or ""
    members = (
        obj.get("participantsCount")
        or obj.get("subscribersCount")
        or obj.get("membersCount")
        or obj.get("participants_count")
        or obj.get("members_count")
        or obj.get("subscribers_count")
        or 0
    )
    if isinstance(raw_link, str) and raw_link.strip():
        # Для username/alias без домена принимаем только если есть название чата/канала или признак канала.
        is_explicit_url = "max.ru/" in raw_link.lower() or raw_link.strip().startswith("@")
        is_channel_obj = bool(title) and (
            chat_type in {"CHANNEL", "CHAT", "GROUP", "SUPERGROUP"}
            or "participantsCount" in obj
            or "subscribersCount" in obj
            or "membersCount" in obj
            or "link" in obj
            or "alias" in obj
            or "publicLink" in obj
        )
        if is_explicit_url or is_channel_obj:
            url = normalize_public_max_url(raw_link)
            if url:
                clean_title = " ".join(str(title or "").split())[:140]
                try:
                    members_int = int(members)
                except Exception:
                    members_int = 0
                prev = found_map.get(url)
                if not prev or (clean_title and not prev.get("name")) or members_int > prev.get("members", 0):
                    found_map[url] = {
                        "url": url,
                        "name": clean_title or (prev.get("name") if prev else ""),
                        "members": max(members_int, prev.get("members", 0) if prev else 0),
                        "query": query,
                    }

    for key, value in obj.items():
        if isinstance(value, (dict, list)):
            _extract_candidates_from_payload(value, query, found_map, depth + 1)
        elif isinstance(value, str) and "max.ru/" in value.lower() and key not in {"avatar", "baseUrl", "photoUrl"}:
            for match in MAX_URL_RE.findall(value):
                url = normalize_public_max_url(match)
                if url and url not in found_map:
                    found_map[url] = {
                        "url": url,
                        "name": " ".join(str(title or "").split())[:140],
                        "members": 0,
                        "query": query,
                    }


def _parse_json_frame(payload_text, query, found_map, sample_sink=None):
    if not isinstance(payload_text, str) or len(payload_text) < 10 or len(payload_text) > 2_000_000:
        return
    if not payload_text.lstrip().startswith(("{", "[")):
        return
    try:
        parsed = json.loads(payload_text)
    except Exception:
        return
    before = len(found_map)
    _extract_candidates_from_payload(parsed, query, found_map)
    if sample_sink is not None and len(sample_sink) < 3 and len(found_map) == before:
        lower = payload_text.lower()
        if any(tok in lower for tok in ("chat", "channel", "result", "search", "title", "link", "max.ru")):
            keys = list(parsed.keys())[:8] if isinstance(parsed, dict) else ["list"]
            payload_obj = parsed.get("payload") if isinstance(parsed, dict) and isinstance(parsed.get("payload"), dict) else None
            subkeys = list(payload_obj.keys())[:8] if payload_obj else []
            sample_sink.append({"k": keys, "pk": subkeys, "len": len(payload_text)})


def _find_search_input(page):
    selectors = [
        'input[placeholder*="Найти" i]',
        'input[placeholder*="Поиск" i]',
        'input[aria-label*="Найти" i]',
        'input[aria-label*="Поиск" i]',
        'input[type="search"]',
        '[class*="Search" i] input',
        '[class*="search" i] input',
    ]
    for selector in selectors:
        try:
            locator = page.locator(selector).first
            if locator.count() > 0 and locator.is_visible():
                box = locator.bounding_box()
                if box and box.get("width", 0) >= 80 and box.get("x", 9999) < 520:
                    return locator
        except Exception:
            continue
    return None


def _wait_for_max_shell(page, seconds=30):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        state = page.evaluate("""() => {
          const text = (document.body?.innerText || '').toLowerCase();
          const hasSearch = Boolean(document.querySelector(
            'input[placeholder*="Найти" i], input[placeholder*="Поиск" i], input[type="search"], [class*="search" i] input'
          ));
          const hasShell = document.querySelectorAll('[class*="ChatList"], [class*="chat-list"], [class*="Sidebar"], nav').length > 0;
          const isLogin = /qr[- ]?код|войти по номеру|сканируйте qr|авторизац/.test(text.slice(0, 2000));
          return { ready: hasSearch || (hasShell && !isLogin), hasSearch, hasShell, isLogin };
        }""")
        if state.get("hasSearch"):
            return state
        if state.get("isLogin") and not state.get("hasShell"):
            return state
        if state.get("ready"):
            page.wait_for_timeout(1200)
            return state
        page.wait_for_timeout(700)
    return {"ready": False, "isLogin": False}


def _parse_members_count(raw_text):
    if not raw_text:
        return 0
    # Поддержка форматов «15,7K», «11.7К», «2 245», «3035»
    m_k = re.search(r"(\d+(?:[.,]\d+)?)\s*[kк]\b", raw_text, re.IGNORECASE)
    if m_k:
        try:
            return int(float(m_k.group(1).replace(",", ".")) * 1000)
        except Exception:
            return 0
    m_m = re.search(r"(\d+(?:[.,]\d+)?)\s*[mм]\b", raw_text, re.IGNORECASE)
    if m_m:
        try:
            return int(float(m_m.group(1).replace(",", ".")) * 1_000_000)
        except Exception:
            return 0
    m_num = re.search(r"(?<![A-Za-z0-9_])(\d{1,3}(?:[\s\u00a0]\d{3})+|\d{1,6})(?![A-Za-z0-9_])", raw_text)
    if m_num:
        try:
            return int(re.sub(r"[\s\u00a0]+", "", m_num.group(1)))
        except Exception:
            return 0
    return 0


def _extract_sidebar_at_results(page, query, found_map):
    """Читает результаты строго из секции «ГЛОБАЛЬНЫЙ ПОИСК» MAX (@username + название + подписчики)."""
    payload = page.evaluate("""() => {
      let globalTop = null;
      const walkerHeading = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let hNode;
      while ((hNode = walkerHeading.nextNode())) {
        const t = (hNode.nodeValue || '').replace(/\\s+/g, ' ').trim().toLowerCase();
        if (t === 'глобальный поиск' || t.startsWith('глобальный поиск')) {
          const el = hNode.parentElement;
          if (!el) continue;
          const b = el.getBoundingClientRect();
          if (b.width > 0 && b.height > 0 && b.left < 500 && b.top >= 40) {
            globalTop = b.bottom;
            break;
          }
        }
      }
      if (globalTop === null) {
        return { hasGlobal: false, items: [] };
      }

      const results = [];
      const seen = new Set();
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const handleRe = /^@[A-Za-z][A-Za-z0-9_]{2,63}\\b/;
      let node;
      while ((node = walker.nextNode())) {
        const txt = (node.nodeValue || '').trim();
        if (!txt || !txt.startsWith('@')) continue;
        const m = txt.match(handleRe);
        if (!m) continue;
        const el = node.parentElement;
        if (!el) continue;
        const box = el.getBoundingClientRect();
        if (box.width < 5 || box.height < 5 || box.left > 540 || box.top < globalTop - 2) continue;

        let card = el;
        for (let i = 0; i < 6 && card.parentElement; i++) {
          const cb = card.getBoundingClientRect();
          if (cb.height >= 40 && cb.height <= 130 && cb.width >= 180) break;
          card = card.parentElement;
        }
        const cardText = (card.innerText || '').trim();
        const handle = m[0];
        const key = handle.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        results.push({ handle, cardText: cardText.slice(0, 260) });
      }
      return { hasGlobal: true, items: results.slice(0, 80) };
    }""")

    items = (payload or {}).get("items") or []
    added = 0
    for row in items:
        handle = str(row.get("handle") or "").strip()
        url = normalize_public_max_url(handle)
        if not url:
            continue
        card_text = str(row.get("cardText") or "")
        lines = [line.strip() for line in card_text.splitlines() if line.strip()]

        # Название обычно находится в строке до @username (убираем время в конце строки вроде 04:00 или 24 дек.).
        name = ""
        members_part = ""
        for idx, line in enumerate(lines):
            if handle.lower() in line.lower():
                after = line[line.lower().find(handle.lower()) + len(handle):].strip()
                if after:
                    members_part = after
                elif idx + 1 < len(lines):
                    members_part = lines[idx + 1]
                break
            if re.fullmatch(r"\d{1,2}:\d{2}|\d{1,2}\s+[а-яё.]{3,5}", line, re.IGNORECASE):
                continue
            if not name:
                name = re.sub(r"\s+(?:\d{1,2}:\d{2}|\d{1,2}\s+[а-яё.]{3,5})\s*$", "", line, flags=re.IGNORECASE).strip()

        members = _parse_members_count(members_part)
        prev = found_map.get(url)
        if not prev:
            found_map[url] = {
                "url": url,
                "name": name[:140],
                "members": members,
                "query": query,
            }
            added += 1
        else:
            if name and not prev.get("name"):
                prev["name"] = name[:140]
            if members > prev.get("members", 0):
                prev["members"] = members
    return added, bool((payload or {}).get("hasGlobal"))


def _sidebar_preview_text(page):
    try:
        return page.evaluate("""() => {
          const chunks = [];
          const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          let node;
          while ((node = walker.nextNode())) {
            const t = (node.nodeValue || '').replace(/\\s+/g, ' ').trim();
            if (!t) continue;
            const el = node.parentElement;
            if (!el) continue;
            const b = el.getBoundingClientRect();
            if (b.width > 0 && b.height > 0 && b.left >= 60 && b.left < 500 && b.top >= 50 && b.top < 760) {
              chunks.push(t);
              if (chunks.join(' | ').length > 260) break;
            }
          }
          return chunks.join(' | ').slice(0, 260);
        }""") or ""
    except Exception:
        return ""


def _extract_join_links_from_open_chat(page, query, parent_title, found_map):
    """Ищет пригласительные ссылки на живые общие чаты (max.ru/join/...) в открытом канале, закрепе и «Инфо»."""
    found_before = len(found_map)

    def scan_visible():
        raw_links = page.evaluate("""() => {
          const found = [];
          const seen = new Set();
          for (const a of document.querySelectorAll('a[href*="max.ru/join/"]')) {
            const href = a.href || a.getAttribute('href') || '';
            if (href && !seen.has(href)) { seen.add(href); found.push(href); }
          }
          const rightText = Array.from(document.querySelectorAll('main, [class*="Chat" i], [class*="Message" i], [class*="Info" i], [class*="Modal" i], [class*="Dialog" i]'))
            .map(el => el.innerText || '')
            .join('\\n')
            .slice(0, 40000);
          const matches = rightText.match(/https?:\\/\\/(?:web\\.)?max\\.ru\\/join\\/[A-Za-z0-9_=-]{6,120}/gi) || [];
          for (const m of matches) {
            if (!seen.has(m)) { seen.add(m); found.push(m); }
          }
          return found.slice(0, 15);
        }""")
        for raw in raw_links or []:
            url = normalize_public_max_url(raw)
            if url and "/join/" in url and url not in found_map:
                found_map[url] = {
                    "url": url,
                    "name": f"Чат: {parent_title}"[:140] if parent_title else "Общий чат MAX",
                    "members": 0,
                    "query": query,
                    "is_group_chat": True,
                }

    scan_visible()
    if len(found_map) > found_before:
        return len(found_map) - found_before

    # Открываем «Инфо» кликом по шапке канала справа, чтобы проверить описание канала.
    header_click = page.evaluate("""() => {
      const el = document.querySelector('.top-info, .chat-info, .ChatHeader, [class*="ChatHeader" i] [class*="title" i], header h1');
      if (el) {
        const box = el.getBoundingClientRect();
        if (box.width >= 40 && box.height >= 16 && box.left >= 340) {
          return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
        }
      }
      const topEl = document.elementFromPoint(580, 32);
      if (topEl) {
        const box = topEl.getBoundingClientRect();
        if (box.top < 80 && box.left > 340 && box.width > 30) {
          return { x: Math.round(box.left + Math.min(box.width / 2, 120)), y: Math.round(box.top + box.height / 2) };
        }
      }
      return null;
    }""")
    if header_click:
        try:
            page.mouse.click(header_click["x"], header_click["y"])
            page.wait_for_timeout(550)
            scan_visible()
        except Exception:
            pass
    return len(found_map) - found_before


def _harvest_join_links_from_global_cards(page, query, found_map, deadline, max_cards=3):
    """Открывает первые крупные каналы из «Глобального поиска» и собирает ссылки max.ru/join/... из их описаний/закрепов."""
    cards = page.evaluate("""(limit) => {
      let globalTop = null;
      const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = w.nextNode())) {
        const t = (n.nodeValue || '').replace(/\\s+/g, ' ').trim().toLowerCase();
        if (t === 'глобальный поиск' || t.startsWith('глобальный поиск')) {
          const b = n.parentElement?.getBoundingClientRect();
          if (b && b.width > 0 && b.height > 0 && b.left < 500 && b.top >= 40) { globalTop = b.bottom; break; }
        }
      }
      if (globalTop === null) return [];
      const out = [];
      const seenY = new Set();
      const w2 = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while ((n = w2.nextNode())) {
        const txt = (n.nodeValue || '').trim();
        if (!txt.startsWith('@')) continue;
        const el = n.parentElement;
        if (!el) continue;
        const b = el.getBoundingClientRect();
        if (b.left > 520 || b.top < globalTop - 2 || b.bottom > (window.innerHeight || 800) - 20) continue;
        let card = el;
        for (let i = 0; i < 6 && card.parentElement; i++) {
          const cb = card.getBoundingClientRect();
          if (cb.height >= 40 && cb.height <= 130 && cb.width >= 180) break;
          card = card.parentElement;
        }
        const cb = card.getBoundingClientRect();
        const yb = Math.round(cb.top / 20);
        if (seenY.has(yb)) continue;
        seenY.add(yb);
        const firstLine = ((card.innerText || '').split(/\\r?\\n/).map(s => s.trim()).find(Boolean) || '').slice(0, 90);
        out.push({ x: Math.round(cb.left + cb.width / 2), y: Math.round(cb.top + cb.height / 2), title: firstLine });
        if (out.length >= limit) break;
      }
      return out;
    }""", max_cards)

    for card in cards or []:
        if time.monotonic() >= deadline - 4:
            break
        try:
            page.mouse.click(card["x"], card["y"])
            page.wait_for_timeout(700)
            _extract_join_links_from_open_chat(page, query, card.get("title") or "", found_map)
        except Exception:
            continue


def _extract_dom_search_links(page, query, found_map):
    rows = page.evaluate("""() => {
      const results = [];
      const seen = new Set();
      const anchors = Array.from(document.querySelectorAll('a[href]'));
      for (const a of anchors) {
        const box = a.getBoundingClientRect();
        if (box.width < 60 || box.height < 20 || box.left > 520) continue;
        const href = a.getAttribute('href') || '';
        const full = a.href || href;
        if (!full || seen.has(full)) continue;
        seen.add(full);
        const text = (a.innerText || a.textContent || '').replace(/\\s+/g, ' ').trim();
        results.push({ href: full, text: text.slice(0, 160) });
      }
      return results.slice(0, 60);
    }""")
    for row in rows or []:
        url = normalize_public_max_url(row.get("href"))
        if not url:
            continue
        raw_text = str(row.get("text") or "").strip()
        members = 0
        m = re.search(r"(\d[\d\s]{0,9})\s*(?:подписчик|участник)", raw_text, re.IGNORECASE)
        if m:
            try:
                members = int(re.sub(r"\s+", "", m.group(1)))
            except Exception:
                members = 0
        clean_name = re.sub(r"\s*\d[\d\s.,]*[kкmм]?\s*(?:подписчик\w*|участник\w*).*$", "", raw_text, flags=re.IGNORECASE).strip()[:140]
        if url not in found_map:
            found_map[url] = {
                "url": url,
                "name": clean_name,
                "members": members,
                "query": query,
            }


def _left_column_rows(page, limit=8):
    """Читает строки левой колонки по сетке точек: не зависит от имён классов вёрстки MAX."""
    try:
        rows = page.evaluate("""(limit) => {
          const out = [];
          const seen = new Set();
          const H = window.innerHeight || 800;
          for (let y = 120; y < H - 30; y += 24) {
            const el = document.elementFromPoint(200, y);
            if (!el) continue;
            let row = el;
            for (let i = 0; i < 6 && row.parentElement; i++) {
              const b = row.getBoundingClientRect();
              if (b.height >= 44 && b.height <= 110 && b.width >= 200) break;
              row = row.parentElement;
            }
            const b = row.getBoundingClientRect();
            if (b.height < 40 || b.height > 120 || b.left > 400) continue;
            const text = (row.innerText || '').replace(/\\s+/g, ' ').trim();
            if (text.length < 3 || seen.has(text)) continue;
            seen.add(text);
            out.push({ x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2), text: text.slice(0, 120) });
            if (out.length >= limit) break;
          }
          return out;
        }""", limit)
        return rows or []
    except Exception:
        return []


def _retype_query(page, query):
    box = _find_search_input(page)
    if box is None:
        return
    try:
        box.click(timeout=2500)
        box.fill("")
        box.type(query, delay=15)
        page.wait_for_timeout(650)
    except Exception:
        pass


def _probe_clickable_results(page, query, found_map, max_clicks=6):
    """Если WebSocket и href не дали ссылок, аккуратно открывает первые пункты результатов поиска."""
    points = page.evaluate("""(limit) => {
      const candidates = [];
      const nodes = document.querySelectorAll(
        '[class*="SearchResult" i] [role="button"], [class*="SearchResult" i] [role="listitem"], [class*="search" i] [role="listitem"], [class*="search" i] button, [class*="ChatList" i] [role="button"], [class*="listItem" i]'
      );
      const seenY = new Set();
      for (const el of nodes) {
        const box = el.getBoundingClientRect();
        if (box.width < 140 || box.height < 32 || box.height > 110) continue;
        if (box.left > 460 || box.top < 45 || box.bottom > (window.innerHeight || 800) - 20) continue;
        const text = (el.innerText || '').replace(/\\s+/g, ' ').trim();
        if (!text || text.length < 3) continue;
        if (/^(найти|поиск|все|новые|каналы|чаты|контакты|звонки|настройки|очистить|отмена)$/i.test(text)) continue;
        const yBucket = Math.round(box.top / 20);
        if (seenY.has(yBucket)) continue;
        seenY.add(yBucket);
        candidates.push({
          x: Math.round(box.left + box.width / 2),
          y: Math.round(box.top + box.height / 2),
          text: text.slice(0, 140),
        });
        if (candidates.length >= limit) break;
      }
      return candidates;
    }""", max_clicks)

    if not points:
        points = _left_column_rows(page, max_clicks)

    clicked_any = False
    for item in points or []:
        try:
            if clicked_any:
                _retype_query(page, query)
            clicked_any = True
            page.mouse.click(item["x"], item["y"])
            page.wait_for_timeout(700)
            url = normalize_public_max_url(page.url)
            if not url:
                info_link = page.evaluate("""() => {
                  const direct = Array.from(document.querySelectorAll('a[href*="max.ru/"]'))
                    .map(a => a.href || a.getAttribute('href') || '')
                    .find(h => /max\\.ru\\/(?!u\\/|a\\/|login|download)/i.test(h));
                  if (direct) return direct;
                  const bodyText = (document.body?.innerText || '').slice(0, 6000);
                  const m = bodyText.match(/https?:\\/\\/(?:web\\.)?max\\.ru\\/[A-Za-z0-9_.-]{3,120}/i);
                  return m ? m[0] : null;
                }""")
                url = normalize_public_max_url(info_link) if info_link else None
            if not url:
                # Аккуратно открываем карточку «Инфо» кликом по шапке чата, если ссылка не видна сразу.
                header_click = page.evaluate("""() => {
                  const el = document.querySelector('.top-info, .chat-info, .ChatHeader, [class*="ChatHeader" i] [class*="title" i], header h1');
                  if (el) {
                    const box = el.getBoundingClientRect();
                    if (box.width >= 40 && box.height >= 16 && box.left >= 300) {
                      return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
                    }
                  }
                  const topEl = document.elementFromPoint(580, 32);
                  if (topEl) {
                    const box = topEl.getBoundingClientRect();
                    if (box.top < 80 && box.left > 340 && box.width > 30) {
                      return { x: Math.round(box.left + Math.min(box.width / 2, 120)), y: Math.round(box.top + box.height / 2) };
                    }
                  }
                  return null;
                }""")
                if header_click:
                    page.mouse.click(header_click["x"], header_click["y"])
                    page.wait_for_timeout(550)
                    info_link = page.evaluate("""() => {
                      const direct = Array.from(document.querySelectorAll('a[href*="max.ru/"]'))
                        .map(a => a.href || a.getAttribute('href') || '')
                        .find(h => /max\\.ru\\/(?!u\\/|a\\/|login|download)/i.test(h));
                      if (direct) return direct;
                      const bodyText = (document.body?.innerText || '').slice(0, 8000);
                      const m = bodyText.match(/https?:\\/\\/(?:web\\.)?max\\.ru\\/[A-Za-z0-9_.-]{3,120}/i);
                      return m ? m[0] : null;
                    }""")
                    url = normalize_public_max_url(info_link) if info_link else None
            if not url:
                continue
            header = page.evaluate("""() => {
              const titleEl = document.querySelector('.top-info .title, .chat-info .title, .ChatHeader .title, [class*="ChatHeader"] [class*="title"], h1');
              const subEl = document.querySelector('.top-info .subtitle, .chat-info .subtitle, [class*="ChatHeader"] [class*="subtitle"], [class*="members" i], [class*="subscribers" i]');
              return {
                title: (titleEl?.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 140),
                sub: (subEl?.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 80),
              };
            }""")
            members = 0
            sub = str((header or {}).get("sub") or "")
            m = re.search(r"(\d[\d\s]{0,9})", sub)
            if m and re.search(r"подписчик|участник", sub, re.IGNORECASE):
                try:
                    members = int(re.sub(r"\s+", "", m.group(1)))
                except Exception:
                    members = 0
            name = (header or {}).get("title") or item.get("text") or ""
            if url not in found_map:
                found_map[url] = {
                    "url": url,
                    "name": str(name).strip()[:140],
                    "members": members,
                    "query": query,
                }
        except Exception:
            continue


def run_discovery(session_id, queries, base_url=None):
    storage, meta = load_session_readonly(session_id)
    proxy_url = os.environ.get("PARSER_PROXY_URL") or meta.get("proxy") or "direct"
    target_url = base_url or os.environ.get("DISCOVERY_MAX_BASE_URL") or "https://web.max.ru/"
    clean_queries = [q.strip()[:100] for q in queries if isinstance(q, str) and q.strip()][:10]
    if not clean_queries:
        return result("OK", candidates=[], queries_run=0)

    relay = None
    browser = None
    context = None
    found_map = {}
    current_query = [""]
    diag_stats = {"frames": 0, "ws_samples": []}
    diagnostics = []
    queries_run = 0
    try:
        proxy, relay = build_playwright_proxy(proxy_url)
        with sync_playwright() as playwright:
            launch_options = {
                "headless": True,
                "args": [
                    "--disable-dev-shm-usage",
                    "--no-sandbox",
                    "--disable-gpu",
                    "--disable-extensions",
                    "--disable-background-networking",
                    "--no-first-run",
                    "--mute-audio",
                ],
            }
            if proxy:
                launch_options["proxy"] = proxy
            page = None
            last_launch_error = None
            for attempt in range(2):
                try:
                    browser = playwright.chromium.launch(**launch_options)
                    context = browser.new_context(
                        storage_state=storage,
                        viewport={"width": 1280, "height": 800},
                        locale="ru-RU",
                        timezone_id="Europe/Moscow",
                    )
                    page = context.new_page()
                    break
                except Exception as launch_error:
                    last_launch_error = launch_error
                    if context:
                        try:
                            context.close()
                        except Exception:
                            pass
                        context = None
                    if browser:
                        try:
                            browser.close()
                        except Exception:
                            pass
                        browser = None
                    if attempt == 0:
                        time.sleep(0.4)
            if page is None:
                raise last_launch_error or RuntimeError("Не удалось запустить Chromium")

            def on_ws(ws):
                def on_frame(payload):
                    diag_stats["frames"] += 1
                    if current_query[0]:
                        _parse_json_frame(payload, current_query[0], found_map, diag_stats["ws_samples"])

                try:
                    ws.on("framereceived", on_frame)
                except Exception:
                    pass

            def on_response(response):
                try:
                    if not current_query[0]:
                        return
                    ctype = (response.headers.get("content-type") or "").lower()
                    if "json" not in ctype or response.status != 200:
                        return
                    _parse_json_frame(response.text(), current_query[0], found_map)
                except Exception:
                    pass

            page.on("websocket", on_ws)
            page.on("response", on_response)

            resp = page.goto(target_url, timeout=45_000, wait_until="domcontentloaded")
            if resp and resp.status == 429:
                return result("RATE_LIMITED", error="MAX ограничил частоту запросов (429)")

            state = _wait_for_max_shell(page, seconds=25)
            if state.get("isLogin") and not state.get("ready"):
                return result("AUTH_REQUIRED", error="Сессия MAX требует повторного входа")

            search_input = _find_search_input(page)
            if search_input is None:
                return result("ERROR", error="Поле поиска внутри MAX не найдено — проверьте вход аккаунта")

            rng = random.SystemRandom()
            pause_ms = int(os.environ.get("DISCOVERY_QUERY_PAUSE_MS", "1200"))
            pause_ms = max(150, min(4000, pause_ms))
            budget_sec = int(os.environ.get("DISCOVERY_MAX_RUNTIME_SEC", "95"))
            budget_sec = max(20, min(240, budget_sec))
            deadline = time.monotonic() + budget_sec

            for query in clean_queries:
                if time.monotonic() >= deadline:
                    break
                current_query[0] = query
                before_count = len(found_map)
                try:
                    search_input.click(timeout=4000)
                    search_input.fill("")
                    page.wait_for_timeout(150)
                    search_input.type(query, delay=25)
                except Exception:
                    search_input = _find_search_input(page)
                    if search_input is None:
                        break
                    search_input.fill(query)

                queries_run += 1
                # Ждём появления секции «ГЛОБАЛЬНЫЙ ПОИСК» и результатов под ней до 4.5 секунд.
                has_global = False
                wait_until = time.monotonic() + max(2.2, min(4.5, pause_ms / 1000.0 + 3.0))
                while time.monotonic() < wait_until:
                    added_now, has_global = _extract_sidebar_at_results(page, query, found_map)
                    if has_global and (added_now > 0 or len(found_map) > before_count):
                        page.wait_for_timeout(350)
                        break
                    page.wait_for_timeout(300)

                _, has_global = _extract_sidebar_at_results(page, query, found_map)
                _extract_dom_search_links(page, query, found_map)

                # Прокручиваем левую колонку вниз, чтобы забрать больше каналов из глобального поиска.
                if has_global and len(found_map) > before_count and time.monotonic() < deadline - 5:
                    for _ in range(3):
                        try:
                            page.mouse.move(230, 420)
                            page.mouse.wheel(0, 520)
                            page.wait_for_timeout(400)
                            _extract_sidebar_at_results(page, query, found_map)
                        except Exception:
                            break

                # Если включён режим поиска живых чатов, заглядываем в описания/закрепы первых каналов за ссылками max.ru/join/...
                if has_global and os.environ.get("DISCOVERY_ONLY_GROUP_CHATS") == "1" and time.monotonic() < deadline - 6:
                    _harvest_join_links_from_global_cards(page, query, found_map, deadline, max_cards=3)
                    search_input = _find_search_input(page) or search_input

                diagnostics.append({
                    "q": query[:30],
                    "global": has_global,
                    "found": len(found_map) - before_count,
                    "total": len(found_map),
                    "sidebar": _sidebar_preview_text(page)[:140],
                })

                if not has_global and len(found_map) == before_count and time.monotonic() < deadline - 8:
                    _probe_clickable_results(page, query, found_map, max_clicks=2)
                    search_input = _find_search_input(page) or search_input

            candidates = sorted(
                found_map.values(),
                key=lambda item: (item.get("members", 0), bool(item.get("name"))),
                reverse=True,
            )[:120]
            payload_ok = result("OK", candidates=candidates, queries_run=queries_run)
            payload_ok["diagnostics"] = {
                "queries": diagnostics[:6],
                "ws_samples": diag_stats["ws_samples"][:3],
            }
            return payload_ok
    except FileNotFoundError:
        return result("AUTH_REQUIRED", error="Файл сессии MAX не найден")
    except PlaywrightTimeoutError as error:
        return result("TIMEOUT", candidates=list(found_map.values()), error=f"Истекло время ожидания MAX: {error}", queries_run=queries_run)
    except Exception as error:
        return result("ERROR", candidates=list(found_map.values()), error=str(error), queries_run=queries_run)
    finally:
        if context:
            try:
                context.close()
            except Exception:
                pass
        if browser:
            try:
                browser.close()
            except Exception:
                pass
        if relay:
            relay.stop()


def main():
    if len(sys.argv) < 2:
        payload = result("ERROR", error="Ожидался session_id")
    else:
        raw_queries = os.environ.get("DISCOVERY_QUERIES_JSON", "[]")
        try:
            queries = json.loads(raw_queries)
            if not isinstance(queries, list):
                queries = []
        except Exception:
            queries = []
        payload = run_discovery(sys.argv[1], queries)
    sys.stdout.write(json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n")
    sys.stdout.flush()


if __name__ == "__main__":
    main()
