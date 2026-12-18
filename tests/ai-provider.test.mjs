import assert from 'node:assert/strict';
import test from 'node:test';
import * as aiSettings from '../src/lib/ai-analysis-settings.ts';
import * as secretMask from '../src/lib/security/secret-mask.ts';
import * as leadCategory from '../src/lib/lead-category.ts';
import * as leadTitle from '../src/lib/lead-title.ts';
import * as leadContent from '../src/lib/lead-content.ts';
import * as leadModeration from '../src/lib/lead-moderation.ts';
import * as redactContact from '../src/lib/redact-contact.ts';
import { loadTs } from './helpers/load-ts.mjs';

test('выбранный ИИ получает заявку и возвращает одну из рабочих рубрик', async context => {
  const savedSecret = process.env.AUTH_SESSION_SECRET;
  process.env.AUTH_SESSION_SECRET = 'test-secret-for-position-api-local-only';
  context.after(() => {
    if (savedSecret === undefined) delete process.env.AUTH_SESSION_SECRET;
    else process.env.AUTH_SESSION_SECRET = savedSecret;
  });
  const positionApi = loadTs('src/lib/position-api.ts', {
    'server-only': {},
    '@/lib/ai-chat-completion': loadTs('src/lib/ai-chat-completion.ts', {}),
  });
  const aiChatCompletion = loadTs('src/lib/ai-chat-completion.ts', {});
  const leadLocation = loadTs('src/lib/lead-location.ts', {});
  const settings = new Map([
    ['maks_ai_enabled', 'true'],
    ['maks_ai_api_key', 'sk-deepseek-test'],
    [secretMask.POSITION_API_SETTING_KEY, positionApi.encryptPositionApiConfig({
      apiKey: 'sk-position-test', model: 'position-test-model',
    })],
  ]);
  const { aiService } = loadTs('src/services/ai.ts', {
    '@/lib/ai-analysis-settings': aiSettings,
    '@/lib/ai-chat-completion': aiChatCompletion,
    '@/lib/position-api': positionApi,
    '@/lib/security/secret-mask': secretMask,
    '@/lib/lead-category': leadCategory,
    '@/lib/lead-title': leadTitle,
    '@/lib/lead-content': leadContent,
    '@/lib/lead-location': leadLocation,
    '@/lib/lead-moderation': leadModeration,
    '@/lib/redact-contact': redactContact,
    '@/lib/prisma': {
      prisma: {
        setting: { findUnique: async ({ where }) => ({ value: settings.get(where.key) }) },
        category: { findMany: async () => [{ slug: 'building', name: 'Строительство', active: true, plusKeywords: 'каменщик' }] },
      },
    },
  });
  const requests = [];
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, token: options.headers.Authorization, body: JSON.parse(options.body) });
    const result = { title: 'Требуется каменщик', category: 'building', city: 'Москва', score: 90 };
    return Response.json({ choices: [{ message: { content: JSON.stringify(result) } }] });
  });
  const lead = 'В Москве требуется каменщик на строительный объект. Оплата за смену 5000 рублей.';
  for (const [provider, url, key, model] of [
    ['deepseek', aiSettings.DEEPSEEK_COMPLETIONS_URL, 'sk-deepseek-test', aiSettings.DEEPSEEK_MODEL],
    ['position-api', positionApi.POSITION_API_BASE + '/chat/completions', 'sk-position-test', 'position-test-model'],
  ]) {
    settings.set(aiSettings.AI_PROVIDER_KEY, provider);
    const result = await aiService.processLead(lead);
    assert.equal(result.category, 'building');
    assert.equal(result.city, 'Москва');
    const request = requests.at(-1);
    assert.equal(request.url, url);
    assert.equal(request.token, 'Bearer ' + key);
    assert.equal(request.body.model, model);
    assert.match(request.body.messages[0].content, /building/);
  }
  settings.delete(secretMask.POSITION_API_SETTING_KEY);
  const fallback = await aiService.processLead(lead);
  assert.equal(fallback.category, 'building');
  assert.equal(requests.length, 2);
});

test('анализатор отсекает резюме локально и переходит на локальные правила с отчётом после сбоя провайдера', async (context) => {
  const aiChatCompletion = loadTs('src/lib/ai-chat-completion.ts', {});
  const leadLocation = loadTs('src/lib/lead-location.ts', {});
  const positionApi = loadTs('src/lib/position-api.ts', {
    'server-only': {},
    '@/lib/ai-chat-completion': aiChatCompletion,
  });
  const settings = new Map([
    ['maks_ai_enabled', 'true'],
    ['maks_ai_provider', 'deepseek'],
    ['maks_ai_api_key', 'sk-deepseek-test'],
    ['maks_spam_keywords', 'стоп-фраза'],
  ]);
  const { aiService } = loadTs('src/services/ai.ts', {
    '@/lib/ai-analysis-settings': aiSettings,
    '@/lib/ai-chat-completion': aiChatCompletion,
    '@/lib/position-api': positionApi,
    '@/lib/security/secret-mask': secretMask,
    '@/lib/lead-category': leadCategory,
    '@/lib/lead-title': leadTitle,
    '@/lib/lead-content': leadContent,
    '@/lib/lead-location': leadLocation,
    '@/lib/lead-moderation': leadModeration,
    '@/lib/redact-contact': redactContact,
    '@/lib/prisma': {
      prisma: {
        setting: { findUnique: async ({ where }) => ({ value: settings.get(where.key) }) },
        category: {
          findMany: async () => [
            { slug: 'building', name: 'Строительство', active: true, plusKeywords: 'каменщик', minusKeywords: 'обучение' },
          ],
        },
      },
    },
  });

  let callCount = 0;
  let shouldFail = false;
  context.mock.method(globalThis, 'fetch', async () => {
    callCount += 1;
    if (shouldFail) return new Response(null, { status: 503 });
    return Response.json({
      choices: [{ message: { content: JSON.stringify({ category: 'building', isRelevant: true, isSpam: false, score: 92, city: 'Казань' }) } }],
      usage: { total_tokens: 150 },
    });
  });

  const analyzer = await aiService.prepare();
  assert.match(analyzer.status, /DeepSeek/);

  // Резюме отсеивается локально без расхода ИИ.
  const resume = await analyzer.processLead('Ищу работу каменщиком, телефон +79991234567', 'targeted');
  assert.equal(resume.isSpam, true);
  assert.match(resume.spamReason, /Соискатель/);
  assert.equal(callCount, 0);

  // Вакансия с упоминанием Казани получает вердикт модели и токены в сводке.
  const ok = await analyzer.processLead('В Казани требуется каменщик на объект +79991234567', 'targeted');
  assert.equal(ok.category, 'building');
  assert.equal(ok.city, 'Казань');
  assert.equal(callCount, 1);

  // При сбое провайдера последующие сообщения идут локально без повторных зависаний.
  shouldFail = true;
  const degraded1 = await analyzer.processLead('Требуется каменщик, смена 5000 +79991234567', 'targeted');
  const degraded2 = await analyzer.processLead('Требуется каменщик на завтра +79991234567', 'targeted');
  assert.equal(degraded1.category, 'building');
  assert.equal(degraded2.category, 'building');
  assert.equal(callCount, 2);
  assert.match(analyzer.summary(), /запросов 2, разобрано 1, токенов модели по ответам: 150.*локальные правила/);
});

test('явный вердикт ИИ other не перезаписывается случайным плюс-словом из подвала объявления', async (context) => {
  const aiChatCompletion = loadTs('src/lib/ai-chat-completion.ts', {});
  const leadLocation = loadTs('src/lib/lead-location.ts', {});
  const positionApi = loadTs('src/lib/position-api.ts', {
    'server-only': {},
    '@/lib/ai-chat-completion': aiChatCompletion,
  });
  const settings = new Map([
    ['maks_ai_enabled', 'true'],
    ['maks_ai_provider', 'deepseek'],
    ['maks_ai_api_key', 'sk-deepseek-test'],
  ]);
  const { aiService } = loadTs('src/services/ai.ts', {
    '@/lib/ai-analysis-settings': aiSettings,
    '@/lib/ai-chat-completion': aiChatCompletion,
    '@/lib/position-api': positionApi,
    '@/lib/security/secret-mask': secretMask,
    '@/lib/lead-category': leadCategory,
    '@/lib/lead-title': leadTitle,
    '@/lib/lead-content': leadContent,
    '@/lib/lead-location': leadLocation,
    '@/lib/lead-moderation': leadModeration,
    '@/lib/redact-contact': redactContact,
    '@/lib/prisma': {
      prisma: {
        setting: { findUnique: async ({ where }) => ({ value: settings.get(where.key) }) },
        category: {
          findMany: async () => [
            { slug: 'drivers', name: 'Водители', active: true, plusKeywords: 'водител, авто', minusKeywords: '' },
          ],
        },
      },
    },
  });

  context.mock.method(globalThis, 'fetch', async () => Response.json({
    choices: [{
      message: {
        content: JSON.stringify({
          category: 'other',
          title: 'Комплектовщик на склад',
          isRelevant: true,
          isSpam: false,
          score: 88,
          city: 'Москва',
        }),
      },
    }],
  }));

  const text = 'Москва! Требуется комплектовщик на склад.\nУсловия: водитель корпоративного транспорта привозит от метро. Тел +79991234567';
  const targeted = await aiService.processLead(text, 'targeted');
  assert.equal(targeted.category, 'other');
  assert.equal(targeted.categoryMatched, false);
});
