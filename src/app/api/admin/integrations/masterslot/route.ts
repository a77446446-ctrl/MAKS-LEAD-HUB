import { NextRequest, NextResponse } from 'next/server';
import { adminGuard } from '@/lib/auth/admin-guard';
import { masterSlotCards } from '@/lib/masterslot-feed';
import {
  getMasterSlotAdminState,
  MasterSlotConfigError,
  saveMasterSlotAdminConfig,
} from '@/lib/masterslot-feed-config';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function json(data: object, status = 200) {
  return NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

async function previewCount(category: string, city: string): Promise<number | null> {
  if (!category || !city) return null;
  try {
    const cards = await masterSlotCards({ category, city });
    return cards.length;
  } catch {
    return null;
  }
}

export async function GET() {
  const denied = await adminGuard();
  if (denied) return denied;

  try {
    const [state, categories] = await Promise.all([
      getMasterSlotAdminState(),
      prisma.category.findMany({
        where: { active: true },
        orderBy: { name: 'asc' },
        select: { name: true, slug: true },
      }),
    ]);
    const cardsCount = state.enabled ? await previewCount(state.category, state.city) : null;
    return json({ ...state, categories, cardsCount });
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
    const enabled = Boolean(body.enabled);
    const clearToken = Boolean(body.clearToken);
    const token = typeof body.token === 'string' ? body.token : undefined;

    if (enabled && category) {
      const exists = await prisma.category.findFirst({
        where: { slug: category, active: true },
        select: { slug: true },
      });
      if (!exists) {
        return json({ error: 'Выбранная категория не найдена или неактивна.' }, 400);
      }
    }

    const state = await saveMasterSlotAdminConfig({ enabled, token, clearToken, category, city });
    const cardsCount = state.enabled ? await previewCount(state.category, state.city) : null;
    return json({ ...state, cardsCount });
  } catch (error) {
    if (error instanceof MasterSlotConfigError) {
      return json({ error: error.message }, error.status);
    }
    return json({ error: 'Не удалось сохранить настройки интеграции с MasterSlot.' }, 500);
  }
}
