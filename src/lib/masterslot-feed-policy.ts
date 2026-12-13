import { timingSafeEqual } from 'node:crypto';

const KEY_PATTERN = /^[0-9a-f]{64}$/i;
const CATEGORY_PATTERN = /^[a-z0-9][a-z0-9_-]{0,79}$/;
const SAFE_LABEL = /^[А-ЯЁ][А-ЯЁ ,()–—-]*$/iu;

export function isValidMasterSlotKey(value: string): boolean {
  return KEY_PATTERN.test(value.trim());
}

export function isValidMasterSlotCategory(value: string): boolean {
  return CATEGORY_PATTERN.test(value.trim());
}

export function safeFeedLabel(value: string): string | null {
  const label = value.trim().replace(/[ \t]+/g, ' ');
  return label.length <= 100 && SAFE_LABEL.test(label) ? label : null;
}

export function masterSlotFeedSettings() {
  const category = process.env.MASTERSLOT_FEED_CATEGORY?.trim() ?? '';
  const city = safeFeedLabel(process.env.MASTERSLOT_FEED_CITY ?? '');
  const token = process.env.MASTERSLOT_FEED_TOKEN?.trim() ?? '';
  if (!CATEGORY_PATTERN.test(category) || !city || !KEY_PATTERN.test(token)) return null;
  return { category, city, token };
}

export function validMasterSlotKey(header: string | null, token: string): boolean {
  const supplied = header?.match(/^Bearer ([0-9a-f]{64})$/i)?.[1];
  return Boolean(supplied && KEY_PATTERN.test(token) && timingSafeEqual(Buffer.from(supplied), Buffer.from(token)));
}
