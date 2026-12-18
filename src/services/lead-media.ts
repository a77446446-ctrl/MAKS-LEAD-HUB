import { constants } from 'node:fs';
import { mkdir, open, unlink, lstat, opendir } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { prisma } from '@/lib/prisma';

import { MAX_IMAGE_BYTES, hasValidImageSignature, isTinyBlurThumbnail } from '@/lib/image-upload';
import { MAX_LEAD_PHOTOS, MAX_LEAD_VIDEOS, MAX_VIDEO_BYTES, MEDIA_KEY, mediaPath, mediaRoot, mediaLimitBytes, type PhotoMessage } from '@/lib/lead-media';

/** Ошибка настроек медиа не должна останавливать получение текста или вход в MAX. */
export async function photoCaptureEnvironment(): Promise<Record<string, string>> {
  try {
    const [photos, reactions] = await Promise.all([
      prisma.category.count({ where: { capturePhotos: true } }),
      prisma.category.count({ where: { showReactions: true } }),
    ]);
    return { PARSER_CAPTURE_PHOTOS: photos ? '1' : '0', PARSER_CAPTURE_REACTIONS: reactions ? '1' : '0' };
  } catch {
    console.error('[МЕДИА] Не удалось прочитать настройки категорий');
    return { PARSER_CAPTURE_PHOTOS: '0', PARSER_CAPTURE_REACTIONS: '0' };
  }
}

async function removeFile(file: string) {
  try { await unlink(file); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
}

export async function discardStagedPhotos(message: PhotoMessage) {
  for (const photo of [...(Array.isArray(message.photos) ? message.photos : []).slice(0, MAX_LEAD_PHOTOS), ...(Array.isArray(message.videos) ? message.videos : []).slice(0, MAX_LEAD_VIDEOS)]) {
    if (typeof photo?.key === 'string' && MEDIA_KEY.test(photo.key)) {
      try { await removeFile(mediaPath(photo.key, true)); }
      catch { console.error('[МЕДИА] Временный файл будет повторно удалён при очистке'); }
    }
  }
}

async function existingMediaHasFile(id: string): Promise<boolean> {
  try {
    const stat = await lstat(mediaPath(id));
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

export async function attachLeadPhotos(leadId: string, message: PhotoMessage) {
  const photos = (Array.isArray(message.photos) ? message.photos : []).slice(0, MAX_LEAD_PHOTOS);
  for (const [position, photo] of photos.entries()) {
    if (!photo || typeof photo.key !== 'string' || !MEDIA_KEY.test(photo.key)) continue;
    const source = mediaPath(photo.key, true);
    const stat = await lstat(source);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_IMAGE_BYTES || !stat.size) continue;
    const handle = await open(source, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
    let bytes: Buffer;
    try {
      const current = await handle.stat();
      if (current.size > MAX_IMAGE_BYTES || !current.isFile()) continue;
      bytes = await handle.readFile();
    } finally { await handle.close(); }
    if (!hasValidImageSignature(bytes, photo.mimeType) || isTinyBlurThumbnail(bytes)) continue;
    const prior = await prisma.leadMedia.findUnique({
      where: { leadId_position: { leadId, position } },
      select: { id: true, ready: true, content: true },
    });
    if (prior?.ready && (prior.content?.length || await existingMediaHasFile(prior.id))) continue;
    // Резервирование размера и уникальной позиции происходит под одной блокировкой БД.
    const id = await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(72416321)`;
      const existing = await tx.leadMedia.findUnique({
        where: { leadId_position: { leadId, position } },
        select: { id: true, ready: true, bytes: true, content: true },
      });
      if (existing) {
        if (existing.ready && (existing.content?.length || (prior?.id === existing.id && await existingMediaHasFile(existing.id)))) {
          return null;
        }
        await tx.leadMedia.delete({ where: { id: existing.id } });
      }
      const used = await tx.leadMedia.aggregate({ _sum: { bytes: true } });
      if ((used._sum.bytes || 0) + bytes.length > mediaLimitBytes()) throw new Error('Достигнут лимит хранилища фотографий');
      const row = await tx.leadMedia.create({
        data: {
          id: randomUUID(),
          leadId,
          position,
          mimeType: photo.mimeType,
          bytes: bytes.length,
          content: new Uint8Array(bytes),
        },
      });
      return row.id;
    });
    if (!id) continue;
    // Неуспешная запись остаётся ready=false и будет удалена отдельной уборкой.
    await mkdir(path.join(mediaRoot(), 'files'), { recursive: true, mode: 0o700 });
    const output = await open(mediaPath(id), 'wx', 0o600);
    try { await output.writeFile(bytes); } finally { await output.close(); }
    await prisma.leadMedia.update({ where: { id }, data: { ready: true } });
  }
}

export async function attachLeadVideos(leadId: string, message: PhotoMessage) {
  for (const [index, video] of (Array.isArray(message.videos) ? message.videos : []).slice(0, MAX_LEAD_VIDEOS).entries()) {
    if (!video || video.mimeType !== 'video/mp4' || typeof video.key !== 'string' || !MEDIA_KEY.test(video.key)) continue;
    const source = mediaPath(video.key, true);
    const stat = await lstat(source);
    if (!stat.isFile() || stat.isSymbolicLink() || !stat.size || stat.size > MAX_VIDEO_BYTES) continue;
    const handle = await open(source, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
    let bytes: Buffer;
    try {
      const current = await handle.stat();
      if (!current.isFile() || !current.size || current.size > MAX_VIDEO_BYTES) continue;
      bytes = await handle.readFile();
    } finally { await handle.close(); }
    if (bytes.length < 12 || bytes.toString('ascii', 4, 8) !== 'ftyp') continue;
    const position = MAX_LEAD_PHOTOS + index;
    const id = await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(72416321)`;
      if (await tx.leadMedia.findUnique({ where: { leadId_position: { leadId, position } } })) return null;
      const used = await tx.leadMedia.aggregate({ _sum: { bytes: true } });
      if ((used._sum.bytes || 0) + bytes.length > mediaLimitBytes()) throw new Error('Достигнут лимит хранилища медиа');
      const row = await tx.leadMedia.create({
        data: { id: randomUUID(), leadId, position, mimeType: 'video/mp4', bytes: bytes.length, content: new Uint8Array(bytes) },
      });
      return row.id;
    });
    if (!id) continue;
    await mkdir(path.join(mediaRoot(), 'files'), { recursive: true, mode: 0o700 });
    const output = await open(mediaPath(id), 'wx', 0o600);
    try { await output.writeFile(bytes); } finally { await output.close(); }
    await prisma.leadMedia.update({ where: { id }, data: { ready: true } });
  }
}

/** Запись об осиротевшем файле удаляем только после успешного unlink: ошибки можно повторять. */
export async function cleanupLeadMedia(now = new Date()) {
  const stale = new Date(now.getTime() - 3600_000);
  const archiveCutoff = new Date(now.getTime() - 2 * 3600_000);
  try {
    const smallCandidates = await prisma.leadMedia.findMany({
      where: { leadId: { not: null }, mimeType: { not: 'video/mp4' }, bytes: { lt: 20_000 } },
      select: { id: true, content: true },
      take: 200,
      orderBy: { createdAt: 'desc' },
    });
    const blurIds = smallCandidates
      .filter((row) => row.content && isTinyBlurThumbnail(new Uint8Array(row.content)))
      .map((row) => row.id);
    if (blurIds.length > 0) {
      await prisma.leadMedia.updateMany({ where: { id: { in: blurIds } }, data: { leadId: null } });
    }
  } catch {
    // В тестовых окружениях без полного клиента БД пропускаем автоочистку мини-заглушек.
  }
  await prisma.leadMedia.updateMany({ where: { ready: false, createdAt: { lt: stale } }, data: { leadId: null } });
  await prisma.leadMedia.updateMany({
    where: {
      leadId: { not: null },
      lead: {
        is: {
          OR: [
            { deletedAt: { lt: archiveCutoff }, purchases: { none: {} } },
            { status: 'SPAM', createdAt: { lt: stale } },
          ],
        },
      },
    },
    data: { leadId: null },
  });
  const orphans = await prisma.leadMedia.findMany({ where: { leadId: null, OR: [{ ready: true }, { createdAt: { lt: stale } }] }, take: 600, orderBy: { createdAt: 'asc' } });
  let files = 0;
  for (const row of orphans) {
    try {
      await removeFile(mediaPath(row.id));
      await prisma.leadMedia.deleteMany({ where: { id: row.id, leadId: null } });
      files++;
    } catch { console.error('[ФОТО] Не удалось удалить файл, очистка повторится', row.id); }
  }
  // Остатки убитых worker ограничены квотой и удаляются через час.
  try {
    const directory = await opendir(path.join(mediaRoot(), 'staging'));
    let checked = 0;
    for await (const entry of directory) {
      if (++checked > 2000) break;
      if (!MEDIA_KEY.test(entry.name) || !entry.isFile()) continue;
      const file = mediaPath(entry.name, true);
      try { if ((await lstat(file)).mtimeMs < stale.getTime()) await removeFile(file); }
      catch { console.error('[ФОТО] Временный файл пока не удалён'); }
    }
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  return { files };
}
