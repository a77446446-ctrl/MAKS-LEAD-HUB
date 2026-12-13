import 'server-only';
import { cache } from 'react';
import { prisma } from '@/lib/prisma';
import { BRANDING_SETTING_KEY, brandingFromStorage, DEFAULT_BRANDING } from '@/lib/branding';

export const getBrandingKey = () => BRANDING_SETTING_KEY;

export async function readBrandingForKey(key: string) {
  const row = await prisma.setting.findUnique({ where: { key }, select: { value: true } });
  return brandingFromStorage(row?.value);
}

const BRANDING_CACHE_TTL_MS = 30_000;
let cachedBranding: { value: ReturnType<typeof brandingFromStorage>; expiresAt: number } | null = null;

export const getBranding = cache(async () => {
  if (!process.env.DATABASE_URL) return { ...DEFAULT_BRANDING };
  if (cachedBranding && cachedBranding.expiresAt > Date.now()) {
    return cachedBranding.value;
  }
  try {
    const value = await readBrandingForKey(await getBrandingKey());
    cachedBranding = { value, expiresAt: Date.now() + BRANDING_CACHE_TTL_MS };
    return value;
  } catch {
    console.error('[БРЕНД] Настройки временно недоступны');
    return cachedBranding?.value ?? { ...DEFAULT_BRANDING };
  }
});
