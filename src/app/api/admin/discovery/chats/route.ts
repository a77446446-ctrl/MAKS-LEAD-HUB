import { NextResponse } from 'next/server';
import { adminGuard } from '@/lib/auth/admin-guard';
import { prisma } from '@/lib/prisma';
import {
  addManualTargetChat,
  getDetectiveRunState,
  getDetectiveSettings,
  hasActiveMaxAccountForDiscovery,
  hasDetectiveVkToken,
  importBulkTargetChats,
  resetDetectiveRunLock,
  saveDetectiveSettings,
  saveDetectiveVkToken,
} from '@/services/chat-discovery';

export const runtime = 'nodejs';
const STATUSES = new Set(['PENDING', 'ACTIVE', 'REJECTED']);

export async function GET() {
  const denied = await adminGuard();
  if (denied) return denied;
  const [chats, runs, settings, hasActiveAccount, runState, hasVkToken] = await Promise.all([
    prisma.targetChat.findMany({ orderBy: [{ active: 'desc' }, { lastDiscoveredAt: 'desc' }], take: 500 }),
    prisma.discoveryRun.findMany({ orderBy: { startedAt: 'desc' }, take: 20 }),
    getDetectiveSettings(),
    hasActiveMaxAccountForDiscovery(),
    getDetectiveRunState(),
    hasDetectiveVkToken(),
  ]);

  const candidateUrls = new Set<string>();
  const urlVariants = (raw: string): string[] => {
    const clean = raw.trim();
    const list = [clean];
    if (clean.startsWith('https://max.ru/')) list.push(clean.replace('https://max.ru/', 'https://web.max.ru/'));
    else if (clean.startsWith('https://web.max.ru/')) list.push(clean.replace('https://web.max.ru/', 'https://max.ru/'));
    return list;
  };
  for (const chat of chats) {
    for (const variant of urlVariants(chat.url)) candidateUrls.add(variant);
  }

  const totalMap = new Map<string, number>();
  const recentMap = new Map<string, number>();
  if (candidateUrls.size > 0) {
    const urlList = [...candidateUrls];
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [totals, recents] = await Promise.all([
      prisma.lead.groupBy({
        by: ['sourceChat'],
        where: { sourceChat: { in: urlList }, status: { not: 'SPAM' } },
        _count: { _all: true },
      }),
      prisma.lead.groupBy({
        by: ['sourceChat'],
        where: { sourceChat: { in: urlList }, status: { not: 'SPAM' }, createdAt: { gte: since24h } },
        _count: { _all: true },
      }),
    ]);
    for (const row of totals) {
      if (row.sourceChat) totalMap.set(row.sourceChat, row._count._all);
    }
    for (const row of recents) {
      if (row.sourceChat) recentMap.set(row.sourceChat, row._count._all);
    }
  }

  const enrichedChats = chats.map((chat) => {
    const variants = urlVariants(chat.url);
    const leadsTotal = variants.reduce((sum, u) => sum + (totalMap.get(u) || 0), 0);
    const leads24h = variants.reduce((sum, u) => sum + (recentMap.get(u) || 0), 0);
    return { ...chat, leadsTotal, leads24h };
  });

  return NextResponse.json({ chats: enrichedChats, runs, settings, hasActiveAccount, runState, hasVkToken });
}

export async function POST(request: Request) {
  const denied = await adminGuard();
  if (denied) return denied;
  try {
    const body = await request.json() as {
      action?: unknown;
      url?: unknown;
      name?: unknown;
      text?: unknown;
      activate?: unknown;
      queries?: unknown;
      useMaxSearch?: unknown;
      useVkSearch?: unknown;
      minMembers?: unknown;
      excludeNews?: unknown;
      excludeMasterCards?: unknown;
      onlyOrderKeywords?: unknown;
      onlyGroupChats?: unknown;
      vkToken?: unknown;
    };

    if (body.action === 'saveVkToken') {
      const hasVkToken = await saveDetectiveVkToken(body.vkToken);
      return NextResponse.json({ hasVkToken });
    }

    if (body.action === 'resetRun') {
      await resetDetectiveRunLock();
      return NextResponse.json({ ok: true });
    }

    if (body.action === 'saveSettings') {
      const settings = await saveDetectiveSettings({
        queries: body.queries,
        useMaxSearch: typeof body.useMaxSearch === 'boolean' ? body.useMaxSearch : undefined,
        useVkSearch: typeof body.useVkSearch === 'boolean' ? body.useVkSearch : undefined,
        minMembers: body.minMembers,
        excludeNews: typeof body.excludeNews === 'boolean' ? body.excludeNews : undefined,
        excludeMasterCards: typeof body.excludeMasterCards === 'boolean' ? body.excludeMasterCards : undefined,
        onlyOrderKeywords: typeof body.onlyOrderKeywords === 'boolean' ? body.onlyOrderKeywords : undefined,
        onlyGroupChats: typeof body.onlyGroupChats === 'boolean' ? body.onlyGroupChats : undefined,
      });
      return NextResponse.json({ settings });
    }

    if (body.action === 'bulkImport') {
      const stats = await importBulkTargetChats(body.text, body.activate === true);
      return NextResponse.json(stats, { status: 201 });
    }

    const chat = await addManualTargetChat(body.url, body.name);
    return NextResponse.json(chat, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Некорректные данные' }, { status: 400 });
  }
}

export async function PATCH(request: Request) {
  const denied = await adminGuard();
  if (denied) return denied;
  const body = await request.json() as { action?: unknown; id?: unknown; status?: unknown; parseAll?: unknown; name?: unknown };

  if (body.action === 'approvePending') {
    const updated = await prisma.targetChat.updateMany({
      where: { status: 'PENDING' },
      data: { status: 'ACTIVE', active: true, lastError: null },
    });
    return NextResponse.json({ count: updated.count });
  }

  if (typeof body.id !== 'string' || typeof body.status !== 'string' || !STATUSES.has(body.status)) {
    return NextResponse.json({ error: 'Некорректный id или статус' }, { status: 400 });
  }
  const chat = await prisma.targetChat.update({
    where: { id: body.id },
    data: {
      status: body.status,
      active: body.status === 'ACTIVE',
      parseAll: typeof body.parseAll === 'boolean' ? body.parseAll : undefined,
      name: typeof body.name === 'string' ? body.name.trim().slice(0, 160) || null : undefined,
      lastError: body.status === 'ACTIVE' ? null : undefined,
    },
  });
  return NextResponse.json(chat);
}

export async function DELETE(request: Request) {
  const denied = await adminGuard();
  if (denied) return denied;
  try {
    const body = await request.json() as { action?: unknown; id?: unknown };
    if (body.action === 'clearRejected') {
      const removed = await prisma.targetChat.deleteMany({ where: { status: 'REJECTED' } });
      return NextResponse.json({ ok: true, count: removed.count });
    }
    if (typeof body.id !== 'string') {
      return NextResponse.json({ error: 'Некорректный id' }, { status: 400 });
    }
    await prisma.targetChat.delete({ where: { id: body.id } });
    return NextResponse.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error && error.message.includes('Record to delete does not exist')
      ? 'Источник не найден' : 'Не удалось удалить источник';
    return NextResponse.json({ error: message }, { status: 404 });
  }
}
