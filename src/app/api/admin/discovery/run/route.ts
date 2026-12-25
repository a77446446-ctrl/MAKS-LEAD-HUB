import { NextResponse } from 'next/server';
import { adminGuard } from '@/lib/auth/admin-guard';
import { getDetectiveRunState, runChatDiscovery, saveDetectiveSettings } from '@/services/chat-discovery';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const denied = await adminGuard();
  if (denied) return denied;

  let options: { queries?: unknown; useMaxSearch?: boolean } | undefined;
  let runAsync = false;
  try {
    const raw = await request.text();
    if (raw.trim()) {
      const body = JSON.parse(raw) as { queries?: unknown; useMaxSearch?: unknown; async?: unknown };
      if (body && typeof body === 'object') {
        runAsync = body.async === true;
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

  if (runAsync) {
    const state = await getDetectiveRunState();
    if (state.running) {
      return NextResponse.json({ success: true, running: true, skipped: true, message: 'Поиск уже выполняется' });
    }
    void runChatDiscovery(options).catch((error) => {
      console.error('[DETECTIVE] Ошибка фонового поиска:', error instanceof Error ? error.message : String(error));
    });
    return NextResponse.json({ success: true, running: true, started: true, message: 'Поиск запущен' }, { status: 202 });
  }

  const result = await runChatDiscovery(options);
  return NextResponse.json(result, { status: result.success ? 200 : 502 });
}
