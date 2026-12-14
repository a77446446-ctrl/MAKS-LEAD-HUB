import { requireAdmin } from '@/lib/auth/current-user';
import { masterSlotCards, masterSlotFeedCities } from '@/lib/masterslot-feed';
import { getMasterSlotAdminState } from '@/lib/masterslot-feed-config';
import { prisma } from '@/lib/prisma';
import { MasterSlotSettingsClient } from './MasterSlotSettingsClient';

export const dynamic = 'force-dynamic';

export default async function MasterSlotSettingsPage() {
  await requireAdmin();
  const [state, categories, availableCities] = await Promise.all([
    getMasterSlotAdminState(),
    prisma.category.findMany({
      where: { active: true, slug: { not: 'global_pro' } },
      orderBy: { name: 'asc' },
      select: { name: true, slug: true },
    }),
    masterSlotFeedCities(),
  ]);

  const cities = state.city && !availableCities.some(city => city.toLocaleLowerCase('ru-RU') === state.city.toLocaleLowerCase('ru-RU'))
    ? [...availableCities, state.city].sort((left, right) => left.localeCompare(right, 'ru-RU'))
    : availableCities;

  let cardsCount: number | null = null;
  if (state.enabled && state.category && (state.allCities || state.city)) {
    try {
      cardsCount = (await masterSlotCards({ category: state.category, city: state.city, allCities: state.allCities })).length;
    } catch {
      cardsCount = null;
    }
  }

  return (
    <MasterSlotSettingsClient
      initial={{ ...state, cardsCount }}
      categories={categories}
      cities={cities}
    />
  );
}
