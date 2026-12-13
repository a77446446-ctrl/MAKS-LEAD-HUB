import 'server-only';

import { prisma } from '@/lib/prisma';
import { isPublicationId } from '@/lib/publication-links';
import { hasActionableLeadContact } from '@/lib/redact-contact';
import { safeFeedLabel } from '@/lib/masterslot-feed-policy';

const MAX_CARDS = 20;
const WINDOW_MS = 24 * 60 * 60 * 1000;

export async function masterSlotCards({ category, city }: { category: string; city: string }) {
  const now = new Date();
  const leads = await prisma.lead.findMany({
    where: {
      category: { slug: category, active: true },
      city: { equals: city, mode: 'insensitive' },
      status: 'NEW',
      deletedAt: null,
      duplicateOfId: null,
      moderationReason: null,
      createdAt: { gte: new Date(now.getTime() - WINDOW_MS), lte: now },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    take: MAX_CARDS * 3,
    select: {
      id: true,
      title: true,
      rawText: true,
      phone: true,
      allowContactless: true,
      createdAt: true,
      category: { select: { name: true } },
    },
  });

  // Проверка видимости совпадает с условием входа в исходную карточку.
  return leads.filter((lead) =>
    isPublicationId(lead.id)
    && (lead.allowContactless || category === 'info'
      || hasActionableLeadContact([lead.title, lead.rawText, lead.phone].join('\n'))),
  ).slice(0, MAX_CARDS).map((lead) => ({
    id: lead.id,
    title: safeFeedLabel(lead.title) ?? 'Новое объявление',
    city,
    category: safeFeedLabel(lead.category.name) ?? 'Работа',
    createdAt: lead.createdAt.toISOString(),
  }));
}
