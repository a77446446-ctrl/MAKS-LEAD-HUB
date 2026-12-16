import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTs } from './helpers/load-ts.mjs';

class FakeNextResponse extends Response {
  static json(body, init) {
    return Response.json(body, init);
  }
}

const seo = loadTs('src/lib/seo.ts', {});
const indexnow = loadTs('src/lib/indexnow.ts', { '@/lib/seo': seo });

test('robots.txt разрешает публичные разделы, закрывает служебные и указывает sitemap.xml', () => {
  const prev = process.env.NEXT_PUBLIC_APP_URL;
  process.env.NEXT_PUBLIC_APP_URL = 'https://podelam24.ru';
  try {
    const robotsMod = loadTs('src/app/robots.ts', { '@/lib/seo': seo });
    const result = robotsMod.default();
    const rules = Array.isArray(result.rules) ? result.rules[0] : result.rules;
    assert.equal(result.sitemap, 'https://podelam24.ru/sitemap.xml');
    assert.ok(Array.isArray(rules.allow) && rules.allow.includes('/login') && rules.allow.includes('/support'));
    assert.ok(Array.isArray(rules.disallow) && rules.disallow.includes('/admin/') && rules.disallow.includes('/api/'));
    assert.ok(rules.disallow.includes('/*?*q=') && rules.disallow.includes('/*?*page='));
  } finally {
    if (prev === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = prev;
  }
});

test('sitemap.xml включает публичные страницы и только активные категории', async () => {
  const prev = process.env.NEXT_PUBLIC_APP_URL;
  process.env.NEXT_PUBLIC_APP_URL = 'https://podelam24.ru';
  try {
    const sitemapMod = loadTs('src/app/sitemap.ts', {
      '@/lib/seo': seo,
      '@/lib/prisma': {
        prisma: {
          category: {
            findMany: async ({ where }) => {
              assert.deepEqual(where, { active: true });
              return [{ slug: 'gruzchiki' }, { slug: 'master-na-chas' }];
            },
          },
        },
      },
    });
    const entries = await sitemapMod.default();
    const urls = entries.map((item) => item.url);
    assert.ok(urls.includes('https://podelam24.ru/login'));
    assert.ok(urls.includes('https://podelam24.ru/support'));
    assert.ok(urls.includes('https://podelam24.ru/legal/offer'));
    assert.ok(urls.includes('https://podelam24.ru/login?category=gruzchiki'));
    assert.ok(urls.includes('https://podelam24.ru/login?category=master-na-chas'));
  } finally {
    if (prev === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = prev;
  }
});

test('canonical сохраняет чистую категорию и сбрасывает параметры поиска и фильтров', () => {
  assert.equal(
    seo.buildCanonicalUrl('https://podelam24.ru', '/login', { category: 'remont' }),
    'https://podelam24.ru/login?category=remont',
  );
  assert.equal(
    seo.buildCanonicalUrl('https://podelam24.ru', '/login', { category: 'remont', q: 'электрик', page: '2' }),
    'https://podelam24.ru/login',
  );
  assert.equal(
    seo.buildCanonicalUrl('https://podelam24.ru', '/support', { sort: 'new' }),
    'https://podelam24.ru/support',
  );
});

test('7-пунктовый SEO-аудит и подстановка кастомных seo_title и seo_description', () => {
  const emptyAudit = seo.evaluateSeoAudit({
    seo: seo.DEFAULT_SEO_SETTINGS,
    fallbackTitle: 'Коротко',
    fallbackDescription: 'Очень коротко',
    bodyText: 'Мало текста',
    hasCoverImage: false,
    activeCategoriesCount: 0,
    siteUrl: 'http://localhost:3000',
  });
  assert.equal(emptyAudit.total, 7);
  assert.equal(emptyAudit.score, 0);

  const fullSeo = seo.parseSeoSettings({
    seoTitle: 'ПО ДЕЛАМ — свежие заказы для мастеров и подработка в вашем городе',
    seoDescription: 'Агрегатор свежих заказов и подработок из чатов MAX: грузчики, ремонт, стройка, мастер на час и другие категории без посредников.',
    keywords: 'заказы, мастера, грузчики, подработка',
    indexnowKey: 'podelam-2026-key',
    yandexVerification: 'custom-yandex-code',
    googleVerification: 'google-code-123',
    yandexMetrikaId: '12345678',
    ga4Id: 'G-ABC123456',
    faqItems: [
      { question: 'Как работает сервис?', answer: 'Собираем свежие заявки.' },
      { question: 'Как открыть контакт?', answer: 'Нажмите на кнопку в карточке.' },
      { question: 'Какие города доступны?', answer: 'Все основные города РФ.' },
    ],
  }, true);

  const fullAudit = seo.evaluateSeoAudit({
    seo: fullSeo,
    fallbackTitle: 'ПО ДЕЛАМ',
    fallbackDescription: 'Описание',
    bodyText: 'Подробное описание сервиса поиска заказов и подработок по всем городам России с удобными категориями, мгновенными уведомлениями, безопасным доступом к контактам и фильтрацией спама для исполнителей.',
    hasCoverImage: true,
    activeCategoriesCount: 5,
    siteUrl: 'https://podelam24.ru',
  });
  assert.equal(fullAudit.total, 7);
  assert.equal(fullAudit.score, 7);
});

test('корневой файл IndexNow отдаёт 200 для верного ключа и 404 для неверного или пустого', async () => {
  let savedKey = 'podelam-valid-key-2026';
  const routeMod = loadTs('src/app/[indexnowFile]/route.ts', {
    'next/server': { NextResponse: FakeNextResponse },
    '@/lib/seo': seo,
    '@/lib/seo-server': {
      getSeoSettings: async () => ({ ...seo.DEFAULT_SEO_SETTINGS, indexnowKey: savedKey }),
    },
  });

  const okGet = await routeMod.GET(new Request('https://podelam24.ru/podelam-valid-key-2026.txt'), {
    params: Promise.resolve({ indexnowFile: 'podelam-valid-key-2026.txt' }),
  });
  assert.equal(okGet.status, 200);
  assert.equal(await okGet.text(), 'podelam-valid-key-2026');
  assert.match(okGet.headers.get('content-type') || '', /text\/plain/i);
  assert.match(okGet.headers.get('cache-control') || '', /no-store/i);

  const okHead = await routeMod.HEAD(new Request('https://podelam24.ru/podelam-valid-key-2026.txt', { method: 'HEAD' }), {
    params: Promise.resolve({ indexnowFile: 'podelam-valid-key-2026.txt' }),
  });
  assert.equal(okHead.status, 200);
  assert.equal(await okHead.text(), '');

  const wrongKey = await routeMod.GET(new Request('https://podelam24.ru/other-valid-key-9999.txt'), {
    params: Promise.resolve({ indexnowFile: 'other-valid-key-9999.txt' }),
  });
  assert.equal(wrongKey.status, 404);

  savedKey = '';
  const emptyKey = await routeMod.GET(new Request('https://podelam24.ru/podelam-valid-key-2026.txt'), {
    params: Promise.resolve({ indexnowFile: 'podelam-valid-key-2026.txt' }),
  });
  assert.equal(emptyKey.status, 404);
});

test('IndexNow формирует корректный JSON-запрос и блокирует локальные хосты', async () => {
  const skipped = await indexnow.submitIndexNow({
    baseUrl: 'http://localhost:3000',
    key: 'podelam-valid-key-2026',
    urls: ['http://localhost:3000/login'],
    fetchImpl: async () => {
      throw new Error('Не должно быть сетевых вызовов для localhost');
    },
  });
  assert.equal(skipped.submitted, false);
  assert.match(skipped.skippedReason || '', /локального/i);

  const calls = [];
  const sent = await indexnow.submitIndexNow({
    baseUrl: 'https://podelam24.ru',
    key: 'podelam-valid-key-2026',
    urls: ['https://podelam24.ru/login', 'https://podelam24.ru/support', 'https://podelam24.ru/login'],
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body || '{}')) });
      return new Response('', { status: 200 });
    },
  });
  assert.equal(sent.submitted, true);
  assert.equal(sent.urlCount, 2);
  assert.equal(calls.length, 2);
  assert.deepEqual(
    calls.map((item) => item.url).sort(),
    ['https://api.indexnow.org/indexnow', 'https://yandex.com/indexnow'],
  );
  assert.deepEqual(calls[0].body, {
    host: 'podelam24.ru',
    key: 'podelam-valid-key-2026',
    keyLocation: 'https://podelam24.ru/podelam-valid-key-2026.txt',
    urlList: ['https://podelam24.ru/login', 'https://podelam24.ru/support'],
  });
});

test('админ-API SEO предупреждает при отправке IndexNow без ключа и успешно отправляет с ключом', async () => {
  const prev = process.env.NEXT_PUBLIC_APP_URL;
  process.env.NEXT_PUBLIC_APP_URL = 'https://podelam24.ru';
  let currentSeo = { ...seo.DEFAULT_SEO_SETTINGS };
  let submittedWithKey = '';

  try {
    const apiMod = loadTs('src/app/api/admin/seo/route.ts', {
      'next/server': { NextResponse: FakeNextResponse },
      '@/lib/auth/admin-guard': { adminGuard: async () => null },
      '@/lib/bounded-json': { readBoundedJson: async (req) => req.json() },
      '@/lib/same-app-origin': { isSameAppOrigin: () => true },
      '@/lib/prisma': { prisma: { category: { count: async () => 3 } } },
      '@/lib/branding-server': {
        getBranding: async () => ({
          name: 'ПО ДЕЛАМ',
          tagline: 'Агрегатор заказов',
          description: 'Описание сервиса',
          welcomeText: 'Добро пожаловать',
          supportEmail: 'support@podelam24.ru',
          accent: '#DFFF00',
          logoUrl: '',
          heroImageUrl: '',
        }),
      },
      '@/lib/seo': seo,
      '@/lib/seo-server': {
        getSeoSettings: async () => currentSeo,
        saveSeoSettings: async (input) => {
          currentSeo = seo.parseSeoSettings(input, true);
          return currentSeo;
        },
        collectPublicSeoUrls: async () => ['https://podelam24.ru/login', 'https://podelam24.ru/support'],
        notifyIndexNowInBackground: () => {},
      },
      '@/lib/indexnow': {
        submitIndexNow: async ({ key, urls }) => {
          submittedWithKey = key;
          return {
            submitted: true,
            urlCount: urls.length,
            results: [{ endpoint: 'Яндекс IndexNow', ok: true, status: 200 }],
          };
        },
      },
    });

    const warnRes = await apiMod.POST(
      new Request('https://podelam24.ru/api/admin/seo', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'indexnow' }),
      }),
    );
    assert.equal(warnRes.status, 400);
    const warnBody = await warnRes.json();
    assert.equal(warnBody.missingKey, true);

    const saveRes = await apiMod.POST(
      new Request('https://podelam24.ru/api/admin/seo', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'save',
          seo: {
            seoTitle: 'ПО ДЕЛАМ — заказы и работа рядом с вами каждый день',
            seoDescription: 'Свежие заказы и вакансии из чатов MAX без посредников: грузчики, ремонт, стройка, мастер на час и другие направления по всей России.',
            indexnowKey: 'podelam-seo-2026',
          },
        }),
      }),
    );
    assert.equal(saveRes.status, 200);

    const sendRes = await apiMod.POST(
      new Request('https://podelam24.ru/api/admin/seo', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'indexnow' }),
      }),
    );
    assert.equal(sendRes.status, 200);
    const sendBody = await sendRes.json();
    assert.equal(sendBody.submitted, true);
    assert.equal(submittedWithKey, 'podelam-seo-2026');
  } finally {
    if (prev === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = prev;
  }
});

test('все публичные страницы и категории получают уникальные Title (45–70) и Description (120–160)', () => {
  const pages = [
    {
      key: 'login',
      title: seo.buildDefaultSeoTitle('По Делам', 'Ваш агрегатор заказов'),
      description: seo.buildDefaultSeoDescription('По Делам', 'Получайте свежие заявки на ремонт, строительство и бытовые услуги.'),
    },
    { key: 'support', ...seo.buildPublicPageSeoMeta('support', 'По Делам') },
    { key: 'offer', ...seo.buildPublicPageSeoMeta('offer', 'По Делам') },
    { key: 'privacy', ...seo.buildPublicPageSeoMeta('privacy', 'По Делам') },
    { key: 'consent', ...seo.buildPublicPageSeoMeta('consent', 'По Делам') },
    { key: 'cat-global_pro', ...seo.buildCategorySeoMeta({ brandName: 'По Делам', categorySlug: 'global_pro' }) },
    { key: 'cat-other', ...seo.buildCategorySeoMeta({ brandName: 'По Делам', categoryName: 'Другое', categorySlug: 'other' }) },
  ];

  const titles = new Set();
  const descriptions = new Set();

  for (const page of pages) {
    assert.ok(
      page.title.length >= 45 && page.title.length <= 70,
      `Title для ${page.key} вне диапазона 45–70 (${page.title.length}): ${page.title}`,
    );
    assert.ok(
      page.description.length >= 120 && page.description.length <= 160,
      `Description для ${page.key} вне диапазона 120–160 (${page.description.length}): ${page.description}`,
    );
    assert.ok(!titles.has(page.title), `Дубликат Title для ${page.key}: ${page.title}`);
    assert.ok(!descriptions.has(page.description), `Дубликат Description для ${page.key}: ${page.description}`);
    titles.add(page.title);
    descriptions.add(page.description);
  }
});

test('resolveYandexMetrikaId выбирает валидный номер из настроек или переменной окружения', () => {
  assert.equal(seo.resolveYandexMetrikaId('98765432', '11111111'), '98765432');
  assert.equal(seo.resolveYandexMetrikaId('', '12345678'), '12345678');
  assert.equal(seo.resolveYandexMetrikaId('bad-id', 'also-bad'), '');
});
