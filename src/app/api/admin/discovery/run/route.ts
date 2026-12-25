import { NextResponse } from 'next/server';
import { adminGuard } from '@/lib/auth/admin-guard';
import { runChatDiscovery, saveDetectiveSettings } from '@/services/chat-discovery';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const denied = await adminGuard();
  if (denied) return denied;

  let options: { queries?: unknown; useMaxSearch?: boolean } | undefined;
  try {
    const raw = await request.text();
    if (raw.trim()) {
      const body = JSON.parse(raw) as { queries?: unknown; useMaxSearch?: unknown };
      if (body && typeof body === 'object') {
        const useMaxSearch = typeof body.useMaxSearch === 'boolean' ? body.useMaxSearch : undefined;
        if (body.queries !== undefined || useMaxSearch !== undefined) {
          const saved = await saveDetectiveSettings({ queries: body.queries, useMaxSearch });
          options = { queries: saved.queries, useMaxSearch: saved.useMaxSearch };
        }
      }
    }
  } catch {
    return NextResponse.json({ error: 'Некорректные параметры запуска поиска' }, { status: 400 });
  }

  const result = await runChatDiscovery(options);
  return NextResponse.json(result, { status: result.success ? 200 : 502 });
}
