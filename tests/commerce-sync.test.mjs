import assert from 'node:assert/strict';
import test from 'node:test';
import { overviewDayBounds, overviewDayKey, shiftOverviewDay } from '../src/lib/admin-overview.ts';
import * as contact from '../src/lib/redact-contact.ts';
import { publicationSpeechText } from '../src/lib/publication-speech.ts';
import { loadTs } from './helpers/load-ts.mjs';

const leadId = 'c0d29342-5584-4ea6-add8-78859fcfd86e';
const botToken = '123456789:mock_token_for_local_tests_only';
const chatId = '-1001234567890';
const origin = 'https://podelam.example';

function loadBot(fetchTelegramBot) {
  class TelegramTransportError extends Error {
    constructor(message, requestNotSent) {
      super(message);
      this.requestNotSent = requestNotSent;
    }
  }
  const module = loadTs('src/lib/telegram-bot-publishing.ts', {
    'server-only': {},
    '@/lib/auth/telegram-http': { fetchTelegramBot, TelegramTransportError },
    '@/lib/lead-content': { cleanLeadText: value => value },
    '@/lib/lead-location': loadTs('src/lib/lead-location.ts', {}),
    '@/lib/redact-contact': contact,
    '@/lib/telegram-publishing-settings': loadTs('src/lib/telegram-publishing-settings.ts', {}),
    '@/lib/publication-links': loadTs('src/lib/publication-links.ts', {}),
  });
  return { ...module, TelegramTransportError };
}

const telegramResponse = (status, data) => ({ status, ok: status === 200, json: async () => data });

test('Обзор использует полночь по Москве и отклоняет несуществующие даты', () => {
  const { start, end } = overviewDayBounds('2026-12-03');
  assert.equal(start.toISOString(), '2026-12-02T21:00:00.000Z');
  assert.equal(end.toISOString(), '2026-12-03T21:00:00.000Z');
  assert.equal(overviewDayKey(new Date(end.getTime() - 1)), '2026-12-03');
  assert.equal(overviewDayKey(end), '2026-12-04');
  assert.equal(shiftOverviewDay('2027-01-01', -1), '2026-12-31');
  assert.equal(overviewDayBounds('2026-02-29'), null);
});

test('Telegram применяет новые рубрики с момента сохранения и сохраняет дату при повторном сохранении', () => {
  const { nextTelegramRule, telegramPublicationFilter, parseTelegramRule, telegramRoutingStatus } = loadTs(
    'src/lib/telegram-publication-routing.ts',
    { '@/lib/telegram-publishing-settings': loadTs('src/lib/telegram-publishing-settings.ts', {}) },
  );
  const first = new Date('2026-12-03T08:30:00Z');
  const later = new Date('2026-12-03T15:00:00Z');
  const config = { enabled: true, token: botToken, chatId, since: first.toISOString() };

  assert.deepEqual(telegramPublicationFilter({ legacy: true, rule: null }, config), { createdAt: { gte: first } });
  assert.equal(telegramPublicationFilter({ legacy: true, rule: null }, { ...config, since: undefined }), null);
  assert.equal(telegramPublicationFilter({ legacy: false, rule: parseTelegramRule('сломанное правило') }, config), null);

  const draft = { chatId, enabled: true, mode: 'selected', categoryIds: ['retail', 'build', 'retail'] };
  const rule = nextTelegramRule(draft, null, first);
  assert.deepEqual(parseTelegramRule(JSON.stringify(rule)), rule);
  assert.equal(nextTelegramRule({ ...draft, categoryIds: ['build', 'retail'] }, rule, later), rule);
  assert.deepEqual(telegramPublicationFilter({ legacy: false, rule }, config), {
    createdAt: { gte: first },
    category: { is: { slug: { not: 'global_pro' } } },
    categoryId: { in: ['build', 'retail'] },
  });
  const next = nextTelegramRule({ ...draft, mode: 'all' }, rule, later);
  assert.notEqual(next.revision, rule.revision);
  assert.deepEqual(telegramPublicationFilter({ legacy: false, rule: next }, { ...config, enabled: false }), {
    createdAt: { gte: later },
    category: { is: { slug: { not: 'global_pro' } } },
  });
  assert.deepEqual(telegramRoutingStatus({ legacy: false, rule }, { ...config, chatId: '-1000987654321' }), {
    enabled: false, paused: true, legacy: false,
  });
  assert.equal(telegramPublicationFilter({ legacy: false, rule: { ...rule, enabled: false } }, config), null);
  assert.deepEqual(telegramPublicationFilter({ legacy: false, rule: { ...rule, categoryIds: [] } }, config).categoryId, { in: [] });
});

test('Озвучка вакансии пропускает повторы заголовка, скрытые контакты и ссылки', () => {
  const text = publicationSpeechText(
    'Требуется монтажник',
    'ТРЕБУЕТСЯ МОНТАЖНИК:\nДневная смена. +7 (901) 123-45-67 https://t.me/contact [контакт скрыт:link]',
    true,
  );
  assert.match(text, /^Требуется монтажник\. Дневная смена\./);
  assert.doesNotMatch(text, /901|123|t\.me|скрыт/iu);
});

test('Telegram публикует обезличенную вакансию с открытием карточки и озвучки', async () => {
  const calls = [];
  const bot = loadBot(async (_token, method, body) => {
    calls.push({ method, body });
    return telegramResponse(200, { ok: true, result: { message_id: 1 } });
  });
  const lead = {
    id: leadId,
    title: 'Монтажник 🛠️',
    rawText: 'Монтажник 🛠️:\nДневная смена. +7 (901) 123-45-67 https://t.me/contact',
    city: 'Москва',
    category: { name: 'Строительство' },
    media: [{ url: 'https://podelam.example/private.jpg' }],
  };
  const message = bot.telegramPublicationMessage(lead, origin, true);
  await bot.sendTelegramPublication(botToken, chatId, message);
  assert.equal(calls.length, 1);
  const [{ method, body }] = calls;
  assert.equal(method, 'sendMessage');
  assert.match(body.text, /Дневная смена/);
  assert.doesNotMatch(body.text, /901|123-45-67|t\.me|private\.jpg|Контакт доступен/iu);
  assert.deepEqual(body.entities.map(({ offset, length }) => body.text.slice(offset, offset + length)), [
    '【Строительство】', lead.title,
  ]);
  assert.match(body.text, /📍 Город: Москва$/u);
  assert.doesNotMatch(bot.telegramPublicationMessage({ ...lead, city: 'Не указан' }, origin).text, /Город/u);
  const [open, listen] = body.reply_markup.inline_keyboard[0];
  assert.equal(open.text, '👆 Контакт в приложении');
  assert.equal(open.icon_custom_emoji_id, undefined);
  assert.equal(open.url, origin + '/dashboard?lead=' + leadId);
  assert.equal(listen.url, open.url + '&listen=1');
  assert.equal(bot.telegramPublicationMessage(lead, origin, false).speechButton, null);
});

test('Telegram заменяет фирменную иконку обычным эмодзи только после подтверждённого отказа', async () => {
  const buttons = [];
  const bot = loadBot(async (_token, method, body) => {
    assert.equal(method, 'sendMessage');
    buttons.push(body.reply_markup.inline_keyboard[0][0]);
    return buttons.length === 1
      ? telegramResponse(400, { ok: false })
      : telegramResponse(200, { ok: true, result: { message_id: 1 } });
  });
  const emojiId = '1234567890123456789';
  const message = bot.telegramPublicationMessage({
    id: leadId, title: 'Монтажник', rawText: 'Дневная смена', city: 'Москва', category: { name: 'Строительство' },
  }, origin, false, emojiId);
  await bot.sendTelegramPublication(botToken, chatId, message);
  assert.deepEqual(buttons, [
    { ...message.button, icon_custom_emoji_id: emojiId },
    { ...message.button, text: '👆 Контакт в приложении' },
  ]);
  let attempts = 0;
  const uncertain = loadBot(async () => {
    attempts++;
    throw new uncertain.TelegramTransportError('Истекло время соединения', false);
  });
  await assert.rejects(() => uncertain.sendTelegramPublication(botToken, chatId, message), { retryAfterSeconds: null });
  assert.equal(attempts, 1);
});

test('Диагностика Telegram проверяет права бота и учитывает отказ прокси до отправки', async () => {
  const methods = [];
  const bot = loadBot(async (_token, method) => {
    methods.push(method);
    if (method === 'getMe') return telegramResponse(200, { ok: true, result: { id: 1, username: 'test_bot' } });
    if (method === 'getChat') return telegramResponse(200, { ok: true, result: { title: 'Вакансии', type: 'channel' } });
    if (method === 'getChatMember') {
      return telegramResponse(200, { ok: true, result: { status: 'administrator', can_post_messages: false } });
    }
    throw new bot.TelegramTransportError('Прокси отклонил CONNECT', true);
  });
  await assert.rejects(() => bot.checkTelegramPublicationAccess(botToken, chatId), /право публикации в канале/);
  assert.deepEqual(methods, ['getMe', 'getChat', 'getChatMember']);
  await assert.rejects(() => bot.sendTelegramPublication(botToken, chatId, 'Тест'), { retryAfterSeconds: 60 });
});

test('При неопределённом исходе отправки Telegram не разрешает повтор сразу', async () => {
  const bot = loadBot(async () => { throw new bot.TelegramTransportError('Истекло время соединения', false); });
  await assert.rejects(() => bot.sendTelegramPublication(botToken, chatId, 'Тест'), {
    retryAfterSeconds: null,
    message: /Telegram не подтвердил отправку/,
  });
});

test('Прокси Telegram используется для OIDC и Bot API и запрещает переадресацию', async () => {
  const previous = process.env.TELEGRAM_PROXY_URL;
  const calls = [];
  class ProxyAgent {
    constructor(options) {
      this.options = options;
    }
  }
  const transport = loadTs('src/lib/auth/telegram-http.ts', {
    'server-only': {},
    undici: {
      ProxyAgent,
      fetch: async (url, options) => {
        calls.push({ url, options });
        return telegramResponse(200, {});
      },
    },
  });
  try {
    process.env.TELEGRAM_PROXY_URL = 'http://bot:mock@proxy.example:3128';
    await transport.fetchTelegram('https://oauth.telegram.org/token');
    await transport.fetchTelegramBot(botToken, 'getMe', {}, AbortSignal.timeout(1000));
    await assert.rejects(() => transport.fetchTelegram('https://oauth.telegram.org.evil.test/token'), /Недопустимый адрес/);
    assert.deepEqual(calls.map(call => call.url), [
      'https://oauth.telegram.org/token',
      'https://api.telegram.org/bot' + botToken + '/getMe',
    ]);
    for (const { options } of calls) {
      assert.equal(options.redirect, 'error');
      assert.equal(options.dispatcher.options.uri, 'http://proxy.example:3128');
      assert.equal(options.dispatcher.options.token, 'Basic ' + Buffer.from('bot:mock').toString('base64'));
    }
  } finally {
    if (previous === undefined) delete process.env.TELEGRAM_PROXY_URL;
    else process.env.TELEGRAM_PROXY_URL = previous;
  }
});

test('MAX-вход открывает карточку из доверенных настроек и игнорирует внешние адреса', async () => {
  const request = partial => {
    const nextUrl = new URL(origin + '/api/auth/max-link' + partial);
    return { nextUrl, url: nextUrl.href };
  };
  let config = { token: 'mock', username: 'PoDelamBot' };
  const { GET } = loadTs('src/app/api/auth/max-link/route.ts', {
    '@/lib/instance-config': { readMaxLoginConfig: async () => config },
    '@/lib/app-origin': { getAppOrigin: () => origin },
    '@/lib/publication-links': loadTs('src/lib/publication-links.ts', {}),
  });
  const result = await GET(request('?lead=' + leadId + '&listen=1'));
  assert.equal(result.status, 302);
  assert.equal(result.headers.get('location'), 'https://max.ru/PoDelamBot?startapp=listen_' + leadId);
  const external = await GET(request('?lead=https%3A%2F%2Fother.example&next=https%3A%2F%2Fother.example'));
  assert.equal(external.headers.get('location'), 'https://max.ru/PoDelamBot?startapp=home');
  config = { token: '', username: '' };
  const fallback = new URL((await GET(request('?lead=' + leadId + '&listen=1'))).headers.get('location'));
  assert.equal(fallback.origin, origin);
  assert.equal(fallback.searchParams.get('lead'), leadId);
  assert.equal(fallback.searchParams.get('listen'), '1');
});

test('Смена публикации MAX обновляет только поля витрины, сохраняет очередь и обнаруживает конфликт', async () => {
  const disabled = { showcaseEnabled: false, showcaseChatId: null, showcaseKind: 'PUBLIC' };
  const enabled = { ...disabled, showcaseEnabled: true, showcaseChatId: chatId };
  const previous = { id: 'jobs', name: 'Строительство', slug: 'construction', leadPrice: 70, ...disabled };
  let current = previous;
  let queued = [];
  let inTransaction = false;
  const { sameMaxPublication } = loadTs('src/lib/admin-category-publication.ts', {});
  const tx = {
    category: {
      findUnique: async () => current,
      updateMany: async ({ where, data }) => {
        assert(inTransaction);
        assert.equal(where.id, current.id);
        assert(sameMaxPublication(current, where));
        current = { ...current, ...data };
        return { count: 1 };
      },
    },
    maxBotChat: { findUnique: async () => ({ active: true }) },
    lead: { findMany: async ({ where }) => {
      assert.equal(where.status, 'NEW');
      assert.equal(where.deletedAt, null);
      return [{ id: leadId }];
    } },
    botDelivery: {
      updateMany: async () => {},
      createMany: async ({ data, skipDuplicates }) => {
        assert(inTransaction);
        assert(skipDuplicates);
        queued.push(...data);
      },
    },
  };
  const { PATCH } = loadTs('src/app/api/admin/category/route.ts', {
    '@/lib/admin-category-publication': { sameMaxPublication },
    '@/lib/auth/admin-guard': { adminGuard: async () => null },
    '@/lib/prisma': { prisma: { $transaction: async work => {
      inTransaction = true;
      try { return await work(tx); } finally { inTransaction = false; }
    } } },
    '@/lib/bounded-json': loadTs('src/lib/bounded-json.ts', {}),
    '@/lib/same-app-origin': { isSameAppOrigin: request => request.headers.get('origin') === origin },
    '@/lib/max-bot': { normalizeMaxNumericId: value => value === chatId ? value : null },
    '@/lib/money': loadTs('src/lib/money.ts', {}),
  });
  const update = (expected, publication, requestOrigin = origin) => PATCH(new Request(origin + '/api/admin/category', {
    method: 'PATCH',
    headers: { origin: requestOrigin, 'content-type': 'application/json' },
    body: JSON.stringify({ id: current.id, expected, publication }),
  }));
  assert.equal((await update(disabled, enabled, 'https://other.example')).status, 403);
  assert.equal((await update(disabled, enabled)).status, 200);
  assert.equal(current.leadPrice, 70);
  assert.equal(queued[0].deduplicationKey, 'lead-channel:' + leadId + ':' + chatId);
  assert.equal((await update(disabled, enabled)).status, 200);
  assert.equal(queued.length, 1);
  assert.equal((await update(disabled, { ...enabled, showcaseKind: 'PRIVATE' })).status, 409);
  assert.equal((await update(enabled, disabled)).status, 200);
  assert.equal(current.showcaseEnabled, false);
  assert.equal(queued.length, 1);
});
