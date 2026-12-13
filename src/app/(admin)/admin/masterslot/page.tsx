import { requireAdmin } from '@/lib/auth/current-user';
import { masterSlotCards } from '@/lib/masterslot-feed';
import { getMasterSlotAdminState } from '@/lib/masterslot-feed-config';
import { prisma } from '@/lib/prisma';
import { MasterSlotSettingsClient } from './MasterSlotSettingsClient';

export const dynamic = 'force-dynamic';

export default async function MasterSlotSettingsPage() {
  await requireAdmin();
  const [state, categories] = await Promise.all([
    getMasterSlotAdminState(),
    prisma.category.findMany({
      where: { active: true },
      orderBy: { name: 'asc' },
      select: { name: true, slug: true },
    }),
  ]);

  let cardsCount: number | null = null;
  if (state.enabled && state.category && state.city) {
    try {
      cardsCount = (await masterSlotCards({ category: state.category, city: state.city })).length;
    } catch {
      cardsCount = null;
    }
  }

  return (
    <MasterSlotSettingsClient
      initial={{ ...state, cardsCount }}
      categories={categories}
    />
  );
}
