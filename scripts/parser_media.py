"""Фотографии из уже загруженного MAX: отдельное дополнение к текстовому worker."""
import base64
import hashlib
import os
import re
import struct
import time
import uuid
from pathlib import Path
from parser_progress import deadline

MAX_BYTES = 5 * 1024 * 1024
MAX_BATCH_BYTES = 20 * 1024 * 1024
MAX_STAGING_BYTES = 64 * 1024 * 1024
DOM_SCRIPT = Path(__file__).with_name("parser_photo_dom.js").read_text(encoding="utf-8")
_UI_TAIL_RE = re.compile(
    r"(?:\s+(?:разместить вакансию|разместить объявление|опубликовать объявление|подать объявление|предложить новость|оставить комментарий|написать комментарий|подробнее|(?:[01]?\d|2[0-3]):[0-5]\d|\d{1,7}(?:[.,]\d+)?\s*[kкmм]?))+$",
    re.IGNORECASE,
)


def _norm_text(value):
    return re.sub(r"\s+", " ", str(value or "")).strip()


def message_photo_skip_hashes(text):
    raw = str(text or "").replace("\x00", "").strip()
    if not raw:
        return set()
    base = raw.split("\n\nКонтакты (ссылки): ", 1)[0].strip()
    norm_raw = _norm_text(raw)
    norm_base = _norm_text(base)
    stripped = _UI_TAIL_RE.sub("", norm_base).strip()
    variants = {v for v in (norm_raw, norm_base, stripped) if v}
    return {hashlib.sha256(v.encode("utf-8")).hexdigest()[:16] for v in variants}


def _parse_skip_hashes():
    raw = os.environ.get("PARSER_SKIP_PHOTO_HASHES", "").strip()
    if not raw:
        return set()
    return {token.strip() for token in raw.split(",") if len(token.strip()) == 16}


def _parse_skip_fingerprints():
    raw = os.environ.get("PARSER_SKIP_FINGERPRINTS", "").strip()
    if not raw:
        return set()
    return {token.strip() for token in raw.split(",") if len(token.strip()) == 16}


def message_fingerprint_prefixes(chat_url, message):
    if not chat_url:
        return set()
    raw = str(message.get("text") or "").replace("\x00", "").strip()
    if not raw:
        return set()
    msg_id = str(message.get("id") or "").strip()
    identities = [f"text:{raw}"]
    if msg_id:
        identities.append(f"id:{msg_id}")
    return {
        hashlib.sha256(f"max-chat:{chat_url}\n{ident}".encode("utf-8")).hexdigest()[:16]
        for ident in identities
    }


def _per_message_wait_ms():
    try:
        val = int(os.environ.get("PARSER_PHOTO_WAIT_MS", "10000"))
        return max(500, min(20000, val))
    except Exception:
        return 10000


def image_dimensions(data):
    if not data or len(data) < 10:
        return None
    if len(data) >= 24 and data.startswith(b"\x89PNG\r\n\x1a\n"):
        w, h = struct.unpack("!II", data[16:24])
        return (w, h) if w > 0 and h > 0 else None
    if data[:6] in (b"GIF87a", b"GIF89a"):
        w, h = struct.unpack("<HH", data[6:10])
        return (w, h) if w > 0 and h > 0 else None
    if len(data) >= 30 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        chunk = data[12:16]
        if chunk == b"VP8 " and data[23:26] == b"\x9d\x01\x2a":
            w, h = struct.unpack("<HH", data[26:30])
            return (w & 0x3FFF, h & 0x3FFF)
        if chunk == b"VP8L" and data[20] == 0x2F:
            b0, b1, b2, b3 = data[21], data[22], data[23], data[24]
            w = 1 + (((b1 & 0x3F) << 8) | b0)
            h = 1 + (((b3 & 0x0F) << 10) | (b2 << 2) | ((b1 & 0xC0) >> 6))
            return (w, h)
        if chunk == b"VP8X":
            w = 1 + (data[24] | (data[25] << 8) | (data[26] << 16))
            h = 1 + (data[27] | (data[28] << 8) | (data[29] << 16))
            return (w, h)
    if data.startswith(b"\xff\xd8\xff"):
        offset = 2
        n = len(data)
        while offset + 8 < n:
            if data[offset] != 0xFF:
                offset += 1
                continue
            while offset < n and data[offset] == 0xFF:
                offset += 1
            if offset >= n:
                break
            marker = data[offset]
            offset += 1
            if marker in (0xD8, 0xD9, 0x01) or 0xD0 <= marker <= 0xD7:
                continue
            if offset + 2 > n:
                break
            length = (data[offset] << 8) | data[offset + 1]
            if length < 2 or offset + length > n:
                break
            if 0xC0 <= marker <= 0xCF and marker not in (0xC4, 0xC8, 0xCC):
                if offset + 7 <= n:
                    h = (data[offset + 3] << 8) | data[offset + 4]
                    w = (data[offset + 5] << 8) | data[offset + 6]
                    return (w, h) if w > 0 and h > 0 else None
                break
            offset += length
    return None


def image_mime(data):
    if not data or len(data) > MAX_BYTES:
        return None
    mime = None
    if data.startswith(b"\xff\xd8\xff"):
        mime = "image/jpeg"
    elif data.startswith(b"\x89PNG\r\n\x1a\n"):
        mime = "image/png"
    elif data[:6] in (b"GIF87a", b"GIF89a"):
        mime = "image/gif"
    elif data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        mime = "image/webp"
    if not mime:
        return None
    dims = image_dimensions(data)
    if dims is not None and (dims[0] < 120 or dims[1] < 80):
        return None
    return mime


class MessagePhotos:
    def __init__(self, page):
        self.page = page
        self.enabled = os.environ.get("PARSER_CAPTURE_PHOTOS") == "1"
        self.responses = {}
        self.failed_media = []
        if self.enabled:
            page.on("requestfinished", self._finished)
            page.on("requestfailed", self._failed)

    def _record_failure(self, reason):
        if reason and reason not in self.failed_media and len(self.failed_media) < 5:
            self.failed_media.append(reason)

    def _is_relevant_network_failure(self, rtype, url, mime=""):
        if rtype == "image":
            return True
        if rtype not in ("fetch", "xhr"):
            return False
        if mime.startswith("image/"):
            return True
        lower = str(url or "").lower()
        if any(skip in lower for skip in ("sentry", "yandex", "google-analytics", "googletagmanager", "metrics")):
            return False
        # Внешние CDN или медиа-запросы SPA MAX (mycdn, oneme, okcdn и т.п.) при fetch/xhr-загрузке.
        return bool(lower.startswith("https://") and not lower.startswith("https://web.max.ru/"))

    def _failed(self, request):
        try:
            rtype = getattr(request, "resource_type", None)
            url = getattr(request, "url", "")
            if not self._is_relevant_network_failure(rtype, url):
                return
            failure = request.failure
            reason = failure if isinstance(failure, str) else getattr(failure, "error_text", "") or "failed"
            prefix = "" if rtype == "image" else f"{rtype}:"
            self._record_failure(f"{prefix}{str(reason)[:70]}")
        except Exception:
            pass

    def _finished(self, request):
        try:
            response = request.response()
            if response:
                rtype = getattr(request, "resource_type", None)
                status = getattr(response, "status", 200)
                headers = getattr(response, "headers", None) or {}
                mime = str(headers.get("content-type", "")).split(";", 1)[0].strip().lower() if hasattr(headers, "get") else ""
                url = getattr(response, "url", "") or getattr(request, "url", "")
                if status >= 400 and self._is_relevant_network_failure(rtype, url, mime):
                    prefix = "" if rtype == "image" else f"{rtype}:"
                    self._record_failure(f"{prefix}HTTP {status}")
                self._remember(response)
        except Exception:
            pass

    def _remember(self, response):
        try:
            mime = response.headers.get("content-type", "").split(";", 1)[0].strip().lower()
            # Часть вложений SPA загружает через fetch/XHR перед показом в альбоме.
            if response.request.resource_type != "image" and not (
                response.request.resource_type in ("fetch", "xhr")
                and mime in ("image/jpeg", "image/png", "image/gif", "image/webp")
            ):
                return
            if response.status != 200 or not response.url.startswith("https://"):
                return
            size = int(response.headers.get("content-length", "0"))
            if size > MAX_BYTES:
                return
            self.responses[response.url] = response
            request = getattr(response, "request", None)
            hops = 0
            while request is not None and hops < 5:
                req_url = getattr(request, "url", None)
                if isinstance(req_url, str) and req_url.startswith("https://"):
                    self.responses[req_url] = response
                request = getattr(request, "redirected_from", None)
                hops += 1
            while len(self.responses) > 1024:
                del self.responses[next(iter(self.responses))]
        except Exception:
            pass

    def _bytes(self, url):
        if url.startswith("data:image/"):
            header, _, payload = url.partition(",")
            if ";base64" in header and payload:
                try:
                    return base64.b64decode(payload, validate=True)
                except Exception:
                    return b""
            return b""
        if url.startswith("blob:"):
            # Только blob текущей страницы. Не делаем серверных запросов по ссылкам из чата.
            encoded = self.page.evaluate("""async ({url, limit}) => {
              if (!url.startsWith('blob:' + location.origin + '/')) return null;
              const controller = new AbortController();
              const timer = setTimeout(() => controller.abort(), 5000);
              try {
                const response = await fetch(url, {signal: controller.signal});
                const blob = await response.blob();
                if (blob.size > limit) return null;
                return await new Promise(resolve => {
                  const reader = new FileReader();
                  reader.onload = () => resolve(String(reader.result).split(',')[1]);
                  reader.onerror = () => resolve(null);
                  reader.readAsDataURL(blob);
                });
              } catch { return null; } finally { clearTimeout(timer); }
            }""", {"url": url, "limit": MAX_BYTES})
            return base64.b64decode(encoded, validate=True) if encoded else b""
        response = self.responses.get(url)
        if response:
            try:
                body = response.body()
                if body:
                    return body
            except Exception:
                pass
        if url.startswith("https://") and hasattr(self.page, "evaluate"):
            try:
                encoded = self.page.evaluate("""async ({url, limit}) => {
                  for (const [credentials, timeoutMs] of [['omit', 4500], ['include', 3000]]) {
                    const controller = new AbortController();
                    const timer = setTimeout(() => controller.abort(), timeoutMs);
                    try {
                      const response = await fetch(url, {credentials, signal: controller.signal});
                      if (!response.ok) continue;
                      const blob = await response.blob();
                      if (blob.size > limit) return null;
                      return await new Promise(resolve => {
                        const reader = new FileReader();
                        reader.onload = () => resolve(String(reader.result).split(',')[1]);
                        reader.onerror = () => resolve(null);
                        reader.readAsDataURL(blob);
                      });
                    } catch { continue; } finally { clearTimeout(timer); }
                  }
                  return null;
                }""", {"url": url, "limit": MAX_BYTES})
                if encoded:
                    data = base64.b64decode(encoded, validate=True)
                    if data:
                        return data
            except Exception:
                pass
            if hasattr(self.page, "locator"):
                try:
                    match_idx = self.page.evaluate("""(targetUrl) => {
                      const imgs = Array.from(document.querySelectorAll('img'));
                      const idx = imgs.findIndex(img => {
                        if (!img.complete || img.naturalWidth < 120 || img.naturalHeight < 80) return false;
                        if (img.currentSrc !== targetUrl && img.src !== targetUrl) return false;
                        const box = img.getBoundingClientRect();
                        return box.width >= 120 && box.height >= 80;
                      });
                      if (idx >= 0) imgs[idx].scrollIntoView({block: 'center', inline: 'nearest', behavior: 'instant'});
                      return idx;
                    }""", url)
                    if isinstance(match_idx, int) and match_idx >= 0:
                        img_loc = self.page.locator("img").nth(match_idx)
                        return img_loc.screenshot(type="jpeg", quality=92, timeout=1500, animations="disabled")
                    bg_idx = self.page.evaluate("""(targetUrl) => {
                      const nodes = Array.from(document.querySelectorAll('.image-placeholder, [style*="background-image"]'));
                      const idx = nodes.findIndex(node => {
                        const bg = getComputedStyle(node).backgroundImage || '';
                        if (!bg.includes(targetUrl)) return false;
                        const box = node.getBoundingClientRect();
                        return box.width >= 48 && box.height >= 48;
                      });
                      if (idx >= 0) nodes[idx].scrollIntoView({block: 'center', inline: 'nearest', behavior: 'instant'});
                      return idx;
                    }""", url)
                    if isinstance(bg_idx, int) and bg_idx >= 0:
                        bg_loc = self.page.locator('.image-placeholder, [style*="background-image"]').nth(bg_idx)
                        return bg_loc.screenshot(type="jpeg", quality=92, timeout=1500, animations="disabled")
                except Exception:
                    pass
        return b""

    def _video_preview_bytes(self, group):
        data_url = group.get("videoDataUrl")
        if isinstance(data_url, str) and data_url.startswith("data:image/jpeg;base64,"):
            try:
                return base64.b64decode(data_url.split(",", 1)[1], validate=True)
            except Exception:
                return b""
        clip = group.get("videoClip")
        if isinstance(clip, dict) and hasattr(self.page, "screenshot"):
            try:
                width = float(clip.get("width", 0))
                height = float(clip.get("height", 0))
                if width >= 100 and height >= 60:
                    return self.page.screenshot(
                        clip={
                            "x": max(0.0, float(clip.get("x", 0))),
                            "y": max(0.0, float(clip.get("y", 0))),
                            "width": width,
                            "height": height,
                        },
                        type="jpeg",
                        quality=85,
                        animations="disabled",
                    )
            except Exception:
                return b""
        return b""

    def _stage_image(self, directory, message, data, report, total, usage):
        mime = image_mime(data)
        if not mime:
            return total, usage, False, "Фотография не загружена в MAX или имеет неподдерживаемый размер/формат"
        if total + len(data) > MAX_BATCH_BYTES or usage + len(data) > MAX_STAGING_BYTES:
            return total, usage, True, "Достигнут лимит временного хранилища фотографий"
        key = str(uuid.uuid4())
        with (directory / key).open("xb") as output:
            os.chmod(directory / key, 0o600)
            output.write(data)
        total += len(data)
        usage += len(data)
        message.setdefault("photos", []).append({"key": key, "mimeType": mime})
        report["saved"] += 1
        return total, usage, False, None

    def _locate_pending_tile_point(self, message):
        try:
            return self.page.evaluate("""(msg) => {
              const norm = v => String(v || '').replace(/\\s+/g, ' ').trim();
              const stripTail = v => norm(v).replace(/(?:\\s+(?:разместить вакансию|разместить объявление|опубликовать объявление|подать объявление|предложить новость|оставить комментарий|написать комментарий|подробнее|(?:[01]?\\d|2[0-3]):[0-5]\\d|\\d{1,7}(?:[.,]\\d+)?\\s*[kкmм]?))+$/iu, '').trim();
              const raw = norm(String(msg.text || '').split('\\n\\nКонтакты (ссылки): ')[0]);
              const body = norm(String(msg.engagement?.body || '').split('\\n\\nКонтакты (ссылки): ')[0]);
              const expected = [...new Set([body, raw].filter(Boolean))];
              const isMediaOnly = raw === 'Медиапубликация' && (!body || body === 'Медиапубликация');
              const wrappers = Array.from(document.querySelectorAll('.messageWrapper')).filter(w => {
                const textEl = w.querySelector('.bubbleContent > .text');
                const t = textEl ? norm(textEl.innerText || textEl.textContent) : '';
                if (isMediaOnly) return !t && Boolean(w.querySelector('.bubbleContent > .media'));
                if (t && (expected.includes(t) || expected.some(e => stripTail(e) === stripTail(t)))) return true;
                const full = norm(w.innerText || w.textContent);
                return Boolean(full && expected.some(e => e === full || stripTail(e) === stripTail(full)));
              });
              let target = wrappers.length === 1 ? wrappers[0] : null;
              if (!target && wrappers.length > 1 && msg.domIndex != null) {
                const byIdx = wrappers.filter(w => w.closest('[data-index]')?.getAttribute('data-index') === String(msg.domIndex));
                if (byIdx.length === 1) target = byIdx[0];
              }
              if (!target) return null;
              const ph = target.querySelector('.media .image-placeholder');
              if (!ph) return null;
              ph.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
              const rect = ph.getBoundingClientRect();
              if (rect.width < 48 || rect.height < 48) return null;
              const cx = Math.round(rect.left + rect.width / 2);
              const cy = Math.round(rect.top + rect.height / 2);
              if (cx < 4 || cy < 4 || cx > (window.innerWidth || 1280) - 4 || cy > (window.innerHeight || 800) - 4) return null;
              const hit = document.elementFromPoint(cx, cy);
              if (!hit || hit.closest('a[href], .inlineKeyboard, .reactions, button.reaction')) return null;
              if (!ph.contains(hit) && !hit.contains(ph) && !hit.closest('.media')) return null;
              return { x: cx, y: cy };
            }""", message)
        except Exception:
            return None

    def _overlay_viewer_urls(self, exclude_srcs):
        try:
            urls = self.page.evaluate("""(excluded) => {
              const ex = new Set(excluded || []);
              const out = [];
              for (const img of document.querySelectorAll('img')) {
                if (img.closest('.history, [class*="ChatList" i], [class*="chat-list" i], [class*="Sidebar" i], nav, [class*="avatar" i]')) continue;
                if (!img.complete || img.naturalWidth < 160 || img.naturalHeight < 100) continue;
                const box = img.getBoundingClientRect();
                if (box.width < 140 || box.height < 90) continue;
                const src = img.currentSrc || img.src || '';
                if (!/^(https:\\/\\/|blob:)/.test(src) || ex.has(src)) continue;
                out.push(src);
              }
              return out;
            }""", list(exclude_srcs))
            return urls if isinstance(urls, list) else []
        except Exception:
            return []

    def _awaken_pending_photo(self, message, budget_ms):
        if not (hasattr(self.page, "mouse") and hasattr(self.page, "keyboard") and hasattr(self.page, "wait_for_timeout")):
            return None, []
        point = self._locate_pending_tile_point(message)
        if not point:
            return None, []
        end_at = time.monotonic() + max(0.5, budget_ms / 1000.0)
        step_a_until = min(end_at - 0.35, time.monotonic() + min(2.6, (budget_ms * 0.35) / 1000.0))

        # Ступень А: реальное наведение мыши и тик колеса прокрутки Playwright будят компоновщик и IntersectionObserver.
        try:
            self.page.mouse.move(point["x"], point["y"])
            self.page.mouse.wheel(0, 28)
            self.page.wait_for_timeout(60)
            self.page.mouse.wheel(0, -28)
        except Exception:
            pass

        while time.monotonic() < step_a_until:
            self.page.wait_for_timeout(220)
            probe = self.page.evaluate(DOM_SCRIPT, {"messages": [message], "budgetMs": 120, "waitMs": 20})[0]
            if probe.get("urls"):
                return probe, []

        if time.monotonic() + 0.35 >= end_at:
            return None, []

        # Ступень Б: клик по самой плитке фото принудительно открывает оригинал в MAX; после захвата закрываем Escape.
        point = self._locate_pending_tile_point(message)
        if not point:
            return None, []
        known_resp_urls = set(self.responses.keys())
        known_overlay = set(self._overlay_viewer_urls([]))
        captured_bytes = []
        clicked = False
        try:
            self.page.mouse.click(point["x"], point["y"])
            clicked = True
            while time.monotonic() < end_at:
                self.page.wait_for_timeout(220)
                probe = self.page.evaluate(DOM_SCRIPT, {"messages": [message], "budgetMs": 120, "waitMs": 20})[0]
                if probe.get("urls"):
                    for u in probe["urls"][:6]:
                        data = self._bytes(u)
                        if image_mime(data):
                            captured_bytes.append(data)
                    if captured_bytes:
                        return {"urls": []}, captured_bytes
                viewer_urls = self._overlay_viewer_urls(known_overlay)
                for u in viewer_urls[:2]:
                    data = self._bytes(u)
                    if image_mime(data):
                        captured_bytes.append(data)
                        return {"urls": []}, captured_bytes
                new_urls = [u for u in list(self.responses.keys()) if u not in known_resp_urls]
                for u in reversed(new_urls):
                    known_resp_urls.add(u)
                    resp = self.responses.get(u)
                    if not resp:
                        continue
                    try:
                        body = resp.body()
                        if image_mime(body):
                            captured_bytes.append(body)
                            return {"urls": []}, captured_bytes
                    except Exception:
                        continue
        except Exception:
            pass
        finally:
            if clicked:
                try:
                    self.page.keyboard.press("Escape")
                    self.page.wait_for_timeout(120)
                except Exception:
                    pass
        return None, []

    def enrich(self, messages):
        if not messages:
            return
        # Один отчёт на пакет: без текстов сообщений, URL вложений и данных сессии.
        report = {"enabled": self.enabled, "messages": len(messages), "found": 0, "saved": 0, "errors": 0}
        messages[0]["photoReport"] = report
        if not self.enabled:
            return
        try:
            root = Path(os.environ.get("LEAD_MEDIA_DIR") or Path.cwd() / "data" / "lead-media")
            directory = root / "staging"
            directory.mkdir(parents=True, exist_ok=True, mode=0o700)
            usage = sum(file.stat().st_size for file in directory.iterdir() if file.is_file())
            total = 0
            work_deadline = deadline(90)
            wait_ms = _per_message_wait_ms()
            skip_hashes = _parse_skip_hashes()
            skip_fps = _parse_skip_fingerprints()
            chat_url = os.environ.get("PARSER_SKIP_CHAT_URL", "").strip()
            targeted_only = os.environ.get("PARSER_TARGETED_ONLY") == "1"
            has_native_input = hasattr(self.page, "mouse") and hasattr(self.page, "keyboard")
            if hasattr(self.page, "bring_to_front"):
                try:
                    self.page.bring_to_front()
                except Exception:
                    pass
            if hasattr(self.page, "locator"):
                try:
                    self.page.evaluate("""() => {
                      const history = document.querySelector('.history');
                      const scroller = history?.querySelector('.scrollListScrollable')
                        || history?.closest('.scrollListScrollable')
                        || document.querySelector('.scrollListScrollable');
                      if (scroller) scroller.scrollTop = scroller.scrollHeight;
                    }""")
                except Exception:
                    pass
            # Байты сохраняются до следующей прокрутки, пока MAX не отозвал blob.
            for message in reversed(messages):
                raw_text = str(message.get("text") or "").replace("\x00", "").strip()
                if targeted_only and (len(raw_text) <= 15 or len(raw_text) >= 2000):
                    continue
                if skip_fps and chat_url and (message_fingerprint_prefixes(chat_url, message) & skip_fps):
                    continue
                if skip_hashes:
                    msg_hashes = message_photo_skip_hashes(raw_text)
                    body_text = (message.get("engagement") or {}).get("body") if isinstance(message.get("engagement"), dict) else None
                    if body_text:
                        msg_hashes |= message_photo_skip_hashes(body_text)
                    if msg_hashes & skip_hashes:
                        continue
                if time.monotonic() >= work_deadline:
                    message['photoError'] = 'Достигнут лимит ожидания фото за проход; текст сохранён'
                    continue
                remaining_ms = max(0, int((work_deadline - time.monotonic()) * 1000))
                initial_wait = min(1800, max(350, int(wait_ms * 0.3))) if (has_native_input and wait_ms >= 1000) else wait_ms
                group = self.page.evaluate(DOM_SCRIPT, {"messages": [message], "budgetMs": remaining_ms, "waitMs": initial_wait})[0]
                direct_bytes_list = []
                if (
                    has_native_input
                    and not group.get("urls")
                    and "после прокрутки" in str(group.get("error") or "")
                    and time.monotonic() + 0.4 < work_deadline
                ):
                    extra_budget = min(max(600, wait_ms - initial_wait), max(0, int((work_deadline - time.monotonic()) * 1000)))
                    awakened_group, direct_bytes_list = self._awaken_pending_photo(message, extra_budget)
                    if awakened_group is not None:
                        group = awakened_group
                report['found'] += len(group['urls'][:6]) + len(direct_bytes_list[:6])
                if group.get("error") and not direct_bytes_list:
                    err_text = group["error"]
                    if self.failed_media and ("после прокрутки" in err_text or "лимит ожидания" in err_text):
                        err_text = f"{err_text}; сеть: {', '.join(self.failed_media)}"
                    message["photoError"] = err_text
                self.failed_media.clear()
                for raw_bytes in direct_bytes_list[:6]:
                    if usage >= MAX_STAGING_BYTES or total >= MAX_BATCH_BYTES:
                        break
                    try:
                        total, usage, stop, error = self._stage_image(directory, message, raw_bytes, report, total, usage)
                        if error:
                            message["photoError"] = error
                        if stop:
                            break
                    except Exception:
                        message["photoError"] = "Не удалось сохранить фотографию; текст сохранится отдельно"
                for url in group["urls"][:6]:
                    if time.monotonic() >= work_deadline:
                        message["photoError"] = "Исчерпан общий бюджет медиа; текст сохранён"
                        break
                    if usage >= MAX_STAGING_BYTES or total >= MAX_BATCH_BYTES:
                        message["photoError"] = "Достигнут лимит сбора фотографий за один проход"
                        break
                    try:
                        total, usage, stop, error = self._stage_image(directory, message, self._bytes(url), report, total, usage)
                        if error:
                            message["photoError"] = error
                        if stop:
                            break
                    except Exception:
                        message["photoError"] = "Не удалось сохранить фотографию; текст сохранится отдельно"
                if not group["urls"] and (group.get("videoDataUrl") or group.get("videoClip")):
                    if time.monotonic() < work_deadline and usage < MAX_STAGING_BYTES and total < MAX_BATCH_BYTES:
                        try:
                            preview = self._video_preview_bytes(group)
                            if preview:
                                report["found"] += 1
                                total, usage, _, error = self._stage_image(directory, message, preview, report, total, usage)
                                if error:
                                    message["photoError"] = error
                        except Exception:
                            pass
        except Exception:
            for message in messages:
                message["photoError"] = "Сбор фотографий недоступен; текст сохранится отдельно"
        finally:
            report["errors"] = sum(bool(message.get("photoError")) for message in messages)
