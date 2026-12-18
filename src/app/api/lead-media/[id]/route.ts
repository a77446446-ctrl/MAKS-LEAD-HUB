import { constants } from 'node:fs';
import { mkdir, open } from 'node:fs/promises';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { AuthenticationError, requireCurrentUser } from '@/lib/auth/current-user';
import { prisma } from '@/lib/prisma';
import { MEDIA_KEY, MAX_VIDEO_BYTES, mediaPath, mediaRoot } from '@/lib/lead-media';
import { MAX_IMAGE_BYTES, hasValidImageSignature, isTinyBlurThumbnail } from '@/lib/image-upload';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" };
const missing = () => NextResponse.json({ error: 'Медиа недоступно' }, { status: 404, headers });

function isValidMediaPayload(bytes: Uint8Array, expectedBytes: number, mimeType: string): boolean {
  const video = mimeType === 'video/mp4';
  if (bytes.length === 0 || bytes.length > (video ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES) || bytes.length !== expectedBytes) {
    return false;
  }
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  return video
    ? buffer.length >= 12 && buffer.toString('ascii', 4, 8) === 'ftyp'
    : hasValidImageSignature(buffer, mimeType) && !isTinyBlurThumbnail(buffer);
}

async function restoreDiskCache(id: string, bytes: Uint8Array): Promise<void> {
  try {
    await mkdir(path.join(mediaRoot(), 'files'), { recursive: true, mode: 0o700 });
    const output = await open(mediaPath(id), 'wx', 0o600);
    try { await output.writeFile(bytes); } finally { await output.close(); }
  } catch {
    // Игнорируем гонку параллельных запросов или недоступность локального кэша.
  }
}

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireCurrentUser();
    const { id } = await context.params;
    if (!MEDIA_KEY.test(id)) return missing();
    const media = await prisma.leadMedia.findUnique({ where: { id }, include: { lead: { select: {
      deletedAt: true, moderationReason: true, status: true,
      purchases: { where: { userId: user.id, deletedAt: null }, select: { userId: true } },
    } } } });
    const purchased = Boolean(media?.lead?.purchases.length);
    const visibleLead = Boolean(media?.lead && !media.lead.deletedAt && media.lead.moderationReason === null && media.lead.status !== 'SPAM');
    if (!media?.ready || !media.lead || (!purchased && !visibleLead)) return missing();

    try {
      const file = await open(mediaPath(id), constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
      try {
        const stat = await file.stat();
        const video = media.mimeType === 'video/mp4';
        if (!stat.isFile() || stat.size > (video ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES) || stat.size !== media.bytes) return missing();
        const bytes = await file.readFile();
        if (!isValidMediaPayload(bytes, media.bytes, media.mimeType)) return missing();
        return new Response(new Uint8Array(bytes), { headers: { ...headers, 'Content-Type': media.mimeType, 'Content-Length': String(bytes.length) } });
      } finally { await file.close(); }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      const content = (media as { content?: Uint8Array | Buffer | null }).content;
      if (!content) return missing();
      const dbBytes = new Uint8Array(content);
      if (!isValidMediaPayload(dbBytes, media.bytes, media.mimeType)) return missing();
      void restoreDiskCache(id, dbBytes);
      return new Response(dbBytes, { headers: { ...headers, 'Content-Type': media.mimeType, 'Content-Length': String(dbBytes.length) } });
    }
  } catch (error) {
    if (error instanceof AuthenticationError) return NextResponse.json({ error: error.message }, { status: 401, headers });
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return missing();
    console.error('[МЕДИА] Не удалось прочитать файл');
    return NextResponse.json({ error: 'Не удалось загрузить медиа' }, { status: 503, headers });
  }
}
