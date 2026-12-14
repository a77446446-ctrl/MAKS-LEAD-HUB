import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadTs } from './helpers/load-ts.mjs';
import * as redactContact from '../src/lib/redact-contact.ts';
import * as leadTitle from '../src/lib/lead-title.ts';
import * as leadContent from '../src/lib/lead-content.ts';
import * as leadMedia from '../src/lib/lead-media.ts';
import * as imageUpload from '../src/lib/image-upload.ts';

class AuthenticationError extends Error {}
const next = { NextResponse: { json: (body, init) => Response.json(body, init) } };

test('общая лента отдаёт фотографии сразу и скрывает только контакты до получения заказа', async () => {
  const rows = [
    {
      id: '11111111-1111-4111-8111-111111111111',
      title: 'Нужен монтажник +79991234567',
      rawText: 'Требуется монтажник. Тел +79991234567',
      phone: '+79991234567',
      allowContactless: false,
      city: 'Москва',
      categoryId: 'cat-1',
      sourceChat: 'https://web.max.ru/chat',
      score: 90,
      price: 100,
      status: 'NEW',
      createdAt: new Date('2026-12-10T10:00:00Z'),
      sourceEngagement: { show: true, body: '', reactions: [{ count: '5', emoji: '👍' }], views: '120' },
      media: [{ id: '22222222-2222-4222-8222-222222222222', mimeType: 'image/jpeg' }],
      category: { id: 'cat-1', name: 'Монтаж', slug: 'montage', paymentMode: 'LEAD', imageUrl: null, showReactions: true },
    },
  ];
  const route = loadTs('src/app/api/leads/route.ts', {
    'next/server': next,
    '@/lib/auth/current-user': { AuthenticationError, requireCurrentUser: async () => ({ id: 'user-1' }) },
    '@/lib/prisma': { prisma: { lead: { findMany: async () => rows } } },
    '@/lib/redact-contact': redactContact,
    '@/lib/lead-title': leadTitle,
    '@/lib/lead-content': leadContent,
  });

  const response = await route.GET(new Request('https://podelam.example/api/leads?status=NEW&take=50'));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.length, 1);
  assert.equal(body[0].isPurchased, false);
  assert.deepEqual(body[0].media, rows[0].media);
  assert.deepEqual(body[0].sourceEngagement, rows[0].sourceEngagement);
  assert.doesNotMatch(body[0].rawText, /9991234567/);
  assert.equal(body[0].phone, null);
});

test('карточка лида отображает фотографии и до получения контакта', () => {
  const leadLocation = loadTs('src/lib/lead-location.ts', {});
  const { LeadText, LeadIcon } = loadTs('src/components/ui/LeadText.tsx', {
    '@/lib/lead-location': leadLocation,
  });
  const { LeadPhotos } = loadTs('src/components/cards/LeadPhotos.tsx', {});
  const { LeadEngagement } = loadTs('src/components/cards/LeadEngagement.tsx', {
    '@/lib/lead-engagement': loadTs('src/lib/lead-engagement.ts', { './lead-display.ts': loadTs('src/lib/lead-display.ts', {}) }),
  });
  const { PublicationSpeechButton } = loadTs('src/components/cards/PublicationSpeechButton.tsx', {
    '@/lib/publication-speech': {
      playPublicationSpeech: () => () => {},
      primePublicationVoices: () => {},
      publicationSpeechText: () => '',
    },
  });
  const { LeadCard } = loadTs('src/components/cards/LeadCard.tsx', {
    '@/components/cards/PublicationSpeechButton': { PublicationSpeechButton },
    '@/components/cards/LeadPhotos': { LeadPhotos },
    '@/components/cards/LeadEngagement': { LeadEngagement },
    '@/components/ui/LeadText': { LeadText, LeadIcon },
    '@/lib/lead-map-link': loadTs('src/lib/lead-map-link.ts', {}),
    '@/lib/lead-location': leadLocation,
  });

  const photoId = '33333333-3333-4333-8333-333333333333';
  const html = renderToStaticMarkup(React.createElement(LeadCard, {
    lead: {
      id: 'lead-1',
      title: 'Сборка мебели',
      rawText: 'Требуется сборка шкафа, звоните [контакт скрыт:phone]',
      city: 'Казань',
      price: 50,
      category: { slug: 'build', name: 'Стройка' },
      media: [{ id: photoId, mimeType: 'image/jpeg' }],
      sourceEngagement: { show: true, body: '', reactions: [{ count: '3', emoji: '🔥' }] },
    },
    isPurchased: false,
    onBuy() {},
  }));
  assert.match(html, new RegExp(`/api/lead-media/${photoId}`));
  assert.match(html, /🔥/);
  assert.match(html, /ЗАБРАТЬ КОНТАКТ/);
});

test('endpoint медиа отдаёт фото открытого лида авторизованному пользователю и скрывает спам и удалённые', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'podelam-media-route-'));
  const previous = process.env.LEAD_MEDIA_DIR;
  process.env.LEAD_MEDIA_DIR = root;
  const mediaId = randomUUID();
  const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
  try {
    await mkdir(path.join(root, 'files'), { recursive: true });
    await writeFile(leadMedia.mediaPath(mediaId), jpegBytes);

    let authorized = true;
    let leadState = { deletedAt: null, moderationReason: null, status: 'NEW', purchases: [] };
    const route = loadTs('src/app/api/lead-media/[id]/route.ts', {
      'next/server': next,
      '@/lib/auth/current-user': {
        AuthenticationError,
        requireCurrentUser: async () => {
          if (!authorized) throw new AuthenticationError('Вход обязателен');
          return { id: 'reader' };
        },
      },
      '@/lib/prisma': {
        prisma: {
          leadMedia: {
            findUnique: async () => ({ id: mediaId, ready: true, mimeType: 'image/jpeg', bytes: jpegBytes.length, lead: leadState }),
          },
        },
      },
      '@/lib/lead-media': leadMedia,
      '@/lib/image-upload': imageUpload,
    });

    const get = () => route.GET(new Request('https://podelam.example/api/lead-media/x'), { params: Promise.resolve({ id: mediaId }) });

    const ok = await get();
    assert.equal(ok.status, 200);
    assert.deepEqual(Buffer.from(await ok.arrayBuffer()), jpegBytes);

    leadState = { deletedAt: null, moderationReason: 'Реклама', status: 'SPAM', purchases: [] };
    assert.equal((await get()).status, 404);

    leadState = { deletedAt: new Date(), moderationReason: null, status: 'ARCHIVED', purchases: [] };
    assert.equal((await get()).status, 404);

    leadState = { deletedAt: new Date(), moderationReason: null, status: 'SOLD', purchases: [{ userId: 'reader' }] };
    assert.equal((await get()).status, 200);

    authorized = false;
    assert.equal((await get()).status, 401);
  } finally {
    if (previous === undefined) delete process.env.LEAD_MEDIA_DIR;
    else process.env.LEAD_MEDIA_DIR = previous;
    await rm(root, { recursive: true, force: true });
  }
});

test('sendMaxMessage загружает фото в MAX API и откатывается к тексту при отказе 400', async () => {
  process.env.MAX_BOT_TOKEN = 'test-token';
  process.env.MAX_BOT_USERNAME = 'PoDelamBot';
  const bot = loadTs('src/lib/max-bot.ts', {
    '@/lib/redact-contact': redactContact,
    '@/lib/lead-content': leadContent,
    '@/lib/lead-title': leadTitle,
  });
  const originalFetch = globalThis.fetch;
  const calls = [];
  let rejectWithAttachment = false;

  globalThis.fetch = async (url, options) => {
    const href = String(url);
    calls.push({ href, options });
    if (href.includes('/uploads?type=image')) {
      return Response.json({ url: 'https://upload.max.example/put' });
    }
    if (href === 'https://upload.max.example/put') {
      return Response.json({ photos: { p1: { token: 'img-token-1' } } });
    }
    if (href.includes('/messages')) {
      const parsed = JSON.parse(options.body);
      if (rejectWithAttachment && parsed.attachments?.some(item => item.type === 'image')) {
        return Response.json({ code: 'invalid.attachment' }, { status: 400 });
      }
      return Response.json({ message: { body: { mid: 'mid-123' } } });
    }
    return new Response(null, { status: 404 });
  };

  try {
    const basePayload = bot.buildLeadTeaserMessage({
      id: '44444444-4444-4444-8444-444444444444',
      title: 'Грузчики',
      rawText: 'Нужны грузчики +79991234567',
      city: 'Москва',
      price: 0,
      category: { name: 'Грузчики', paymentMode: 'LEAD' },
    });
    delete basePayload.leadSpeechUrl;

    const mid = await bot.sendMaxMessage('CHAT', '-100123456', {
      ...basePayload,
      photos: [{ bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), mimeType: 'image/jpeg', filename: 'photo-1.jpg' }],
    });
    assert.equal(mid, 'mid-123');
    const messageCall = calls.at(-1);
    const sentBody = JSON.parse(messageCall.options.body);
    assert.equal(sentBody.attachments[0].type, 'image');
    assert.equal(sentBody.attachments[0].payload.token, 'img-token-1');
    assert.equal(sentBody.attachments[1].type, 'inline_keyboard');

    calls.length = 0;
    rejectWithAttachment = true;
    const fallbackMid = await bot.sendMaxMessage('CHAT', '-100123456', {
      ...basePayload,
      photos: [{ bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), mimeType: 'image/jpeg', filename: 'photo-1.jpg' }],
    });
    assert.equal(fallbackMid, 'mid-123');
    const fallbackBody = JSON.parse(calls.at(-1).options.body);
    assert.equal(fallbackBody.attachments.length, 1);
    assert.equal(fallbackBody.attachments[0].type, 'inline_keyboard');
  } finally {
    globalThis.fetch = originalFetch;
    delete process.env.MAX_BOT_TOKEN;
    delete process.env.MAX_BOT_USERNAME;
  }
});

test('Telegram публикует JPEG лида через sendPhoto с подписью и кнопками', async () => {
  const calls = [];
  class TelegramTransportError extends Error {
    constructor(message, requestNotSent) {
      super(message);
      this.requestNotSent = requestNotSent;
    }
  }
  const telegram = loadTs('src/lib/telegram-bot-publishing.ts', {
    'server-only': {},
    '@/lib/auth/telegram-http': {
      TelegramTransportError,
      fetchTelegramBot: async (_token, method, body) => {
        calls.push({ method, body });
        return { ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 12 } }) };
      },
    },
    '@/lib/lead-content': leadContent,
    '@/lib/lead-location': { knownLeadCity: value => value },
    '@/lib/redact-contact': redactContact,
    '@/lib/telegram-publishing-settings': {
      isTelegramBotToken: value => value === '123456789:test_token_for_media_tests',
      isTelegramGroupId: value => value === '-1001234567890',
      isTelegramEmojiId: () => false,
    },
    '@/lib/publication-links': { publicationPath: id => `/dashboard?lead=${id}` },
  });
  const message = telegram.telegramPublicationMessage({
    id: '55555555-5555-4555-8555-555555555555',
    title: 'Сборка мебели',
    rawText: 'Нужен сборщик мебели',
    city: 'Казань',
    category: { name: 'Работа' },
  }, 'https://podelam.example');
  const photo = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], { type: 'image/jpeg' });

  await telegram.sendTelegramPublication('123456789:test_token_for_media_tests', '-1001234567890', message, photo);

  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'sendPhoto');
  assert.equal(calls[0].body.get('chat_id'), '-1001234567890');
  assert.match(calls[0].body.get('caption'), /Сборка мебели/);
  assert.deepEqual(JSON.parse(calls[0].body.get('reply_markup')).inline_keyboard[0].map(button => button.text), [
    '👆 Контакт в приложении', '🔊 Озвучка',
  ]);
  const uploadedPhoto = calls[0].body.get('photo');
  assert.equal(uploadedPhoto.type, 'image/jpeg');
  assert.equal(uploadedPhoto.name, 'photo.jpg');
});

test('ParserWorkerProgress восстанавливает сообщения при прерывании дополнений', () => {
  const { ParserWorkerProgress } = loadTs('src/services/parser-worker-progress.ts', {});
  const progress = new ParserWorkerProgress('https://web.max.ru/chat');
  progress.collect(JSON.stringify({ event: 'stage', stage: 'чтение последних сообщений' }) + '\n');
  progress.collect(JSON.stringify({
    event: 'checkpoint',
    result: {
      status: 'OK',
      source_chat: 'https://web.max.ru/chat',
      title: 'Вакансии',
      messages: [{ text: 'Требуется мастер', engagement: { body: 'Требуется мастер' } }],
    },
  }) + '\n');
  progress.collect(JSON.stringify({ event: 'stage', stage: 'обработка фотографий' }) + '\n');
  const recovered = progress.recover();
  assert.equal(recovered.status, 'OK');
  assert.equal(recovered.messages.length, 1);
  assert.match(recovered.error, /обработка фотографий/);
});

test('presentLeadEngagement сохраняет реакции и счётчики даже при пустом body в БД', () => {
  const { presentLeadEngagement } = loadTs('src/lib/lead-engagement.ts', {
    './lead-display.ts': loadTs('src/lib/lead-display.ts', {}),
  });
  const result = presentLeadEngagement('Нужен водитель на газель\nТелефон +79991234567', {
    body: '',
    show: true,
    views: '1,5K',
    time: '12:08',
    reactions: [{ emoji: '❤️', count: '5' }, { emoji: '⭐', count: '2' }],
  });
  assert.equal(result.engagement?.show, true);
  assert.equal(result.engagement?.views, '1,5K');
  assert.equal(result.engagement?.time, '12:08');
  assert.deepEqual(result.engagement?.reactions, [{ emoji: '❤️', count: '5' }, { emoji: '⭐', count: '2' }]);
});

test('карточка ставит фото под категорией, группирует альбом в плитку и скрывает цену без монетизации', () => {
  const leadLocation = loadTs('src/lib/lead-location.ts', {});
  const { LeadText, LeadIcon } = loadTs('src/components/ui/LeadText.tsx', {
    '@/lib/lead-location': leadLocation,
  });
  const { LeadPhotos } = loadTs('src/components/cards/LeadPhotos.tsx', {});
  const { LeadEngagement } = loadTs('src/components/cards/LeadEngagement.tsx', {
    '@/lib/lead-engagement': loadTs('src/lib/lead-engagement.ts', { './lead-display.ts': loadTs('src/lib/lead-display.ts', {}) }),
  });
  const { LeadCard } = loadTs('src/components/cards/LeadCard.tsx', {
    '@/components/cards/PublicationSpeechButton': { PublicationSpeechButton: () => null },
    '@/components/cards/LeadPhotos': { LeadPhotos },
    '@/components/cards/LeadEngagement': { LeadEngagement },
    '@/components/ui/LeadText': { LeadText, LeadIcon },
    '@/lib/lead-map-link': loadTs('src/lib/lead-map-link.ts', {}),
    '@/lib/lead-location': leadLocation,
  });

  const media = Array.from({ length: 5 }, (_, index) => ({
    id: `44444444-4444-4444-8444-44444444444${index}`,
    mimeType: 'image/jpeg',
  }));
  const freshAt = new Date(Date.now() - 15 * 60_000).toISOString();
  const html = renderToStaticMarkup(React.createElement(LeadCard, {
    lead: {
      id: 'lead-album',
      title: 'Ремонт санузла под ключ',
      rawText: 'Нужен мастер в Казань, оплата по договорённости [контакт скрыт:phone]',
      city: 'Казань',
      price: 150,
      createdAt: freshAt,
      category: { slug: 'repair', name: 'Мастер на час' },
      media,
    },
    monetizationEnabled: false,
    onBuy() {},
  }));

  const categoryIndex = html.indexOf('Мастер на час');
  const photoIndex = html.indexOf('/api/lead-media/44444444-4444-4444-8444-444444444440');
  const titleIndex = html.indexOf('Ремонт санузла под ключ');
  assert.ok(categoryIndex >= 0 && photoIndex > categoryIndex && titleIndex > photoIndex);
  assert.match(html, /\+2 фото/);
  assert.match(html, /15 мин назад/);
  assert.doesNotMatch(html, /150 ₽/);
});

test('медиа отдаётся из резервной копии БД после пересоздания контейнера и читается для ботов', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'podelam-media-db-fallback-'));
  const previous = process.env.LEAD_MEDIA_DIR;
  process.env.LEAD_MEDIA_DIR = root;
  const mediaId = randomUUID();
  const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 8, 7, 6]);
  try {
    const route = loadTs('src/app/api/lead-media/[id]/route.ts', {
      'next/server': next,
      '@/lib/auth/current-user': { AuthenticationError, requireCurrentUser: async () => ({ id: 'reader' }) },
      '@/lib/prisma': {
        prisma: {
          leadMedia: {
            findUnique: async () => ({
              id: mediaId,
              ready: true,
              mimeType: 'image/jpeg',
              bytes: jpegBytes.length,
              content: jpegBytes,
              lead: { deletedAt: null, moderationReason: null, status: 'NEW', purchases: [] },
            }),
          },
        },
      },
      '@/lib/lead-media': leadMedia,
      '@/lib/image-upload': imageUpload,
    });

    const response = await route.GET(
      new Request('https://podelam.example/api/lead-media/x'),
      { params: Promise.resolve({ id: mediaId }) },
    );
    assert.equal(response.status, 200);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), jpegBytes);

    const { readReadyLeadPhotos } = loadTs('src/lib/lead-photo-files.ts', {
      './image-upload.ts': imageUpload,
      './lead-media.ts': leadMedia,
    });
    const missingDiskId = randomUUID();
    const readyPhotos = await readReadyLeadPhotos([
      { id: missingDiskId, mimeType: 'image/jpeg', bytes: jpegBytes.length, content: jpegBytes },
    ]);
    assert.equal(readyPhotos.length, 1);
    assert.deepEqual(Buffer.from(readyPhotos[0].bytes), jpegBytes);
  } finally {
    if (previous === undefined) delete process.env.LEAD_MEDIA_DIR;
    else process.env.LEAD_MEDIA_DIR = previous;
    await rm(root, { recursive: true, force: true });
  }
});

test('шапка показывает время парсинга, в Целевых скрыты комментарии и время чата, а во Все оставлены', () => {
  const leadLocation = loadTs('src/lib/lead-location.ts', {});
  const { LeadText, LeadIcon } = loadTs('src/components/ui/LeadText.tsx', {
    '@/lib/lead-location': leadLocation,
  });
  const { LeadPhotos } = loadTs('src/components/cards/LeadPhotos.tsx', {});
  const { LeadEngagement } = loadTs('src/components/cards/LeadEngagement.tsx', {
    '@/lib/lead-engagement': loadTs('src/lib/lead-engagement.ts', { './lead-display.ts': loadTs('src/lib/lead-display.ts', {}) }),
  });
  const { LeadCard } = loadTs('src/components/cards/LeadCard.tsx', {
    '@/components/cards/PublicationSpeechButton': { PublicationSpeechButton: () => null },
    '@/components/cards/LeadPhotos': { LeadPhotos },
    '@/components/cards/LeadEngagement': { LeadEngagement },
    '@/components/ui/LeadText': { LeadText, LeadIcon },
    '@/lib/lead-map-link': loadTs('src/lib/lead-map-link.ts', {}),
    '@/lib/lead-location': leadLocation,
  });

  const targetedHtml = renderToStaticMarkup(React.createElement(LeadCard, {
    lead: {
      id: 'lead-targeted',
      title: 'Грузчик на склад',
      rawText: 'Москва, оплата 4500',
      allowContactless: false,
      createdAt: '2026-12-14T14:44:00.000Z',
      publishedAt: '2026-12-14T14:01:00.000Z',
      sourceEngagement: { show: true, body: '', views: '205', time: '17:01', comments: '4', reactions: [{ emoji: '👍', count: '3' }] },
      category: { slug: 'loaders', name: 'Перевозки и грузчики' },
    },
  }));
  assert.match(targetedHtml, />17:44, 14\.12</);
  assert.match(targetedHtml, />205</);
  assert.match(targetedHtml, />3</);
  assert.doesNotMatch(targetedHtml, /Комментарии/);
  assert.doesNotMatch(targetedHtml, /в чате 17:01/);
  assert.doesNotMatch(targetedHtml, />17:01</);

  const allModeHtml = renderToStaticMarkup(React.createElement(LeadCard, {
    lead: {
      id: 'lead-all',
      title: 'Грузчик на склад',
      rawText: 'Москва, оплата 4500',
      allowContactless: true,
      createdAt: '2026-12-14T14:44:00.000Z',
      publishedAt: '2026-12-14T14:01:00.000Z',
      sourceEngagement: { show: true, body: '', views: '205', time: '17:01', comments: '4', reactions: [{ emoji: '👍', count: '3' }] },
      category: { slug: 'other', name: 'Другое' },
    },
  }));
  assert.match(allModeHtml, />17:44, 14\.12</);
  assert.match(allModeHtml, /Комментарии: 4/);
  assert.match(allModeHtml, /в чате 17:01/);
  assert.match(allModeHtml, />205</);
});

test('cleanLeadText удаляет кнопку Разместить вакансию вместе со счётчиками и сохраняет обычный текст', () => {
  const { cleanLeadText } = loadTs('src/lib/lead-display.ts', {});
  const cleaned = cleanLeadText('Грузчик на склад\nРабота в MAX\n205\n17:01\nРазместить вакансию');
  assert.equal(cleaned, 'Грузчик на склад\nРабота в MAX');
  const ordinary = cleanLeadText('Помогаем разместить вакансию в 5 регионах');
  assert.equal(ordinary, 'Помогаем разместить вакансию в 5 регионах');
});
