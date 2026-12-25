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
  return NextResponse.json({ chats, runs, settings, hasActiveAccount, runState, hasVkToken });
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
