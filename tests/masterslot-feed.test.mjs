import assert from 'node:assert/strict';
import test from 'node:test';
import * as policy from '../src/lib/masterslot-feed-policy.ts';
import * as links from '../src/lib/publication-links.ts';
import * as contacts from '../src/lib/redact-contact.ts';
import * as secretMask from '../src/lib/security/secret-mask.ts';
import { loadTs } from './helpers/load-ts.mjs';

test('Выдача MasterSlot проверяет ключ и возвращает только короткие карточки из выбранной подборки', async () => {
  const values = {
    AUTH_SESSION_SECRET: 's'.repeat(40),
    MASTERSLOT_FEED_TOKEN: 'c'.repeat(64),
    MASTERSLOT_FEED_CATEGORY: 'electrician',
    MASTERSLOT_FEED_CITY: 'Казань',
  };
  const previous = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  const createdAt = new Date();
  const id = '0bdf6297-8841-44a4-8905-aa9f4dc3dd23';
  let active = true;
  let databaseError = false;
  let queries = 0;
  let title = 'Требуется электрик';
  const storedSettings = new Map();
  const prisma = {
    setting: {
      async findUnique({ where }) {
        const value = storedSettings.get(where.key);
        return value === undefined ? null : { value };
      },
      async upsert({ where, update, create }) {
        const value = storedSettings.has(where.key) ? update.value : create.value;
        storedSettings.set(where.key, value);
        return { key: where.key, value };
      },
    },
    lead: {
      async findMany(query) {
        queries += 1;
        const { gte, lte } = query.where.createdAt;
        assert.equal(lte.getTime() - gte.getTime(), 24 * 60 * 60 * 1000);
        assert.deepEqual(query.where, {
          category: { slug: 'electrician', active: true },
          city: { equals: 'Казань', mode: 'insensitive' },
          status: 'NEW', deletedAt: null, duplicateOfId: null, moderationReason: null,
          createdAt: { gte, lte },
        });
        assert.equal(query.take, 60);
        if (databaseError) throw new Error('Временный сбой');
        return active ? [{
          id, title, rawText: 'Детали: telegram.me/employer',
          phone: '+79876543210', allowContactless: false, createdAt, category: { name: 'Электрика' },
        }] : [];
      },
    },
  };
  const config = loadTs('src/lib/masterslot-feed-config.ts', {
    'server-only': {},
    '@/lib/prisma': { prisma },
    '@/lib/masterslot-feed-policy': policy,
    '@/lib/security/secret-mask': secretMask,
  });
  const feed = loadTs('src/lib/masterslot-feed.ts', {
    'server-only': {},
    '@/lib/prisma': { prisma },
    '@/lib/publication-links': links,
    '@/lib/redact-contact': contacts,
    '@/lib/masterslot-feed-policy': policy,
  });
  const { GET } = loadTs('src/app/api/integrations/masterslot/v1/leads/route.ts', {
    'next/server': { NextResponse: { json: (body, options) => Response.json(body, options) } },
    '@/lib/masterslot-feed': feed,
    '@/lib/masterslot-feed-config': config,
    '@/lib/masterslot-feed-policy': policy,
  });
  const request = (token) => new Request('https://work.example.test/api/integrations/masterslot/v1/leads', {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

  Object.assign(process.env, values);
  try {
    assert.equal((await GET(request())).status, 401);
    assert.equal((await GET(request('a'.repeat(64)))).status, 401);
    assert.equal(queries, 0);
    const token = values.MASTERSLOT_FEED_TOKEN;
    const response = await GET(request(token));
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const card = { id, title, city: 'Казань', category: 'Электрика', createdAt: createdAt.toISOString() };
    assert.deepEqual(await response.json(), { version: 1, cards: [card] });
    title = 'Нужен электрик';
    assert.deepEqual(await (await GET(request(token))).json(), { version: 1, cards: [{ ...card, title }] });
    for (const unsafe of ['Пишите @контакт', 'Работа 89765432100', 'Адрес пример.рф', 'Работа\\nПишите', 'Новость https://example.ru']) {
      title = unsafe.replace('\\n', '\n');
      assert.deepEqual(await (await GET(request(token))).json(), {
        version: 1, cards: [{ ...card, title: 'Новое объявление' }],
      });
    }
    active = false;
    assert.deepEqual(await (await GET(request(token))).json(), { version: 1, cards: [] });
    databaseError = true;
    assert.equal((await GET(request(token))).status, 503);
    delete process.env.MASTERSLOT_FEED_TOKEN;
    assert.equal((await GET(request(token))).status, 404);

    // Проверка настроек, сохранённых из админки в БД
    databaseError = false;
    active = true;
    title = 'Требуется электрик';
    const dbToken = 'd'.repeat(64);
    const savedState = await config.saveMasterSlotAdminConfig({
      enabled: true,
      token: dbToken,
      category: 'electrician',
      city: 'Казань',
    });
    assert.equal(savedState.enabled, true);
    assert.equal(savedState.hasToken, true);
    assert.equal((await GET(request(token))).status, 401);
    assert.deepEqual(await (await GET(request(dbToken))).json(), { version: 1, cards: [card] });

    // Выключение в админке сразу отключает выдачу
    await config.saveMasterSlotAdminConfig({
      enabled: false,
      category: 'electrician',
      city: 'Казань',
    });
    assert.equal((await GET(request(dbToken))).status, 404);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
