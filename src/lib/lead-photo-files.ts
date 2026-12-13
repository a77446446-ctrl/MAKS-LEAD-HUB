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
    try {
      const filePath = mediaPath(media.id);
      if (!(await lstat(filePath)).isFile()) continue;
      const handle = await open(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size !== media.bytes) continue;
        const bytes = await handle.readFile();
        if (bytes.length !== media.bytes || !hasValidImageSignature(bytes, media.mimeType)) continue;
        result.push({
          id: media.id,
          mimeType: media.mimeType,
          bytes: new Uint8Array(bytes),
          filename: `photo-${result.length + 1}.${ext}`,
        });
      } finally {
        await handle.close();
      }
    } catch {
      // Если отдельный файл удалён при очистке, пропускаем его и читаем остальные.
    }
  }
  return result;
}
