import 'server-only';
import { prisma } from '@/lib/prisma';
import {
  DEFAULT_SEO_SETTINGS,
  SEO_SETTINGS_KEY,
  buildCanonicalUrl,
  normalizeSiteUrl,
  parseSeoSettings,
  type SeoSettings,
} from '@/lib/seo';
import { submitIndexNow } from '@/lib/indexnow';

export async function getSeoSettings(): Promise<SeoSettings> {
  try {
    const row = await prisma.setting.findUnique({ where: { key: SEO_SETTINGS_KEY } });
    if (!row?.value) return DEFAULT_SEO_SETTINGS;
    return parseSeoSettings(JSON.parse(row.value), false);
  } catch {
    return DEFAULT_SEO_SETTINGS;
  }
}

export async function saveSeoSettings(input: unknown): Promise<SeoSettings> {
  const parsed = parseSeoSettings(input, true);
  await prisma.setting.upsert({
    where: { key: SEO_SETTINGS_KEY },
    update: { value: JSON.stringify(parsed) },
    create: { key: SEO_SETTINGS_KEY, value: JSON.stringify(parsed) },
  });
  return parsed;
}

export async function collectPublicSeoUrls(baseUrl?: string): Promise<string[]> {
  const origin = normalizeSiteUrl(baseUrl);
  const urls = [
    buildCanonicalUrl(origin, '/login'),
    buildCanonicalUrl(origin, '/support'),
    buildCanonicalUrl(origin, '/legal/offer'),
    buildCanonicalUrl(origin, '/legal/privacy'),
    buildCanonicalUrl(origin, '/legal/consent'),
  ];

  try {
    const categories = await prisma.category.findMany({
      where: { active: true },
      select: { slug: true },
      orderBy: { name: 'asc' },
      take: 80,
    });
    for (const category of categories) {
      if (category.slug && /^[a-z0-9_-]{1,64}$/i.test(category.slug)) {
        urls.push(buildCanonicalUrl(origin, '/login', { category: category.slug }));
      }
    }
  } catch {
    // При недоступной БД отдаём базовый список публичных страниц.
  }

  return urls;
}

export function notifyIndexNowInBackground(urls: string[], key: string, baseUrl?: string): void {
  if (!key.trim() || urls.length === 0) return;
  void submitIndexNow({
    baseUrl: normalizeSiteUrl(baseUrl),
    key,
    urls,
    timeoutMs: 5500,
  }).catch(() => undefined);
}
