import { INDEXNOW_KEY_PATTERN, isLocalOrTestHost, normalizeSiteUrl } from '@/lib/seo';

export const INDEXNOW_ENDPOINTS = [
  { name: 'Яндекс IndexNow', url: 'https://yandex.com/indexnow' },
  { name: 'IndexNow.org', url: 'https://api.indexnow.org/indexnow' },
] as const;

export interface IndexNowPayload {
  host: string;
  key: string;
  keyLocation: string;
  urlList: string[];
}

export interface IndexNowEndpointResult {
  endpoint: string;
  ok: boolean;
  status: number | null;
  error?: string;
}

export interface IndexNowSubmitResult {
  submitted: boolean;
  skippedReason?: string;
  urlCount: number;
  results: IndexNowEndpointResult[];
}

export function buildIndexNowPayload(baseUrl: string, key: string, urls: string[]): IndexNowPayload | null {
  const trimmedKey = key.trim();
  if (!INDEXNOW_KEY_PATTERN.test(trimmedKey)) return null;

  const normalizedOrigin = normalizeSiteUrl(baseUrl);
  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(normalizedOrigin);
  } catch {
    return null;
  }

  if (parsedOrigin.protocol !== 'https:' || isLocalOrTestHost(parsedOrigin.host)) {
    return null;
  }

  const uniqueUrls = new Set<string>();
  for (const candidate of urls) {
    try {
      const resolved = new URL(candidate, normalizedOrigin);
      if (resolved.protocol === 'https:' && resolved.host === parsedOrigin.host) {
        uniqueUrls.add(resolved.toString());
        if (uniqueUrls.size >= 100) break;
      }
    } catch {
      continue;
    }
  }

  if (uniqueUrls.size === 0) return null;

  return {
    host: parsedOrigin.host,
    key: trimmedKey,
    keyLocation: `${normalizedOrigin}/${trimmedKey}.txt`,
    urlList: Array.from(uniqueUrls),
  };
}

export async function submitIndexNow(
  params: {
    baseUrl: string;
    key: string;
    urls: string[];
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
  },
): Promise<IndexNowSubmitResult> {
  const trimmedKey = params.key.trim();
  if (!trimmedKey) {
    return { submitted: false, skippedReason: 'Ключ IndexNow не задан в настройках.', urlCount: 0, results: [] };
  }
  if (!INDEXNOW_KEY_PATTERN.test(trimmedKey)) {
    return { submitted: false, skippedReason: 'Ключ IndexNow имеет некорректный формат.', urlCount: 0, results: [] };
  }

  const normalizedOrigin = normalizeSiteUrl(params.baseUrl);
  try {
    const parsed = new URL(normalizedOrigin);
    if (parsed.protocol !== 'https:' || isLocalOrTestHost(parsed.host)) {
      return {
        submitted: false,
        skippedReason: 'Отправка пропущена для локального или тестового домена.',
        urlCount: 0,
        results: [],
      };
    }
  } catch {
    return { submitted: false, skippedReason: 'Некорректный адрес сайта.', urlCount: 0, results: [] };
  }

  const payload = buildIndexNowPayload(normalizedOrigin, trimmedKey, params.urls);
  if (!payload) {
    return { submitted: false, skippedReason: 'Нет валидных публичных HTTPS-адресов для отправки.', urlCount: 0, results: [] };
  }

  const fetchFn = params.fetchImpl || fetch;
  const timeoutMs = Math.max(1000, Math.min(6000, params.timeoutMs ?? 5500));

  const results = await Promise.all(
    INDEXNOW_ENDPOINTS.map(async (target): Promise<IndexNowEndpointResult> => {
      try {
        const response = await fetchFn(target.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
          body: JSON.stringify(payload),
          cache: 'no-store',
          redirect: 'error',
          signal: AbortSignal.timeout(timeoutMs),
        });
        await response.body?.cancel().catch(() => undefined);
        const ok = response.status === 200 || response.status === 202;
        return {
          endpoint: target.name,
          ok,
          status: response.status,
          ...(ok ? {} : { error: `HTTP ${response.status}` }),
        };
      } catch (error) {
        return {
          endpoint: target.name,
          ok: false,
          status: null,
          error: error instanceof Error && error.name === 'TimeoutError' ? 'Тайм-аут запроса' : 'Сетевая ошибка',
        };
      }
    }),
  );

  return {
    submitted: results.some((item) => item.ok),
    urlCount: payload.urlList.length,
    results,
  };
}
