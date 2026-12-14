import 'server-only';

import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import {
  isValidMasterSlotCategory,
  isValidMasterSlotKey,
  masterSlotFeedSettings,
  normalizeMasterSlotCategory,
  safeFeedLabel,
} from '@/lib/masterslot-feed-policy';
import { prisma } from '@/lib/prisma';
import { MASTERSLOT_FEED_SETTING_KEY } from '@/lib/security/secret-mask';

const CONFIG_VERSION = 'v1';

export interface StoredMasterSlotConfig {
  enabled: boolean;
  token: string;
  category: string;
  city: string;
  allCities?: boolean;
}

export interface MasterSlotAdminState {
  enabled: boolean;
  hasToken: boolean;
  category: string;
  city: string;
  allCities: boolean;
  source: 'db' | 'env' | 'none';
  error?: string;
}

export class MasterSlotConfigError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function encryptionKey(): Buffer {
  const secret = process.env.AUTH_SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new MasterSlotConfigError('Для хранения ключа интеграции требуется AUTH_SESSION_SECRET', 500);
  }
  return createHmac('sha256', secret).update('masterslot-feed-config-v1').digest();
}

export function encryptMasterSlotConfig(config: StoredMasterSlotConfig): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(config), 'utf8'), cipher.final()]);

  return [CONFIG_VERSION, iv, cipher.getAuthTag(), encrypted]
    .map((part) => (typeof part === 'string' ? part : part.toString('base64url')))
    .join('.');
}

export function decryptMasterSlotConfig(value: string): StoredMasterSlotConfig {
  const [version, iv, tag, encrypted, extra] = value.split('.');
  if (version !== CONFIG_VERSION || !iv || !tag || !encrypted || extra !== undefined) {
    throw new Error('Недопустимый формат настроек интеграции MasterSlot');
  }

  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(iv, 'base64url'), {
    authTagLength: 16,
  });
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  const plaintext = Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64url')), decipher.final()]);
  const parsed = JSON.parse(plaintext.toString('utf8')) as Partial<StoredMasterSlotConfig> | null;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Некорректные настройки интеграции MasterSlot');
  }
  const rawCity = typeof parsed.city === 'string' ? parsed.city.trim() : '';
  const allCities = parsed.allCities === true || rawCity === '*';
  return {
    enabled: Boolean(parsed.enabled),
    token: typeof parsed.token === 'string' ? parsed.token.trim() : '',
    category: typeof parsed.category === 'string' ? normalizeMasterSlotCategory(parsed.category) : '',
    city: allCities ? '' : rawCity,
    allCities,
  };
}

export async function loadMasterSlotFeedSettings(): Promise<{ category: string; city: string; allCities: boolean; token: string } | null> {
  const row = await prisma.setting.findUnique({
    where: { key: MASTERSLOT_FEED_SETTING_KEY },
    select: { value: true },
  });

  if (row?.value) {
    try {
      const config = decryptMasterSlotConfig(row.value);
      if (!config.enabled) return null;
      const city = config.allCities ? '' : safeFeedLabel(config.city);
      if (!isValidMasterSlotKey(config.token) || !isValidMasterSlotCategory(config.category) || (!config.allCities && !city)) {
        return null;
      }
      return { category: config.category, city: city ?? '', allCities: config.allCities === true, token: config.token };
    } catch {
      return null;
    }
  }

  return masterSlotFeedSettings();
}

export async function getMasterSlotAdminState(): Promise<MasterSlotAdminState> {
  const row = await prisma.setting.findUnique({
    where: { key: MASTERSLOT_FEED_SETTING_KEY },
    select: { value: true },
  });

  if (row?.value) {
    try {
      const config = decryptMasterSlotConfig(row.value);
      return {
        enabled: config.enabled,
        hasToken: isValidMasterSlotKey(config.token),
        category: config.category,
        city: config.city,
        allCities: config.allCities === true,
        source: 'db',
      };
    } catch {
      return {
        enabled: false,
        hasToken: false,
        category: '',
        city: '',
        allCities: false,
        source: 'db',
        error: 'Сохранённые настройки не удалось открыть. Введите ключ и сохраните заново.',
      };
    }
  }

  const envSettings = masterSlotFeedSettings();
  if (envSettings) {
    return {
      enabled: true,
      hasToken: true,
      category: envSettings.category,
      city: envSettings.city,
      allCities: envSettings.allCities,
      source: 'env',
    };
  }

  return {
    enabled: false,
    hasToken: false,
    category: 'all',
    city: '',
    allCities: true,
    source: 'none',
  };
}

export async function saveMasterSlotAdminConfig(input: {
  enabled: boolean;
  token?: string;
  clearToken?: boolean;
  category: string;
  city: string;
  allCities: boolean;
}): Promise<MasterSlotAdminState> {
  let existingToken = '';
  const row = await prisma.setting.findUnique({
    where: { key: MASTERSLOT_FEED_SETTING_KEY },
    select: { value: true },
  });
  if (row?.value) {
    try {
      existingToken = decryptMasterSlotConfig(row.value).token;
    } catch {
      existingToken = '';
    }
  } else {
    existingToken = masterSlotFeedSettings()?.token ?? '';
  }

  const rawToken = typeof input.token === 'string' ? input.token.trim() : '';
  let nextToken = existingToken;
  if (input.clearToken) {
    nextToken = '';
  } else if (rawToken) {
    if (!isValidMasterSlotKey(rawToken)) {
      throw new MasterSlotConfigError('Секретный ключ должен состоять ровно из 64 символов (0–9, a–f).', 400);
    }
    nextToken = rawToken.toLowerCase();
  }

  const category = typeof input.category === 'string' ? normalizeMasterSlotCategory(input.category) : '';
  if (category && !isValidMasterSlotCategory(category)) {
    throw new MasterSlotConfigError('Выберите корректную категорию.', 400);
  }

  const rawCity = typeof input.city === 'string' ? input.city.trim() : '';
  const allCities = Boolean(input.allCities);
  const safeCity = allCities ? '' : rawCity ? safeFeedLabel(rawCity) : '';
  if (!allCities && rawCity && !safeCity) {
    throw new MasterSlotConfigError('Укажите корректное название города на русском языке.', 400);
  }

  const nextEnabled = input.clearToken ? false : Boolean(input.enabled);
  if (nextEnabled) {
    if (!isValidMasterSlotKey(nextToken)) {
      throw new MasterSlotConfigError('Чтобы включить выдачу, вставьте или сгенерируйте секретный ключ (64 символа).', 400);
    }
    if (!category) {
      throw new MasterSlotConfigError('Чтобы включить выдачу, выберите категорию.', 400);
    }
    if (!allCities && !safeCity) {
      throw new MasterSlotConfigError('Чтобы включить выдачу, выберите город или режим «Все города».', 400);
    }
  }

  const stored: StoredMasterSlotConfig = {
    enabled: nextEnabled,
    token: nextToken,
    category,
    city: safeCity || '',
    allCities,
  };

  const value = encryptMasterSlotConfig(stored);
  await prisma.setting.upsert({
    where: { key: MASTERSLOT_FEED_SETTING_KEY },
    update: { value },
    create: { key: MASTERSLOT_FEED_SETTING_KEY, value },
  });

  return {
    enabled: stored.enabled,
    hasToken: isValidMasterSlotKey(stored.token),
    category: stored.category,
    city: stored.city,
    allCities: stored.allCities === true,
    source: 'db',
  };
}
