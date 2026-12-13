import 'server-only';
import { fetch as undiciFetch, FormData as UndiciFormData, ProxyAgent } from 'undici';

const ALLOWED_URLS = new Set([
  'https://oauth.telegram.org/token',
  'https://oauth.telegram.org/.well-known/jwks.json',
]);
const BOT_METHODS = ['sendMessage', 'sendPhoto', 'getMe', 'getChat', 'getChatMember'] as const;
const BEFORE_SEND_ERRORS = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT']);

export type TelegramBotMethod = typeof BOT_METHODS[number];

export class TelegramTransportError extends Error {
  constructor(message: string, readonly requestNotSent: boolean) {
    super(message);
  }
}

interface TelegramRequestOptions {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: URLSearchParams | UndiciFormData | FormData | string;
  signal?: AbortSignal;
  cache?: 'no-store';
}

function isMultipartFormData(body: unknown): body is UndiciFormData | FormData {
  return (typeof UndiciFormData === 'function' && body instanceof UndiciFormData)
    || (typeof globalThis.FormData === 'function' && body instanceof globalThis.FormData);
}

let cachedProxy: { value: string; agent: ProxyAgent } | undefined;

function getTelegramProxy(): ProxyAgent | undefined {
  const value = (process.env.TELEGRAM_PROXY_URL || '').trim();
  if (cachedProxy?.value === value) return cachedProxy.agent;

  let agent: ProxyAgent | undefined;
  if (value) {
    try {
      const url = new URL(value);
      if (!['http:', 'https:'].includes(url.protocol) || url.pathname !== '/' || url.search || url.hash) {
        throw new Error();
      }
      const username = decodeURIComponent(url.username);
      const password = decodeURIComponent(url.password);
      if (password && !username) throw new Error();
      agent = new ProxyAgent({
        uri: url.origin,
        ...(username ? { token: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}` } : {}),
      });
    } catch {
      // Адрес прокси может содержать пароль; исходную ошибку не выводим.
      throw new TelegramTransportError('TELEGRAM_PROXY_URL должен содержать корректный адрес HTTP/HTTPS-прокси', true);
    }
  }

  const previous = cachedProxy;
  cachedProxy = agent ? { value, agent } : undefined;
  if (previous) void previous.agent.close().catch(() => {});
  return agent;
}

async function requestTelegram(url: string, { body, ...options }: TelegramRequestOptions): Promise<Pick<Response, 'ok' | 'status' | 'json'>> {
  const agent = getTelegramProxy();
  const request = {
    ...options,
    signal: options.signal ?? AbortSignal.timeout(20_000),
    redirect: 'error' as const,
  };
  try {
    // Агент задан только для этих запросов; глобальные сетевые настройки не меняются.
    if (agent || isMultipartFormData(body)) {
      return await undiciFetch(url, { ...request, body: body as Parameters<typeof undiciFetch>[1] extends infer O ? O extends { body?: infer B } ? B : never : never, dispatcher: agent });
    }
    return await fetch(url, { ...request, body: body as RequestInit['body'] });
  } catch (error) {
    type NetworkError = Error & { code?: string };
    let cause = error as NetworkError | undefined;
    // Undici может обернуть отказ CONNECT в DOMException и TypeError.
    for (let depth = 0; depth < 3 && cause instanceof Error && typeof cause.code !== 'string'; depth++) {
      cause = cause.cause as NetworkError | undefined;
    }
    // Если CONNECT отклонён, запрос к Telegram через туннель ещё не ушёл.
    const refusedTunnel = Boolean(agent && cause?.code === 'UND_ERR_ABORTED'
      && /^Proxy response \(\d{3}\) !== 200 when HTTP Tunneling$/.test(cause.message ?? ''));
    const requestNotSent = refusedTunnel || (cause?.code !== undefined && BEFORE_SEND_ERRORS.has(cause.code));
    const message = agent
      ? 'Не удалось соединиться с Telegram через прокси. Проверьте доступность, авторизацию и разрешение CONNECT к Telegram.'
      : 'Не удалось соединиться с Telegram напрямую. Проверьте сеть или настройте TELEGRAM_PROXY_URL.';
    throw new TelegramTransportError(message, requestNotSent);
  }
}

export async function fetchTelegram(url: string, options: TelegramRequestOptions = {}) {
  if (!ALLOWED_URLS.has(url)) throw new Error('Недопустимый адрес запроса Telegram');
  return requestTelegram(url, options);
}

export async function fetchTelegramBot(token: string, method: TelegramBotMethod, body: object | UndiciFormData | FormData, signal: AbortSignal) {
  if (!BOT_METHODS.includes(method)) throw new TelegramTransportError('Недопустимый метод Telegram Bot API.', true);
  const botToken = encodeURIComponent(token).replace('%3A', ':');
  return requestTelegram(`https://api.telegram.org/bot${botToken}/${method}`, {
    method: 'POST',
    ...(isMultipartFormData(body) ? { body } : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    signal, cache: 'no-store',
  });
}
