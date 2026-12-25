import 'server-only';

import { spawn } from 'child_process';
import { randomUUID } from 'crypto';
import path from 'path';
import { prisma } from '@/lib/prisma';
import { normalizeMaxChatUrl } from '@/lib/max-chat-url';
import {
  assertSessionId,
  decryptParserSession,
  decryptProxyUrl,
  encryptParserSession,
  parserSessionDirectory,
  sessionFileExists,
  synchronizeParserSessionFiles,
} from '@/lib/parser-accounts';
import { parserPythonExecutable, parserPythonSpawnError } from '@/lib/python-runtime';

const GOOGLE_URL = 'https://customsearch.googleapis.com/customsearch/v1';
const VK_URL = 'https://api.vk.com/method/newsfeed.search';
const LEASE_ID = 'max-chat-discovery';
const DETECTIVE_SETTINGS_KEY = 'max_detective_settings';
const DETECTIVE_VK_TOKEN_KEY = 'max_detective_vk_token_encrypted';
const URL_PATTERN = /(?:https?:\/\/)?(?:web\.)?max\.ru\/[\p{L}\p{N}._~!$&()*+,;=:@%/?#-]+/giu;
const BLOCKED_PATHS = new Set(['login', 'download', 'support', 'privacy', 'terms', 'about', 'u', 'a', 'settings', 'calls', 'contacts']);
const DEFAULT_QUERIES = [
  'ЖК',
  'Коттеджный',
  'СНТ',
  'Подслушано',
  'Мастер на час',
  'Ремонт квартир',
];

type Provider = 'MAX' | 'GOOGLE' | 'VK' | 'SEED' | 'MANUAL';
type Candidate = { url: string; name: string | null; provider: Provider; source: string | null; score: number };
type Stats = { skipped: boolean; queries: number; candidates: number; inserted: number; activated: number; updated: number; errors: string[] };
export type DiscoveryResult = Stats & { success: boolean; message: string };
export type DetectiveFilterSettings = {
  minMembers: number;
  excludeNews: boolean;
  excludeMasterCards: boolean;
  onlyOrderKeywords: boolean;
  onlyGroupChats: boolean;
};

export type DetectiveSettings = DetectiveFilterSettings & {
  queries: string[];
  useMaxSearch: boolean;
  useVkSearch: boolean;
};

const DEFAULT_FILTERS: DetectiveFilterSettings = {
  minMembers: 300,
  excludeNews: true,
  excludeMasterCards: true,
  onlyOrderKeywords: false,
  onlyGroupChats: true,
};

const NEWS_TITLE_RE = /(?:^|[\s|•/—-])(?:новости|чп|дтп|сми|происшеств\w*|афиша|погода|гороскоп|политика|криминал)(?:$|[\s|•/—-])/iu;
const MASTER_CARD_TITLE_RE = /(?:фотоотч[её]т|портфолио|укладка\s+плитки|мастер\s+по\s+ремонту|студия\s+ремонта|бригада|застройщик|все\s+о\s+фундаменте|сделаю\s+ремонт|ремонт\s+под\s+ключ)/iu;
const ORDER_COMMUNITY_TITLE_RE = /(?:чат|сосед\w*|жител\w*|жк|снт|днп|кп|пос[её]л\w*|новостройк\w*|объявлен\w*|барахолк\w*|доска|подслушано|шабашк\w*|подработк\w*|заказ\w*|услуг\w*|биржа|поиск|разнорабоч\w*|ваканси\w*)/iu;

export function matchesDetectiveFilters(
  item: { url?: string; name: string | null; members: number },
  filters: DetectiveFilterSettings,
): boolean {
  if (filters.onlyGroupChats && item.url && !/\/join\//i.test(item.url)) {
    return false;
  }
  const minMembers = Math.max(0, Math.min(100_000, Math.trunc(filters.minMembers || 0)));
  if (minMembers > 0 && item.members > 0 && item.members < minMembers) {
    return false;
  }
  const title = (item.name || '').trim();
  if (title) {
    if (filters.excludeNews && NEWS_TITLE_RE.test(title) && !/(?:объявлен|барахолк|подслушано|чат)/iu.test(title)) {
      return false;
    }
    if (filters.excludeMasterCards && MASTER_CARD_TITLE_RE.test(title) && !/(?:заказ|биржа|шабашк|подработк|чат|объявлен)/iu.test(title)) {
      return false;
    }
    if (filters.onlyOrderKeywords && !ORDER_COMMUNITY_TITLE_RE.test(title)) {
      return false;
    }
  }
  return true;
}

function normalizeMinMembers(value: unknown, fallback: number): number {
  const num = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(50_000, Math.trunc(num)));
}

type MaxWorkerPayload = {
  status?: string;
  queries_run?: number;
  candidates?: Array<{ url?: unknown; name?: unknown; members?: unknown; query?: unknown }>;
  error?: unknown;
};

function envInt(name: string, fallback: number, min: number, max: number): number {
  const value = Number.parseInt(process.env[name] || '', 10);
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

function text(value: unknown, limit: number): string | null {
  if (typeof value !== 'string') return null;
  const result = value.replace(/\s+/g, ' ').trim();
  return result ? result.slice(0, limit) : null;
}

function safeError(error: unknown): string {
  return (error instanceof Error ? error.message : String(error))
    .replace(/([?&](?:key|access_token)=)[^&\s]+/gi, '$1***')
    .replace(/(Bearer\s+)[^\s]+/gi, '$1***')
    .replace(/\b(?:https?|socks5h?):\/\/[^\s]+/gi, '[proxy скрыт]')
    .slice(0, 500);
}

export function normalizeDetectiveQueries(input: unknown): string[] {
  const rawItems: string[] = [];
  if (Array.isArray(input)) {
    for (const item of input) {
      if (typeof item === 'string') rawItems.push(...item.split(/[\r\n|]+/));
    }
  } else if (typeof input === 'string') {
    rawItems.push(...input.split(/[\r\n|]+/));
  }

  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of rawItems) {
    const cleaned = raw.replace(/\s+/g, ' ').trim().slice(0, 100);
    if (cleaned.length < 2) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push(cleaned);
    if (normalized.length >= 20) break;
  }
  return normalized;
}

export async function getDetectiveSettings(): Promise<DetectiveSettings> {
  const fallbackQueries = normalizeDetectiveQueries(process.env.DISCOVERY_QUERIES || DEFAULT_QUERIES);
  try {
    const row = await prisma.setting.findUnique({ where: { key: DETECTIVE_SETTINGS_KEY } });
    if (row?.value) {
      const parsed = JSON.parse(row.value) as Partial<DetectiveSettings>;
      const queries = normalizeDetectiveQueries(parsed?.queries);
      return {
        queries: queries.length > 0 ? queries : fallbackQueries,
        useMaxSearch: typeof parsed?.useMaxSearch === 'boolean' ? parsed.useMaxSearch : true,
        useVkSearch: typeof parsed?.useVkSearch === 'boolean' ? parsed.useVkSearch : true,
        minMembers: normalizeMinMembers(parsed?.minMembers, DEFAULT_FILTERS.minMembers),
        excludeNews: typeof parsed?.excludeNews === 'boolean' ? parsed.excludeNews : DEFAULT_FILTERS.excludeNews,
        excludeMasterCards: typeof parsed?.excludeMasterCards === 'boolean' ? parsed.excludeMasterCards : DEFAULT_FILTERS.excludeMasterCards,
        onlyOrderKeywords: typeof parsed?.onlyOrderKeywords === 'boolean' ? parsed.onlyOrderKeywords : DEFAULT_FILTERS.onlyOrderKeywords,
        onlyGroupChats: typeof parsed?.onlyGroupChats === 'boolean' ? parsed.onlyGroupChats : DEFAULT_FILTERS.onlyGroupChats,
      };
    }
  } catch {
    // Используем настройки по умолчанию при повреждённом JSON.
  }
  return { queries: fallbackQueries, useMaxSearch: true, useVkSearch: true, ...DEFAULT_FILTERS };
}

export async function saveDetectiveSettings(input: {
  queries?: unknown;
  useMaxSearch?: unknown;
  useVkSearch?: unknown;
  minMembers?: unknown;
  excludeNews?: unknown;
  excludeMasterCards?: unknown;
  onlyOrderKeywords?: unknown;
  onlyGroupChats?: unknown;
}): Promise<DetectiveSettings> {
  const current = await getDetectiveSettings();
  const nextQueries = input.queries !== undefined ? normalizeDetectiveQueries(input.queries) : current.queries;
  const next: DetectiveSettings = {
    queries: nextQueries.length > 0 ? nextQueries : DEFAULT_QUERIES,
    useMaxSearch: typeof input.useMaxSearch === 'boolean' ? input.useMaxSearch : current.useMaxSearch,
    useVkSearch: typeof input.useVkSearch === 'boolean' ? input.useVkSearch : current.useVkSearch,
    minMembers: input.minMembers !== undefined ? normalizeMinMembers(input.minMembers, current.minMembers) : current.minMembers,
    excludeNews: typeof input.excludeNews === 'boolean' ? input.excludeNews : current.excludeNews,
    excludeMasterCards: typeof input.excludeMasterCards === 'boolean' ? input.excludeMasterCards : current.excludeMasterCards,
    onlyOrderKeywords: typeof input.onlyOrderKeywords === 'boolean' ? input.onlyOrderKeywords : current.onlyOrderKeywords,
    onlyGroupChats: typeof input.onlyGroupChats === 'boolean' ? input.onlyGroupChats : current.onlyGroupChats,
  };
  await prisma.setting.upsert({
    where: { key: DETECTIVE_SETTINGS_KEY },
    create: { key: DETECTIVE_SETTINGS_KEY, value: JSON.stringify(next) },
    update: { value: JSON.stringify(next) },
  });
  return next;
}

async function resolveDetectiveVkToken(): Promise<string | null> {
  try {
    const row = await prisma.setting.findUnique({ where: { key: DETECTIVE_VK_TOKEN_KEY } });
    if (row?.value) {
      const clear = decryptParserSession(row.value).trim();
      if (clear) return clear;
    }
  } catch {
    // Фолбэк на переменную окружения.
  }
  return process.env.DISCOVERY_VK_TOKEN?.trim() || null;
}

export async function hasDetectiveVkToken(): Promise<boolean> {
  return Boolean(await resolveDetectiveVkToken());
}

export async function saveDetectiveVkToken(rawToken: unknown): Promise<boolean> {
  const clean = typeof rawToken === 'string' ? rawToken.trim() : '';
  if (!clean) {
    await prisma.setting.deleteMany({ where: { key: DETECTIVE_VK_TOKEN_KEY } });
    return false;
  }
  if (clean.length < 16 || clean.length > 512 || /\s/.test(clean)) {
    throw new Error('Некорректный формат токена ВКонтакте');
  }
  const encrypted = encryptParserSession(clean);
  await prisma.setting.upsert({
    where: { key: DETECTIVE_VK_TOKEN_KEY },
    create: { key: DETECTIVE_VK_TOKEN_KEY, value: encrypted },
    update: { value: encrypted },
  });
  return true;
}

export async function hasActiveMaxAccountForDiscovery(): Promise<boolean> {
  const count = await prisma.maksAccount.count({
    where: { active: true, status: { in: ['ACTIVE', 'COOLDOWN', 'PROXY_ERROR'] } },
  });
  return count > 0;
}

export function normalizeDiscoveredChatUrl(value: unknown): string {
  const url = new URL(normalizeMaxChatUrl(value));
  const first = url.pathname.split('/').filter(Boolean)[0]?.toLowerCase();
  if (!first || BLOCKED_PATHS.has(first)) throw new Error('Ссылка не ведёт на публичный объект MAX');
  for (const key of [...url.searchParams.keys()]) {
    if (key.toLowerCase().startsWith('utm_') || ['yclid', 'gclid'].includes(key)) url.searchParams.delete(key);
  }
  return url.toString();
}

export function extractMaxChatUrls(value: unknown): string[] {
  if (typeof value !== 'string') return [];
  const result = new Set<string>();
  for (const match of value.slice(0, 250_000).matchAll(URL_PATTERN)) {
    try { result.add(normalizeDiscoveredChatUrl(match[0].replace(/[),.;!?]+$/u, ''))); } catch { /* пропускаем */ }
  }
  return [...result].slice(0, 100);
}

async function json(url: URL): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), envInt('DISCOVERY_HTTP_TIMEOUT_MS', 10_000, 2_000, 30_000));
  try {
    const response = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'MAKS-LEAD-HUB/1.0' },
      cache: 'no-store', redirect: 'error', signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Провайдер вернул HTTP ${response.status}`);
    const body = await response.text();
    if (Buffer.byteLength(body) > 2 * 1024 * 1024) throw new Error('Ответ провайдера превышает лимит');
    return JSON.parse(body) as unknown;
  } finally { clearTimeout(timer); }
}

function fromText(value: unknown, base: Omit<Candidate, 'url'>): Candidate[] {
  return extractMaxChatUrls(value).map((url) => ({ ...base, url }));
}

async function google(query: string): Promise<Candidate[]> {
  const key = process.env.DISCOVERY_GOOGLE_API_KEY?.trim();
  const cx = process.env.DISCOVERY_GOOGLE_CX?.trim();
  if (!key || !cx) return [];
  const scopedQuery = /\bsite:max\.ru\b/i.test(query) ? query : `site:max.ru ${query}`;
  const url = new URL(GOOGLE_URL);
  url.search = new URLSearchParams({ key, cx, q: scopedQuery, num: '10', safe: 'active', gl: 'ru' }).toString();
  const payload = await json(url) as { items?: Array<{ link?: unknown; title?: unknown; snippet?: unknown }> };
  return (payload.items || []).flatMap((item) => {
    const name = text(item.title, 160);
    const source = text(item.link, 1000);
    return [
      ...fromText(item.link, { provider: 'GOOGLE', name, source, score: 95 }),
      ...fromText(`${String(item.title || '')} ${String(item.snippet || '')}`, { provider: 'GOOGLE', name, source, score: 82 }),
    ];
  });
}

async function vk(query: string, filters: DetectiveFilterSettings, explicitToken?: string | null): Promise<Candidate[]> {
  const token = (explicitToken || process.env.DISCOVERY_VK_TOKEN || '').trim();
  if (!token) return [];
  const prefix = filters.onlyGroupChats ? 'max.ru/join' : 'max.ru';
  const scopedQuery = /\bmax\.ru\b/i.test(query) ? query : `${prefix} ${query}`;
  const url = new URL(VK_URL);
  url.search = new URLSearchParams({ access_token: token, v: process.env.DISCOVERY_VK_API_VERSION || '5.199', q: scopedQuery, count: '100' }).toString();
  const payload = await json(url) as { error?: { error_msg?: unknown }; response?: { items?: unknown[] } };
  if (payload.error) throw new Error(`VK API: ${text(payload.error.error_msg, 200) || 'неизвестная ошибка'}`);
  return (payload.response?.items || []).flatMap((item) => {
    const row = item && typeof item === 'object' ? item as Record<string, unknown> : {};
    const body = text(row.text, 100_000) || '';
    const source = typeof row.source_id === 'number' && typeof row.id === 'number' ? `VK «${query}» · https://vk.com/wall${row.source_id}_${row.id}` : `VK «${query}»`;
    const name = text(body, 140);
    return fromText(body, { provider: 'VK', name, source, score: 80 })
      .filter((candidate) => matchesDetectiveFilters({ url: candidate.url, name: candidate.name, members: 0 }, filters));
  });
}

function runMaxWorkerProcess(sessionId: string, queries: string[], proxyUrl: string | null, onlyGroupChats: boolean): Promise<MaxWorkerPayload> {
  const scriptPath = path.join(process.cwd(), 'scripts', 'max_discovery_worker.py');
  const timeoutMs = envInt('DISCOVERY_MAX_TIMEOUT_MS', 150_000, 20_000, 300_000);
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };

    const child = spawn(parserPythonExecutable(), [scriptPath, sessionId], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        PYTHONIOENCODING: 'utf-8',
        PYTHONUTF8: '1',
        PARSER_SESSIONS_DIR: parserSessionDirectory(),
        PARSER_PROXY_URL: proxyUrl || 'direct',
        DISCOVERY_QUERIES_JSON: JSON.stringify(queries.slice(0, 10)),
        DISCOVERY_ONLY_GROUP_CHATS: onlyGroupChats ? '1' : '0',
      },
      shell: false,
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';
    const maxOutputBytes = 2 * 1024 * 1024;

    const timer = setTimeout(() => {
      try { child.kill('SIGTERM'); } catch { /* ignore */ }
      finish(() => reject(new Error('Превышено время поиска внутри MAX')));
    }, timeoutMs);

    child.stdout?.on('data', (chunk: Buffer | string) => {
      const piece = chunk.toString();
      if (Buffer.byteLength(stdout) + Buffer.byteLength(piece) <= maxOutputBytes) stdout += piece;
    });
    child.stderr?.on('data', (chunk: Buffer | string) => {
      const piece = chunk.toString();
      if (Buffer.byteLength(stderr) + Buffer.byteLength(piece) <= 64 * 1024) stderr += piece;
    });

    child.on('error', (error) => {
      finish(() => reject(parserPythonSpawnError(error)));
    });

    child.on('close', (code) => {
      const lines = stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      const lastLine = lines[lines.length - 1];
      if (lastLine) {
        try {
          const parsed = JSON.parse(lastLine) as MaxWorkerPayload;
          finish(() => resolve(parsed));
          return;
        } catch {
          // Фолбэк на ошибку ниже.
        }
      }
      const reason = stderr.trim() || `Поиск в MAX завершился с кодом ${code ?? 'unknown'}`;
      finish(() => reject(new Error(safeError(reason))));
    });
  });
}

async function runMaxInternalDiscovery(queries: string[], filters: DetectiveFilterSettings): Promise<{
  candidates: Candidate[];
  queriesRun: number;
  filteredOut: number;
  error: string | null;
}> {
  if (queries.length === 0) return { candidates: [], queriesRun: 0, filteredOut: 0, error: null };

  await synchronizeParserSessionFiles();
  const accounts = await prisma.maksAccount.findMany({
    where: { active: true, status: { in: ['ACTIVE', 'COOLDOWN', 'PROXY_ERROR'] } },
    orderBy: [{ lastUsed: 'desc' }, { createdAt: 'desc' }],
    take: 10,
  });

  // Предпочитаем аккаунт в статусе ACTIVE; состояние и файл сессии не изменяем.
  const sortedAccounts = [...accounts].sort((a, b) => (a.status === 'ACTIVE' ? 0 : 1) - (b.status === 'ACTIVE' ? 0 : 1));
  let chosen: (typeof sortedAccounts)[number] | null = null;
  let chosenSessionId = '';
  for (const account of sortedAccounts) {
    try {
      const sid = assertSessionId(account.sessionFile.replace(/\.json$/i, ''));
      if (await sessionFileExists(sid)) {
        chosen = account;
        chosenSessionId = sid;
        break;
      }
    } catch {
      continue;
    }
  }

  if (!chosen || !chosenSessionId) {
    return {
      candidates: [],
      queriesRun: 0,
      filteredOut: 0,
      error: 'Нет активного аккаунта MAX с сохранённой сессией. Подключите аккаунт в разделе «Настройки».',
    };
  }

  let proxyUrl: string | null = 'direct';
  try {
    proxyUrl = decryptProxyUrl(chosen.proxyString) || 'direct';
  } catch {
    proxyUrl = 'direct';
  }

  const payload = await runMaxWorkerProcess(chosenSessionId, queries, proxyUrl, filters.onlyGroupChats);
  const queriesRun = typeof payload.queries_run === 'number' && Number.isFinite(payload.queries_run)
    ? Math.max(0, Math.min(20, Math.trunc(payload.queries_run)))
    : 0;

  const candidates: Candidate[] = [];
  let filteredOut = 0;
  for (const item of payload.candidates || []) {
    if (!item || typeof item !== 'object') continue;
    try {
      const normalizedUrl = normalizeDiscoveredChatUrl(item.url);
      const name = text(item.name, 160);
      const queryLabel = text(item.query, 80);
      const members = typeof item.members === 'number' && Number.isFinite(item.members) && item.members > 0
        ? Math.trunc(item.members)
        : 0;
      if (!matchesDetectiveFilters({ url: normalizedUrl, name, members }, filters)) {
        filteredOut++;
        continue;
      }
      const sourceParts = [
        queryLabel ? `MAX «${queryLabel}»` : 'Поиск MAX',
        members > 0 ? `${members.toLocaleString('ru-RU')} уч.` : null,
      ].filter(Boolean);
      candidates.push({
        url: normalizedUrl,
        name,
        provider: 'MAX',
        source: sourceParts.join(' · ').slice(0, 240),
        // Все найденные внутри MAX чаты сначала попадают «На проверку» (PENDING), чтобы администратор сам одобрял нужные.
        score: 78,
      });
    } catch {
      continue;
    }
  }

  const workerError = payload.status && payload.status !== 'OK'
    ? (text(payload.error, 300) || `Статус поиска MAX: ${payload.status}`)
    : (candidates.length === 0 && filteredOut === 0
      ? `MAX: чаты не найдены. Диагностика: ${JSON.stringify((payload as { diagnostics?: unknown }).diagnostics ?? []).slice(0, 700)}`
      : null);

  return { candidates, queriesRun, filteredOut, error: workerError };
}

export async function getDetectiveRunState(): Promise<{ running: boolean; startedAt: string | null }> {
  const now = new Date();
  // Автоматически закрываем старые зависшие записи RUNNING, если блокировка уже истекла.
  const lease = await prisma.parserLease.findUnique({ where: { id: LEASE_ID } });
  const running = Boolean(lease?.lockedUntil && lease.lockedUntil > now);
  if (!running) {
    await prisma.discoveryRun.updateMany({
      where: { status: 'RUNNING', startedAt: { lt: new Date(now.getTime() - 180_000) } },
      data: { status: 'FAILED', error: 'Запуск был прерван или превысил время ожидания', finishedAt: now },
    });
  }
  return {
    running,
    startedAt: running && lease?.lastStartedAt ? lease.lastStartedAt.toISOString() : null,
  };
}

export async function resetDetectiveRunLock(): Promise<void> {
  const now = new Date();
  await prisma.parserLease.updateMany({
    where: { id: LEASE_ID },
    data: { token: null, lockedUntil: null, lastFinishedAt: now, lastResult: 'RESET: Сброшено вручную' },
  });
  await prisma.discoveryRun.updateMany({
    where: { status: 'RUNNING' },
    data: { status: 'FAILED', error: 'Остановлено вручную администратором', finishedAt: now },
  });
}

async function acquireLease(): Promise<string | null> {
  const token = randomUUID();
  const now = new Date();
  await prisma.parserLease.upsert({ where: { id: LEASE_ID }, update: {}, create: { id: LEASE_ID } });
  const result = await prisma.parserLease.updateMany({
    where: { id: LEASE_ID, OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }] },
    data: { token, lockedUntil: new Date(now.getTime() + 180_000), lastStartedAt: now },
  });
  return result.count === 1 ? token : null;
}

async function releaseLease(token: string, result: string): Promise<void> {
  await prisma.parserLease.updateMany({
    where: { id: LEASE_ID, token },
    data: { token: null, lockedUntil: null, lastFinishedAt: new Date(), lastResult: result.slice(0, 500) },
  });
}

async function store(candidate: Candidate, threshold: number): Promise<'inserted' | 'activated' | 'updated'> {
  const existing = await prisma.targetChat.findUnique({ where: { url: candidate.url } });
  const activate = candidate.score >= threshold;
  if (!existing) {
    await prisma.targetChat.create({ data: {
      url: candidate.url, name: candidate.name, provider: candidate.provider,
      discoveredFrom: candidate.source, score: candidate.score,
      status: activate ? 'ACTIVE' : 'PENDING', active: activate,
    } });
    return activate ? 'activated' : 'inserted';
  }
  const activateNow = existing.status !== 'REJECTED' && !existing.active && activate;
  await prisma.targetChat.update({ where: { id: existing.id }, data: {
    name: existing.name || candidate.name,
    discoveredFrom: candidate.source || existing.discoveredFrom,
    score: Math.max(existing.score, candidate.score), discoveryCount: { increment: 1 },
    lastDiscoveredAt: new Date(), status: activateNow ? 'ACTIVE' : existing.status,
    active: activateNow || existing.active,
  } });
  return activateNow ? 'activated' : 'updated';
}

export async function addManualTargetChat(url: unknown, name?: unknown) {
  const normalized = normalizeDiscoveredChatUrl(url);
  await store({ url: normalized, name: text(name, 160) || 'MAX-чат', provider: 'MANUAL', source: 'Добавлено вручную', score: 100 }, 100);
  return prisma.targetChat.findUnique({ where: { url: normalized } });
}

export async function importBulkTargetChats(rawText: unknown, activate = false) {
  const urls = extractMaxChatUrls(rawText);
  if (urls.length === 0) throw new Error('В тексте не найдено корректных ссылок MAX (https://max.ru/...)');
  const threshold = activate ? 0 : 101;
  const counts = { total: urls.length, inserted: 0, activated: 0, updated: 0 };
  for (const url of urls) {
    const outcome = await store(
      { url, name: null, provider: 'MANUAL', source: 'Массовый импорт', score: activate ? 100 : 80 },
      threshold,
    );
    counts[outcome]++;
  }
  return counts;
}

export async function runChatDiscovery(options?: {
  queries?: unknown;
  useMaxSearch?: boolean;
  useVkSearch?: boolean;
  minMembers?: number;
  excludeNews?: boolean;
  excludeMasterCards?: boolean;
  onlyOrderKeywords?: boolean;
  onlyGroupChats?: boolean;
}): Promise<DiscoveryResult> {
  const lease = await acquireLease();
  if (!lease) return { success: true, skipped: true, message: 'Поиск уже выполняется', queries: 0, candidates: 0, inserted: 0, activated: 0, updated: 0, errors: [] };
  const stats: Stats = { skipped: false, queries: 0, candidates: 0, inserted: 0, activated: 0, updated: 0, errors: [] };
  let runId: string | null = null;
  let filteredOutCount = 0;
  try {
    const saved = await getDetectiveSettings();
    const overrideQueries = options?.queries !== undefined ? normalizeDetectiveQueries(options.queries) : [];
    const queries = overrideQueries.length > 0 ? overrideQueries : saved.queries;
    const useMaxSearch = typeof options?.useMaxSearch === 'boolean' ? options.useMaxSearch : saved.useMaxSearch;
    const useVkSearch = typeof options?.useVkSearch === 'boolean' ? options.useVkSearch : saved.useVkSearch;
    const filters: DetectiveFilterSettings = {
      minMembers: options?.minMembers !== undefined ? normalizeMinMembers(options.minMembers, saved.minMembers) : saved.minMembers,
      excludeNews: typeof options?.excludeNews === 'boolean' ? options.excludeNews : saved.excludeNews,
      excludeMasterCards: typeof options?.excludeMasterCards === 'boolean' ? options.excludeMasterCards : saved.excludeMasterCards,
      onlyOrderKeywords: typeof options?.onlyOrderKeywords === 'boolean' ? options.onlyOrderKeywords : saved.onlyOrderKeywords,
      onlyGroupChats: typeof options?.onlyGroupChats === 'boolean' ? options.onlyGroupChats : saved.onlyGroupChats,
    };

    const googleEnabled = Boolean(process.env.DISCOVERY_GOOGLE_API_KEY && process.env.DISCOVERY_GOOGLE_CX);
    const vkToken = useVkSearch ? await resolveDetectiveVkToken() : null;
    const vkEnabled = Boolean(vkToken);
    const providerLabel = useMaxSearch
      ? (googleEnabled || vkEnabled ? 'MAX+VK' : 'MAX')
      : (vkEnabled ? 'VK' : 'ALL');

    const run = await prisma.discoveryRun.create({ data: { provider: providerLabel } });
    runId = run.id;

    const candidates = fromText(process.env.DISCOVERY_SEED_URLS || '', { provider: 'SEED', name: 'Импортированный источник', source: 'env', score: 100 });

    if (useMaxSearch && queries.length > 0) {
      try {
        const maxResult = await runMaxInternalDiscovery(queries, filters);
        stats.queries += maxResult.queriesRun;
        filteredOutCount += maxResult.filteredOut;
        candidates.push(...maxResult.candidates);
        if (maxResult.error) stats.errors.push(`MAX: ${safeError(maxResult.error)}`);
      } catch (e) {
        stats.errors.push(`MAX: ${safeError(e)}`);
      }
    }

    for (const query of queries) {
      if (googleEnabled) { stats.queries++; try { candidates.push(...await google(query)); } catch (e) { stats.errors.push(`Google: ${safeError(e)}`); } }
      if (vkEnabled) { stats.queries++; try { candidates.push(...await vk(query, filters, vkToken)); } catch (e) { stats.errors.push(`VK: ${safeError(e)}`); } }
    }

    stats.skipped = !useMaxSearch && !googleEnabled && !vkEnabled && candidates.length === 0;
    const unique = new Map<string, Candidate>();
    for (const item of candidates) {
      const prev = unique.get(item.url);
      if (!prev || item.score > prev.score || (!prev.name && item.name)) {
        unique.set(item.url, prev && prev.score >= item.score ? { ...prev, name: prev.name || item.name } : item);
      }
    }
    stats.candidates = unique.size;
    const threshold = envInt('DISCOVERY_AUTO_ACTIVATE_SCORE', 85, 0, 100);
    for (const item of unique.values()) {
      try { stats[await store(item, threshold)]++; } catch (e) { stats.errors.push(`${item.provider}: ${safeError(e)}`); }
    }

    const success = stats.errors.length === 0;
    const status = stats.skipped ? 'SKIPPED' : success ? 'SUCCESS' : (stats.candidates > 0 || stats.queries > 0 ? 'PARTIAL' : 'FAILED');
    const filterNote = filteredOutCount > 0 ? `, отсеяно фильтрами ${filteredOutCount}` : '';
    const message = stats.skipped
      ? 'Поиск отключён и внешние провайдеры не настроены'
      : stats.candidates > 0
        ? `Найдено ${stats.candidates}${filterNote}, новых на проверке ${stats.inserted}, активировано ${stats.activated}`
        : stats.errors.length > 0
          ? stats.errors[0]
          : `Проверено запросов: ${stats.queries}${filterNote}, подходящих чатов не найдено`;

    await prisma.discoveryRun.update({ where: { id: runId }, data: {
      status, queries: stats.queries, candidates: stats.candidates, inserted: stats.inserted,
      activated: stats.activated, error: stats.errors.join('; ').slice(0, 1000) || null, finishedAt: new Date(),
    } });
    await releaseLease(lease, `${status}: ${message}`);
    return { ...stats, success, message };
  } catch (error) {
    const message = safeError(error);
    if (runId) {
      await prisma.discoveryRun.update({ where: { id: runId }, data: { status: 'FAILED', error: message, finishedAt: new Date() } });
    }
    await releaseLease(lease, `FAILED: ${message}`);
    return { ...stats, success: false, message, errors: [...stats.errors, message] };
  }
}
