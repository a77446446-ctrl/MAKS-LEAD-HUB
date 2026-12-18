"""Проверка фотографий в изолированном браузере без входа в MAX и без внешней сети."""
from contextlib import contextmanager
import os
import sys
import tempfile
import struct
import zlib
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from parser_media import MessagePhotos, DOM_SCRIPT, image_mime, message_fingerprint_prefixes, message_photo_skip_hashes


def fixture_png():
    def chunk(kind, value):
        return struct.pack('!I', len(value)) + kind + value + struct.pack('!I', zlib.crc32(kind + value))
    png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('!2I5B', 160, 100, 8, 2, 0, 0, 0))
    return png + chunk(b'IDAT', zlib.compress((b'\x00' + b'\x55\x88\xaa' * 160) * 100)) + chunk(b'IEND', b'')


class PhotoTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from playwright.sync_api import sync_playwright
        cls._playwright_cm = sync_playwright()
        cls._playwright = cls._playwright_cm.__enter__()
        cls._browser = cls._playwright.chromium.launch(
            headless=True,
            args=[
                "--disable-dev-shm-usage",
                "--no-sandbox",
                "--disable-gpu",
                "--disable-software-rasterizer",
                "--disable-extensions",
                "--disable-background-networking",
                "--no-first-run",
                "--mute-audio",
            ],
        )
        cls._context = cls._browser.new_context(viewport={'width': 1100, 'height': 600})
        cls._shared_page = cls._context.new_page()

    @classmethod
    def tearDownClass(cls):
        try:
            cls._shared_page.close()
        finally:
            try:
                cls._context.close()
            finally:
                try:
                    cls._browser.close()
                finally:
                    cls._playwright_cm.__exit__(None, None, None)

    @contextmanager
    def _page(self, **context_kwargs):
        page = self._shared_page
        viewport = context_kwargs.get('viewport') or {'width': 1280, 'height': 720}
        page.set_viewport_size(viewport)
        added_listeners = []
        orig_on = page.on
        def tracked_on(event, listener):
            added_listeners.append((event, listener))
            return orig_on(event, listener)
        page.on = tracked_on
        try:
            yield page
        finally:
            page.on = orig_on
            for event, listener in added_listeners:
                try:
                    page.remove_listener(event, listener)
                except Exception:
                    pass
            page.unroute_all(behavior='wait')
            page.goto('about:blank')

    def test_lazy_max_album_loads_after_scroll_and_keeps_loaded_subset_on_partial_failure(self):
        html = Path(__file__).with_name('fixtures').joinpath('max-lazy-photos.html').read_text(encoding='utf-8')
        png = fixture_png()
        with tempfile.TemporaryDirectory(prefix='smart-leads-photos-') as root, patch.dict(
            os.environ,
            {'PARSER_CAPTURE_PHOTOS': '1', 'LEAD_MEDIA_DIR': root, 'PARSER_PHOTO_WAIT_MS': '1200'},
        ):
            for mode in ('all', 'partial', 'none'):
                with self.subTest(mode=mode), self._page(viewport={'width': 1100, 'height': 600}) as page:
                    collector = MessagePhotos(page)
                    def respond(route):
                        if mode == 'partial' and route.request.url.endswith('/2.png'):
                            route.abort()
                        elif mode == 'none' and route.request.url.endswith('.png'):
                            route.abort()
                        elif route.request.url.endswith('.png'):
                            route.fulfill(status=200, content_type='image/png', body=png)
                        else:
                            route.fulfill(status=200, content_type='text/html; charset=utf-8', body=html)
                    page.route('**/*', respond)
                    page.goto('https://max.ru/fixture', wait_until='networkidle')
                    self.assertEqual(page.locator('.media img').count(), 0)
                    messages = page.locator('.messageWrapper').evaluate_all('(nodes) => nodes.map(node => ({text:node.innerText.trim()}))')
                    original = [message['text'] for message in messages]
                    collector.enrich(messages)
                    self.assertEqual([message['text'] for message in messages], original)
                    self.assertNotIn('photos', messages[1])
                    if mode == 'none':
                        self.assertNotIn('photos', messages[0])
                        self.assertIn('после прокрутки', messages[0]['photoError'])
                        self.assertEqual(messages[0]['photoReport']['saved'], 0)
                        self.assertEqual(messages[0]['photoReport']['errors'], 1)
                    elif mode == 'partial':
                        self.assertEqual(len(messages[0]['photos']), 2)
                        self.assertNotIn('photoError', messages[0])
                        self.assertEqual(messages[0]['photoReport'], {'enabled': True, 'messages': 2, 'found': 2, 'saved': 2, 'errors': 0})
                    else:
                        self.assertEqual(len(messages[0]['photos']), 3)
                        self.assertEqual(messages[0]['photoReport'], {'enabled': True, 'messages': 2, 'found': 3, 'saved': 3, 'errors': 0})
                        for photo in messages[0]['photos']:
                            self.assertEqual((Path(root) / 'staging' / photo['key']).read_bytes(), png)

    def test_disabled_capture_reports_status_without_browser_or_disk_access(self):
        with patch.dict(os.environ, {'PARSER_CAPTURE_PHOTOS': '0'}):
            message = {'text': 'Новость'}
            MessagePhotos(SimpleNamespace()).enrich([message])
            self.assertEqual(message['photoReport'], {'enabled': False, 'messages': 1, 'found': 0, 'saved': 0, 'errors': 0})

    def test_dom_text_content_album_and_neighbour_boundaries(self):
        with self._page() as page:
            page.route('**/*', lambda route: route.abort())
            page.set_content('''<style>
              .bubble {margin-left:300px;width:400px}
              .photo {width:180px;height:100px;display:inline-block}
              </style><main>
              <div class="bubble"><div class="album">
                <div class="photo" style="background-image:url(https://cdn.example/one.png)"></div>
                <div class="photo" style="background-image:url(https://cdn.example/two.png)"></div>
                <div class="photo" style="background-image:url(https://cdn.example/three.png)"></div>
              </div><div class="text-content">В Пушкино построят новую поликлинику.</div>
                <div>81<br>17,7К<br>19:05</div>
                <div class="link-preview"><div class="photo" style="background-image:url(https://cdn.example/preview.png)"></div></div>
              </div>
              <div class="bubble"><div class="text-content">Соседняя новость без фотографии.</div></div>
              </main>''')
            groups = page.evaluate(DOM_SCRIPT, [
                {"text": "В Пушкино построят новую поликлинику.\n\nКонтакты (ссылки): https://max.ru/source"},
                {"text": "Соседняя новость без фотографии."},
            ])
            self.assertEqual(groups[0]["urls"], [f"https://cdn.example/{name}.png" for name in ["one", "two", "three"]])
            self.assertEqual(groups[1]["urls"], [])
            self.assertNotIn("error", groups[1])

    def test_dom_reports_ambiguous_and_missing_messages(self):
        with self._page() as page:
            page.set_content('''<style>article {margin-left:300px;width:400px}</style>
              <article>Одинаковое сообщение</article><article>Одинаковое сообщение</article>''')
            groups = page.evaluate(DOM_SCRIPT, [{"text": "Одинаковое сообщение"}, {"text": "Отсутствующее сообщение"}])
            self.assertEqual([group["urls"] for group in groups], [[], []])
            self.assertIn("однозначно", groups[0]["error"])
            self.assertIn("найден", groups[1]["error"])

    def test_dom_does_not_take_photo_from_adjacent_article_without_text_wrapper(self):
        with self._page() as page:
            page.route('**/*', lambda route: route.abort())
            page.set_content('''<style>main {margin-left:300px;width:400px}</style><main>
              <article data-mid="1">Новость без фото</article>
              <article data-mid="2"><div style="width:200px;height:100px;background-image:url(https://cdn.example/neighbour.png)"></div></article>
              </main>''')
            groups = page.evaluate(DOM_SCRIPT, [{"text": "Новость без фото", "id": "1"}])
            self.assertEqual(groups, [{"urls": []}])

    def test_remembers_images_loaded_by_fetch_only_with_image_mime(self):
        with patch.dict(os.environ, {"PARSER_CAPTURE_PHOTOS": "1"}):
            collector = MessagePhotos(SimpleNamespace(on=lambda *args: None))
            for kind, mime, accepted in [("fetch", "image/jpeg", True), ("xhr", "image/png; charset=binary", True), ("fetch", "application/json", False)]:
                url = f"https://cdn.example/{kind}/{mime}"
                response = SimpleNamespace(request=SimpleNamespace(resource_type=kind), status=200, url=url, headers={"content-type": mime})
                collector._remember(response)
                self.assertEqual(url in collector.responses, accepted)

    def test_dom_error_reaches_message_without_losing_text(self):
        with tempfile.TemporaryDirectory(prefix="smart-leads-photos-") as root, patch.dict(os.environ, {"PARSER_CAPTURE_PHOTOS": "1", "LEAD_MEDIA_DIR": root}):
            page = SimpleNamespace(on=lambda *args: None, evaluate=lambda *args: [{"urls": [], "error": "Не найден контейнер сообщения"}])
            message = {"text": "Новость"}
            MessagePhotos(page).enrich([message])
            self.assertEqual(message["text"], "Новость")
            self.assertEqual(message["photoError"], "Не найден контейнер сообщения")

    def test_completed_browser_response_keeps_original_bytes(self):
        png = fixture_png()
        with tempfile.TemporaryDirectory(prefix='smart-leads-photos-') as root, patch.dict(os.environ, {'PARSER_CAPTURE_PHOTOS': '1', 'LEAD_MEDIA_DIR': root}):
            with self._page() as page:
                collector = MessagePhotos(page)
                html = '''<article data-mid="1" style="margin-left:300px;width:400px">Фотография авто
                  <img src="/photo.png" width="160" height="100">
                  <div style="width:160px;height:100px;background-image:url(/second.png)"></div>
                  <div id="third" style="width:160px;height:100px"></div></article>
                  <script>fetch('/third.png').then(r => r.blob()).then(blob => {
                    document.getElementById('third').style.backgroundImage = 'url(' + URL.createObjectURL(blob) + ')';
                  });</script>'''
                def respond(route):
                    if route.request.url.endswith('.png'):
                        route.fulfill(status=200, content_type='image/png', body=png)
                    else:
                        route.fulfill(status=200, content_type='text/html; charset=utf-8', body=html)
                page.route('**/*', respond)
                page.goto('https://max.ru/test-fixture', wait_until='domcontentloaded')
                page.wait_for_function("document.querySelector('img').complete && document.querySelector('#third').style.backgroundImage.includes('blob:')")
                messages = [{'text': 'Фотография авто', 'id': '1'}]
                collector.enrich(messages)
                self.assertEqual(len(messages[0]['photos']), 3)
                for photo in messages[0]['photos']:
                    self.assertEqual(photo['mimeType'], 'image/png')
                    self.assertEqual((Path(root) / 'staging' / photo['key']).read_bytes(), png)

    def test_files_and_failure_isolation(self):
        data = b"\xff\xd8\xff" + b"x" * 20
        with tempfile.TemporaryDirectory(prefix="smart-leads-photos-") as root, patch.dict(os.environ, {"PARSER_CAPTURE_PHOTOS": "1", "LEAD_MEDIA_DIR": root}):
            page = SimpleNamespace(on=lambda *args: None, evaluate=lambda script, payload: [{"urls": ["https://cdn.example/photo"] if message.get('id') == '1' else []} for message in payload['messages']])
            collector = MessagePhotos(page)
            collector.responses["https://cdn.example/photo"] = SimpleNamespace(body=lambda: data)
            messages = [{"text": "Авто", "id": "1"}, {"text": "Спорт", "id": "2"}]
            collector.enrich(messages)
            self.assertEqual(messages[0]["text"], "Авто")
            self.assertNotIn("photos", messages[1])
            self.assertEqual((Path(root) / "staging" / messages[0]["photos"][0]["key"]).read_bytes(), data)
            collector.responses.clear()
            collector.enrich([{"text": "Нет файла"}])
            self.assertIsNone(image_mime(b"<svg>unsafe</svg>"))
            self.assertIsNone(image_mime(b"\xff\xd8\xff" + b"x" * (5 * 1024 * 1024)))

    def test_dom_associates_only_own_photo(self):
        with self._page() as page:
            page.set_content('''<style>article {margin-left:300px;width:400px} img {width:200px;height:150px}</style>
              <article data-mid="1"><div class="MessageText">Новость авто</div><img id="auto"><div class="avatar"><img id="avatar"></div></article>
              <article data-mid="2"><div class="MessageText">Новость спорта</div><img id="sport"></article>
              <article data-mid="3">Повтор текста<img id="duplicate1"></article><article data-mid="4">Повтор текста<img id="duplicate2"></article>''')
            page.evaluate('''() => { for (const img of document.querySelectorAll('img')) {
              Object.defineProperty(img, 'naturalWidth', {value:300}); Object.defineProperty(img, 'naturalHeight', {value:200});
              Object.defineProperty(img, 'currentSrc', {value:'blob:https://max.ru/' + img.id});
            } }''')
            result = page.evaluate(DOM_SCRIPT, [{"text": "Новость авто", "id": "1"}, {"text": "Новость спорта"}, {"text": "Повтор текста"}])
            self.assertEqual([group["urls"] for group in result], [["blob:https://max.ru/auto"], ["blob:https://max.ru/sport"], []])

    def test_dom_finds_photo_above_text_without_message_id(self):
        with self._page() as page:
            page.set_content('''<style>.messageItem {margin-left:300px;width:400px}
              img {width:300px;height:160px}</style>
              <div class="messageItem"><div class="PhotoPreview"><img id="news"></div>
                <div class="messageText">Внимание родителям!</div>
                <div class="avatar"><img id="avatar"></div></div>
              <div class="messageItem"><div class="PhotoPreview"><img id="neighbour"></div>
                <div class="messageText">Другая новость</div></div>''')
            page.evaluate('''() => { for (const img of document.querySelectorAll('img')) {
              Object.defineProperty(img, 'naturalWidth', {value:300});
              Object.defineProperty(img, 'naturalHeight', {value:160});
              Object.defineProperty(img, 'currentSrc', {value:'blob:https://max.ru/' + img.id});
            } }''')
            result = page.evaluate(DOM_SCRIPT, [{"text": "Внимание родителям!"}, {"text": "Другая новость"}])
            self.assertEqual([group["urls"] for group in result], [["blob:https://max.ru/news"], ["blob:https://max.ru/neighbour"]])

    def test_dom_ignores_stale_dom_index_pointing_to_different_message(self):
        with self._page() as page:
            page.set_content('''<style>.history .messageWrapper {margin-left:300px;width:400px} img {width:300px;height:160px}</style>
              <div class="history">
                <div data-index="5"><div class="messageWrapper"><div class="bubbleContent">
                  <div class="media"><img id="tigers"></div>
                  <div class="text">Амурские тигры попали в фотоловушку</div>
                </div></div></div>
                <div data-index="8"><div class="messageWrapper"><div class="bubbleContent">
                  <div class="media"><img id="trump"></div>
                  <div class="text">Трамп выступил против ударов по Ирану</div>
                </div></div></div>
              </div>''')
            page.evaluate('''() => { for (const img of document.querySelectorAll('img')) {
              Object.defineProperty(img, 'naturalWidth', {value:300});
              Object.defineProperty(img, 'naturalHeight', {value:160});
              Object.defineProperty(img, 'currentSrc', {value:'blob:https://max.ru/' + img.id});
            } }''')
            result = page.evaluate(DOM_SCRIPT, [{
                "text": "Трамп выступил против ударов по Ирану",
                "domIndex": "5",
                "engagement": {"body": "Трамп выступил против ударов по Ирану"},
            }])
            self.assertEqual(result[0]["urls"], ["blob:https://max.ru/trump"])

    def test_video_poster_and_canvas_frame_produce_single_preview_image(self):
        png = fixture_png()
        with tempfile.TemporaryDirectory(prefix='smart-leads-video-preview-') as root, patch.dict(os.environ, {'PARSER_CAPTURE_PHOTOS': '1', 'LEAD_MEDIA_DIR': root}):
            with self._page(viewport={'width': 1100, 'height': 600}) as page:
                collector = MessagePhotos(page)
                html = '''<style>.history .messageWrapper {margin-left:300px;width:400px} .video, video {display:block;width:240px;height:140px;background:#223344}</style>
                  <div class="history">
                    <div data-index="1"><div class="messageWrapper"><div class="bubbleContent">
                      <div class="media"><div class="video"><img src="/video-cover.png" width="240" height="140"></div></div>
                      <div class="text">Видео с объекта стройки</div>
                    </div></div></div>
                    <div data-index="2"><div class="messageWrapper"><div class="bubbleContent">
                      <div class="media"><div class="video"><video></video></div></div>
                      <div class="text">Запись погрузки без постера</div>
                    </div></div></div>
                  </div>'''
                def respond(route):
                    if route.request.url.endswith('/video-cover.png'):
                        route.fulfill(status=200, content_type='image/png', body=png)
                    else:
                        route.fulfill(status=200, content_type='text/html; charset=utf-8', body=html)
                page.route('**/*', respond)
                page.goto('https://max.ru/video-fixture', wait_until='networkidle')
                messages = [
                    {'text': 'Видео с объекта стройки', 'domIndex': '1', 'engagement': {'body': 'Видео с объекта стройки'}},
                    {'text': 'Запись погрузки без постера', 'domIndex': '2', 'engagement': {'body': 'Запись погрузки без постера'}},
                ]
                collector.enrich(messages)
                self.assertEqual(len(messages[0]['photos']), 1)
                self.assertEqual(messages[0]['photos'][0]['mimeType'], 'image/png')
                self.assertEqual(len(messages[1]['photos']), 1)
                self.assertEqual(messages[1]['photos'][0]['mimeType'], 'image/jpeg')
                self.assertGreater(len((Path(root) / 'staging' / messages[1]['photos'][0]['key']).read_bytes()), 100)

    def test_duplicate_text_and_media_only_disambiguated_by_time_neighbors_and_small_tile_loaded(self):
        png = fixture_png()
        b64 = __import__('base64').b64encode(png).decode('ascii')
        with tempfile.TemporaryDirectory(prefix='smart-leads-media-edge-') as root, patch.dict(os.environ, {'PARSER_CAPTURE_PHOTOS': '1', 'LEAD_MEDIA_DIR': root}):
            with self._page(viewport={'width': 1100, 'height': 600}) as page:
                collector = MessagePhotos(page)
                html = f'''<style>
                  .history .messageWrapper {{margin-left:300px;width:400px}}
                  .media .tile {{display:inline-block;width:90px;height:90px;position:relative}}
                  .media .tile img, .media .tile .image-placeholder {{display:block;width:90px;height:90px}}
                  .videoPlayer {{display:block;width:220px;height:130px;background:#112233}}
                </style>
                <div class="history">
                  <div data-index="10"><div class="messageWrapper"><div class="bubbleContent">
                    <div class="media"><div class="tile"><div class="image-placeholder"></div><img src="/a1.png"></div></div>
                    <div class="text">Шабашка Казань</div><div class="meta">11:05</div>
                  </div></div></div>
                  <div data-index="11"><div class="messageWrapper"><div class="bubbleContent">
                    <div class="media"><div class="tile"><img src="/a2.png"></div></div>
                    <div class="text">Шабашка Казань</div><div class="meta">12:08</div>
                  </div></div></div>
                  <div data-index="12"><div class="messageWrapper"><div class="bubbleContent">
                    <div class="media"><div class="videoPlayer"><div class="image-placeholder"></div></div></div>
                    <div class="meta">12:09</div>
                  </div></div></div>
                  <div data-index="13"><div class="messageWrapper"><div class="bubbleContent">
                    <div class="media"><img src="data:image/png;base64,{b64}" style="width:160px;height:100px"></div>
                    <div class="meta">12:10</div>
                  </div></div></div>
                </div>'''
                def respond(route):
                    if route.request.url.endswith('.png'):
                        route.fulfill(status=200, content_type='image/png', body=png)
                    else:
                        route.fulfill(status=200, content_type='text/html; charset=utf-8', body=html)
                page.route('**/*', respond)
                page.goto('https://max.ru/edge-fixture', wait_until='networkidle')
                messages = [
                    {'text': 'Шабашка Казань', 'domIndex': '99', 'engagement': {'body': 'Шабашка Казань', 'time': '11:05'}},
                    {'text': 'Шабашка Казань', 'domIndex': '98', 'prevText': 'Шабашка Казань', 'engagement': {'body': 'Шабашка Казань', 'time': '12:08'}},
                    {'text': 'Медиапубликация', 'domIndex': '97', 'prevText': 'Шабашка Казань', 'nextText': 'Медиапубликация', 'engagement': {'body': 'Медиапубликация', 'time': '12:09'}},
                    {'text': 'Медиапубликация', 'domIndex': '96', 'prevText': 'Медиапубликация', 'engagement': {'body': 'Медиапубликация', 'time': '12:10'}},
                ]
                collector.enrich(messages)
                self.assertEqual(messages[0]['photoReport']['errors'], 0)
                for index in range(4):
                    self.assertNotIn('photoError', messages[index])
                    self.assertEqual(len(messages[index]['photos']), 1, f'message {index} missed media')

    def test_cached_https_image_uses_browser_fetch_fallback(self):
        png = fixture_png()
        with tempfile.TemporaryDirectory(prefix='smart-leads-cache-') as root, patch.dict(os.environ, {'PARSER_CAPTURE_PHOTOS': '1', 'LEAD_MEDIA_DIR': root}):
            with self._page() as page:
                collector = MessagePhotos(page)
                html = '''<div class="history"><div data-index="1"><div class="messageWrapper"><div class="bubbleContent">
                  <div class="media"><img src="https://max.ru/cached.png" width="160" height="100"></div>
                  <div class="text">Фото из кеша браузера</div>
                </div></div></div></div>'''
                page.route('**/*', lambda route: route.fulfill(
                    status=200,
                    content_type='image/png' if route.request.url.endswith('.png') else 'text/html; charset=utf-8',
                    body=png if route.request.url.endswith('.png') else html,
                ))
                page.goto('https://max.ru/cache-fixture', wait_until='networkidle')
                # Имитируем картинку, уже попавшую в кеш до старта слушателя ответов.
                collector.responses.clear()
                messages = [{'text': 'Фото из кеша браузера', 'domIndex': '1', 'engagement': {'body': 'Фото из кеша браузера'}}]
                collector.enrich(messages)
                self.assertEqual(len(messages[0]['photos']), 1)
                self.assertEqual((Path(root) / 'staging' / messages[0]['photos'][0]['key']).read_bytes(), png)

    def test_blur_data_image_placeholder_is_ignored_until_real_photo_loads(self):
        png = fixture_png()
        blur_data_url = 'data:image/jpeg;base64,' + ('AAAA' * 80)
        with tempfile.TemporaryDirectory(prefix='smart-leads-blur-') as root, patch.dict(os.environ, {'PARSER_CAPTURE_PHOTOS': '1', 'LEAD_MEDIA_DIR': root}):
            with self._page(viewport={'width': 1100, 'height': 600}) as page:
                collector = MessagePhotos(page)
                html = f'''<style>
                  main {{ margin-left: 300px; width: 400px; padding-top: 1400px; padding-bottom: 1200px; }}
                  .tile {{ width: 220px; height: 140px; }}
                  .image-placeholder, img {{ display: block; width: 100%; height: 100%; }}
                </style>
                <main><div class="history"><div data-index="1"><div class="messageWrapper"><div class="bubbleContent">
                  <div class="media"><div class="tile"><div class="image-placeholder" data-real="/real.png" style="background-image:url('{blur_data_url}')"></div></div></div>
                  <div class="text">Доставка курьером</div>
                </div></div></div></div></main>
                <script>
                  const observer = new IntersectionObserver(entries => {{
                    for (const entry of entries) {{
                      if (!entry.isIntersecting) continue;
                      const img = document.createElement('img');
                      img.src = entry.target.dataset.real;
                      entry.target.append(img);
                      observer.unobserve(entry.target);
                    }}
                  }});
                  document.querySelectorAll('.image-placeholder').forEach(el => observer.observe(el));
                </script>'''
                page.route('**/*', lambda route: route.fulfill(
                    status=200,
                    content_type='image/png' if route.request.url.endswith('/real.png') else 'text/html; charset=utf-8',
                    body=png if route.request.url.endswith('/real.png') else html,
                ))
                page.goto('https://max.ru/blur-fixture', wait_until='networkidle')
                messages = [{'text': 'Доставка курьером', 'domIndex': '1', 'engagement': {'body': 'Доставка курьером'}}]
                collector.enrich(messages)
                self.assertEqual(len(messages[0]['photos']), 1)
                self.assertEqual(messages[0]['photos'][0]['mimeType'], 'image/png')
                self.assertEqual((Path(root) / 'staging' / messages[0]['photos'][0]['key']).read_bytes(), png)

    def test_tail_stripped_text_and_redirect_response_cache(self):
        png = fixture_png()
        with tempfile.TemporaryDirectory(prefix='smart-leads-redir-') as root, patch.dict(os.environ, {'PARSER_CAPTURE_PHOTOS': '1', 'LEAD_MEDIA_DIR': root}):
            with self._page(viewport={'width': 1100, 'height': 600}) as page:
                collector = MessagePhotos(page)
                html = '''<style>
                  .history .messageWrapper { margin-left: 300px; width: 420px; }
                  .media .tile { width: 220px; height: 140px; }
                  .media img { display: block; width: 220px; height: 140px; }
                </style>
                <div class="history"><div data-index="1"><div class="messageWrapper"><div class="bubbleContent">
                  <div class="media"><div class="tile"><img src="https://max.ru/final-cdn.png"></div></div>
                  <div class="text">Грузчик на склад в Москве</div>
                  <div class="meta">236 17:01</div>
                  <div class="inlineKeyboard"><button>Разместить вакансию</button></div>
                </div></div></div></div>'''
                def respond(route):
                    url = route.request.url
                    if url.endswith('/final-cdn.png'):
                        route.fulfill(status=200, content_type='image/png', body=png)
                    else:
                        route.fulfill(status=200, content_type='text/html; charset=utf-8', body=html)
                page.route('**/*', respond)
                page.goto('https://max.ru/redirect-fixture', wait_until='networkidle')
                messages = [{'text': 'Грузчик на склад в Москве\n205\n17:01\nРазместить вакансию', 'domIndex': '1'}]
                collector.enrich(messages)
                self.assertIsNone(messages[0].get('photoError'))
                self.assertEqual(len(messages[0].get('photos', [])), 1)
                self.assertEqual((Path(root) / 'staging' / messages[0]['photos'][0]['key']).read_bytes(), png)

                # Отдельно проверяем кеширование цепочки редиректов URL при HTTP 302.
                class FakeRequest:
                    def __init__(self, url, resource_type='image', redirected_from=None):
                        self.url = url
                        self.resource_type = resource_type
                        self.redirected_from = redirected_from

                class FakeResponse:
                    status = 200
                    url = 'https://cdn.example.com/final.jpg'
                    headers = {'content-type': 'image/jpeg'}
                    request = FakeRequest(
                        'https://cdn.example.com/final.jpg',
                        redirected_from=FakeRequest('https://max.ru/redir.jpg'),
                    )

                collector._remember(FakeResponse())
                self.assertIn('https://max.ru/redir.jpg', collector.responses)
                self.assertIn('https://cdn.example.com/final.jpg', collector.responses)

    def test_multi_photo_collage_overlapping_placeholders_do_not_stall(self):
        png = fixture_png()
        with tempfile.TemporaryDirectory(prefix='smart-leads-collage-') as root, patch.dict(os.environ, {'PARSER_CAPTURE_PHOTOS': '1', 'LEAD_MEDIA_DIR': root}):
            with self._page(viewport={'width': 1100, 'height': 600}) as page:
                collector = MessagePhotos(page)
                html = '''<style>
                  .history .messageWrapper { margin-left: 300px; width: 400px; }
                  .media .photoGrid { display: grid; grid-template-columns: repeat(3, 120px); gap: 4px; }
                  .media .slot { position: relative; width: 120px; height: 90px; }
                  .media .image-placeholder, .media img { position: absolute; inset: 0; width: 120px; height: 90px; display: block; }
                </style>
                <div class="history"><div data-index="1"><div class="messageWrapper"><div class="bubbleContent">
                  <div class="media"><div class="photoGrid">
                    <div class="slot"><div class="image-placeholder"></div><img src="https://max.ru/c1.png"></div>
                    <div class="slot"><div class="image-placeholder"></div><img src="https://max.ru/c2.png"></div>
                    <div class="slot"><div class="image-placeholder"></div><img src="https://max.ru/c3.png"></div>
                  </div></div>
                  <div class="text">Оператор склада с коллажем фото</div>
                </div></div></div></div>'''
                page.route('**/*', lambda route: route.fulfill(
                    status=200,
                    content_type='image/png' if route.request.url.endswith('.png') else 'text/html; charset=utf-8',
                    body=png if route.request.url.endswith('.png') else html,
                ))
                page.goto('https://max.ru/collage-fixture', wait_until='networkidle')
                messages = [{'text': 'Оператор склада с коллажем фото', 'domIndex': '1', 'engagement': {'body': 'Оператор склада с коллажем фото'}}]
                collector.enrich(messages)
                self.assertIsNone(messages[0].get('photoError'))
                self.assertEqual(len(messages[0].get('photos', [])), 3)

    def test_nested_multiple_imgs_and_child_background_inside_placeholder(self):
        import base64
        png = fixture_png()
        tiny_blur = 'data:image/png;base64,' + base64.b64encode(png).decode('ascii')
        with tempfile.TemporaryDirectory(prefix='smart-leads-nested-') as root, patch.dict(os.environ, {'PARSER_CAPTURE_PHOTOS': '1', 'LEAD_MEDIA_DIR': root}):
            with self._page(viewport={'width': 1100, 'height': 600}) as page:
                collector = MessagePhotos(page)
                html = f'''<style>
                  .history .messageWrapper {{ margin-left: 300px; width: 420px; }}
                  .media .slot {{ position: relative; width: 160px; height: 100px; margin-bottom: 6px; }}
                  .media .image-placeholder {{ position: relative; width: 160px; height: 100px; }}
                  .media .blur {{ width: 20px; height: 20px; }}
                  .media .real {{ width: 160px; height: 100px; display: block; }}
                  .media .layer {{ width: 160px; height: 100px; background-size: cover; }}
                </style>
                <div class="history"><div data-index="1"><div class="messageWrapper"><div class="bubbleContent">
                  <div class="media">
                    <div class="slot"><div class="image-placeholder">
                      <img class="blur" src="{tiny_blur}">
                      <img class="real" src="https://max.ru/real1.png">
                    </div></div>
                    <div class="slot"><div class="image-placeholder">
                      <div class="layer" style="background-image: url('https://max.ru/real2.png')"></div>
                    </div></div>
                  </div>
                  <div class="text">Монтажник с двумя вложенными фото</div>
                </div></div></div></div>'''
                page.route('**/*', lambda route: route.fulfill(
                    status=200,
                    content_type='image/png' if route.request.url.endswith('.png') else 'text/html; charset=utf-8',
                    body=png if route.request.url.endswith('.png') else html,
                ))
                page.goto('https://max.ru/nested-fixture', wait_until='networkidle')
                messages = [{'text': 'Монтажник с двумя вложенными фото', 'domIndex': '1', 'engagement': {'body': 'Монтажник с двумя вложенными фото'}}]
                collector.enrich(messages)
                self.assertIsNone(messages[0].get('photoError'))
                self.assertEqual(len(messages[0].get('photos', [])), 2)

    def test_network_failure_diagnostics_appended_to_scroll_error(self):
        with tempfile.TemporaryDirectory(prefix='smart-leads-net-') as root, patch.dict(os.environ, {'PARSER_CAPTURE_PHOTOS': '1', 'LEAD_MEDIA_DIR': root}):
            fake_page = SimpleNamespace(
                on=lambda *args: None,
                evaluate=lambda script, payload=None: [{
                    'urls': [],
                    'error': 'Фотографии MAX не загрузились после прокрутки за отведённое время (div.image-placeholder 380x240; imgs=0; sib=0; can=0; ch=0; bg=none)',
                }],
            )
            collector = MessagePhotos(fake_page)
            collector._failed(SimpleNamespace(resource_type='image', failure='net::ERR_TIMED_OUT'))
            collector._failed(SimpleNamespace(resource_type='fetch', url='https://cdn.mycdn.me/i?r=123', failure='net::ERR_CONNECTION_RESET'))
            collector._finished(SimpleNamespace(
                resource_type='image',
                url='https://cdn.example.com/blocked.jpg',
                response=lambda: SimpleNamespace(status=403, url='https://cdn.example.com/blocked.jpg', headers={}),
            ))
            collector._finished(SimpleNamespace(
                resource_type='fetch',
                url='https://i.oneme.ru/photo',
                response=lambda: SimpleNamespace(status=502, url='https://i.oneme.ru/photo', headers={}),
            ))
            messages = [{'text': 'Требуется мастер', 'domIndex': '1'}]
            collector.enrich(messages)
            err = messages[0].get('photoError', '')
            self.assertIn('после прокрутки', err)
            self.assertIn('сеть: net::ERR_TIMED_OUT, fetch:net::ERR_CONNECTION_RESET, HTTP 403, fetch:HTTP 502', err)

    def test_large_data_image_inside_placeholder_captured_while_pending_diag_reports_siblings(self):
        import base64
        def chunk(kind, value):
            return struct.pack('!I', len(value)) + kind + value + struct.pack('!I', zlib.crc32(kind + value))
        w, h = 240, 160
        rows = b''.join(b'\x00' + os.urandom(w * 3) for _ in range(h))
        big_png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('!2I5B', w, h, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(rows)) + chunk(b'IEND', b'')
        big_data_url = 'data:image/png;base64,' + base64.b64encode(big_png).decode('ascii')
        self.assertGreater(len(big_data_url), 2048)
        with tempfile.TemporaryDirectory(prefix='smart-leads-bigdata-') as root, patch.dict(
            os.environ,
            {'PARSER_CAPTURE_PHOTOS': '1', 'LEAD_MEDIA_DIR': root, 'PARSER_PHOTO_WAIT_MS': '1000'},
        ):
            with self._page(viewport={'width': 1100, 'height': 600}) as page:
                collector = MessagePhotos(page)
                html = f'''<style>
                  .history .messageWrapper {{ margin-left: 300px; width: 420px; }}
                  .media .slot {{ position: relative; width: 240px; height: 160px; }}
                  .media .image-placeholder {{ width: 240px; height: 160px; }}
                  .media img {{ width: 240px; height: 160px; display: block; }}
                </style>
                <div class="history">
                  <div data-index="1"><div class="messageWrapper"><div class="bubbleContent">
                    <div class="media"><div class="slot"><div class="image-placeholder"><img src="{big_data_url}"></div></div></div>
                    <div class="text">Пост с крупным встроенным фото</div>
                  </div></div></div>
                  <div data-index="2"><div class="messageWrapper"><div class="bubbleContent">
                    <div class="media"><div class="slot"><div class="image-placeholder"><canvas width="240" height="160"></canvas></div></div></div>
                    <div class="text">Пост с пустой заглушкой</div>
                  </div></div></div>
                </div>'''
                page.route('**/*', lambda route: route.fulfill(status=200, content_type='text/html; charset=utf-8', body=html))
                page.goto('https://max.ru/bigdata-fixture', wait_until='networkidle')
                messages = [
                    {'text': 'Пост с крупным встроенным фото', 'domIndex': '1', 'engagement': {'body': 'Пост с крупным встроенным фото'}},
                    {'text': 'Пост с пустой заглушкой', 'domIndex': '2', 'engagement': {'body': 'Пост с пустой заглушкой'}},
                ]
                collector.enrich(messages)
                self.assertIsNone(messages[0].get('photoError'))
                self.assertEqual(len(messages[0].get('photos', [])), 1)
                self.assertIn('can=1', messages[1].get('photoError', ''))
                self.assertIn('sib=0', messages[1].get('photoError', ''))

    def test_skip_hashes_bypass_already_processed_messages_and_sibling_bg_does_not_stall(self):
        png = fixture_png()
        old_text = 'Старое уже обработанное сообщение с фото'
        new_text = 'Новое сообщение со слоем фона рядом с заглушкой'
        skip_env = ','.join(message_photo_skip_hashes(old_text))
        evaluated_texts = []
        with tempfile.TemporaryDirectory(prefix='smart-leads-skip-') as root, patch.dict(
            os.environ,
            {
                'PARSER_CAPTURE_PHOTOS': '1',
                'LEAD_MEDIA_DIR': root,
                'PARSER_SKIP_PHOTO_HASHES': skip_env,
                'PARSER_PHOTO_WAIT_MS': '1000',
            },
        ):
            with self._page(viewport={'width': 1100, 'height': 600}) as page:
                collector = MessagePhotos(page)
                html = f'''<style>
                  .history .messageWrapper {{ margin-left: 300px; width: 420px; }}
                  .media .tile {{ position: relative; width: 220px; height: 150px; }}
                  .media .image-placeholder, .media .loaded-layer {{ position: absolute; inset: 0; width: 220px; height: 150px; }}
                </style>
                <div class="history">
                  <div data-index="1"><div class="messageWrapper"><div class="bubbleContent">
                    <div class="media"><div class="tile"><div class="image-placeholder"></div></div></div>
                    <div class="text">{old_text}</div>
                  </div></div></div>
                  <div data-index="2"><div class="messageWrapper"><div class="bubbleContent">
                    <div class="media"><div class="tile">
                      <div class="image-placeholder"></div>
                      <div class="loaded-layer" style="background-image: url('https://max.ru/bg-layer.png')"></div>
                    </div></div>
                    <div class="text">{new_text}</div>
                  </div></div></div>
                </div>'''
                page.route('**/*', lambda route: route.fulfill(
                    status=200,
                    content_type='image/png' if route.request.url.endswith('.png') else 'text/html; charset=utf-8',
                    body=png if route.request.url.endswith('.png') else html,
                ))
                page.goto('https://max.ru/skip-bg-fixture', wait_until='networkidle')
                orig_eval = page.evaluate
                def spy_eval(script, arg=None):
                    if isinstance(arg, dict) and 'messages' in arg:
                        evaluated_texts.extend(m.get('text') for m in arg['messages'])
                    return orig_eval(script, arg) if arg is not None else orig_eval(script)
                page.evaluate = spy_eval
                messages = [
                    {'text': old_text + '\n205\n17:01', 'domIndex': '1'},
                    {'text': new_text, 'domIndex': '2', 'engagement': {'body': new_text}},
                ]
                collector.enrich(messages)
                self.assertEqual(evaluated_texts, [new_text])
                self.assertNotIn('photoError', messages[0])
                self.assertNotIn('photos', messages[0])
                self.assertNotIn('photoError', messages[1])
                self.assertEqual(len(messages[1].get('photos', [])), 1)
                self.assertEqual((Path(root) / 'staging' / messages[1]['photos'][0]['key']).read_bytes(), png)

    def test_tiny_blur_rejected_and_click_viewer_fallback_captures_full_photo_and_closes_with_escape(self):
        def make_png(w, h):
            def chunk(kind, value):
                return struct.pack('!I', len(value)) + kind + value + struct.pack('!I', zlib.crc32(kind + value))
            hdr = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('!2I5B', w, h, 8, 2, 0, 0, 0))
            return hdr + chunk(b'IDAT', zlib.compress((b'\x00' + b'\x33\x66\x99' * w) * h)) + chunk(b'IEND', b'')

        tiny_blur = make_png(32, 32)
        self.assertIsNone(image_mime(tiny_blur))
        full_png = fixture_png()
        self.assertEqual(image_mime(full_png), 'image/png')

        chat_url = 'https://web.max.ru/ijobmoscow'
        seen_msg = {'text': 'Уже отсеянная вакансия инженера-химика без совпадений рубрик', 'id': 'seen-42'}
        skip_fps = ','.join(message_fingerprint_prefixes(chat_url, seen_msg))

        with tempfile.TemporaryDirectory(prefix='smart-leads-viewer-') as root, patch.dict(
            os.environ,
            {
                'PARSER_CAPTURE_PHOTOS': '1',
                'LEAD_MEDIA_DIR': root,
                'PARSER_PHOTO_WAIT_MS': '2600',
                'PARSER_SKIP_CHAT_URL': chat_url,
                'PARSER_SKIP_FINGERPRINTS': skip_fps,
            },
        ):
            with self._page(viewport={'width': 1100, 'height': 700}) as page:
                collector = MessagePhotos(page)
                blur_b64 = __import__('base64').b64encode(tiny_blur).decode('ascii')
                html = f'''<style>
                  .history .messageWrapper {{ margin-left: 300px; width: 420px; margin-bottom: 20px; }}
                  .media .tile {{ display: block; width: 320px; height: 220px; border: 0; padding: 0; cursor: pointer; }}
                  .media .image-placeholder {{ width: 320px; height: 220px; background-image: url('data:image/png;base64,{blur_b64}'); }}
                  #lightbox {{ display: none; position: fixed; inset: 0; background: rgba(0,0,0,0.85); align-items: center; justify-content: center; }}
                  #lightbox.open {{ display: flex; }}
                  #lightbox img {{ width: 400px; height: 260px; }}
                </style>
                <div class="history">
                  <div data-index="1"><div class="messageWrapper"><div class="bubbleContent">
                    <div class="media"><button class="tile"><div class="image-placeholder"></div></button></div>
                    <div class="text">{seen_msg['text']}</div>
                  </div></div></div>
                  <div data-index="2"><div class="messageWrapper"><div class="bubbleContent">
                    <div class="media"><button class="tile" id="open-photo"><div class="image-placeholder"></div></button></div>
                    <div class="text">Охранник на каток в «Лужниках»</div>
                  </div></div></div>
                </div>
                <div id="lightbox"><img id="viewer-img"></div>
                <script>
                  const box = document.getElementById('lightbox');
                  const vImg = document.getElementById('viewer-img');
                  document.getElementById('open-photo').addEventListener('click', () => {{
                    vImg.src = 'https://max.ru/full-luzhniki.png';
                    box.classList.add('open');
                  }});
                  window.addEventListener('keydown', (e) => {{
                    if (e.key === 'Escape') {{
                      box.classList.remove('open');
                      vImg.removeAttribute('src');
                    }}
                  }});
                </script>'''
                page.route('**/*', lambda route: route.fulfill(
                    status=200,
                    content_type='image/png' if route.request.url.endswith('/full-luzhniki.png') else 'text/html; charset=utf-8',
                    body=full_png if route.request.url.endswith('/full-luzhniki.png') else html,
                ))
                page.goto('https://max.ru/viewer-fixture', wait_until='networkidle')
                messages = [
                    dict(seen_msg, domIndex='1'),
                    {'text': 'Охранник на каток в «Лужниках»', 'domIndex': '2', 'engagement': {'body': 'Охранник на каток в «Лужниках»'}},
                ]
                collector.enrich(messages)
                self.assertNotIn('photos', messages[0])
                self.assertNotIn('photoError', messages[0])
                self.assertNotIn('photoError', messages[1])
                self.assertEqual(len(messages[1].get('photos', [])), 1)
                self.assertEqual((Path(root) / 'staging' / messages[1]['photos'][0]['key']).read_bytes(), full_png)
                self.assertFalse(page.evaluate("document.getElementById('lightbox').classList.contains('open')"))


if __name__ == "__main__":
    unittest.main()
