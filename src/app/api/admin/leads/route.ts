import { adminGuard } from '@/lib/auth/admin-guard';
export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from 'next/server';
import { buildLeadContentFingerprint, isUniqueConstraintError } from '@/lib/lead-identity';
import { removeSourceChatLinks } from '@/lib/lead-source-link';
import { hasActionableLeadContact } from '@/lib/redact-contact';
import { prisma } from '@/lib/prisma';

export async function PATCH(req: NextRequest) {
  const denied = await adminGuard();
  if (denied) return denied;
  try {
    const { id, status } = await req.json();
    if (typeof id !== 'string' || !id || !['NEW', 'ARCHIVED', 'SOLD', 'SPAM'].includes(status)) {
      return NextResponse.json({ error: 'Укажите лид и допустимый статус' }, { status: 400 });
    }
    const result = await prisma.$transaction(async tx => {
      const current = await tx.lead.findFirst({
        where: { id, deletedAt: null },
        include: { category: { select: { leadPrice: true } } },
      });
      if (!current) return { status: 404, error: 'Лид не найден' };
      const restore = status === 'NEW' && current.moderationReason !== null;
      if (restore && !hasActionableLeadContact(removeSourceChatLinks([current.rawText, current.phone].filter(Boolean).join('\n'), current.sourceChat ?? ''))) {
        return { status: 422, error: 'Для возврата вакансии нужен контакт работодателя' };
      }
      const updated = await tx.lead.updateMany({
        where: { id, deletedAt: null, status: current.status, moderationReason: current.moderationReason },
        data: {
          status,
          ...(restore ? {
            moderationReason: null, price: current.category.leadPrice,
            contentFingerprint: buildLeadContentFingerprint(current), duplicateOfId: null,
          } : {}),
        },
      });
      if (!updated.count) return { status: 409, error: 'Статус лида уже изменился' };
      return { status: 200, lead: await tx.lead.findUnique({ where: { id } }) };
    });
    if (result.status !== 200) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ success: true, lead: result.lead });
  } catch (error) {
    if (isUniqueConstraintError(error)) return NextResponse.json({ error: 'Такая вакансия уже есть' }, { status: 409 });
    console.error('Не удалось изменить статус лида:', error);
    return NextResponse.json({ error: 'Не удалось изменить статус лида' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const denied = await adminGuard();
  if (denied) return denied;
  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');
    
    if (!id) {
      return NextResponse.json({ error: 'Missing id' }, { status: 400 });
    }

    // Soft delete any purchases related to this lead
    await prisma.purchase.updateMany({
      where: { leadId: id },
      data: { deletedAt: new Date() }
    });

    await prisma.lead.update({
      where: { id },
      data: { deletedAt: new Date(), status: 'ARCHIVED' }
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Failed to delete lead:', error);
    return NextResponse.json({ error: 'Failed to delete lead' }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  const denied = await adminGuard();
  if (denied) return denied;
  try {
    const { searchParams } = new URL(req.url);
    const status = searchParams.get('status');
    const takeParam = Number(searchParams.get('take') || '500');
    const take = Number.isInteger(takeParam) ? Math.min(Math.max(takeParam, 1), 1000) : 500;

    const leads = await prisma.lead.findMany({
      where: { deletedAt: null, ...(status === 'SPAM' ? { status } : {}) },
      take,
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        title: true,
        rawText: true,
        sourceEngagement: true,
        media: { where: { ready: true }, select: { id: true, mimeType: true }, orderBy: { position: 'asc' }, take: 7 },
        phone: true,
        city: true,
        categoryId: true,
        sourceChat: true,
        score: true,
        moderationReason: true,
        price: true,
        status: true,
        createdAt: true,
        category: {
          select: { id: true, name: true, slug: true, paymentMode: true, imageUrl: true, showReactions: true },
        },
      },
    });

    return NextResponse.json(leads);
  } catch (error) {
    console.error('Failed to fetch leads:', error);
    return NextResponse.json({ error: 'Failed to fetch leads' }, { status: 500 });
  }
}

