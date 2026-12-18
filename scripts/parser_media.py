"""Фотографии из уже загруженного MAX: отдельное дополнение к текстовому worker."""
import base64
import hashlib
import os
import re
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


def _per_message_wait_ms():
    try:
        val = int(os.environ.get("PARSER_PHOTO_WAIT_MS", "10000"))
        return max(500, min(20000, val))
    except Exception:
        return 10000


def image_mime(data):
    if not data or len(data) > MAX_BYTES:
        return None
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return "image/gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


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
                if skip_hashes:
                    msg_hashes = message_photo_skip_hashes(message.get("text"))
                    body_text = (message.get("engagement") or {}).get("body") if isinstance(message.get("engagement"), dict) else None
                    if body_text:
                        msg_hashes |= message_photo_skip_hashes(body_text)
                    if msg_hashes & skip_hashes:
                        continue
                if time.monotonic() >= work_deadline:
                    message['photoError'] = 'Достигнут лимит ожидания фото за проход; текст сохранён'
                    continue
                remaining_ms = max(0, int((work_deadline - time.monotonic()) * 1000))
                group = self.page.evaluate(DOM_SCRIPT, {"messages": [message], "budgetMs": remaining_ms, "waitMs": wait_ms})[0]
                report['found'] += len(group['urls'][:6])
                if group.get("error"):
                    err_text = group["error"]
                    if self.failed_media and ("после прокрутки" in err_text or "лимит ожидания" in err_text):
                        err_text = f"{err_text}; сеть: {', '.join(self.failed_media)}"
                    message["photoError"] = err_text
                self.failed_media.clear()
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
