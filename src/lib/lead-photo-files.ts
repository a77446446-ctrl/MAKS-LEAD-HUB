import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { MAX_IMAGE_BYTES, hasValidImageSignature } from './image-upload.ts';
import { MAX_LEAD_PHOTOS, mediaPath } from './lead-media.ts';

export type ReadyLeadPhoto = {
  id: string;
  mimeType: string;
  bytes: Uint8Array;
  filename: string;
};

export type LeadMediaRecord = {
  id: string;
  mimeType: string;
  bytes: number;
  content?: Uint8Array | Buffer | null;
};

const MIME_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
};

export async function readReadyLeadPhotos(mediaRows: LeadMediaRecord[], maxCount = MAX_LEAD_PHOTOS): Promise<ReadyLeadPhoto[]> {
  const result: ReadyLeadPhoto[] = [];
  for (const media of mediaRows.slice(0, maxCount)) {
    if (!media || media.bytes <= 0 || media.bytes > MAX_IMAGE_BYTES) continue;
    const ext = MIME_EXTENSIONS[media.mimeType];
    if (!ext) continue;
    let resolvedBytes: Uint8Array | null = null;
    try {
      const filePath = mediaPath(media.id);
      if ((await lstat(filePath)).isFile()) {
        const handle = await open(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
        try {
          const stat = await handle.stat();
          if (stat.isFile() && stat.size === media.bytes) {
            const bytes = await handle.readFile();
            if (bytes.length === media.bytes && hasValidImageSignature(bytes, media.mimeType)) {
              resolvedBytes = new Uint8Array(bytes);
            }
          }
        } finally {
          await handle.close();
        }
      }
    } catch {
      // Если файла нет на диске после деплоя, пробуем резервную копию из БД.
    }
    if (!resolvedBytes && media.content) {
      const buffer = Buffer.from(media.content);
      if (buffer.length === media.bytes && hasValidImageSignature(buffer, media.mimeType)) {
        resolvedBytes = new Uint8Array(buffer);
      }
    }
    if (resolvedBytes) {
      result.push({
        id: media.id,
        mimeType: media.mimeType,
        bytes: resolvedBytes,
        filename: `photo-${result.length + 1}.${ext}`,
      });
    }
  }
  return result;
}
