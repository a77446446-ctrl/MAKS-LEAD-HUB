import { timingSafeEqual } from 'node:crypto';

const KEY_PATTERN = /^[0-9a-f]{64}$/i;
const CATEGORY_PATTERN = /^[a-z0-9][a-z0-9_-]{0,79}$/;
const SAFE_LABEL = /^[А-ЯЁA-Z0-9«"'][А-ЯЁA-Z0-9 ,.!?:;/+№%«»"'()–—-]*$/iu;
const DOMAIN_IN_LABEL = /(?:^|[\s(«"'])(?:[a-z0-9-]{2,}|[а-яё0-9-]{2,})\.(?:рф|ru|su|com|net|org|me|io|by|kz|ua|info|biz|pro|online|site|shop|app|dev|xyz|club)(?=$|[^\p{L}\p{N}])/iu;
const PHONE_IN_LABEL = /(?:\+?\d[\s().–—-]*){7,}\d/u;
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
  if (/[\r\n\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) return null;
  const label = value.trim().replace(/[ \t]+/g, ' ');
  if (!label || label.length > 140 || !SAFE_LABEL.test(label)) return null;
  if (/https?:\/\/|www\.|t\.me\/|vk\.com\/|max\.ru\//iu.test(label)) return null;
  if (DOMAIN_IN_LABEL.test(label) || PHONE_IN_LABEL.test(label)) return null;
  return label;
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
