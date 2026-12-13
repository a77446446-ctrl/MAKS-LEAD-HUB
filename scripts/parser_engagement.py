"""Отдельные счётчики MAX, без изменения исходного текста и привязки фотографий."""
import base64
import re
import time
from pathlib import Path
from parser_progress import deadline

DOM_SCRIPT = Path(__file__).with_name('parser_message_dom.js').read_text(encoding='utf-8')


def _norm(value):
    return ' '.join(str(value or '').split())


def _matches_dom_row(row, message, engagement):
    expected = _norm((engagement.get('body') or message.get('text') or '').split('\n\nКонтакты (ссылки): ')[0])
    if not expected:
        return False
    actual_body = row.evaluate("""(node) => {
      const body = node.querySelector('.bubbleContent > .text');
      const text = (body?.innerText || body?.textContent || '').replace(/\\s+/g, ' ').trim();
      const full = (node.innerText || node.textContent || '').replace(/\\s+/g, ' ').trim();
      const hasMedia = Boolean(node.querySelector('.bubbleContent > .media'));
      return { text, full, hasMedia };
    }""")
    if expected == 'Медиапубликация':
        return not actual_body.get('text') and bool(actual_body.get('hasMedia'))
    return actual_body.get('text') == expected or actual_body.get('full') == expected


def enrich_engagement(page, messages):
    try:
        work_deadline = deadline(15)
        screenshots = 0
        budget_ms = int((work_deadline - time.monotonic()) * 1000)
        if budget_ms <= 0:
            return
        engagements = page.evaluate(DOM_SCRIPT, {'messages': messages, 'budgetMs': budget_ms})
        # Сначала свежие посты: они первыми появятся в ленте.
        image_budget = 256 * 1024
        for index in range(min(len(messages), len(engagements)) - 1, -1, -1):
            message, engagement = messages[index], engagements[index]
            if engagement:
                # Анимированные реакции MAX иногда не читаются через canvas.
                # Снимок самой иконки берём только из однозначного сообщения с подтверждённым текстом.
                dom_index = message.get('domIndex')
                if isinstance(dom_index, str) and re.fullmatch(r'-?\d+', dom_index):
                    try:
                        row = page.locator(f'.history [data-index="{dom_index}"] .messageWrapper')
                        unique = row.count() == 1 and _matches_dom_row(row, message, engagement)
                    except Exception:
                        unique = False
                    if unique:
                        for reaction_idx, reaction in enumerate(engagement.get('reactions', [])):
                            if reaction.get('emoji') or reaction.get('image'):
                                continue
                            if screenshots >= 128 or time.monotonic() >= work_deadline:
                                break
                            try:
                                if not _matches_dom_row(row, message, engagement):
                                    break
                                icon = row.locator('button.reaction').nth(reaction_idx).locator('.animoji')
                                timeout_ms = max(1, min(1500, int((work_deadline - time.monotonic()) * 1000)))
                                png = icon.screenshot(timeout=timeout_ms, animations='disabled')
                                image = 'data:image/png;base64,' + base64.b64encode(png).decode('ascii')
                                if png.startswith(b'\x89PNG\r\n\x1a\n') and len(image) <= 12000:
                                    reaction['image'] = image
                                screenshots += 1
                            except Exception:
                                continue
                for reaction in engagement.get('reactions', []):
                    image = reaction.get('image')
                    if not image:
                        continue
                    if len(image) > image_budget:
                        reaction.pop('image', None)
                    else:
                        image_budget -= len(image)
                message['engagement'] = {**message.get('engagement', {}), **engagement}
    except Exception:
        # Недоступная статистика не останавливает получение текста и фотографий.
        pass
