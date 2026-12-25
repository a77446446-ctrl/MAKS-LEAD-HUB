import http.server
import json
import os
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from urllib.parse import parse_qs, urlparse

SCRIPTS_DIR = Path(__file__).resolve().parent.parent / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import max_discovery_worker as worker


MOCK_SEARCH_HTML = """<!doctype html>
<html lang="ru">
<head><meta charset="utf-8"><title>MAX Web Mock</title>
<style>
  body { margin: 0; display: flex; font-family: sans-serif; height: 100vh; }
  .Sidebar { width: 340px; border-right: 1px solid #333; padding: 12px; box-sizing: border-box; }
  .Main { flex: 1; padding: 16px; }
  .SearchBox input { width: 280px; height: 36px; }
  .SearchResultItem { display: block; width: 280px; height: 52px; margin-top: 8px; cursor: pointer; background: #eee; padding: 8px; box-sizing: border-box; }
  .ChatHeader { cursor: pointer; padding: 8px; background: #ddd; width: 320px; }
</style>
</head>
<body>
  <aside class="Sidebar ChatList">
    <div class="SearchBox">
      <input id="search-input" type="search" placeholder="Найти" />
    </div>
    <div id="results" class="SearchResult"></div>
  </aside>
  <main class="Main">
    <div id="chat-header" class="ChatHeader" style="display:none;">
      <h1 class="title"></h1>
      <div class="subtitle"></div>
    </div>
    <div id="chat-info"></div>
  </main>
  <script>
    const input = document.getElementById('search-input');
    const results = document.getElementById('results');
    const header = document.getElementById('chat-header');
    const titleEl = header.querySelector('.title');
    const subEl = header.querySelector('.subtitle');
    const infoEl = document.getElementById('chat-info');

    let debounce = null;
    input.addEventListener('input', () => {
      clearTimeout(debounce);
      debounce = setTimeout(runSearch, 350);
    });
    async function runSearch() {
      const q = input.value.trim();
      if (!q) return;
      results.innerHTML = '';
      header.style.display = 'none';
      infoEl.innerHTML = '';

      if (q.toLowerCase().includes('жк')) {
        await fetch('/api/search?q=' + encodeURIComponent(q));
        const a = document.createElement('a');
        a.href = 'https://max.ru/kp_lesnoy';
        a.className = 'SearchResultItem';
        a.textContent = 'КП Лесной 1 450 участников';
        results.appendChild(a);
        const bot = document.createElement('a');
        bot.href = 'https://max.ru/helper_bot';
        bot.className = 'SearchResultItem';
        bot.textContent = 'Бот помощник';
        results.appendChild(bot);
      } else if (q.toLowerCase().includes('подслушано')) {
        // Локальный чат выше «ГЛОБАЛЬНЫЙ ПОИСК» с @Damper в тексте объявления должен игнорироваться.
        const localChat = document.createElement('div');
        localChat.className = 'SearchResultItem';
        localChat.innerHTML = '<div>Разнорабочие МОСКВА</div><div>№497372 Андрей @Damper срочно</div>';
        results.appendChild(localChat);

        const heading = document.createElement('div');
        heading.textContent = 'ГЛОБАЛЬНЫЙ ПОИСК';
        results.appendChild(heading);

        const items = [
          { title: 'Подслушано Щелково | Моск...', time: '04:00', handle: '@channel_Shchelkovo', members: '2 245' },
          { title: 'ЖК Москва | Жилые комплек...', time: '19:47', handle: '@jhk_moscow', members: '15,7K' },
          { title: 'Бот спама', time: '10:00', handle: '@spam_helper_bot', members: '100' },
        ];
        for (const it of items) {
          const card = document.createElement('div');
          card.className = 'SearchResultItem';
          card.innerHTML = `<div>${it.title} ${it.time}</div><div>${it.handle} ${it.members}</div>`;
          card.addEventListener('click', () => {
            header.style.display = 'block';
            titleEl.textContent = it.title;
            subEl.textContent = it.members;
            infoEl.innerHTML = it.handle === '@channel_Shchelkovo'
              ? '<p>Наш общий чат жильцов: <a href="https://max.ru/join/shchelkovo_live_chat">Вступить</a></p>'
              : '';
          });
          results.appendChild(card);
        }
      } else if (q.toLowerCase().includes('снт')) {
        const btn = document.createElement('div');
        btn.setAttribute('role', 'listitem');
        btn.className = 'SearchResultItem';
        btn.textContent = 'СНТ Берёзка Подмосковье';
        btn.addEventListener('click', () => {
          header.style.display = 'block';
          titleEl.textContent = 'СНТ Берёзка Подмосковье';
          subEl.textContent = '640 участников';
          header.onclick = () => {
            infoEl.innerHTML = '<p>Ссылка: <a href="https://max.ru/snt_berezka">https://max.ru/snt_berezka</a></p>';
          };
        });
        results.appendChild(btn);
      }
    }
  </script>
</body>
</html>"""

MOCK_LOGIN_HTML = """<!doctype html>
<html lang="ru">
<head><meta charset="utf-8"><title>MAX Login</title></head>
<body>
  <main>
    <h1>Войти по номеру телефона</h1>
    <p>Или сканируйте QR-код в приложении MAX</p>
  </main>
</body>
</html>"""


class _MockMaxHandler(http.server.BaseHTTPRequestHandler):
    mode = "shell"

    def log_message(self, format, *args):
        return

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path == "/api/search":
            q = parse_qs(parsed.query).get("q", [""])[0]
            payload = {
                "chats": [
                    {
                        "type": "CHAT",
                        "title": "ЖК Солнечный Жильцы",
                        "link": "https://max.ru/zhk_solnechny",
                        "participantsCount": 2350,
                    },
                    {
                        "type": "DIALOG",
                        "title": "Личный контакт",
                        "link": "https://max.ru/u/private_person",
                        "participantsCount": 2,
                    },
                    {
                        "type": "BOT",
                        "title": "Служебный бот",
                        "link": "https://max.ru/service_bot",
                        "isBot": True,
                    },
                ],
                "query": q,
            }
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        html = MOCK_LOGIN_HTML if self.mode == "login" else MOCK_SEARCH_HTML
        body = html.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def _start_mock_server(mode="shell"):
    handler_cls = type(f"MockHandler_{mode}", (_MockMaxHandler,), {"mode": mode})
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler_cls)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, f"http://127.0.0.1:{server.server_port}/"


class MaxDiscoveryWorkerTest(unittest.TestCase):
    def test_normalize_public_max_url_filters_invalid_and_bots(self):
        self.assertEqual(worker.normalize_public_max_url("https://max.ru/zhk_lubertsy"), "https://max.ru/zhk_lubertsy")
        self.assertEqual(worker.normalize_public_max_url("https://web.max.ru/snt_podmoskovye?utm_source=x"), "https://max.ru/snt_podmoskovye")
        self.assertEqual(worker.normalize_public_max_url("@kp_rublevka"), "https://max.ru/kp_rublevka")
        self.assertEqual(worker.normalize_public_max_url("max.ru/join/AbCdEf123"), "https://max.ru/join/AbCdEf123")
        self.assertEqual(worker.normalize_public_max_url("https://web.max.ru/#@master_na_chas"), "https://max.ru/master_na_chas")

        for blocked in [
            "https://max.ru/se13732676_1_bot",
            "https://max.ru/id99999bot",
            "https://max.ru/-712345678",
            "https://max.ru/12345678",
            "https://max.ru/login",
            "https://max.ru/u/user_profile",
            "https://max.ru/a/internal",
            "https://t.me/some_chat",
            "http://max.ru/insecure",
            "",
        ]:
            self.assertIsNone(worker.normalize_public_max_url(blocked), f"Должно быть отклонено: {blocked}")

    def test_extract_candidates_from_payload(self):
        found = {}
        payload = {
            "result": {
                "items": [
                    {"type": "CHANNEL", "title": "Ремонт Москва", "link": "https://max.ru/remont_msk", "subscribersCount": 4200},
                    {"type": "DIALOG", "title": "Личка", "link": "https://max.ru/private_chat"},
                    {"type": "CHAT", "title": "Бот", "username": "help_bot", "isBot": True},
                ]
            }
        }
        worker._extract_candidates_from_payload(payload, "ремонт", found)
        self.assertIn("https://max.ru/remont_msk", found)
        self.assertEqual(found["https://max.ru/remont_msk"]["name"], "Ремонт Москва")
        self.assertEqual(found["https://max.ru/remont_msk"]["members"], 4200)
        self.assertEqual(len(found), 1)

    def test_playwright_discovery_collects_from_api_dom_and_info_readonly(self):
        server, base_url = _start_mock_server("shell")
        old_dir = os.environ.get("PARSER_SESSIONS_DIR")
        old_pause = os.environ.get("DISCOVERY_QUERY_PAUSE_MS")
        try:
            with tempfile.TemporaryDirectory() as tmpdir:
                session_file = Path(tmpdir) / "detective_test.json"
                session_doc = {"storage": {"cookies": [], "origins": []}, "meta": {"name": "Test", "proxy": "direct"}}
                raw_content = json.dumps(session_doc)
                session_file.write_text(raw_content, encoding="utf-8")
                mtime_before = session_file.stat().st_mtime_ns

                os.environ["PARSER_SESSIONS_DIR"] = tmpdir
                os.environ["DISCOVERY_QUERY_PAUSE_MS"] = "500"
                os.environ["DISCOVERY_ONLY_GROUP_CHATS"] = "1"

                res = worker.run_discovery("detective_test", ["ЖК Москва", "Подслушано", "СНТ Берёзка"], base_url=base_url)

                self.assertEqual(res["status"], "OK", res)
                self.assertEqual(res["queries_run"], 3)
                by_url = {item["url"]: item for item in res["candidates"]}
                self.assertIn("https://max.ru/zhk_solnechny", by_url)
                self.assertEqual(by_url["https://max.ru/zhk_solnechny"]["members"], 2350)
                self.assertIn("https://max.ru/kp_lesnoy", by_url)
                self.assertEqual(by_url["https://max.ru/kp_lesnoy"]["members"], 1450)
                self.assertIn("https://max.ru/channel_Shchelkovo", by_url)
                self.assertEqual(by_url["https://max.ru/channel_Shchelkovo"]["members"], 2245)
                self.assertIn("https://max.ru/join/shchelkovo_live_chat", by_url)
                self.assertIn("https://max.ru/jhk_moscow", by_url)
                self.assertEqual(by_url["https://max.ru/jhk_moscow"]["members"], 15700)
                self.assertNotIn("https://max.ru/spam_helper_bot", by_url)
                self.assertNotIn("https://max.ru/Damper", by_url)
                self.assertIn("https://max.ru/snt_berezka", by_url)
                self.assertEqual(by_url["https://max.ru/snt_berezka"]["members"], 640)
                self.assertNotIn("https://max.ru/helper_bot", by_url)
                self.assertNotIn("https://max.ru/service_bot", by_url)

                # Гарантируем, что файл сессии основного парсера не был изменён.
                self.assertEqual(session_file.read_text(encoding="utf-8"), raw_content)
                self.assertEqual(session_file.stat().st_mtime_ns, mtime_before)
        finally:
            server.shutdown()
            server.server_close()
            if old_dir is None:
                os.environ.pop("PARSER_SESSIONS_DIR", None)
            else:
                os.environ["PARSER_SESSIONS_DIR"] = old_dir
            if old_pause is None:
                os.environ.pop("DISCOVERY_QUERY_PAUSE_MS", None)
            else:
                os.environ["DISCOVERY_QUERY_PAUSE_MS"] = old_pause
            os.environ.pop("DISCOVERY_ONLY_GROUP_CHATS", None)

    def test_playwright_discovery_detects_auth_required(self):
        server, base_url = _start_mock_server("login")
        old_dir = os.environ.get("PARSER_SESSIONS_DIR")
        try:
            with tempfile.TemporaryDirectory() as tmpdir:
                session_file = Path(tmpdir) / "expired_session.json"
                session_file.write_text(json.dumps({"storage": {"cookies": [], "origins": []}}), encoding="utf-8")
                os.environ["PARSER_SESSIONS_DIR"] = tmpdir

                res = worker.run_discovery("expired_session", ["ЖК Москва"], base_url=base_url)
                self.assertEqual(res["status"], "AUTH_REQUIRED", res)
        finally:
            server.shutdown()
            server.server_close()
            if old_dir is None:
                os.environ.pop("PARSER_SESSIONS_DIR", None)
            else:
                os.environ["PARSER_SESSIONS_DIR"] = old_dir


if __name__ == "__main__":
    unittest.main()
