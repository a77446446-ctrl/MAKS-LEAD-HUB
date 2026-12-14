import { timingSafeEqual } from 'node:crypto';

const KEY_PATTERN = /^[0-9a-f]{64}$/i;
const CATEGORY_PATTERN = /^[a-z0-9][a-z0-9_-]{0,79}$/;
const SAFE_LABEL = /^[А-ЯЁ][А-ЯЁ ,()–—-]*$/iu;
export const ALL_MASTER_SLOT_CATEGORIES = 'all';

export function normalizeMasterSlotCategory(value: string): string {
  const category = value.trim();
  // Раньше пункт «Все лиды» сохранялся как slug тарифа GLOBAL_PRO.
  return category === 'global_pro' ? ALL_MASTER_SLOT_CATEGORIES : category;
}

export function isValidMasterSlotKey(value: string): boolean {
  return KEY_PATTERN.test(value.trim());
}

export function isValidMasterSlotCategory(value: string): boolean {
  const category = normalizeMasterSlotCategory(value);
  return category === ALL_MASTER_SLOT_CATEGORIES || CATEGORY_PATTERN.test(category);
}

export function safeFeedLabel(value: string): string | null {
  const label = value.trim().replace(/[ \t]+/g, ' ');
  return label.length <= 100 && SAFE_LABEL.test(label) ? label : null;
}

export function masterSlotFeedSettings() {
  const category = normalizeMasterSlotCategory(process.env.MASTERSLOT_FEED_CATEGORY ?? '');
  const rawCity = (process.env.MASTERSLOT_FEED_CITY ?? '').trim();
  const allCities = rawCity === '*' || rawCity.toLowerCase() === 'all';
  const city = allCities ? '' : safeFeedLabel(rawCity);
  const token = process.env.MASTERSLOT_FEED_TOKEN?.trim() ?? '';
  if (!isValidMasterSlotCategory(category) || (!allCities && !city) || !KEY_PATTERN.test(token)) return null;
  return { category, city: city ?? '', allCities, token };
}

export function validMasterSlotKey(header: string | null, token: string): boolean {
  const supplied = header?.match(/^Bearer ([0-9a-f]{64})$/i)?.[1];
  if (!supplied || !KEY_PATTERN.test(token)) return false;
  const suppliedBytes = Buffer.from(supplied.toLowerCase(), 'hex');
  const tokenBytes = Buffer.from(token.toLowerCase(), 'hex');
  return timingSafeEqual(suppliedBytes, tokenBytes);
}
