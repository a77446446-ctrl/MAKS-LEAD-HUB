import 'server-only';

import { prisma } from '@/lib/prisma';
import { isPublicationId } from '@/lib/publication-links';
import { hasActionableLeadContact } from '@/lib/redact-contact';
import { ALL_MASTER_SLOT_CATEGORIES, normalizeMasterSlotCategory, safeFeedLabel } from '@/lib/masterslot-feed-policy';

const MAX_CARDS = 20;
const WINDOW_MS = 24 * 60 * 60 * 1000;

function recentFeedWhere(now: Date) {
  return {
    category: { active: true },
    status: 'NEW' as const,
    deletedAt: null,
    duplicateOfId: null,
    moderationReason: null,
    createdAt: { gte: new Date(now.getTime() - WINDOW_MS), lte: now },
  };
}

export async function masterSlotFeedCities(now = new Date()): Promise<string[]> {
  const rows = await prisma.lead.groupBy({
    by: ['city'],
    where: recentFeedWhere(now),
    orderBy: { city: 'asc' },
  });
  const unique = new Map<string, string>();
  for (const row of rows) {
    const city = safeFeedLabel(row.city);
    const key = city?.toLocaleLowerCase('ru-RU');
    if (city && key && !unique.has(key)) unique.set(key, city);
  }
  return [...unique.values()].sort((left, right) => left.localeCompare(right, 'ru-RU'));
}

export async function masterSlotCards({ category, city, allCities = false }: {
  category: string;
  city: string;
  allCities?: boolean;
}) {
  const selectedCategory = normalizeMasterSlotCategory(category);
  const now = new Date();
  const leads = await prisma.lead.findMany({
    where: {
      ...recentFeedWhere(now),
      category: selectedCategory === ALL_MASTER_SLOT_CATEGORIES
        ? { active: true, slug: { not: 'global_pro' } }
        : { slug: selectedCategory, active: true },
      ...(!allCities ? { city: { equals: city, mode: 'insensitive' as const } } : {}),
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    take: MAX_CARDS * 3,
    select: {
      id: true,
      title: true,
      rawText: true,
      phone: true,
      city: true,
      allowContactless: true,
      createdAt: true,
      category: { select: { name: true, slug: true } },
    },
  });

  // Проверка видимости совпадает с условием входа в исходную карточку.
  return leads.filter((lead) =>
    isPublicationId(lead.id)
    && (lead.allowContactless || lead.category.slug === 'info'
      || hasActionableLeadContact([lead.title, lead.rawText, lead.phone].join('\n'))),
  ).slice(0, MAX_CARDS).map((lead) => ({
    id: lead.id,
    title: safeFeedLabel(lead.title) ?? 'Новое объявление',
    city: safeFeedLabel(lead.city) ?? 'Не указан',
    category: safeFeedLabel(lead.category.name) ?? 'Работа',
    createdAt: lead.createdAt.toISOString(),
  }));
}
