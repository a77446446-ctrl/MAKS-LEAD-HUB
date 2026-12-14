import { NextRequest, NextResponse } from 'next/server';
import { adminGuard } from '@/lib/auth/admin-guard';
import { masterSlotCards, masterSlotFeedCities } from '@/lib/masterslot-feed';
import {
  getMasterSlotAdminState,
  MasterSlotConfigError,
  saveMasterSlotAdminConfig,
} from '@/lib/masterslot-feed-config';
import { prisma } from '@/lib/prisma';
import { normalizeMasterSlotCategory } from '@/lib/masterslot-feed-policy';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function json(data: object, status = 200) {
  return NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

async function previewCount(category: string, city: string, allCities: boolean): Promise<number | null> {
  if (!category || (!city && !allCities)) return null;
  try {
    const cards = await masterSlotCards({ category, city, allCities });
    return cards.length;
  } catch {
    return null;
  }
}

export async function GET() {
  const denied = await adminGuard();
  if (denied) return denied;

  try {
    const [state, categories, cities] = await Promise.all([
      getMasterSlotAdminState(),
      prisma.category.findMany({
        where: { active: true, slug: { not: 'global_pro' } },
        orderBy: { name: 'asc' },
        select: { name: true, slug: true },
      }),
      masterSlotFeedCities(),
    ]);
    const citiesWithSavedValue = state.city && !cities.some(city => city.toLocaleLowerCase('ru-RU') === state.city.toLocaleLowerCase('ru-RU'))
      ? [...cities, state.city].sort((left, right) => left.localeCompare(right, 'ru-RU'))
      : cities;
    const cardsCount = state.enabled ? await previewCount(state.category, state.city, state.allCities) : null;
    return json({ ...state, categories, cities: citiesWithSavedValue, cardsCount });
  } catch {
    return json({ error: 'Не удалось загрузить настройки интеграции с MasterSlot.' }, 500);
  }
}

export async function POST(request: NextRequest) {
  const denied = await adminGuard();
  if (denied) return denied;

  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
    return json({ error: 'Ожидается запрос в формате JSON.' }, 415);
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return json({ error: 'Некорректный запрос.' }, 400);
  }

  try {
    const category = typeof body.category === 'string' ? body.category.trim() : '';
    const city = typeof body.city === 'string' ? body.city.trim() : '';
    const allCities = body.allCities === true;
    const enabled = Boolean(body.enabled);
    const clearToken = Boolean(body.clearToken);
    const token = typeof body.token === 'string' ? body.token : undefined;

    const normalizedCategory = normalizeMasterSlotCategory(category);
    if (enabled && normalizedCategory && normalizedCategory !== 'all') {
      const exists = await prisma.category.findFirst({
        where: { slug: normalizedCategory, active: true },
        select: { slug: true },
      });
      if (!exists) {
        return json({ error: 'Выбранная категория не найдена или неактивна.' }, 400);
      }
    }

    const state = await saveMasterSlotAdminConfig({ enabled, token, clearToken, category: normalizedCategory, city, allCities });
    const cardsCount = state.enabled ? await previewCount(state.category, state.city, state.allCities) : null;
    return json({ ...state, cardsCount });
  } catch (error) {
    if (error instanceof MasterSlotConfigError) {
      return json({ error: error.message }, error.status);
    }
    return json({ error: 'Не удалось сохранить настройки интеграции с MasterSlot.' }, 500);
  }
}
