import type { MetadataRoute } from 'next';
import { prisma } from '@/lib/prisma';
import { buildCanonicalUrl, normalizeSiteUrl } from '@/lib/seo';

export const dynamic = 'force-dynamic';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const siteUrl = normalizeSiteUrl();
  const now = new Date();

  const entries: MetadataRoute.Sitemap = [
    {
      url: buildCanonicalUrl(siteUrl, '/login'),
      lastModified: now,
      changeFrequency: 'daily',
      priority: 1,
    },
    {
      url: buildCanonicalUrl(siteUrl, '/support'),
      lastModified: now,
      changeFrequency: 'monthly',
      priority: 0.6,
    },
    {
      url: buildCanonicalUrl(siteUrl, '/legal/offer'),
      lastModified: now,
      changeFrequency: 'monthly',
      priority: 0.4,
    },
    {
      url: buildCanonicalUrl(siteUrl, '/legal/privacy'),
      lastModified: now,
      changeFrequency: 'monthly',
      priority: 0.4,
    },
    {
      url: buildCanonicalUrl(siteUrl, '/legal/consent'),
      lastModified: now,
      changeFrequency: 'monthly',
      priority: 0.4,
    },
  ];

  try {
    const categories = await prisma.category.findMany({
      where: { active: true },
      select: { slug: true },
      orderBy: { name: 'asc' },
      take: 100,
    });
    for (const category of categories) {
      if (!category.slug || !/^[a-z0-9_-]{1,64}$/i.test(category.slug)) continue;
      entries.push({
        url: buildCanonicalUrl(siteUrl, '/login', { category: category.slug }),
        lastModified: now,
        changeFrequency: 'daily',
        priority: 0.8,
      });
    }
  } catch {
    // При недоступной БД отдаём базовые публичные страницы.
  }

  return entries;
}
