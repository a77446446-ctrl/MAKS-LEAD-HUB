import 'server-only';

import type { Prisma } from '@prisma/client';
import { getAppOrigin } from '@/lib/app-origin';
import { readTelegramPublishingConfig } from '@/lib/instance-config';
import { MAX_LEAD_PHOTOS } from '@/lib/lead-media';
import { readReadyLeadPhotos } from '@/lib/lead-photo-files';
import { readPublicationSpeechEnabled } from '@/lib/publication-speech-config';
import { prisma } from '@/lib/prisma';
import { sendTelegramPublication, telegramPublicationMessage, TelegramPublishError } from '@/lib/telegram-bot-publishing';
import { lockTelegramPublication, readTelegramRouting, telegramPublicationFilter } from '@/lib/telegram-publication-routing';

const INTERVAL_MS = 4_000;
const CLAIM_MS = 30_000;
const PHOTO_GRACE_MS = 15_000;
const readyPhoto = { ready: true, mimeType: { startsWith: 'image/' } } satisfies Prisma.LeadMediaWhereInput;

async function claimPublication() {
  return prisma.$transaction(async tx => {
    await lockTelegramPublication(tx);
    const [context, config] = await Promise.all([readTelegramRouting(tx), readTelegramPublishingConfig(tx)]);
    const filter = telegramPublicationFilter(context, config);
    if (!filter) return null;
    const origin = getAppOrigin();
    const { chatId } = config;
    const [lease] = await tx.$queryRaw<{ acquired: boolean }[]>`
      SELECT pg_try_advisory_xact_lock(hashtext('podelam:telegram-publication'), hashtext(${chatId})) AS acquired
    `;
    if (!lease?.acquired) return null;
    const now = new Date();
    const where: Prisma.LeadWhereInput = {
      status: 'NEW', deletedAt: null, duplicateOfId: null, moderationReason: null,
      AND: [
        filter,
        // Парсер прикрепляет фото после записи лида. Даём ему время закончить сохранение.
        { OR: [
          { category: { is: { capturePhotos: false } } },
          { createdAt: { lte: new Date(now.getTime() - PHOTO_GRACE_MS) } },
          { media: { some: readyPhoto } },
        ] },
      ],
    };

    await tx.telegramDelivery.updateMany({
      where: { chatId, status: 'SENDING', availableAt: { lte: now } },
      data: { status: 'UNCERTAIN', availableAt: new Date(now.getTime() + 60_000), lastError: 'Не удалось подтвердить предыдущую отправку.' },
    });
    const blocked = await tx.telegramDelivery.findFirst({
      where: { chatId, OR: [
        { status: 'SENDING' },
        { status: 'UNCERTAIN', availableAt: { gt: now } },
        { status: 'RETRY', availableAt: { gt: now }, lead: { is: where } },
        { updatedAt: { gt: new Date(now.getTime() - INTERVAL_MS) } },
      ] }, select: { leadId: true },
    });
    if (blocked) return null;

    const lead = await tx.lead.findFirst({
      where: { ...where, telegramDeliveries: { none: { chatId, status: { not: 'RETRY' } } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true, title: true, rawText: true, city: true,
        category: { select: { name: true } },
        media: { where: readyPhoto, orderBy: { position: 'asc' }, take: MAX_LEAD_PHOTOS, select: { id: true, mimeType: true, bytes: true, content: true } },
      },
    });
    if (!lead) return null;

    const availableAt = new Date(now.getTime() + CLAIM_MS);
    const data = { status: 'SENDING', availableAt, lastError: null };
    await tx.telegramDelivery.upsert({
      where: { chatId_leadId: { chatId, leadId: lead.id } },
      create: { chatId, leadId: lead.id, ...data }, update: data,
    });
    return { lead, availableAt, config, origin };
  });
}

export async function publishNextTelegramLead() {
  const claim = await claimPublication();
  if (!claim) return;

  const { config, origin } = claim;
  const [photos, speechEnabled] = await Promise.all([
    readReadyLeadPhotos(claim.lead.media, 1),
    readPublicationSpeechEnabled().catch(() => false),
  ]);
  const photo = photos[0] ? new Blob([new Uint8Array(photos[0].bytes)], { type: photos[0].mimeType }) : undefined;
  const message = telegramPublicationMessage(claim.lead, origin, speechEnabled, config.appEmojiId);
  let failure: TelegramPublishError | null = null;
  try {
    await sendTelegramPublication(config.token, config.chatId, message, photo);
  } catch (error) {
    failure = error instanceof TelegramPublishError ? error : new TelegramPublishError('Не удалось подтвердить отправку.');
  }
  const delay = failure?.retryAfterSeconds;
  await prisma.telegramDelivery.updateMany({
    where: { chatId: config.chatId, leadId: claim.lead.id, status: 'SENDING', availableAt: claim.availableAt },
    data: {
      status: !failure ? 'SENT' : delay ? 'RETRY' : 'UNCERTAIN',
      availableAt: new Date(Date.now() + (failure ? delay ?? 60 : 0) * 1000),
      lastError: failure?.message ?? null,
    },
  });
}

let publisher: ReturnType<typeof setTimeout> | null = null;

export function startTelegramPublisher() {
  if (publisher) return;
  const run = async () => {
    try { await publishNextTelegramLead(); }
    catch { console.error('[TELEGRAM] Ошибка фоновой публикации. Проверьте настройки и подключение к базе.'); }
    publisher = setTimeout(run, INTERVAL_MS);
    publisher.unref();
  };
  publisher = setTimeout(run, INTERVAL_MS);
  publisher.unref();
}
