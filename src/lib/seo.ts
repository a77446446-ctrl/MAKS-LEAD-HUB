export const SEO_SETTINGS_KEY = 'site_seo_settings';
export const DEFAULT_SITE_URL = 'https://podelam24.ru';
export const BASE_YANDEX_VERIFICATIONS = ['46cd23352c691aac', 'b1d0ee1f0c0830e4'] as const;

export const INDEXNOW_KEY_PATTERN = /^[A-Za-z0-9-]{8,64}$/;
export const INDEXNOW_FILE_PATTERN = /^([A-Za-z0-9-]{8,64})\.txt$/;
export const YANDEX_METRIKA_PATTERN = /^\d{4,12}$/;
export const GA4_ID_PATTERN = /^G-[A-Z0-9]{4,20}$/;
export const VERIFICATION_CODE_PATTERN = /^[A-Za-z0-9._-]{4,128}$/;

export interface SeoFaqItem {
  question: string;
  answer: string;
}

export interface SeoSettings {
  seoTitle: string;
  seoDescription: string;
  keywords: string;
  indexnowKey: string;
  yandexVerification: string;
  googleVerification: string;
  yandexMetrikaId: string;
  ga4Id: string;
  faqItems: SeoFaqItem[];
}

export const DEFAULT_SEO_SETTINGS: SeoSettings = {
  seoTitle: '',
  seoDescription: '',
  keywords: '',
  indexnowKey: '',
  yandexVerification: '',
  googleVerification: '',
  yandexMetrikaId: '',
  ga4Id: '',
  faqItems: [],
};

export interface SeoAuditItem {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
}

export interface SeoAuditResult {
  score: number;
  total: number;
  items: SeoAuditItem[];
}

function cleanLine(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

export function normalizeSiteUrl(raw?: string | null): string {
  const candidate = (raw || process.env.NEXT_PUBLIC_APP_URL || DEFAULT_SITE_URL).trim();
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return DEFAULT_SITE_URL;
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return DEFAULT_SITE_URL;
  }
}

export function isLocalOrTestHost(host: string): boolean {
  const normalized = host.trim().toLowerCase().replace(/^\[|\]$/g, '').split(':')[0];
  if (!normalized) return true;
  if (
    normalized === 'localhost'
    || normalized === '127.0.0.1'
    || normalized === '0.0.0.0'
    || normalized === 'testserver'
    || normalized === '::1'
    || normalized === 'example.com'
    || normalized === 'example.ru'
  ) {
    return true;
  }
  return normalized.endsWith('.local') || normalized.endsWith('.localhost') || normalized.endsWith('.test');
}

export function buildCanonicalUrl(
  baseUrl: string,
  pathname: string,
  searchParams?: URLSearchParams | Record<string, string | string[] | undefined>,
): string {
  const origin = normalizeSiteUrl(baseUrl);
  const cleanPath = pathname.startsWith('/') ? pathname : `/${pathname}`;
  const url = new URL(cleanPath, origin);

  if (!searchParams) return url.toString();

  const entries = searchParams instanceof URLSearchParams
    ? Array.from(searchParams.entries())
    : Object.entries(searchParams).flatMap(([key, val]) => {
      if (typeof val === 'string') return [[key, val] as const];
      if (Array.isArray(val) && typeof val[0] === 'string') return [[key, val[0]] as const];
      return [];
    });

  const params = new Map<string, string>();
  for (const [key, val] of entries) {
    const trimmed = val.trim();
    if (trimmed) params.set(key, trimmed);
  }

  const category = params.get('category');
  const hasSecondaryFilters = ['q', 'search', 'page', 'sort', 'filter', 'city', 'next', 'error', 'lead'].some((key) => params.has(key));
  if (category && /^[a-z0-9_-]{1,64}$/i.test(category) && !hasSecondaryFilters) {
    url.searchParams.set('category', category);
  }

  return url.toString();
}

export function parseSeoSettings(input: unknown, strict = false): SeoSettings {
  const raw = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const seoTitle = cleanLine(raw.seoTitle, 120);
  const seoDescription = cleanLine(raw.seoDescription, 260);
  const keywords = cleanLine(raw.keywords, 400);
  const indexnowKey = cleanLine(raw.indexnowKey, 64);
  const yandexVerification = cleanLine(raw.yandexVerification, 128);
  const googleVerification = cleanLine(raw.googleVerification, 128);
  const yandexMetrikaId = cleanLine(raw.yandexMetrikaId, 16);
  const ga4Id = cleanLine(raw.ga4Id, 32).toUpperCase();

  if (strict) {
    if (indexnowKey && !INDEXNOW_KEY_PATTERN.test(indexnowKey)) {
      throw new Error('Ключ IndexNow должен содержать от 8 до 64 латинских букв, цифр или дефисов.');
    }
    if (yandexVerification && !VERIFICATION_CODE_PATTERN.test(yandexVerification)) {
      throw new Error('Код подтверждения Яндекс Вебмастера содержит недопустимые символы.');
    }
    if (googleVerification && !VERIFICATION_CODE_PATTERN.test(googleVerification)) {
      throw new Error('Код подтверждения Google Search Console содержит недопустимые символы.');
    }
    if (yandexMetrikaId && !YANDEX_METRIKA_PATTERN.test(yandexMetrikaId)) {
      throw new Error('Номер счётчика Яндекс Метрики должен состоять только из цифр (4–12 знаков).');
    }
    if (ga4Id && !GA4_ID_PATTERN.test(ga4Id)) {
      throw new Error('Идентификатор Google Analytics 4 должен быть в формате G-XXXXXXXXXX.');
    }
  }

  const rawFaq = Array.isArray(raw.faqItems) ? raw.faqItems : [];
  const faqItems: SeoFaqItem[] = [];
  for (const item of rawFaq.slice(0, 12)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const question = cleanLine(rec.question, 180);
    const answer = cleanLine(rec.answer, 600);
    if (question && answer) faqItems.push({ question, answer });
  }

  return {
    seoTitle,
    seoDescription,
    keywords,
    indexnowKey: INDEXNOW_KEY_PATTERN.test(indexnowKey) ? indexnowKey : '',
    yandexVerification: VERIFICATION_CODE_PATTERN.test(yandexVerification) ? yandexVerification : '',
    googleVerification: VERIFICATION_CODE_PATTERN.test(googleVerification) ? googleVerification : '',
    yandexMetrikaId: YANDEX_METRIKA_PATTERN.test(yandexMetrikaId) ? yandexMetrikaId : '',
    ga4Id: GA4_ID_PATTERN.test(ga4Id) ? ga4Id : '',
    faqItems,
  };
}

export function evaluateSeoAudit(params: {
  seo: SeoSettings;
  fallbackTitle: string;
  fallbackDescription: string;
  bodyText: string;
  hasCoverImage: boolean;
  activeCategoriesCount: number;
  siteUrl: string;
}): SeoAuditResult {
  const effectiveTitle = (params.seo.seoTitle || params.fallbackTitle || '').trim();
  const effectiveDescription = (params.seo.seoDescription || params.fallbackDescription || '').trim();
  const bodyLength = params.bodyText.trim().length;
  const hasKeywords = params.seo.keywords.trim().length >= 5 || params.activeCategoriesCount > 0;
  const faqCount = params.seo.faqItems.filter((item) => item.question.trim() && item.answer.trim()).length;

  let isPublicHttps = false;
  try {
    const parsed = new URL(params.siteUrl);
    isPublicHttps = parsed.protocol === 'https:' && !isLocalOrTestHost(parsed.host);
  } catch {
    isPublicHttps = false;
  }

  const titleOk = effectiveTitle.length >= 20 && effectiveTitle.length <= 85;
  const titleOptimal = effectiveTitle.length >= 45 && effectiveTitle.length <= 75;
  const descOk = effectiveDescription.length >= 80 && effectiveDescription.length <= 180;
  const descOptimal = effectiveDescription.length >= 120 && effectiveDescription.length <= 160;

  const items: SeoAuditItem[] = [
    {
      id: 'title',
      label: 'Поисковый заголовок (Title)',
      ok: titleOk,
      detail: titleOptimal
        ? `Оптимальная длина (${effectiveTitle.length} симв.)`
        : titleOk
          ? `Допустимая длина (${effectiveTitle.length} симв., оптимум 45–75)`
          : `Сейчас ${effectiveTitle.length} симв. (рекомендуется 45–75)`,
    },
    {
      id: 'description',
      label: 'Поисковое описание (Description)',
      ok: descOk,
      detail: descOptimal
        ? `Оптимальная длина (${effectiveDescription.length} симв.)`
        : descOk
          ? `Допустимая длина (${effectiveDescription.length} симв., оптимум 120–160)`
          : `Сейчас ${effectiveDescription.length} симв. (рекомендуется 120–160)`,
    },
    {
      id: 'body',
      label: 'Объём основного текста описания',
      ok: bodyLength >= 180,
      detail: bodyLength >= 180
        ? `Достаточно текста (${bodyLength} симв.)`
        : `Сейчас ${bodyLength} симв. (рекомендуется от 180 симв.)`,
    },
    {
      id: 'keywords',
      label: 'Ключевые направления и категории',
      ok: hasKeywords,
      detail: hasKeywords
        ? `Заполнено (активных категорий: ${params.activeCategoriesCount})`
        : 'Укажите ключевые фразы или включите активные категории',
    },
    {
      id: 'image',
      label: 'Изображение для соцсетей и сниппета',
      ok: params.hasCoverImage,
      detail: params.hasCoverImage ? 'Обложка настроена' : 'Загрузите обложку в разделе Бренда',
    },
    {
      id: 'faq',
      label: 'Блок вопросов и ответов (FAQ)',
      ok: faqCount >= 3,
      detail: faqCount >= 3
        ? `Добавлено вопросов: ${faqCount}`
        : `Сейчас ${faqCount} из 3 рекомендуемых вопросов`,
    },
    {
      id: 'sitemap',
      label: 'Доступность для карты сайта',
      ok: isPublicHttps,
      detail: isPublicHttps
        ? `Публичный HTTPS-домен активен (${params.siteUrl})`
        : 'Задайте внешний HTTPS-адрес сайта в переменных окружения',
    },
  ];

  return {
    score: items.filter((item) => item.ok).length,
    total: items.length,
    items,
  };
}

export function safeJsonLd(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

export function resolveYandexMetrikaId(seoMetrikaId?: string | null, envMetrikaId?: string | null): string {
  const fromSeo = cleanLine(seoMetrikaId, 16);
  if (YANDEX_METRIKA_PATTERN.test(fromSeo)) return fromSeo;
  const fromEnv = cleanLine(envMetrikaId ?? process.env.NEXT_PUBLIC_YANDEX_METRIKA_ID, 16);
  if (YANDEX_METRIKA_PATTERN.test(fromEnv)) return fromEnv;
  return '';
}

function clampByWords(text: string, maxLen: number): string {
  const cleaned = cleanLine(text, maxLen + 40);
  if (cleaned.length <= maxLen) return cleaned;
  const sliced = cleaned.slice(0, maxLen).replace(/[\s,;:\-—]+[^\s]*$/, '').trim();
  return (sliced || cleaned.slice(0, maxLen).trim()).replace(/[\s,;:\-—]+$/, '');
}

function formatCategorySlugFallback(slug: string): string {
  const normalized = slug.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!normalized) return 'Услуги';
  return normalized.charAt(0).toUpperCase() + normalized.slice(1);
}

export function buildDefaultSeoTitle(brandName?: string | null, tagline?: string | null): string {
  const name = cleanLine(brandName, 36) || 'По Делам';
  const tag = cleanLine(tagline, 48) || 'Ваш агрегатор заказов';
  const base = `${name} — ${tag}`;
  if (base.length >= 45 && base.length <= 70) return base;
  if (base.length < 45) {
    const extended = `${base} для мастеров и специалистов`;
    if (extended.length <= 70) return extended;
    const shorter = `${base} для мастеров и заказчиков`;
    if (shorter.length <= 70) return shorter;
    return clampByWords(extended, 70);
  }
  return clampByWords(base, 70);
}

export function buildDefaultSeoDescription(brandName?: string | null, brandDescription?: string | null): string {
  const name = cleanLine(brandName, 36) || 'По Делам';
  const desc = cleanLine(brandDescription, 220);
  if (desc.length >= 120 && desc.length <= 160) return desc;
  const fallback = `${name} — агрегатор свежих заказов и подработок: ремонт, строительство, грузчики, мастер на час и другие услуги без посредников на podelam24.ru.`;
  if (!desc) return clampByWords(fallback, 160);
  if (desc.length > 160) {
    const trimmed = clampByWords(desc, 159);
    return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
  }
  const sentence = /[.!?]$/.test(desc) ? desc : `${desc}.`;
  const combined = `${sentence} Агрегатор ${name}: свежие заявки, контакты заказчиков и уведомления без посредников.`;
  if (combined.length >= 120 && combined.length <= 160) return combined;
  if (combined.length > 160) {
    const trimmed = clampByWords(combined, 159);
    return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
  }
  return clampByWords(fallback, 160);
}

export function buildCategorySeoMeta(params: {
  brandName?: string | null;
  categoryName?: string | null;
  categorySlug: string;
}): { title: string; description: string } {
  const name = cleanLine(params.brandName, 28) || 'По Делам';
  const label = cleanLine(params.categoryName, 40) || formatCategorySlugFallback(params.categorySlug);

  const titleCandidates = [
    `${label}: свежие заказы для мастеров и специалистов — ${name}`,
    `${label}: свежие заказы для мастеров — ${name}`,
    `${label}: актуальные заказы и заявки — ${name}`,
    `${label} — заказы и заявки на ${name}`,
  ];
  const title = titleCandidates.find((candidate) => candidate.length >= 45 && candidate.length <= 70)
    || clampByWords(titleCandidates[1], 70);

  const descCandidates = [
    `Актуальные заказы и заявки в категории «${label}» на ${name}: быстрый доступ к контактам заказчиков, удобный фильтр и уведомления без посредников.`,
    `Актуальные заказы в категории «${label}» на ${name}: быстрый доступ к контактам заказчиков, удобный фильтр и мгновенные уведомления.`,
    `Заказы в категории «${label}» на ${name}: свежие заявки, контакты заказчиков и уведомления для исполнителей.`,
  ];
  let description = descCandidates.find((candidate) => candidate.length >= 120 && candidate.length <= 160)
    || clampByWords(descCandidates[0], 159);
  if (!/[.!?]$/.test(description)) description = `${description}.`;

  return { title, description };
}

export type PublicStaticPageKey = 'support' | 'offer' | 'privacy' | 'consent';

export function buildPublicPageSeoMeta(
  page: PublicStaticPageKey,
  brandName?: string | null,
): { title: string; description: string } {
  const name = cleanLine(brandName, 28) || 'По Делам';
  const templates: Record<PublicStaticPageKey, { title: string; description: string }> = {
    support: {
      title: `Поддержка пользователей и помощь по сервису — ${name}`,
      description: `Служба поддержки ${name}: помощь по работе сервиса заказов, подпискам, оплате, возвратам и удалению контактов. Быстрая связь со специалистами.`,
    },
    offer: {
      title: `Публичная оферта на оказание услуг сервиса — ${name}`,
      description: `Публичная оферта сервиса ${name}: условия договора оказания информационных услуг, порядок доступа к заявкам, оплаты, возвратов и реквизиты.`,
    },
    privacy: {
      title: `Политика конфиденциальности и обработки данных — ${name}`,
      description: `Политика конфиденциальности сервиса ${name}: состав и цели обработки персональных данных, меры защиты информации, хранение и права пользователей.`,
    },
    consent: {
      title: `Согласие на обработку персональных данных — ${name}`,
      description: `Согласие на обработку персональных данных пользователей сервиса ${name}: перечень сведений, разрешённые действия, цели, сроки и порядок отзыва.`,
    },
  };

  const raw = templates[page];
  const title = raw.title.length <= 70 ? raw.title : clampByWords(raw.title, 70);
  let description = raw.description.length <= 160 ? raw.description : clampByWords(raw.description, 159);
  if (!/[.!?]$/.test(description)) description = `${description}.`;
  return { title, description };
}
