import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTs } from './helpers/load-ts.mjs';

const json = (body, init) => Response.json(body, init);
const { loadAdminSettings } = loadTs('src/lib/load-admin-settings.ts', {});

test('форма восстанавливается после одиночного HTTP 500, а повторный сбой не подменяет настройки', async (t) => {
  const rows = [{ key: 'maks_parsing_chats', value: '["сохранённый чат"]' }];
  let attempts = 0;
  t.mock.method(globalThis, 'fetch', async () => (++attempts === 2 ? json(rows) : json({}, { status: 500 })));
  assert.deepEqual(await loadAdminSettings(new AbortController().signal), rows);
  await assert.rejects(loadAdminSettings(new AbortController().signal), /HTTP 500/);
  assert.equal(attempts, 4);
});

test('загрузка настроек повторяет прерванный запрос и показывает русскую ошибку, если сбой повторился', async (t) => {
  const rows = [{ key: 'maks_parsing_chats', value: '[]' }];
  let attempts = 0;
  const fetch = t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    assert.equal(url, '/api/admin/settings?view=base');
    assert.equal(signal.aborted, false);
    if (++attempts === 1) throw new DOMException('The user aborted a request.', 'AbortError');
    return json(rows);
  });
  assert.deepEqual(await loadAdminSettings(new AbortController().signal), rows);
  assert.equal(fetch.mock.callCount(), 2);

  fetch.mock.mockImplementation(async () => {
    throw new DOMException('The user aborted a request.', 'AbortError');
  });
  await assert.rejects(loadAdminSettings(new AbortController().signal), /Загрузка настроек прервалась/);
  assert.equal(fetch.mock.callCount(), 4);
});

test('отмена при уходе со страницы и отказ в авторизации не запускают повтор', async (t) => {
  const controller = new AbortController();
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    controller.abort();
    throw new DOMException('Запрос отменён', 'AbortError');
  });
  await assert.rejects(loadAdminSettings(controller.signal), { name: 'AbortError' });
  assert.equal(fetch.mock.callCount(), 1);

  fetch.mock.mockImplementation(async () => json({}, { status: 401 }));
  await assert.rejects(loadAdminSettings(new AbortController().signal), /Сессия истекла/);
  assert.equal(fetch.mock.callCount(), 2);

  fetch.mock.mockImplementation(async () => json({}, { status: 503 }));
  await assert.rejects(loadAdminSettings(new AbortController().signal, true), /HTTP 503/);
  assert.equal(fetch.mock.callCount(), 3);
});

test('сохранённые настройки и живой статус парсера загружаются через view и runtime', async () => {
  const secrets = loadTs('src/lib/security/secret-mask.ts', {});
  const aiSettings = loadTs('src/lib/ai-analysis-settings.ts', {});
  const rows = new Map([
    [secrets.POSITION_API_SETTING_KEY, 'шифротекст'],
    [secrets.MASTERSLOT_FEED_SETTING_KEY, 'ключ'],
  ]);
  let lockedUntil = 0;
  let targetReads = 0;
  const prisma = {
    setting: {
      findMany: async ({ where }) =>
        [...rows]
          .filter(([key]) => (where.key?.in ? where.key.in.includes(key) : !where.key?.notIn?.includes(key)))
          .map(([key, value]) => ({ id: key, key, value })),
      findUnique: async ({ where }) => (rows.has(where.key) ? { key: where.key, value: rows.get(where.key) } : null),
      upsert: async ({ where, create, update }) => {
        const value = rows.has(where.key) ? update.value : create.value;
        rows.set(where.key, value);
        return { id: where.key, key: where.key, value };
      },
    },
    targetChat: {
      findMany: async () => {
        targetReads += 1;
        return [{ url: 'https://web.max.ru/a/#@discovered', parseAll: false }];
      },
    },
    parserLease: {
      findFirst: async ({ where }) => {
        assert.equal(where.id, 'max-parser');
        return lockedUntil > where.lockedUntil.gt.getTime() ? { id: where.id } : null;
      },
    },
  };
  const route = loadTs('src/app/api/admin/settings/route.ts', {
    'next/server': { NextResponse: { json } },
    '@/lib/auth/admin-guard': { adminGuard: async () => null },
    '@/lib/prisma': { prisma },
    '@/lib/security/secret-mask': secrets,
    '@/lib/ai-analysis-settings': aiSettings,
    '@/lib/admin-settings-keys': loadTs('src/lib/admin-settings-keys.ts', {
      '@/lib/ai-analysis-settings': aiSettings,
    }),
  });
  const chat = [{ name: 'Рабочий чат', url: 'https://web.max.ru/a/#@example', parseAll: true }];
  for (const [key, value] of Object.entries({ maks_parsing_chats: JSON.stringify(chat), maks_parser_auto: 'true', maks_parser_interval: '300' })) {
    const response = await route.POST(
      new Request('https://app.example/api/admin/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, value }),
      }),
    );
    assert.equal(response.status, 200);
  }
  const response = await route.GET();
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const loaded = Object.fromEntries((await response.json()).map((row) => [row.key, row.value]));
  assert.equal(loaded[secrets.POSITION_API_SETTING_KEY], undefined);
  assert.equal(loaded[secrets.MASTERSLOT_FEED_SETTING_KEY], undefined);
  assert.deepEqual(JSON.parse(loaded.maks_parsing_chats), chat);
  assert.equal(loaded.maks_parser_auto, 'true');
  assert.equal(loaded.maks_parser_interval, '300');
  assert.equal(targetReads, 1);

  rows.set('unrelated_integration', 'служебные данные');
  const base = await route.GET({ nextUrl: new URL('https://app.example/api/admin/settings?view=base') });
  const baseRows = Object.fromEntries((await base.json()).map((row) => [row.key, row.value]));
  assert.deepEqual(JSON.parse(baseRows.maks_parsing_chats), chat);
  assert.equal(baseRows.maks_active_target_chats, undefined);
  assert.equal(baseRows.unrelated_integration, undefined);
  assert.equal(targetReads, 1);

  const registry = await route.GET({ nextUrl: new URL('https://app.example/api/admin/settings?view=target-chats') });
  const registryRows = await registry.json();
  assert.equal(registryRows.length, 1);
  assert.equal(registryRows[0].key, 'maks_active_target_chats');
  assert.deepEqual(JSON.parse(registryRows[0].value), [{ url: 'https://web.max.ru/a/#@discovered', parseAll: false }]);

  const runtime = async () => {
    const result = await route.GET({ nextUrl: new URL('https://app.example/api/admin/settings?runtime=true') });
    return Object.fromEntries((await result.json()).map((row) => [row.key, row.value]));
  };
  lockedUntil = Date.now() + 60_000;
  const startedAt = String(Date.now());
  rows.set('maks_parser_last_run', startedAt);
  assert.deepEqual(await runtime(), { maks_parsing_chats: JSON.stringify(chat), maks_parser_last_run: startedAt, syncing: 'true' });
  lockedUntil = Date.now() - 1;
  assert.equal((await runtime()).syncing, 'false');
});

test('обратный отсчёт парсера рассчитывается по серверному времени без отрицательных значений', () => {
  const { remainingParserSeconds } = loadTs('src/lib/parser-countdown.ts', {});
  assert.equal(remainingParserSeconds(0, 180, 1_000_000), 0);
  assert.equal(remainingParserSeconds(1_000_000, 180, 1_000_000), 180);
  assert.equal(remainingParserSeconds(1_000_000, 180, 1_060_999), 120);
  assert.equal(remainingParserSeconds(1_000_000, 180, 995_000), 180);
  assert.equal(remainingParserSeconds(1_000_000, 180, 1_250_000), 0);
});

test('журнал событий в настройках не обрезает диагностику фото и позволяет копировать лог', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync('src/app/(admin)/admin/settings/page.tsx', 'utf8');
  const start = source.indexOf('aria-label="Журнал событий парсинга"');
  const end = source.indexOf('Очередь чатов', start);
  const logRegion = source.slice(start, end);
  assert.equal(logRegion.includes('whitespace-pre-wrap break-words'), true);
  assert.equal(logRegion.includes('truncate'), false);
  assert.equal(source.includes('Скопировать весь лог'), true);
});
