import { NextResponse } from 'next/server';
import { loadMasterSlotFeedSettings } from '@/lib/masterslot-feed-config';
import { validMasterSlotKey } from '@/lib/masterslot-feed-policy';
import { masterSlotCards } from '@/lib/masterslot-feed';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const headers = { 'Cache-Control': 'private, no-store' };

export async function GET(request: Request) {
  let settings: { category: string; city: string; token: string } | null;
  try {
    settings = await loadMasterSlotFeedSettings();
  } catch {
    return NextResponse.json({ error: 'Выдача временно недоступна' }, { headers, status: 503 });
  }
  if (!settings) return NextResponse.json({ error: 'Выдача выключена' }, { headers, status: 404 });
  if (!validMasterSlotKey(request.headers.get('authorization'), settings.token)) {
    return NextResponse.json({
      error: 'Ключ не совпадает. Укажите один и тот же 64-символьный ключ в «По Делам» и MasterSlot.',
    }, { headers, status: 401 });
  }

  try {
    return NextResponse.json({ version: 1, cards: await masterSlotCards(settings) }, { headers });
  } catch {
    return NextResponse.json({ error: 'Выдача временно недоступна' }, { headers, status: 503 });
  }
}
