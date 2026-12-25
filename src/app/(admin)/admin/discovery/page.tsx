'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Check,
  CheckCheck,
  ExternalLink,
  Loader2,
  Pause,
  Play,
  Plus,
  Save,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';

type Chat = {
  id: string;
  url: string;
  name: string | null;
  provider: string;
  discoveredFrom: string | null;
  status: string;
  active: boolean;
  score: number;
  discoveryCount: number;
  lastDiscoveredAt: string;
  lastCheckedAt: string | null;
  lastError: string | null;
  leadsTotal?: number;
  leads24h?: number;
};

type Run = {
  id: string;
  provider: string;
  status: string;
  queries: number;
  candidates: number;
  inserted: number;
  activated: number;
  error: string | null;
  startedAt: string;
};

type DetectiveSettings = {
  queries: string[];
  useMaxSearch: boolean;
  useVkSearch: boolean;
  minMembers: number;
  excludeNews: boolean;
  excludeMasterCards: boolean;
  onlyOrderKeywords: boolean;
  onlyGroupChats: boolean;
};

type FilterTab = 'ALL' | 'PENDING' | 'ACTIVE' | 'REJECTED';

const MIN_MEMBERS_OPTIONS = [
  { value: 0, label: 'Любое' },
  { value: 100, label: 'От 100' },
  { value: 300, label: 'От 300' },
  { value: 500, label: 'От 500' },
  { value: 1000, label: 'От 1 000' },
];

const QUERY_PRESETS: Array<{ label: string; queries: string[] }> = [
  {
    label: 'Объявления и барахолки (МО)',
    queries: [
      'Объявления Балашиха',
      'Объявления Щелково',
      'Объявления Королев',
      'Объявления Мытищи',
      'Объявления Химки',
      'Объявления Одинцово',
      'Объявления Люберцы',
      'Объявления Подольск',
      'Барахолка Подмосковье',
      'Доска объявлений Москва',
    ],
  },
  {
    label: 'ЖК и чаты жителей',
    queries: [
      'ЖК чат',
      'Соседи ЖК',
      'ЖК Москва',
      'ЖК Подмосковье',
      'ЖК ПИК',
      'ЖК Самолет',
      'ЖК Люберцы',
      'ЖК Мытищи',
      'Чат жителей',
      'Новостройки',
    ],
  },
  {
    label: 'Коттеджные посёлки и СНТ',
    queries: [
      'Коттеджный',
      'Поселок',
      'СНТ',
      'Дача',
      'ДНП',
      'КП Подмосковье',
    ],
  },
  {
    label: 'Подслушано (МО)',
    queries: [
      'Подслушано',
      'Щелково',
      'Королев',
      'Ивантеевка',
      'Мытищи',
      'Химки',
      'Красногорск',
      'Одинцово',
      'Люберцы',
      'Балашиха',
    ],
  },
  {
    label: 'Шабашка и биржа заказов',
    queries: [
      'Шабашка Москва',
      'Подработка Москва',
      'Заказы ремонт',
      'Разнорабочие Москва',
      'Биржа заявок',
      'Поиск мастера',
    ],
  },
];

const sourceStatuses: Record<string, string> = {
  ACTIVE: 'Активен',
  PENDING: 'На проверке',
  REJECTED: 'Отклонён',
};

const runStatuses: Record<string, string> = {
  RUNNING: 'Выполняется',
  SUCCESS: 'Завершён',
  PARTIAL: 'Частично завершён',
  SKIPPED: 'Пропущен',
  FAILED: 'Ошибка',
};

const providerLabels: Record<string, string> = {
  MAX: 'Поиск MAX',
  GOOGLE: 'Google API',
  VK: 'VK API',
  MANUAL: 'Вручную',
  SEED: 'Импорт',
};

export default function DiscoveryPage() {
  const [chats, setChats] = useState<Chat[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [hasActiveAccount, setHasActiveAccount] = useState(true);
  const [hasVkToken, setHasVkToken] = useState(false);
  const [vkTokenInput, setVkTokenInput] = useState('');
  const [savingVkToken, setSavingVkToken] = useState(false);
  const [queriesText, setQueriesText] = useState('');
  const [useMaxSearch, setUseMaxSearch] = useState(true);
  const [useVkSearch, setUseVkSearch] = useState(true);
  const [minMembers, setMinMembers] = useState(300);
  const [filterJunk, setFilterJunk] = useState(true);
  const [onlyGroupChats, setOnlyGroupChats] = useState(true);
  const [settingsLoaded, setSettingsLoaded] = useState(false);

  const [manualInput, setManualInput] = useState('');
  const [bulkActivate, setBulkActivate] = useState(false);
  const [filterTab, setFilterTab] = useState<FilterTab>('ALL');

  const [loading, setLoading] = useState(true);
  const [savingQueries, setSavingQueries] = useState(false);
  const [running, setRunning] = useState(false);
  const [runStartedAt, setRunStartedAt] = useState<string | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [resetting, setResetting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async (syncForm = false) => {
    try {
      const response = await fetch('/api/admin/discovery/chats', { cache: 'no-store' });
      if (!response.ok) throw new Error('Не удалось загрузить источники');
      const data = await response.json() as {
        chats: Chat[];
        runs: Run[];
        settings?: DetectiveSettings;
        hasActiveAccount?: boolean;
        hasVkToken?: boolean;
        runState?: { running: boolean; startedAt: string | null };
      };
      setChats(data.chats);
      setRuns(data.runs);
      if (typeof data.hasActiveAccount === 'boolean') setHasActiveAccount(data.hasActiveAccount);
      if (typeof data.hasVkToken === 'boolean') setHasVkToken(data.hasVkToken);
      if (data.runState) {
        setRunning(data.runState.running);
        setRunStartedAt(data.runState.startedAt);
      }
      if (data.settings && (syncForm || !settingsLoaded)) {
        setQueriesText(data.settings.queries.join('\n'));
        setUseMaxSearch(data.settings.useMaxSearch);
        setUseVkSearch(data.settings.useVkSearch ?? true);
        setMinMembers(data.settings.minMembers ?? 300);
        setFilterJunk((data.settings.excludeNews ?? true) || (data.settings.excludeMasterCards ?? true));
        setOnlyGroupChats(data.settings.onlyGroupChats ?? true);
        setSettingsLoaded(true);
      }
      setError('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Ошибка загрузки');
    } finally {
      setLoading(false);
    }
  }, [settingsLoaded]);

  useEffect(() => { void load(true); }, [load]);

  // Автообновление, пока на сервере выполняется поиск (работает даже после ухода и возврата на страницу).
  useEffect(() => {
    if (!running) {
      setElapsedSec(0);
      return;
    }
    const updateElapsed = () => {
      if (!runStartedAt) return;
      const diff = Math.max(0, Math.floor((Date.now() - new Date(runStartedAt).getTime()) / 1000));
      setElapsedSec(diff);
    };
    updateElapsed();
    const tick = setInterval(updateElapsed, 1000);
    const poll = setInterval(() => { void load(false); }, 4000);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
  }, [running, runStartedAt, load]);

  const parsedQueriesCount = useMemo(
    () => queriesText.split(/[\r\n|]+/).map((line) => line.trim()).filter((line) => line.length >= 2).length,
    [queriesText],
  );

  const counts = useMemo(() => {
    let pending = 0;
    let active = 0;
    let rejected = 0;
    for (const chat of chats) {
      if (chat.status === 'PENDING') pending++;
      else if (chat.status === 'ACTIVE') active++;
      else if (chat.status === 'REJECTED') rejected++;
    }
    return { all: chats.length, pending, active, rejected };
  }, [chats]);

  const visibleChats = useMemo(() => {
    if (filterTab === 'ALL') return chats;
    return chats.filter((chat) => chat.status === filterTab);
  }, [chats, filterTab]);

  const applyPreset = (presetQueries: string[], mode: 'replace' | 'append') => {
    setError('');
    setNotice('');
    if (mode === 'replace') {
      setQueriesText(presetQueries.join('\n'));
      return;
    }
    const existing = queriesText.split(/[\r\n]+/).map((line) => line.trim()).filter(Boolean);
    const seen = new Set(existing.map((line) => line.toLowerCase()));
    const merged = [...existing];
    for (const item of presetQueries) {
      if (!seen.has(item.toLowerCase())) {
        seen.add(item.toLowerCase());
        merged.push(item);
      }
    }
    setQueriesText(merged.slice(0, 20).join('\n'));
  };

  const saveQueries = async () => {
    setSavingQueries(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/admin/discovery/chats', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'saveSettings',
          queries: queriesText,
          useMaxSearch,
          useVkSearch,
          minMembers,
          excludeNews: filterJunk,
          excludeMasterCards: filterJunk,
          onlyOrderKeywords: false,
          onlyGroupChats,
        }),
      });
      const data = await response.json() as { settings?: DetectiveSettings; error?: string };
      if (!response.ok) throw new Error(data.error || 'Не удалось сохранить запросы');
      if (data.settings) {
        setQueriesText(data.settings.queries.join('\n'));
        setUseMaxSearch(data.settings.useMaxSearch);
        setUseVkSearch(data.settings.useVkSearch);
        setMinMembers(data.settings.minMembers);
        setFilterJunk(data.settings.excludeNews || data.settings.excludeMasterCards);
        setOnlyGroupChats(data.settings.onlyGroupChats);
      }
      setNotice('Запросы и фильтры отбора сохранены');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Ошибка сохранения');
    } finally {
      setSavingQueries(false);
    }
  };

  const run = async () => {
    if (running) return;
    setRunning(true);
    setRunStartedAt(new Date().toISOString());
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/admin/discovery/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          queries: queriesText,
          useMaxSearch,
          useVkSearch,
          minMembers,
          excludeNews: filterJunk,
          excludeMasterCards: filterJunk,
          onlyOrderKeywords: false,
          onlyGroupChats,
          async: true,
        }),
      });
      const data = await response.json() as { message?: string; error?: string; running?: boolean };
      if (!response.ok) {
        setRunning(false);
        setRunStartedAt(null);
        throw new Error(data.message || data.error || 'Поиск завершился с ошибкой');
      }
      setNotice('Поиск запущен в фоне — можно переходить в другие разделы, статус сохранится');
      await load(false);
    } catch (reason) {
      setRunning(false);
      setRunStartedAt(null);
      setError(reason instanceof Error ? reason.message : 'Ошибка поиска');
    }
  };

  const saveVkToken = async (clear = false) => {
    setSavingVkToken(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/admin/discovery/chats', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'saveVkToken', vkToken: clear ? '' : vkTokenInput }),
      });
      const data = await response.json() as { hasVkToken?: boolean; error?: string };
      if (!response.ok) throw new Error(data.error || 'Не удалось сохранить токен ВКонтакте');
      setHasVkToken(Boolean(data.hasVkToken));
      setVkTokenInput('');
      setNotice(clear ? 'Токен ВКонтакте удалён' : 'Токен ВКонтакте сохранён — теперь Детектив будет искать живые чаты (max.ru/join) и по постам ВК');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Ошибка сохранения токена');
    } finally {
      setSavingVkToken(false);
    }
  };

  const resetRun = async () => {
    setResetting(true);
    setError('');
    try {
      const response = await fetch('/api/admin/discovery/chats', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'resetRun' }),
      });
      if (!response.ok) throw new Error('Не удалось сбросить запуск');
      setRunning(false);
      setRunStartedAt(null);
      setNotice('Текущий запуск сброшен, можно запускать новый поиск');
      await load(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Ошибка сброса');
    } finally {
      setResetting(false);
    }
  };

  const addManualOrBulk = async () => {
    const trimmed = manualInput.trim();
    if (!trimmed) return;
    setImporting(true);
    setError('');
    setNotice('');
    try {
      const matches = trimmed.match(/(?:https?:\/\/)?(?:web\.)?max\.ru\/[^\s]+/gi) || [];
      if (matches.length > 1 || trimmed.includes('\n')) {
        const response = await fetch('/api/admin/discovery/chats', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'bulkImport', text: trimmed, activate: bulkActivate }),
        });
        const data = await response.json() as { total?: number; inserted?: number; activated?: number; updated?: number; error?: string };
        if (!response.ok) throw new Error(data.error || 'Не удалось импортировать ссылки');
        setManualInput('');
        setNotice(`Обработано ссылок: ${data.total ?? 0} (новых: ${(data.inserted ?? 0) + (data.activated ?? 0)}, уже в базе: ${data.updated ?? 0})`);
        await load(false);
      } else {
        const response = await fetch('/api/admin/discovery/chats', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: trimmed }),
        });
        const data = await response.json() as { error?: string };
        if (!response.ok) throw new Error(data.error || 'Не удалось добавить чат');
        setManualInput('');
        setNotice('Источник добавлен и сразу активирован');
        await load(false);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось добавить источники');
    } finally {
      setImporting(false);
    }
  };

  const setStatus = async (id: string, status: 'ACTIVE' | 'PENDING' | 'REJECTED') => {
    setError('');
    const response = await fetch('/api/admin/discovery/chats', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, status }),
    });
    if (!response.ok) {
      setError('Не удалось изменить статус');
      return;
    }
    await load(false);
  };

  const approveAllPending = async () => {
    if (counts.pending === 0) return;
    if (!confirm(`Взять в работу все источники на проверке (${counts.pending} шт.)?`)) return;
    setError('');
    const response = await fetch('/api/admin/discovery/chats', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'approvePending' }),
    });
    const data = await response.json() as { count?: number; error?: string };
    if (!response.ok) {
      setError(data.error || 'Не удалось активировать источники');
      return;
    }
    setNotice(`Активировано источников: ${data.count ?? 0}`);
    await load(false);
  };

  const clearRejected = async () => {
    if (counts.rejected === 0) return;
    if (!confirm(`Удалить все отклонённые источники (${counts.rejected} шт.)?`)) return;
    setError('');
    const response = await fetch('/api/admin/discovery/chats', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'clearRejected' }),
    });
    if (!response.ok) {
      setError('Не удалось очистить отклонённые источники');
      return;
    }
    setNotice('Отклонённые источники удалены');
    await load(false);
  };

  const deleteChat = async (id: string, name: string | null) => {
    if (!confirm(`Удалить источник «${name || 'MAX-чат'}»?`)) return;
    setError('');
    const response = await fetch('/api/admin/discovery/chats', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    if (!response.ok) {
      setError('Не удалось удалить источник');
      return;
    }
    await load(false);
  };

  return (
    <div className="admin-page">
      <div className="admin-page-header">
        <div className="flex flex-wrap items-center gap-3 sm:gap-4">
          <div className="bg-accent border border-zinc-700 p-2.5 text-black rounded-lg">
            <Search size={20} />
          </div>
          <div>
            <h1 className="text-xs sm:text-sm font-bold tracking-widest text-white uppercase leading-none">ДЕТЕКТИВ</h1>
            <p className="mt-1 text-xs text-zinc-400">Поиск публичных чатов и каналов MAX по вашим запросам</p>
          </div>
        </div>
        <button
          onClick={() => void run()}
          disabled={running || parsedQueriesCount === 0}
          className="flex min-h-11 items-center gap-2 rounded-lg border border-accent/60 bg-accent px-4 text-xs font-bold uppercase text-black transition-colors hover:opacity-90 disabled:opacity-60"
        >
          {running ? <Loader2 className="animate-spin" size={14} /> : <Search size={14} />}
          <span>{running ? 'Идёт поиск…' : 'Запустить поиск'}</span>
        </button>
      </div>

      {!hasActiveAccount && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-700/70 bg-amber-950/40 p-4 text-sm text-amber-200">
          <div className="flex items-start gap-2.5">
            <AlertTriangle size={18} className="mt-0.5 shrink-0 text-amber-400" />
            <span>Для поиска внутри MAX нужен хотя бы один активный аккаунт. Подключите его в разделе «Настройки» — Детектив читает сессию аккуратно и не мешает основному парсеру.</span>
          </div>
          <Link href="/admin/settings" className="rounded-lg border border-amber-500/60 px-3 py-1.5 text-xs font-bold uppercase text-amber-200 hover:bg-amber-900/40">
            Открыть настройки
          </Link>
        </div>
      )}

      {running && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-accent/60 bg-accent/10 p-4 text-sm text-white">
          <div className="flex items-center gap-3">
            <Loader2 className="animate-spin text-accent shrink-0" size={18} />
            <div>
              <p className="font-bold text-accent">
                Идёт поиск чатов в MAX{elapsedSec > 0 ? ` · ${elapsedSec} сек.` : '…'}
              </p>
              <p className="text-xs text-zinc-300">
                Можно переходить в другие разделы админки — результат появится здесь автоматически после завершения.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void resetRun()}
            disabled={resetting}
            className="rounded-lg border border-zinc-600 bg-zinc-900 px-3 py-1.5 text-xs font-bold uppercase text-zinc-200 hover:border-red-500 hover:text-red-300 disabled:opacity-50"
          >
            {resetting ? 'Сброс…' : 'Сбросить запуск'}
          </button>
        </div>
      )}

      {notice && !running && (
        <div className="rounded-xl border border-emerald-700/70 bg-emerald-950/40 p-4 text-sm text-emerald-200">
          {notice}
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-700 bg-red-950/40 p-4 text-sm text-red-200">
          {error}
        </div>
      )}

      <section className="flex flex-col rounded-xl border border-zinc-700 bg-zinc-900 overflow-hidden shadow-lg">
        <div className="flex flex-wrap items-center justify-between gap-2 p-3 sm:p-4 border-b border-zinc-800">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 border border-zinc-700 bg-zinc-950 flex items-center justify-center text-accent rounded-md">
              <Sparkles size={14} />
            </div>
            <div>
              <h2 className="font-bold text-[10px] uppercase tracking-[0.2em] text-zinc-300">ПОИСКОВЫЕ ЗАПРОСЫ ДЛЯ MAX</h2>
              <p className="text-xs text-zinc-400">По одному запросу в строке. В MAX лучше всего работают короткие запросы из 1–2 слов (ЖК, СНТ, Подслушано, Ремонт).</p>
            </div>
          </div>
          <span className="rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-[11px] font-bold text-zinc-300">
            Запросов: {parsedQueriesCount}
          </span>
        </div>

        <div className="space-y-4 p-3 sm:p-4">
          <div className="space-y-2">
            <span className="block text-xs font-bold uppercase tracking-wider text-zinc-400">Готовые наборы тематик</span>
            <div className="flex flex-wrap gap-2">
              {QUERY_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => applyPreset(preset.queries, 'replace')}
                  className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-bold text-zinc-200 transition-colors hover:border-accent hover:text-accent"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="detective-queries" className="text-sm font-bold text-white">
              Ваши запросы для поиска чатов и каналов
            </label>
            <textarea
              id="detective-queries"
              rows={6}
              value={queriesText}
              onChange={(event) => setQueriesText(event.target.value)}
              placeholder={'ЖК чат жильцов Москва\nкоттеджный поселок чат\nСНТ чат объявления\nподслушано Подмосковье\nмастер на час ремонт'}
              className="w-full rounded-lg border border-zinc-700 bg-zinc-950 p-3 text-sm text-white placeholder:text-zinc-500 focus:border-accent focus:outline-none"
            />
          </div>

          <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3.5 space-y-3.5">
            <div className="space-y-2">
              <span className="block text-xs font-bold uppercase tracking-wider text-zinc-300">1. Где искать</span>
              <div className="grid gap-2 sm:grid-cols-2">
                <label className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-xs transition-colors ${useMaxSearch ? 'border-accent/60 bg-accent/5 text-white' : 'border-zinc-800 bg-zinc-900/60 text-zinc-400'}`}>
                  <input
                    type="checkbox"
                    checked={useMaxSearch}
                    onChange={(event) => setUseMaxSearch(event.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-zinc-600 bg-zinc-950 accent-yellow-400"
                  />
                  <span>
                    <strong className="block text-white">Внутри MAX</strong>
                    <span className="mt-0.5 block text-[11px] text-zinc-400">
                      Ищет через поиск MAX и заглядывает в описания каналов за ссылками на общие чаты.
                    </span>
                  </span>
                </label>

                <label className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-xs transition-colors ${useVkSearch ? 'border-accent/60 bg-accent/5 text-white' : 'border-zinc-800 bg-zinc-900/60 text-zinc-400'}`}>
                  <input
                    type="checkbox"
                    checked={useVkSearch}
                    onChange={(event) => setUseVkSearch(event.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-zinc-600 bg-zinc-950 accent-yellow-400"
                  />
                  <span className="flex-1">
                    <span className="flex flex-wrap items-center justify-between gap-1.5">
                      <strong className="text-white">В постах ВКонтакте</strong>
                      <span className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${hasVkToken ? 'border-emerald-700 bg-emerald-950/60 text-emerald-300' : 'border-amber-700/70 bg-amber-950/40 text-amber-300'}`}>
                        {hasVkToken ? 'Подключён' : 'Нужен ключ'}
                      </span>
                    </span>
                    <span className="mt-0.5 block text-[11px] text-zinc-400">
                      Ищет пригласительные ссылки max.ru/join в открытых группах ЖК, СНТ и городов. Можно включать отдельно без MAX.
                    </span>
                  </span>
                </label>
              </div>
            </div>

            <div className="space-y-2 border-t border-zinc-800/80 pt-3">
              <span className="block text-xs font-bold uppercase tracking-wider text-zinc-300">2. Что отбирать</span>
              <div className="grid gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setOnlyGroupChats(true)}
                  className={`rounded-lg border p-3 text-left text-xs transition-colors ${
                    onlyGroupChats
                      ? 'border-accent bg-accent/10 text-white'
                      : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:border-zinc-600 hover:text-zinc-200'
                  }`}
                >
                  <strong className={onlyGroupChats ? 'text-accent' : 'text-zinc-200'}>Только живые общие чаты (max.ru/join)</strong>
                  <span className="mt-1 block text-[11px] text-zinc-400">
                    Только чаты, где переписываются жильцы и клиенты. Админские каналы с рекламой не попадают.
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setOnlyGroupChats(false)}
                  className={`rounded-lg border p-3 text-left text-xs transition-colors ${
                    !onlyGroupChats
                      ? 'border-accent bg-accent/10 text-white'
                      : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:border-zinc-600 hover:text-zinc-200'
                  }`}
                >
                  <strong className={!onlyGroupChats ? 'text-accent' : 'text-zinc-200'}>Все площадки (чаты + каналы)</strong>
                  <span className="mt-1 block text-[11px] text-zinc-400">
                    Подойдёт для поиска крупных каналов-досок объявлений и бирж подработок с предложкой.
                  </span>
                </button>
              </div>

              {onlyGroupChats ? (
                <p className="text-[11px] text-zinc-400">
                  Для пригласительных ссылок max.ru/join MAX скрывает число участников до вступления, поэтому отбор по размеру здесь не применяется.
                </p>
              ) : (
                <div className="space-y-1.5 pt-1">
                  <span className="block text-xs text-zinc-400">Минимум участников в публичном канале</span>
                  <div className="flex flex-wrap gap-1.5">
                    {MIN_MEMBERS_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setMinMembers(opt.value)}
                        className={`rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors ${
                          minMembers === opt.value
                            ? 'border-accent bg-accent text-black'
                            : 'border-zinc-700 bg-zinc-900 text-zinc-300 hover:border-zinc-500 hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <label className="flex cursor-pointer items-center gap-2.5 pt-1 text-xs text-zinc-200">
                <input
                  type="checkbox"
                  checked={filterJunk}
                  onChange={(event) => setFilterJunk(event.target.checked)}
                  className="h-4 w-4 rounded border-zinc-600 bg-zinc-950 accent-yellow-400"
                />
                <span>Отсеивать новостные каналы, ЧП и личные визитки мастеров</span>
              </label>
            </div>
          </div>

          <details open={!hasVkToken && useVkSearch} className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3.5 text-xs">
            <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 font-bold text-zinc-200">
              <span>Настройка поиска во ВКонтакте (пошаговая инструкция)</span>
              <span className={`rounded border px-2 py-0.5 text-[10px] uppercase ${hasVkToken ? 'border-emerald-700 bg-emerald-950/60 text-emerald-300' : 'border-amber-700/70 bg-amber-950/40 text-amber-300'}`}>
                {hasVkToken ? 'Ключ сохранён' : 'Не подключён'}
              </span>
            </summary>

            <div className="mt-3 space-y-2.5 text-zinc-300">
              <p className="text-zinc-400">
                Для поиска по открытым постам ВКонтакте нужен именно <strong className="text-white">Сервисный ключ доступа</strong> (не токен группы и не доступ к личной странице — он умеет только искать открытые публикации).
              </p>
              <ol className="list-decimal space-y-1.5 pl-5 text-zinc-300">
                <li>
                  Откройте кабинет разработчиков ВКонтакте:{' '}
                  <a href="https://dev.vk.com/ru/admin/apps-list" target="_blank" rel="noreferrer" className="text-accent underline hover:text-white">
                    dev.vk.com/ru/admin/apps-list
                  </a>{' '}
                  и войдите в свой аккаунт ВК.
                </li>
                <li>Нажмите кнопку <strong className="text-white">«Создать»</strong> (или откройте любое уже созданное своё приложение).</li>
                <li>Введите любое название (например, «Поиск чатов»), выберите тип <strong className="text-white">«Веб»</strong> (или «Standalone»). Если спросит адрес сайта — укажите адрес вашего сайта.</li>
                <li>После создания перейдите в раздел <strong className="text-white">«Настройки»</strong> слева.</li>
                <li>Найдите строку <strong className="text-white">«Сервисный ключ доступа»</strong>, нажмите «Показать» / скопируйте длинный код и вставьте его в поле ниже.</li>
              </ol>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <input
                  type="password"
                  value={vkTokenInput}
                  onChange={(event) => setVkTokenInput(event.target.value)}
                  placeholder={hasVkToken ? 'Сервисный ключ уже сохранён (введите новый, чтобы заменить)' : 'Вставьте «Сервисный ключ доступа» ВКонтакте…'}
                  className="min-h-10 min-w-[220px] flex-1 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:border-accent focus:outline-none"
                />
                <button
                  type="button"
                  disabled={savingVkToken || !vkTokenInput.trim()}
                  onClick={() => void saveVkToken(false)}
                  className="min-h-10 rounded-lg border border-accent/60 bg-accent px-4 text-xs font-bold uppercase text-black hover:opacity-90 disabled:opacity-50"
                >
                  Сохранить ключ
                </button>
                {hasVkToken && (
                  <button
                    type="button"
                    disabled={savingVkToken}
                    onClick={() => void saveVkToken(true)}
                    className="min-h-10 rounded-lg border border-red-800/80 bg-red-950/40 px-3 text-xs font-bold uppercase text-red-300 hover:bg-red-900/40 disabled:opacity-50"
                  >
                    Удалить
                  </button>
                )}
              </div>
            </div>
          </details>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => void saveQueries()}
              disabled={savingQueries || running}
              className="flex min-h-10 items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 text-xs font-bold uppercase text-zinc-200 hover:border-accent hover:text-white disabled:opacity-50"
            >
              {savingQueries ? <Loader2 className="animate-spin" size={14} /> : <Save size={14} />}
              <span>Сохранить настройки</span>
            </button>
            <button
              type="button"
              onClick={() => void run()}
              disabled={running || parsedQueriesCount === 0 || (!useMaxSearch && (!useVkSearch || !hasVkToken))}
              className="flex min-h-10 items-center gap-2 rounded-lg border border-accent/60 bg-accent px-4 text-xs font-bold uppercase text-black hover:opacity-90 disabled:opacity-50"
            >
              {running ? <Loader2 className="animate-spin" size={14} /> : <Search size={14} />}
              <span>{running ? 'Ищу чаты…' : 'Найти чаты сейчас'}</span>
            </button>
          </div>
        </div>
      </section>

      <section className="flex flex-col rounded-xl border border-zinc-700 bg-zinc-900 overflow-hidden shadow-lg">
        <div className="flex items-center gap-3 p-3 sm:p-4 border-b border-zinc-800">
          <div className="w-8 h-8 border border-zinc-700 bg-zinc-950 flex items-center justify-center text-zinc-400 rounded-md">
            <Plus size={14} />
          </div>
          <div>
            <h3 className="font-bold text-[10px] uppercase tracking-[0.2em] text-zinc-400">ДОБАВИТЬ MAX-ЧАТ ВРУЧНУЮ ИЛИ СПИСКОМ</h3>
            <p className="text-xs text-zinc-400">Вставьте одну ссылку или целый текст со множеством ссылок на чаты MAX — система сама их извлечёт.</p>
          </div>
        </div>
        <form
          className="space-y-3 p-3 sm:p-4"
          onSubmit={(event) => {
            event.preventDefault();
            void addManualOrBulk();
          }}
        >
          <label htmlFor="discovery-source-url" className="text-sm font-bold">
            Ссылка или список ссылок на чаты MAX
          </label>
          <textarea
            id="discovery-source-url"
            rows={2}
            value={manualInput}
            onChange={(event) => setManualInput(event.target.value)}
            placeholder="https://max.ru/..."
            className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white placeholder:text-zinc-500 focus:border-accent focus:outline-none"
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-300">
              <input
                type="checkbox"
                checked={bulkActivate}
                onChange={(event) => setBulkActivate(event.target.checked)}
                className="h-4 w-4 rounded border-zinc-600 bg-zinc-950 accent-yellow-400"
              />
              <span>При загрузке списка сразу включать чаты в работу (иначе попадут «На проверку»)</span>
            </label>
            <button
              type="submit"
              disabled={!manualInput.trim() || importing}
              className="flex min-h-10 items-center justify-center gap-2 rounded-lg border border-zinc-700 bg-zinc-950 px-4 text-xs font-bold uppercase text-white hover:border-accent disabled:opacity-50"
            >
              {importing ? <Loader2 className="animate-spin" size={14} /> : <Plus size={14} />}
              <span>Добавить</span>
            </button>
          </div>
        </form>
      </section>

      <section className="flex flex-col rounded-xl border border-zinc-700 bg-zinc-900 overflow-hidden shadow-lg">
        <div className="flex flex-wrap items-center justify-between gap-3 p-3 sm:p-4 border-b border-zinc-800">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 border border-zinc-700 bg-zinc-950 flex items-center justify-center text-zinc-400 rounded-md">
              <Search size={14} />
            </div>
            <h3 className="font-bold text-[10px] uppercase tracking-[0.2em] text-zinc-400">
              НАЙДЕННЫЕ И ДОБАВЛЕННЫЕ ИСТОЧНИКИ: {counts.all}
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {counts.pending > 0 && (
              <button
                type="button"
                onClick={() => void approveAllPending()}
                className="flex min-h-9 items-center gap-1.5 rounded-lg border border-emerald-700/80 bg-emerald-950/50 px-3 text-xs font-bold text-emerald-300 hover:bg-emerald-900/50"
              >
                <CheckCheck size={14} />
                <span>Взять все на проверке ({counts.pending})</span>
              </button>
            )}
            {counts.rejected > 0 && (
              <button
                type="button"
                onClick={() => void clearRejected()}
                className="flex min-h-9 items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-950 px-3 text-xs font-bold text-zinc-400 hover:border-red-600 hover:text-red-300"
              >
                <Trash2 size={13} />
                <span>Очистить отклонённые ({counts.rejected})</span>
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 border-b border-zinc-800 bg-zinc-950/60 px-3 py-2.5 sm:px-4">
          {(
            [
              { id: 'ALL', label: `Все (${counts.all})` },
              { id: 'PENDING', label: `На проверке (${counts.pending})` },
              { id: 'ACTIVE', label: `Активные (${counts.active})` },
              { id: 'REJECTED', label: `Отклонённые (${counts.rejected})` },
            ] as Array<{ id: FilterTab; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterTab(tab.id)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors ${
                filterTab === tab.id
                  ? 'border-accent bg-accent text-black'
                  : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-600 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="p-0">
          {loading ? (
            <div className="p-4 text-zinc-400 font-bold uppercase tracking-widest text-xs">Загрузка…</div>
          ) : visibleChats.length === 0 ? (
            <div className="p-6 text-center text-zinc-400 text-sm">
              {counts.all === 0
                ? 'Источники пока не найдены — выберите набор запросов выше и нажмите «Запустить поиск».'
                : 'В этой вкладке пока нет источников.'}
            </div>
          ) : (
            <div className="divide-y divide-zinc-800/50">
              {visibleChats.map((chat) => (
                <div
                  key={chat.id}
                  className="grid min-w-0 gap-3 p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:p-4 hover:bg-zinc-800/30 transition-colors"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-sm font-bold text-white">{chat.name || 'MAX-чат'}</span>
                      <span
                        className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${
                          chat.status === 'ACTIVE'
                            ? 'border-emerald-700/70 bg-emerald-950/50 text-emerald-300'
                            : chat.status === 'PENDING'
                              ? 'border-amber-700/70 bg-amber-950/40 text-amber-300'
                              : 'border-red-800/70 bg-red-950/40 text-red-300'
                        }`}
                      >
                        {sourceStatuses[chat.status] ?? chat.status}
                      </span>
                      <span className="rounded border border-zinc-800 bg-zinc-950 px-2 py-0.5 text-[11px] text-zinc-400">
                        {providerLabels[chat.provider] ?? chat.provider}
                      </span>
                    </div>
                    <a
                      href={chat.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex max-w-full items-center gap-1 break-all text-xs text-accent underline hover:text-white"
                    >
                      <span>{chat.url}</span>
                      <ExternalLink size={12} className="shrink-0" />
                    </a>
                    <p className="text-[11px] text-zinc-400">
                      {chat.discoveredFrom ? `${chat.discoveredFrom} · ` : ''}
                      Совпадений {chat.discoveryCount} · {new Date(chat.lastDiscoveredAt).toLocaleString('ru-RU')}
                    </p>
                    {(chat.active || chat.lastCheckedAt || (chat.leadsTotal ?? 0) > 0) && (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-[11px]">
                        <span className="text-zinc-300">
                          Последний парсинг:{' '}
                          <strong className="text-white">
                            {chat.lastCheckedAt ? new Date(chat.lastCheckedAt).toLocaleString('ru-RU') : 'ещё не проверялся'}
                          </strong>
                        </span>
                        <span className="text-emerald-300">
                          Собрано заявок: <strong>{chat.leadsTotal ?? 0}</strong>
                          {(chat.leads24h ?? 0) > 0 ? ` (+${chat.leads24h} за 24 ч)` : ''}
                        </span>
                      </div>
                    )}
                    {chat.lastError && <p className="text-xs text-red-300">{chat.lastError}</p>}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      aria-label="Активировать"
                      title="Взять в работу (активировать)"
                      onClick={() => void setStatus(chat.id, 'ACTIVE')}
                      className="grid size-11 place-items-center rounded-lg border border-zinc-700 bg-zinc-800 text-zinc-300 hover:border-green-500 hover:text-green-400"
                    >
                      <Check size={16} />
                    </button>
                    <button
                      aria-label="На проверку"
                      title="Отложить на проверку"
                      onClick={() => void setStatus(chat.id, 'PENDING')}
                      className="grid size-11 place-items-center rounded-lg border border-zinc-700 bg-zinc-800 text-zinc-300 hover:border-yellow-500 hover:text-yellow-400"
                    >
                      <Pause size={16} />
                    </button>
                    <button
                      aria-label="Отклонить"
                      title="Отклонить (не добавлять снова)"
                      onClick={() => void setStatus(chat.id, 'REJECTED')}
                      className="grid size-11 place-items-center rounded-lg border border-zinc-700 bg-zinc-800 text-zinc-300 hover:border-red-500 hover:text-red-400"
                    >
                      <X size={16} />
                    </button>
                    <button
                      aria-label="Удалить навсегда"
                      title="Удалить навсегда"
                      onClick={() => void deleteChat(chat.id, chat.name)}
                      className="grid size-11 place-items-center rounded-lg border border-zinc-700 bg-zinc-800 text-zinc-300 hover:border-red-600 hover:text-red-400"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="flex flex-col rounded-xl border border-zinc-700 bg-zinc-900 overflow-hidden shadow-lg">
        <div className="flex items-center gap-3 p-3 sm:p-4 border-b border-zinc-800">
          <div className="w-8 h-8 border border-zinc-700 bg-zinc-950 flex items-center justify-center text-zinc-400 rounded-md">
            <Play size={14} />
          </div>
          <h3 className="font-bold text-[10px] uppercase tracking-[0.2em] text-zinc-400">ПОСЛЕДНИЕ ЗАПУСКИ</h3>
        </div>
        <div className="p-3 sm:p-4">
          {runs.length === 0 && <p className="text-sm text-zinc-400">Здесь появятся результаты запусков поиска.</p>}
          <ul className="space-y-2">
            {runs.slice(0, 10).map((item) => (
              <li key={item.id} className="space-y-1 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <span className="font-bold">
                    {new Date(item.startedAt).toLocaleString('ru-RU')} · {runStatuses[item.status] ?? item.status}
                  </span>
                  <span className="text-zinc-400">
                    Запросов {item.queries} · Найдено {item.candidates} · Новых {item.inserted} · Активировано {item.activated}
                  </span>
                </div>
                {item.error && <p className="text-red-300">{item.error}</p>}
              </li>
            ))}
          </ul>
        </div>
      </section>

      <details className="rounded-xl border border-zinc-700 bg-zinc-900 p-3 text-sm sm:p-4">
        <summary className="cursor-pointer font-bold">Как работает «Детектив»</summary>
        <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-zinc-300">
          <li>Выберите готовый набор тематик или впишите свои запросы (например, названия ЖК, коттеджных посёлков, СНТ, городов Подмосковья).</li>
          <li>Нажмите «Запустить поиск». Детектив откроет поиск MAX с вашей активной сессией в режиме чтения, пройдётся по запросам с паузами и соберёт найденные публичные чаты и каналы.</li>
          <li>Все найденные чаты попадают во вкладку «На проверке» и не мешают основному парсеру. Откройте ссылку, проверьте чат и нажмите галочку — после этого парсер сам подхватит его на следующем цикле.</li>
          <li>Если чат не подходит, нажмите крестик («Отклонить») — при следующих запусках Детектив не будет добавлять его повторно.</li>
        </ol>
      </details>
    </div>
  );
}
