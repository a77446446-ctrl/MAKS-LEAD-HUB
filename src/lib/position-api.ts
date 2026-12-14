import 'server-only';

import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { readAiChatCompletion, type AiChatMessage } from '@/lib/ai-chat-completion';

const POSITION_API_ORIGIN = 'https://positionapi.top';
export const POSITION_API_BASE = `${POSITION_API_ORIGIN}/v1`;
const CONFIG_VERSION = 'v1';

export interface PositionApiConfig {
  apiKey: string;
  model: string | null;
  modelTestedAt?: string;
}

export interface PositionApiBalance {
  quota: number;
  used: number;
  remaining: number;
}

export type PositionApiKeyStatus = 'active' | 'inactive' | 'restricted' | 'no-funds' | 'unavailable';

export class PositionApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number, readonly providerStatus?: number) {
    super(message);
    this.status = status;
  }
}

export function isPositionApiKey(value: unknown): value is string {
  return typeof value === 'string' && /^sk-[!-~]{1,509}$/.test(value);
}

export function isPositionApiModel(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/.test(value);
}

function encryptionKey(): Buffer {
  const secret = process.env.AUTH_SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('Для хранения ключа PositionAPI требуется AUTH_SESSION_SECRET');
  }

  return createHmac('sha256', secret).update('position-api-config-v1').digest();
}

export function encryptPositionApiConfig(config: PositionApiConfig): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(config), 'utf8'), cipher.final()]);

  return [CONFIG_VERSION, iv, cipher.getAuthTag(), encrypted]
    .map((part) => typeof part === 'string' ? part : part.toString('base64url'))
    .join('.');
}

export function decryptPositionApiConfig(value: string): PositionApiConfig {
  const [version, iv, tag, encrypted, extra] = value.split('.');
  if (version !== CONFIG_VERSION || !iv || !tag || !encrypted || extra !== undefined) {
    throw new Error('Недопустимый формат настроек PositionAPI');
  }

  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(iv, 'base64url'), {
    authTagLength: 16,
  });
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  const plaintext = Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64url')), decipher.final()]);
  const config = JSON.parse(plaintext.toString('utf8')) as PositionApiConfig | null;
  if (!config || !isPositionApiKey(config.apiKey) || (config.model !== null && !isPositionApiModel(config.model))) {
    throw new Error('Недопустимые настройки PositionAPI');
  }
  if (config.modelTestedAt !== undefined
    && (!config.model || typeof config.modelTestedAt !== 'string' || !Number.isFinite(Date.parse(config.modelTestedAt)))) {
    delete config.modelTestedAt;
  }

  return config;
}

export function positionApiThinkingOption(model: string): { thinking: { type: 'disabled' } } | Record<string, never> {
  return /(?:^|\/)deepseek-(?:v4-(?:pro|flash)|flash)(?:$|[-:])/.test(model) ? { thinking: { type: 'disabled' } } : {};
}

async function positionApiRequest(path: '/v1/models' | '/v1/chat/completions' | '/api/check', apiKey: string, body?: object, timeoutMs = 10_000) {
  const signal = AbortSignal.timeout(timeoutMs);
  let response: Response;
  try {
    response = await fetch(`${POSITION_API_ORIGIN}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        Accept: 'application/json',
        ...(path === '/api/check' ? {} : { Authorization: `Bearer ${apiKey}` }),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
      redirect: 'error',
      signal,
    });
  } catch {
    if (signal.aborted) throw new PositionApiError('PositionAPI не успел ответить. Повторите проверку чуть позже.', 504);
    throw new PositionApiError('Не удалось подключиться к PositionAPI. Повторите проверку чуть позже.', 502);
  }

  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    switch (response.status) {
      case 400:
        throw new PositionApiError('PositionAPI отклонил параметры запроса.', 422);
      case 401:
        throw new PositionApiError('PositionAPI отклонил API-ключ.', 422, response.status);
      case 402:
        throw new PositionApiError('Недостаточно средств в PositionAPI.', 402, response.status);
      case 403:
        throw new PositionApiError(path === '/v1/chat/completions'
          ? 'PositionAPI отклонил запрос к модели (HTTP 403). Проверьте доступ к модели и разрешённые IP для ключа.'
          : 'PositionAPI отказал в доступе (HTTP 403). Проверьте ограничения ключа.', 422, response.status);
      case 404:
        throw new PositionApiError('Модель или метод недоступны в PositionAPI.', 422);
      case 429:
        throw new PositionApiError('PositionAPI ограничил частоту запросов. Повторите позже.', 429);
      case 504:
        throw new PositionApiError('Канал модели PositionAPI не успел ответить. Повторите проверку чуть позже.', 504);
      default:
        throw new PositionApiError(`PositionAPI вернул ошибку HTTP ${response.status}.`, 502);
    }
  }

  try {
    return await response.json() as unknown;
  } catch {
    if (signal.aborted) throw new PositionApiError('PositionAPI не успел передать ответ. Повторите проверку чуть позже.', 504);
    throw new PositionApiError('PositionAPI вернул ответ в неожиданном формате.', 502);
  }
}

export async function getPositionApiModels(apiKey: string): Promise<string[]> {
  const payload = await positionApiRequest('/v1/models', apiKey) as { data?: { id?: unknown }[] } | null;
  if (!Array.isArray(payload?.data)) {
    throw new PositionApiError('PositionAPI не вернул список моделей.', 502);
  }

  return [...new Set(payload.data.map((item) => item?.id).filter(isPositionApiModel))].sort();
}

export async function getPositionApiBalance(apiKey: string): Promise<PositionApiBalance | null> {
  const payload = await positionApiRequest('/api/check', apiKey, { key: apiKey }) as { tokens?: PositionApiBalance | null } | null;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new PositionApiError('PositionAPI вернул некорректные данные баланса.', 502);
  }
  if (payload.tokens == null) return null;

  const { quota, used, remaining } = payload.tokens;
  if (![quota, used, remaining].every(value => Number.isSafeInteger(value) && value >= 0)) {
    throw new PositionApiError('PositionAPI вернул некорректный остаток токенов.', 502);
  }
  return { quota, used, remaining };
}

export async function completeWithPositionApi(apiKey: string, model: string, messages: AiChatMessage[], timeoutMs = 30_000) {
  const payload = await positionApiRequest('/v1/chat/completions', apiKey, {
    model,
    messages,
    max_tokens: 1500,
    ...positionApiThinkingOption(model),
  }, timeoutMs);

  const result = readAiChatCompletion(payload);
  if (!result) throw new PositionApiError('Модель не вернула текстовый ответ.', 502);
  return result;
}

export async function testPositionApiModel(apiKey: string, model: string): Promise<number | null> {
  const { totalTokens } = await completeWithPositionApi(apiKey, model, [{ role: 'user', content: 'Ответь одним словом: OK.' }], 80_000);
  return totalTokens;
}
