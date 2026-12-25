'use client';

import { hasTargetedChats } from '@/lib/lead-filter-mode';

import React, { useState, useEffect, useRef } from 'react';
import Image from 'next/image';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  Settings as SettingsIcon, 
  Bot, 
  Globe, 
  Plus, 
  Trash2, 
  Save, 
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  MessageSquare,
  HelpCircle,
  Info,
  User as UserIcon,
  ShieldCheck,
  RotateCw,
  Activity,
  Loader2,
  Lock,
  ChevronDown,
  Hash,
  UserCircle,
  Eye,
  EyeOff,
  Server,
  Unlock,
  Sparkles,
  Coins,
  Copy,
  Check
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { AI_ENABLED_KEY, AI_PROVIDER_KEY, AI_PROVIDERS, isAiProvider } from '@/lib/ai-analysis-settings';
import { SECRET_MASK } from '@/lib/security/secret-mask';
import { loadAdminSettings } from '@/lib/load-admin-settings';
import { saveAdminSettings } from '@/lib/save-admin-settings';
import { remainingParserSeconds } from '@/lib/parser-countdown';
import { readSavedParserChats } from '@/lib/parser-settings-view';
import { DeepSeekSettings } from './DeepSeekSettings';
import { PositionApiSettings } from './PositionApiSettings';

interface Setting {
  key: string;
  value: string;
}

interface MaksSession {
  id: string;
  name: string;
  active: boolean;
  status?: 'AUTHORIZING' | 'ACTIVE' | 'COOLDOWN' | 'AUTH_REQUIRED' | 'PROXY_ERROR' | 'DISABLED';
  lastUsed?: string | null;
  lastSuccessAt?: string | null;
  cooldownUntil?: string | null;
  consecutiveFailures?: number;
  totalRuns?: number;
  totalErrors?: number;
  lastError?: string | null;
  proxy?: string;
}

const SESSION_STATUS_LABELS: Record<string, string> = {
  AUTHORIZING: 'ОЖИДАЕТ QR',
  ACTIVE: 'АКТИВЕН',
  COOLDOWN: 'ПАУЗА',
  AUTH_REQUIRED: 'НУЖЕН ВХОД',
  PROXY_ERROR: 'ОШИБКА ПРОКСИ',
  DISABLED: 'ВЫКЛЮЧЕН',
};

interface Chat {
  name: string;
  url: string;
  parseAll?: boolean;
  lastRunLeadsCount?: number | null;
  lastParsedAt?: string | null;
}

type ParserLog = { time: string; msg: string; type: 'info' | 'success' | 'error' };

function readParserLogs(value: unknown): ParserLog[] {
  if (!Array.isArray(value)) return [];
  const fallbackTime = new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  return value.slice(-50).reverse().flatMap((entry): ParserLog[] => {
    if (typeof entry === 'string') return [{ time: fallbackTime, msg: entry.slice(0, 500), type: 'info' }];
    if (!entry || typeof entry !== 'object') return [];
    const row = entry as Record<string, unknown>;
    if (typeof row.msg !== 'string') return [];
    return [{
      time: typeof row.time === 'string' ? row.time.slice(0, 20) : fallbackTime,
      msg: row.msg.slice(0, 500),
      type: row.type === 'success' || row.type === 'error' ? row.type : 'info',
    }];
  });
}

export default function SettingsPage() {
  const [mounted, setMounted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  
  useEffect(() => {
    setMounted(true);
  }, []);

  const [parserRunning, setParserRunning] = useState(false);
  const [startingParser, setStartingParser] = useState(false);
  const syncing = parserRunning || startingParser;
  const [autoParseEnabled, setAutoParseEnabled] = useState(false);
  const [parseInterval, setParseInterval] = useState<number>(300);
  const [parseTimeStart, setParseTimeStart] = useState<string>('08:00');
  const [parseTimeEnd, setParseTimeEnd] = useState<string>('23:00');
  const [parseTimeEnabled, setParseTimeEnabled] = useState<boolean>(true);
  const [leadRetentionDays, setLeadRetentionDays] = useState<number>(7);
  const [lastParserRun, setLastParserRun] = useState(0);
  const serverOffset = useRef(0);
  const [clock, setClock] = useState(() => Date.now());
  const nextRunSeconds = remainingParserSeconds(lastParserRun, parseInterval, clock);
  const [currentParsingChat] = useState<string | null>(null);
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [targetChats, setTargetChats] = useState<string>();
  const [newChat, setNewChat] = useState('');
  const [parsingChats, setParsingChats] = useState<Chat[]>([]);
  const [status, setStatus] = useState<'idle' | 'success' | 'error'>('idle');
  const [saveError, setSaveError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [authorizing, setAuthorizing] = useState(false);
  const [sessions, setSessions] = useState<MaksSession[]>([]);
  const [logs, setLogs] = useState<{ time: string, msg: string, type: 'info' | 'success' | 'error' }[]>([]);
  const [logsCopied, setLogsCopied] = useState(false);
  
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [showUnsavedModal, setShowUnsavedModal] = useState<string | null>(null);
  const [authQR, setAuthQR] = useState('');
  const [authStep, setAuthStep] = useState<'idle' | 'starting' | 'qr' | 'success' | 'error'>('idle');
  const [authError, setAuthError] = useState('');
  const authAbortRef = useRef<AbortController | null>(null);

  useEffect(() => () => authAbortRef.current?.abort(), []);

  const [aiSelectionDirty, setAiSelectionDirty] = useState(false);

  // Proxy state (Split)
  const [proxyProtocol, setProxyProtocol] = useState<'http://' | 'socks5://'>('http://');
  const [proxyIP, setProxyIP] = useState('');
  const [proxyPort, setProxyPort] = useState('');
  const [proxyUser, setProxyUser] = useState('');
  const [proxyPass, setProxyPass] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [proxyStatus, setProxyStatus] = useState<'idle' | 'checking' | 'valid' | 'invalid' | 'diagnosing'>('idle');
  const [canBypass, setCanBypass] = useState(false);
  const [proxyLoaded, setProxyLoaded] = useState(false);
  const lastSyncLogsRef = useRef<string | null>(null);
  const settingsRequestRef = useRef<AbortController | null>(null);
  const sessionsRequestRef = useRef(false);
  const settingsLoadedRef = useRef(false);
  const [savedProxyIdentity, setSavedProxyIdentity] = useState('');
  const [hasSavedProxyPassword, setHasSavedProxyPassword] = useState(false);

  const proxyIdentity = (protocol = proxyProtocol, host = proxyIP, port = proxyPort, username = proxyUser) =>
    JSON.stringify([protocol, host.trim(), port.trim(), username]);

  // Unsaved changes protection
  useEffect(() => {
    if (!hasUnsavedChanges) return;

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = ''; // For legacy browsers
    };

    const handleLinkClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const link = target.closest('a');
      if (link && link.href && !link.href.includes('/admin/settings') && !link.target) {
        e.preventDefault();
        e.stopPropagation();
        setShowUnsavedModal(link.href);
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    document.addEventListener('click', handleLinkClick, true);

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      document.removeEventListener('click', handleLinkClick, true);
    };
  }, [hasUnsavedChanges]);

  // Реквизиты прокси загружаются из зашифрованного серверного черновика.
  useEffect(() => {
    let cancelled = false;
    fetch('/api/admin/auth/proxy', { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error('Не удалось загрузить сохранённый прокси');
        return response.json() as Promise<{ saved?: boolean; protocol?: 'http://' | 'socks5://'; host?: string; port?: string; username?: string; hasPassword?: boolean }>;
      })
      .then((draft) => {
        if (cancelled || !draft.saved || !draft.protocol || !draft.host || !draft.port) return;
        setProxyProtocol(draft.protocol);
        setProxyIP(draft.host);
        setProxyPort(draft.port);
        setProxyUser(draft.username || '');
        setHasSavedProxyPassword(Boolean(draft.hasPassword));
        setSavedProxyIdentity(proxyIdentity(draft.protocol, draft.host, draft.port, draft.username || ''));
      })
      .catch(() => undefined)
      .finally(() => { if (!cancelled) setProxyLoaded(true); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!proxyLoaded) return;
    setProxyStatus('idle');
    setCanBypass(false);
  }, [proxyProtocol, proxyIP, proxyPort, proxyUser, proxyPass, proxyLoaded]);

  useEffect(() => {
    fetchSettings();
    fetchSessions();
    setLogs([{ time: new Date().toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'}), msg: 'Система готова к работе', type: 'info' }]);
    
    // Фоновый опрос не должен накапливать запросы при занятом сервере.
    const interval = setInterval(() => {
      if (document.hidden) return;
      if (!settingsLoadedRef.current) fetchSettings();
      fetchSessions(true);
    }, 30000);
    
    return () => {
      clearInterval(interval);
      settingsRequestRef.current?.abort();
      settingsRequestRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!settingsLoaded) return;
    const controller = new AbortController();
    fetch('/api/admin/settings?view=target-chats', {
      cache: 'no-store',
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]),
    }).then(async (response) => {
      if (!response.ok) return;
      const rows = await response.json() as Setting[];
      const registry = rows.find((row) => row.key === 'maks_active_target_chats');
      if (!controller.signal.aborted && registry) setTargetChats(registry.value);
    }).catch(() => undefined);
    return () => controller.abort();
  }, [settingsLoaded]);

  const nearAutoRun = autoParseEnabled && nextRunSeconds <= 5;
  useEffect(() => {
    if (!settingsLoaded) return;
    const refresh = () => { if (!document.hidden) void fetchSettings(true); };
    refresh();
    const interval = setInterval(refresh, syncing || nearAutoRun ? 2000 : 5000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [settingsLoaded, syncing, nearAutoRun]);

  const fetchSettings = async (silent = false) => {
    if (settingsRequestRef.current) return;
    const controller = new AbortController();
    settingsRequestRef.current = controller;
    if (!silent) setLoading(true);
    try {
      const data = await loadAdminSettings(controller.signal, silent);
      if (controller.signal.aborted) return;
      const settingsMap: Record<string, string> = {};
      data.forEach(s => settingsMap[s.key] = s.value);
      const lastRun = Number(settingsMap['maks_parser_last_run']);
      setLastParserRun(Number.isFinite(lastRun) && lastRun > 0 ? lastRun : 0);
      setClock(performance.timeOrigin + performance.now() + serverOffset.current);
      
      // Фоновое обновление меняет только статистику, сохраняя редактируемые настройки.
      if (silent) {
          setParserRunning(settingsMap['syncing'] === 'true');
          setParsingChats(prev => {
              try {
                  const dbChats = JSON.parse(settingsMap['maks_parsing_chats'] || '[]');
                  return prev.map(c => {
                      const dbC = dbChats.find((dc:any) => dc.url === c.url);
                      if (dbC) return { ...c, lastRunLeadsCount: dbC.lastRunLeadsCount ?? null, lastParsedAt: dbC.lastParsedAt };
                      return c;
                  });
              } catch(e) { return prev; }
          });
          
          if (settingsMap['sync_logs'] && settingsMap['sync_logs'] !== lastSyncLogsRef.current) {
            lastSyncLogsRef.current = settingsMap['sync_logs'];
            try {
              const loadedLogs = JSON.parse(settingsMap['sync_logs']);
              if (Array.isArray(loadedLogs) && loadedLogs.length > 0) {
                const newLogs = readParserLogs(loadedLogs);
                setLogs(prev => {
                  const merged = [...prev];
                  // Сохраняем до 5 последних локальных событий браузера поверх логов БД.
                  const isDbLog = (log: any) => newLogs.some((nl: any) => nl.msg === log.msg && nl.time === log.time);
                  const localRecent = merged.filter(m => !isDbLog(m)).slice(0, 5);
                  return [...localRecent, ...newLogs].slice(0, 50);
                });
              }
            } catch(e) {}
          }
          return;
      }

      // Проверяем список чатов до обновления формы: битый JSON не заменяет очередь пустой.
      readSavedParserChats(settingsMap['maks_parsing_chats']);
      setSettings(settingsMap);
      setAiSelectionDirty(false);
      if (settingsMap['maks_parsing_chats']) {
        try { 
            let chats = JSON.parse(settingsMap['maks_parsing_chats']); 
            chats = chats.map((c: any) => {
                let url = typeof c === 'string' ? c : c.url;
                if (url.includes('max.ru') && !url.includes('web.max.ru')) {
                    url = url.replace('max.ru', 'web.max.ru');
                }
                let name = typeof c === 'string' ? 'Новый чат' : c.name;
                if (name && (name.includes('Новый чат') || name.includes('MAX') || name.includes('непрочитан') || name.includes('сообщен') || name.includes('Синхронизация'))) {
                    const match = url.match(/@([^/&\?]+)/);
                    if (match) {
                        name = match[1];
                    } else {
                        const parts = url.split('/');
                        const slug = parts[parts.length-1] || parts[parts.length-2] || 'Чат';
                        name = slug.replace(/_/g, ' ').replace(/-/g, ' ').split(' ').map((w:string) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
                    }
                }
                if (typeof c === 'string') return { name, url, parseAll: true, lastRunLeadsCount: null, lastParsedAt: null };
                return {
                  name,
                  url,
                  parseAll: typeof c.parseAll === 'boolean' ? c.parseAll : true,
                  lastRunLeadsCount: typeof c.lastRunLeadsCount === 'number' && Number.isInteger(c.lastRunLeadsCount) && c.lastRunLeadsCount >= 0 ? c.lastRunLeadsCount : null,
                  lastParsedAt: c.lastParsedAt || null,
                };
            });
            setParsingChats(chats);
        } catch (e) { throw new Error('Не удалось прочитать сохранённые чаты. Сохранение заблокировано.'); }
      }
      setAutoParseEnabled(settingsMap['maks_parser_auto'] === 'true');
      const interval = parseInt(settingsMap['maks_parser_interval'] || '300', 10);
      setLeadRetentionDays(parseInt(settingsMap['lead_retention_days'] || '7', 10));
      setParseInterval(Math.max(interval, 60));
      setParseTimeStart(settingsMap['maks_parser_time_start'] || '08:00');
      setParseTimeEnd(settingsMap['maks_parser_time_end'] || '23:00');
      setParseTimeEnabled(settingsMap['maks_parser_time_enabled'] !== 'false');
      
      if (!silent && settingsMap['sync_logs']) {
        lastSyncLogsRef.current = settingsMap['sync_logs'];
        try {
          const loadedLogs = JSON.parse(settingsMap['sync_logs']);
          if (Array.isArray(loadedLogs) && loadedLogs.length > 0) {
            const newLogs = readParserLogs(loadedLogs);
            setLogs(newLogs.slice(0, 50));
          }
        } catch(e) {}
      }

      settingsLoadedRef.current = true;
      setSettingsLoaded(true);
      setLoadError('');
    } catch (error) {
      if (controller.signal.aborted) return;
      console.error('Failed to fetch settings:', error);
      if (!silent) {
        settingsLoadedRef.current = false;
        setSettingsLoaded(false);
        setLoadError(error instanceof Error ? error.message : 'Не удалось загрузить сохранённые настройки.');
      }
    }
    finally {
      if (settingsRequestRef.current === controller) settingsRequestRef.current = null;
      if (!silent) setLoading(false);
    }
  };

  const fetchSessions = async (_silent = false): Promise<MaksSession[] | null> => {
    if (sessionsRequestRef.current && _silent) return null;
    sessionsRequestRef.current = true;
    try {
      const url = _silent ? '/api/admin/auth/sessions?sync=false' : '/api/admin/auth/sessions';
      const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(12_000) });
      const data = await res.json() as { sessions?: MaksSession[]; error?: string };
      if (!res.ok || !Array.isArray(data.sessions)) throw new Error(data.error || 'Сервер не вернул аккаунты');
      setSessions(data.sessions);
      return data.sessions;
    } catch (error) {
      console.error('Failed to fetch sessions:', error);
      return null;
    } finally {
      sessionsRequestRef.current = false;
    }
  };

  const currentProxyValue = (): string => {
    if (!proxyIP.trim() || !proxyPort.trim()) throw new Error('Укажите IP и порт прокси');
    const identity = proxyIdentity();
    if (!proxyPass && hasSavedProxyPassword && identity === savedProxyIdentity) return 'saved';
    if (Boolean(proxyUser) !== Boolean(proxyPass)) throw new Error('Для прокси укажите одновременно логин и пароль');
    const url = new URL(`${proxyProtocol}${proxyIP.trim()}:${proxyPort.trim()}`);
    if (proxyUser && proxyPass) {
      url.username = proxyUser;
      url.password = proxyPass;
    }
    return url.toString();
  };

  const persistProxyDraft = async (): Promise<'saved'> => {
    const proxy = currentProxyValue();
    if (proxy === 'saved') return 'saved';
    const response = await fetch('/api/admin/auth/proxy', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ proxy }),
    });
    const draft = await response.json() as { saved?: boolean; protocol?: 'http://' | 'socks5://'; host?: string; port?: string; username?: string; hasPassword?: boolean; error?: string };
    if (!response.ok || !draft.saved || !draft.protocol || !draft.host || !draft.port) throw new Error(draft.error || 'Не удалось сохранить прокси');
    setProxyProtocol(draft.protocol);
    setProxyIP(draft.host);
    setProxyPort(draft.port);
    setProxyUser(draft.username || '');
    setProxyPass('');
    setHasSavedProxyPassword(Boolean(draft.hasPassword));
    setSavedProxyIdentity(proxyIdentity(draft.protocol, draft.host, draft.port, draft.username || ''));
    return 'saved';
  };

  const handleSave = async () => {
    if (saving || !settingsLoadedRef.current) return;
    setSaving(true);
    setStatus('idle');
    setSaveError('');
    try {
      const batch: { key: string; value: string }[] = [];
      const saveKey = (key: string, value: string) => { batch.push({ key, value }); };

      saveKey('maks_main_channel', settings['maks_main_channel'] || '');
      saveKey(AI_ENABLED_KEY, settings[AI_ENABLED_KEY] || 'false');
      const provider = settings[AI_PROVIDER_KEY];
      if (isAiProvider(provider)) saveKey(AI_PROVIDER_KEY, provider);
      saveKey('maks_spam_keywords', settings['maks_spam_keywords'] || '');
      saveKey('maks_monetization_enabled', settings['maks_monetization_enabled'] || 'true');
      saveKey('maks_welcome_bonus_enabled', settings['maks_welcome_bonus_enabled'] || 'true');
      saveKey('maks_welcome_bonus_amount', settings['maks_welcome_bonus_amount'] || '300');
      saveKey('maks_parsing_chats', JSON.stringify(parsingChats));
      saveKey('maks_parser_auto', autoParseEnabled ? 'true' : 'false');
      saveKey('maks_parser_interval', String(parseInterval));
      saveKey('lead_retention_days', String(leadRetentionDays));
      saveKey('maks_parser_time_start', parseTimeStart);
      saveKey('maks_parser_time_end', parseTimeEnd);
      saveKey('maks_parser_time_enabled', parseTimeEnabled ? 'true' : 'false');
      saveKey('maks_connection_mode', canBypass ? 'direct' : 'proxy');

      await saveAdminSettings(
        batch,
        !canBypass && (proxyIP || proxyPort || proxyUser || proxyPass) ? persistProxyDraft : undefined,
      );
      setStatus('success');
      setHasUnsavedChanges(false);
      setAiSelectionDirty(false);
      setTimeout(() => setStatus('idle'), 3000);
      addLog('Настройки и чаты сохранены', 'success');
    } catch (error) { 
      setStatus('error'); 
      const message = error instanceof Error ? error.message : String(error);
      setSaveError(message);
      addLog(`Ошибка сохранения: ${message}`, 'error');
    } finally { setSaving(false); }
  };

  const closeAuthDialog = () => {
    authAbortRef.current?.abort();
    authAbortRef.current = null;
    setAuthorizing(false);
    setAuthStep('idle');
    setAuthQR('');
    setAuthError('');
  };

  const startAuthFlow = async (mode: 'proxy' | 'direct' = 'proxy', fullProxy?: string) => {
    authAbortRef.current?.abort();
    const controller = new AbortController();
    authAbortRef.current = controller;
    setAuthorizing(true);
    setProxyStatus('idle');
    setAuthQR('');
    setAuthError('');
    setAuthStep('starting');
    addLog(mode === 'direct' ? 'Запуск авторизации без прокси на сервере...' : 'Запуск авторизации через proxy...', 'info');

    let startTimedOut = false;
    const startTimeout = window.setTimeout(() => {
      startTimedOut = true;
      controller.abort();
    }, 20_000);

    try {
      const response = await fetch('/api/admin/auth/qr-start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ proxy: mode === 'direct' ? 'direct' : fullProxy }),
        signal: controller.signal,
      });
      window.clearTimeout(startTimeout);
      const data = await response.json() as { success?: boolean; accountId?: string; error?: string };
      if (!response.ok || !data.success || !data.accountId) {
        throw new Error(data.error || 'Сервер не запустил авторизацию MAX');
      }

      const deadline = Date.now() + 6 * 60_000;
      let transientErrors = 0;
      while (Date.now() < deadline) {
        if (controller.signal.aborted) throw new DOMException('Авторизация отменена', 'AbortError');
        let statusResponse: Response;
        try {
          statusResponse = await fetch(`/api/admin/auth/status?id=${encodeURIComponent(data.accountId)}`, {
            cache: 'no-store',
            signal: controller.signal,
          });
        } catch (fetchErr) {
          if (controller.signal.aborted) throw fetchErr;
          transientErrors += 1;
          if (transientErrors >= 5) throw new Error('Сервер временно недоступен. Попробуйте повторить вход.');
          await new Promise((resolve) => window.setTimeout(resolve, 2_000));
          continue;
        }
        const rawText = await statusResponse.text();
        let statusData: { state?: string; qrUrl?: string; message?: string; error?: string; account?: MaksSession } | null = null;
        try {
          statusData = JSON.parse(rawText) as { state?: string; qrUrl?: string; message?: string; error?: string; account?: MaksSession };
        } catch {
          statusData = null;
        }
        if (!statusData) {
          transientErrors += 1;
          if (statusResponse.status >= 500 && transientErrors < 5) {
            await new Promise((resolve) => window.setTimeout(resolve, 2_000));
            continue;
          }
          throw new Error('Сервер перезапускался или временно не ответил. Попробуйте повторить вход.');
        }
        transientErrors = 0;
        if (!statusResponse.ok) throw new Error(statusData.error || 'Не удалось получить статус авторизации');

        if (statusData.state === 'qr' && statusData.qrUrl) {
          setAuthQR(statusData.qrUrl);
          setAuthStep('qr');
        } else if (statusData.state === 'success') {
          const refreshed = await fetchSessions(true);
          if (statusData.account && !refreshed?.some((session) => session.id === statusData.account?.id)) {
            setSessions((current) => [statusData.account as MaksSession, ...current.filter((session) => session.id !== statusData.account?.id)]);
          }
          addLog('Аккаунт MAX успешно добавлен', 'success');
          setAuthStep('success');
          setAuthQR('');
          return;
        } else if (statusData.state === 'error') {
          throw new Error(statusData.message || 'Авторизация MAX завершилась с ошибкой');
        }

        await new Promise((resolve) => window.setTimeout(resolve, 1_500));
      }
      throw new Error('Авторизация не завершилась за 6 минут');
    } catch (reason) {
      window.clearTimeout(startTimeout);
      if (controller.signal.aborted && authAbortRef.current !== controller) return;
      const message = startTimedOut
        ? 'Сервер не ответил за 20 секунд'
        : reason instanceof Error ? reason.message : 'Не удалось авторизовать аккаунт MAX';
      setAuthError(message);
      setAuthStep('error');
      addLog(`Ошибка авторизации: ${message}`, 'error');
    } finally {
      window.clearTimeout(startTimeout);
      if (authAbortRef.current === controller) authAbortRef.current = null;
      setAuthorizing(false);
    }
  };

  const handleStartQR = async () => {
    if (canBypass) {
      await startAuthFlow('direct');
      return;
    }

    if (!proxyIP || !proxyPort) {
      alert('Укажите IP и порт прокси');
      return;
    }

    setProxyStatus('checking');
    addLog(`Проверка прокси ${proxyIP}...`, 'info');
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 18_000);

    try {
      const proxyReference = await persistProxyDraft();
      const check = await fetch('/api/admin/auth/proxy-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ proxy: proxyReference }),
        signal: controller.signal,
      });
      const checkResult = await check.json() as { valid?: boolean; error?: string };
      if (!check.ok || !checkResult.valid) {
        addLog(`Прокси не прошёл предварительную проверку: ${checkResult.error || 'нет соединения'}`, 'error');
        setProxyStatus('invalid');
        return;
      }
      addLog('Прокси доступен, запускаю QR-вход', 'success');
      setProxyStatus('valid');
      await startAuthFlow('proxy', proxyReference);
    } catch (reason) {
      addLog(reason instanceof DOMException && reason.name === 'AbortError'
        ? 'Проверка прокси превысила 18 секунд'
        : 'Ошибка связи при проверке прокси', 'error');
      setProxyStatus('invalid');
    } finally {
      window.clearTimeout(timeout);
    }
  };

  const persistQuickParserSetting = async (key: string, value: string): Promise<boolean> => {
    try {
      const response = await fetch('/api/admin/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, value }),
      });
      if (!response.ok) return false;
      setSettings((prev) => ({ ...prev, [key]: value }));
      return true;
    } catch {
      return false;
    }
  };

  const handleAutoParseToggle = async (enabled: boolean) => {
    setAutoParseEnabled(enabled);
    if (enabled) setClock(performance.timeOrigin + performance.now() + serverOffset.current);
    const saved = await persistQuickParserSetting('maks_parser_auto', enabled ? 'true' : 'false');
    if (saved) {
      addLog(enabled ? 'Авто-парсинг включён и сохранён' : 'Авто-парсинг отключён и сохранён', 'info');
      void fetchSettings(true);
    } else {
      setHasUnsavedChanges(true);
      addLog(enabled ? 'Авто-парсинг включён (нажмите «Сохранить»)' : 'Авто-парсинг отключён (нажмите «Сохранить»)', 'info');
    }
  };

  const handleRetentionDaysChange = async (days: number) => {
    setLeadRetentionDays(days);
    try {
      await fetch('/api/admin/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: 'lead_retention_days', value: String(days) }),
      });
      addLog(`Срок хранения лидов изменен на ${days} дн.`, 'info');
    } catch (e) {
      console.error('Failed to save retention days:', e);
    }
  };

  const handleIntervalChange = async (newInterval: number) => {
    setParseInterval(newInterval);
    const saved = await persistQuickParserSetting('maks_parser_interval', String(newInterval));
    if (saved) {
      addLog(`Интервал автопарсинга: ${newInterval / 60} мин. (сохранено)`, 'info');
      void fetchSettings(true);
    } else {
      setHasUnsavedChanges(true);
      addLog(`Интервал парсинга: ${newInterval / 60} мин.`, 'info');
    }
  };

  const addLog = (msg: string, type: 'info' | 'success' | 'error' = 'info') => {
    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    setLogs(prev => [{ time, msg, type }, ...prev].slice(0, 50));
  };

  const handleSync = async () => {
    if (syncing) return;
    setStartingParser(true);
    try {
      const res = await fetch('/api/admin/parser/sync', { method: 'POST', signal: AbortSignal.timeout(10_000) });
      const data = await res.json().catch(() => null);
      if (!res.ok || data?.running !== true) throw new Error(data?.message || `Сервер вернул ${res.status}`);
      setParserRunning(true);
      addLog(data.alreadyRunning ? 'Парсер уже выполняется' : 'Запущен ручной парсинг. Ход работы появится в журнале.', 'info');
      setTimeout(() => void fetchSettings(true), 1200);
    } catch (error) {
      const message = error instanceof Error && error.name !== 'TimeoutError' ? error.message : 'Сервер не подтвердил запуск. Проверьте статус в журнале.';
      addLog(message, 'error');
    } finally {
      setStartingParser(false);
      void fetchSettings(true);
    }
  };

  useEffect(() => {
    if (!autoParseEnabled) return;
    const controller = new AbortController();
    async function syncClock() {
      if (document.hidden) return;
      try {
        const response = await fetch('/api/admin/settings?runtime=true', {
          method: 'HEAD',
          cache: 'no-store',
          signal: controller.signal,
        });
        const serverTime = Date.parse(response.headers.get('Date') ?? '');
        if (response.ok && Number.isFinite(serverTime) && !controller.signal.aborted) {
          serverOffset.current = serverTime - (performance.timeOrigin + performance.now());
          setClock(serverTime);
        }
      } catch {
        // При временной недоступности используем последнее смещение.
      }
    }
    void syncClock();
    document.addEventListener('visibilitychange', syncClock);
    const countdown = setInterval(() => setClock(performance.timeOrigin + performance.now() + serverOffset.current), 1000);
    return () => {
      controller.abort();
      document.removeEventListener('visibilitychange', syncClock);
      clearInterval(countdown);
    };
  }, [autoParseEnabled]);

  const isInsideParsingWindow = () => {
    if (!parseTimeEnabled || !parseTimeStart || !parseTimeEnd) return true;
    const now = new Date();
    // get UTC + 3 for MSK
    const mskHours = (now.getUTCHours() + 3) % 24;
    const currentMin = mskHours * 60 + now.getUTCMinutes();
    const startMin = parseInt(parseTimeStart.split(':')[0]) * 60 + parseInt(parseTimeStart.split(':')[1]);
    const endMin = parseInt(parseTimeEnd.split(':')[0]) * 60 + parseInt(parseTimeEnd.split(':')[1]);
    if (startMin <= endMin) {
      return currentMin >= startMin && currentMin <= endMin;
    } else {
      return currentMin >= startMin || currentMin <= endMin;
    }
  };

  const addChat = async () => {
    if (!newChat) return;
    
    let finalUrl = newChat.trim();
    if (finalUrl.includes('max.ru') && !finalUrl.includes('web.max.ru')) {
        finalUrl = finalUrl.replace('max.ru', 'web.max.ru');
    }
    if (!finalUrl.startsWith('http')) {
        finalUrl = 'https://' + finalUrl;
    }

    // Auto-normalize profile links to MAX Web app format
    if (!finalUrl.includes('#')) {
      const urlParts = finalUrl.replace(/\/$/, '').split('/');
      const username = urlParts[urlParts.length - 1];
      if (username && !username.startsWith('+')) {
        const isNumeric = /^-?\d+$/.test(username);
        finalUrl = isNumeric ? `https://web.max.ru/a/#${username}` : `https://web.max.ru/a/#@${username}`;
      }
    }

    if (parsingChats.some(c => c.url === finalUrl)) {
        setNewChat('');
        return;
    }
    
    // Smart name extraction from URL
    let chatName = 'Новый чат';
    try {
      const urlParts = finalUrl.split('/');
      const slug = urlParts[urlParts.length - 1] || urlParts[urlParts.length - 2];
      if (slug) {
        chatName = slug
          .replace(/_/g, ' ')
          .replace(/-/g, ' ')
          .split(' ')
          .map((word:string) => word.charAt(0).toUpperCase() + word.slice(1))
          .join(' ');
      }
    } catch (e) {
      chatName = 'Новый чат';
    }

    setParsingChats([...parsingChats, { name: chatName, url: finalUrl, parseAll: true, lastRunLeadsCount: null }]);
    setNewChat('');
    setHasUnsavedChanges(true);
    addLog(`Добавлен чат: ${chatName}`, 'success');
  };

  const toggleChatMode = (url: string) => {
    setParsingChats(parsingChats.map(c => 
      c.url === url ? { ...c, parseAll: !c.parseAll } : c
    ));
    setHasUnsavedChanges(true);
    addLog('Режим чата изменен', 'info');
  };

  const editChatName = (url: string) => {
    const chat = parsingChats.find(c => c.url === url);
    if (!chat) return;
    const newName = prompt('Введите новое название чата:', chat.name);
    if (newName && newName !== chat.name) {
      setParsingChats(parsingChats.map(c => 
        c.url === url ? { ...c, name: newName } : c
      ));
      setHasUnsavedChanges(true);
      addLog(`Чат переименован: ${newName}`, 'info');
    }
  };

  const removeChat = (url: string) => {
    setParsingChats(parsingChats.filter(c => c.url !== url));
    setHasUnsavedChanges(true);
  };

  const handleDeleteSession = async (id: string) => {
    if (!confirm('Удалить этот аккаунт?')) return;
    try {
      const response = await fetch(`/api/admin/auth/sessions?id=${id}`, { method: 'DELETE' });
      if (!response.ok) throw new Error('Удаление отклонено сервером');
      setSessions((current) => current.filter((session) => session.id !== id));
      addLog('Аккаунт удален', 'info');
    } catch (error) { addLog('Ошибка удаления', 'error'); }
  };

  const handleToggleSession = async (session: MaksSession) => {
    try {
      const response = await fetch('/api/admin/auth/sessions', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: session.id, active: !session.active }),
      });
      if (!response.ok) throw new Error('Изменение отклонено сервером');
      await fetchSessions(true);
      addLog(session.active ? 'Аккаунт поставлен на паузу' : 'Аккаунт включен', 'info');
    } catch { addLog('Не удалось изменить состояние аккаунта', 'error'); }
  };

  const inputClasses = "w-full bg-zinc-950 border border-zinc-700 rounded-lg py-2 pl-11 pr-4 text-xs font-medium focus:ring-1 focus:ring-black transition-all text-white placeholder:text-zinc-500 outline-none";
  const aiEnabled = settings[AI_ENABLED_KEY] === 'true';
  const aiProvider = isAiProvider(settings[AI_PROVIDER_KEY]) ? settings[AI_PROVIDER_KEY] : 'deepseek';
  const targetedChatsEnabled = hasTargetedChats(parsingChats, targetChats ?? settings['maks_active_target_chats']);

  if (!mounted) return null;
  if (!settingsLoaded && loadError) return (
    <section className="space-y-4 p-6">
      <h1 className="text-lg font-bold">Настройки</h1>
      <p role="alert" className="text-red-400">{loadError}</p>
      <p className="text-sm text-zinc-400">Сохранённые настройки и очередь чатов пока не загружены.</p>
      <button type="button" disabled={loading} onClick={() => void fetchSettings()} className="rounded bg-accent px-4 py-2 text-black disabled:opacity-60">
        {loading ? 'Загружаем…' : 'Повторить загрузку'}
      </button>
    </section>
  );
  if (loading) return <div className="flex items-center justify-center h-full"><Loader2 className="animate-spin text-accent" size={32} /></div>;

  return (
    <div className="admin-page">
      {/* HEADER */}
      <div className="admin-page-header">
        <div className="flex flex-wrap items-center gap-3 sm:gap-4">
          <div className="bg-accent border border-zinc-700 p-2.5 text-black rounded-lg">
            <SettingsIcon size={20} />
          </div>
          <h1 className="text-xs sm:text-sm font-bold tracking-widest text-white uppercase leading-none">НАСТРОЙКИ</h1>
          
          <button 
            onClick={handleSave} 
            disabled={saving || !settingsLoaded || !hasUnsavedChanges} 
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[9px] font-bold uppercase tracking-widest transition-all sm:ml-4 border ${
              saving || !settingsLoaded || !hasUnsavedChanges
                ? 'bg-zinc-900 border-zinc-800 text-zinc-500 cursor-not-allowed opacity-70'
                : 'bg-zinc-950 border-zinc-700 text-accent hover:bg-zinc-800'
            }`}
          >
            <div className="flex items-center gap-1.5">
              {saving ? <Loader2 className="animate-spin" size={12} /> : <Save size={12} />}
              <span>{saving ? 'СОХРАНЯЮ…' : !hasUnsavedChanges && status === 'success' ? 'СОХРАНЕНО' : 'СОХРАНИТЬ'}</span>
            </div>
          </button>
        </div>
        
        <button onClick={() => setShowHelp(!showHelp)} className="flex items-center justify-center gap-2 border border-zinc-700 rounded-lg bg-zinc-900 px-3 py-2 text-[9px] font-bold uppercase tracking-widest text-white transition-all hover:bg-zinc-800 sm:w-auto">
          <div className="flex items-center gap-1.5">
            <HelpCircle size={14} /> <span>ИНСТРУКЦИЯ</span>
          </div>
        </button>
      </div>
      {loadError && (
        <div role="alert" className="mx-4 mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-red-700 bg-red-950 p-3 text-sm text-red-100 sm:mx-6">
          <span>{loadError}</span>
          <button type="button" onClick={() => void fetchSettings()} className="rounded border border-red-400 px-3 py-1 font-bold hover:bg-red-900">Повторить</button>
        </div>
      )}
      {status === 'error' && <p role="alert" className="mx-4 mt-4 rounded-lg border border-red-700 bg-red-950 p-3 text-sm text-red-100 sm:mx-6">{saveError}</p>}
      {status === 'success' && <p role="status" className="mx-4 mt-4 rounded-lg border border-green-700 bg-green-950 p-3 text-sm text-green-100 sm:mx-6">Настройки и чаты сохранены.</p>}

      <div className="grid grid-cols-1 items-stretch gap-4 rounded-xl xl:grid-cols-2">
        {/* ACCOUNTS CARD */}
        <div className="flex h-full flex-col rounded-xl border border-zinc-700 bg-zinc-900 p-4 sm:p-6">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-8 h-8 border border-zinc-700 bg-zinc-950 rounded-none flex items-center justify-center text-white"><UserIcon size={14} /></div>
            <h3 className="font-bold text-[10px] uppercase tracking-[0.2em] text-zinc-400">Аккаунты</h3>
          </div>

          <div className="mb-4 rounded-lg border border-zinc-800 bg-zinc-950/70 p-3 text-[11px] leading-relaxed text-zinc-300 space-y-1">
            <p><strong className="text-white">Рекомендация по аккаунту:</strong> для общих домовых чатов лучше отдельный <strong className="text-accent">российский номер (+7)</strong> — зарубежные номера MAX часто не пускает в групповые чаты. Не рискуйте основным личным аккаунтом с вашим каналом.</p>
            <p><strong className="text-white">Прокси:</strong> оптимально использовать индивидуальный <strong className="text-white">российский HTTP или SOCKS5</strong> прокси (1 прокси на 1 аккаунт), чтобы снизить риск проверок и блокировок.</p>
          </div>

          <div className="mb-5 space-y-4 rounded-lg border border-zinc-700 p-4 sm:p-5 bg-transparent">
             <div className="flex items-center justify-between">
                <label className="text-[8px] font-bold text-zinc-400 uppercase tracking-[0.2em]">Режим подключения</label>
                <div className="flex bg-zinc-950 p-1 border border-zinc-700 rounded-lg">
                   <button 
                      onClick={() => {
                        setCanBypass(false);
                        setProxyStatus('idle');
                      }} // Reset status when switching
                      className={cn(
                        "px-4 py-1.5 text-[9px] font-bold uppercase transition-all border border-transparent rounded-md",
                        !canBypass ? "bg-zinc-800 text-white border-zinc-700" : "text-zinc-400 hover:text-white"
                      )}
                      type="button"
                   >
                      Proxy
                   </button>
                   <button 
                      onClick={() => {
                        setCanBypass(true);
                        setProxyStatus('idle');
                        setProxyIP('');
                        setProxyPort('');
                      }}
                      className={cn(
                        "px-4 py-1.5 text-[9px] font-bold uppercase transition-all border border-transparent rounded-md",
                        canBypass ? "bg-zinc-800 text-white border-zinc-700" : "text-zinc-400 hover:text-white"
                      )}
                      type="button"
                   >
                      Без прокси
                   </button>
                </div>
             </div>

             {!canBypass ? (
               <>
                 <div className="flex items-center justify-between">
                    <label className="text-[8px] font-bold text-zinc-400 uppercase tracking-[0.2em]">Тип прокси</label>
                    <div className="relative">
                       <select 
                          value={proxyProtocol}
                          onChange={(e) => setProxyProtocol(e.target.value as any)}
                          className="bg-zinc-950 border border-zinc-700 rounded-lg py-1.5 px-3 text-[9px] font-bold text-white uppercase focus:ring-1 focus:ring-black appearance-none cursor-pointer outline-none"
                       >
                          <option value="http://">HTTP</option>
                          <option value="socks5://">SOCKS5</option>
                       </select>
                    </div>
                 </div>

                 <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="relative">
                       <Server className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-500" size={12} />
                       <input value={proxyIP} onChange={(e) => setProxyIP(e.target.value)} placeholder="IP Адрес" className={inputClasses} />
                    </div>
                    <div className="relative">
                       <Hash className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-500" size={12} />
                       <input value={proxyPort} onChange={(e) => setProxyPort(e.target.value)} placeholder="Порт" className={inputClasses} />
                    </div>
                    <div className="relative">
                       <UserCircle className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-500" size={12} />
                       <input value={proxyUser} onChange={(e) => setProxyUser(e.target.value)} placeholder="Логин" className={inputClasses} />
                    </div>
                    <div className="relative">
                       <Lock className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-500" size={12} />
                       <input type={showPass ? 'text' : 'password'} value={proxyPass} onChange={(e) => setProxyPass(e.target.value)} placeholder={hasSavedProxyPassword && proxyIdentity() === savedProxyIdentity ? '••••••••' : 'Пароль'} className={cn(inputClasses, "pr-10")} />
                       <button onClick={() => setShowPass(!showPass)} className="absolute right-4 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-white transition-colors">
                          {showPass ? <EyeOff size={12} /> : <Eye size={12} />}
                       </button>
                    </div>
                 </div>
               </>
             ) : (
               <div className="bg-zinc-950 border border-zinc-700 p-3 rounded-lg flex gap-3 items-center">
                  <div className="text-accent"><ShieldCheck size={20} /></div>
                  <div className="text-[9px] text-white font-bold uppercase leading-relaxed">
                    Без прокси: браузер запускается на сервере Calyphity. VPN на вашем устройстве на него не влияет.
                  </div>
               </div>
             )}

             <div className="space-y-3">
               <button 
                  onClick={canBypass ? () => startAuthFlow('direct') : handleStartQR} 
                  disabled={authorizing || proxyStatus === 'checking' || (!canBypass && (!proxyIP || !proxyPort))} 
                  className={cn(
                    "w-full flex items-center justify-center gap-2 py-3 rounded-lg text-xs font-bold uppercase tracking-widest transition-all border border-zinc-700",
                    (!canBypass && (!proxyIP || !proxyPort)) ? "bg-zinc-800 text-zinc-500 cursor-not-allowed" : 
                    proxyStatus === 'valid' ? "bg-green-500 text-white" : 
                    proxyStatus === 'invalid' ? "bg-red-500 text-white" : 
                    "bg-accent text-black hover:bg-[#F2FF00]"
                  )}
               >
                  {proxyStatus === 'checking' || authorizing ? <Loader2 className="animate-spin" size={12}/> : 
                   proxyStatus === 'valid' ? <CheckCircle2 size={12} /> :
                   proxyStatus === 'invalid' ? <AlertCircle size={12} /> :
                   <Plus size={12} />}
                  <span>{
                    proxyStatus === 'checking' ? 'ПРОВЕРКА...' : 
                    authorizing ? 'ОЖИДАНИЕ...' : 
                    proxyStatus === 'valid' ? 'РАБОТАЕТ. ЗАПУСК...' :
                    proxyStatus === 'invalid' ? 'ОШИБКА. ПОВТОРИТЬ?' :
                    'ДОБАВИТЬ АККАУНТ'
                  }</span>
               </button>

               <AnimatePresence>
                 {!canBypass && proxyStatus === 'invalid' && (
                   <motion.button
                     initial={{ opacity: 0, y: -10 }}
                     animate={{ opacity: 1, y: 0 }}
                     onClick={() => startAuthFlow('proxy', 'saved')}
                     className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg bg-red-100 border border-red-500 text-red-600 text-[8px] font-bold uppercase tracking-widest hover:bg-red-200 transition-all"
                   >
                     <Unlock size={12} />
                     <span>Всё равно добавить (Пропустить проверку)</span>
                   </motion.button>
                 )}
               </AnimatePresence>

               {!canBypass && proxyIP && proxyPort && (
                 <button
                   disabled={proxyStatus === 'diagnosing'}
                   onClick={async () => {
                     setProxyStatus('diagnosing');
                     addLog('Запуск пошаговой диагностики прокси...', 'info');
                     try {
                       const proxyReference = await persistProxyDraft();
                       const res = await fetch('/api/admin/auth/proxy-diagnose', {
                         method: 'POST',
                         headers: { 'Content-Type': 'application/json' },
                         body: JSON.stringify({ proxy: proxyReference }),
                       });
                       const data = await res.json() as { success?: boolean; steps?: { step: string; ok: boolean; ms?: number; detail?: string; error?: string }[]; error?: string };
                       if (data.steps) {
                         for (const s of data.steps) {
                           addLog(`${s.ok ? '✅' : '❌'} ${s.step}: ${s.detail || s.error || ''} (${s.ms || 0}мс)`, s.ok ? 'success' : 'error');
                         }
                       }
                       if (data.error) addLog(`Ошибка: ${data.error}`, 'error');
                       addLog(data.success ? 'Диагностика: все шаги пройдены ✅' : 'Диагностика: обнаружена проблема ❌', data.success ? 'success' : 'error');
                     } catch (e) {
                       addLog(`Ошибка диагностики: ${e instanceof Error ? e.message : String(e)}`, 'error');
                     } finally {
                       setProxyStatus('idle');
                     }
                   }}
                   className={cn(
                     "w-full flex items-center justify-center gap-2 py-2 rounded-lg border text-[8px] font-bold uppercase tracking-widest transition-all",
                     proxyStatus === 'diagnosing' 
                       ? "bg-zinc-800 border-zinc-700 text-zinc-500 cursor-not-allowed" 
                       : "bg-zinc-950 border-zinc-700 text-zinc-400 hover:bg-zinc-800 hover:text-white"
                   )}
                 >
                   {proxyStatus === 'diagnosing' ? <Loader2 className="animate-spin" size={12} /> : <Activity size={12} />}
                   <span>{proxyStatus === 'diagnosing' ? 'ИДЕТ ДИАГНОСТИКА...' : 'ДИАГНОСТИКА ПРОКСИ (ПОШАГОВАЯ)'}</span>
                 </button>
               )}
             </div>
          </div>

          <div className="space-y-2 overflow-y-auto pr-2 custom-scrollbar min-h-[120px] max-h-[288px]">
            {sessions.map((session) => (
              <div key={session.id} className="flex items-center justify-between bg-zinc-950 border border-zinc-700 p-3 rounded-lg group">
                <div className="flex items-center gap-3">
                  <div className="relative">
                    <div className="w-7 h-7 rounded-lg bg-zinc-900 border border-zinc-700 flex items-center justify-center text-white"><UserIcon size={12} /></div>
                    <div className={cn("absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border border-zinc-700", session.active ? "bg-green-500" : "bg-red-500")} />
                  </div>
                  <div className="min-w-0">
                    <h4 className="text-[10px] font-bold text-white uppercase tracking-tight leading-none">{session.name}</h4>
                    <p className="text-[7px] text-zinc-400 font-bold uppercase mt-1 truncate max-w-[190px]">{session.proxy || 'Прямое подключение'}</p>
                    <p className={cn("text-[7px] font-bold uppercase mt-1", session.status === 'ACTIVE' ? 'text-green-400' : session.status === 'COOLDOWN' ? 'text-amber-400' : 'text-red-400')}>
                      {SESSION_STATUS_LABELS[session.status || 'DISABLED'] || session.status}
                      {session.consecutiveFailures ? ` · ошибок подряд: ${session.consecutiveFailures}` : ''}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => handleToggleSession(session)}
                    disabled={session.status === 'AUTHORIZING' || session.status === 'AUTH_REQUIRED'}
                    title={session.active ? 'Поставить на паузу' : 'Включить аккаунт'}
                    className="text-zinc-500 hover:text-amber-400 disabled:opacity-30 transition-colors p-1.5"
                  >
                    <Activity size={12} />
                  </button>
                  <button onClick={() => handleDeleteSession(session.id)} title="Удалить аккаунт" className="text-zinc-500 hover:text-red-500 transition-colors p-1.5"><Trash2 size={12} /></button>
                </div>
              </div>
            ))}
          </div>

          {/* НАСТРОЙКИ (МОНЕТИЗАЦИЯ И БОНУСЫ) */}
          <section aria-labelledby="monetization-card-title" className="mt-auto pt-5 border-t border-zinc-700 space-y-3">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 border border-zinc-700 bg-zinc-950 rounded-none flex items-center justify-center text-white"><Coins size={14} /></div>
              <div>
                <h3 id="monetization-card-title" className="font-bold text-[10px] uppercase tracking-[0.2em] text-zinc-400">Настройки</h3>
                <p className="text-[11px] text-zinc-500">Монетизация, доступ к контактам и приветственный бонус</p>
              </div>
            </div>

            <div className="space-y-3">
              <div className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-3.5">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs font-semibold text-white">Монетизация (платежи и баланс)</span>
                  <button
                    type="button"
                    onClick={() => {
                      setSettings({ ...settings, maks_monetization_enabled: settings['maks_monetization_enabled'] === 'false' ? 'true' : 'false' });
                      setHasUnsavedChanges(true);
                    }}
                    className={cn(
                      "w-10 h-5 rounded-full flex items-center transition-colors px-1 shrink-0",
                      settings['maks_monetization_enabled'] !== 'false' ? "bg-accent" : "bg-zinc-700"
                    )}
                  >
                    <div className={cn(
                      "w-3.5 h-3.5 rounded-full bg-black transition-transform",
                      settings['maks_monetization_enabled'] !== 'false' ? "translate-x-5" : "translate-x-0"
                    )} />
                  </button>
                </div>
                <p className="mt-1.5 text-[11px] text-zinc-400">
                  Когда включено, пользователи пополняют баланс и открывают контакты по цене категории. При выключении контакты открываются бесплатно.
                </p>
              </div>

              <div className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs font-semibold text-white">Бонус за регистрацию</span>
                  <button
                    type="button"
                    onClick={() => {
                      setSettings({ ...settings, maks_welcome_bonus_enabled: settings['maks_welcome_bonus_enabled'] === 'false' ? 'true' : 'false' });
                      setHasUnsavedChanges(true);
                    }}
                    className={cn(
                      "w-10 h-5 rounded-full flex items-center transition-colors px-1 shrink-0",
                      settings['maks_welcome_bonus_enabled'] !== 'false' ? "bg-accent" : "bg-zinc-700"
                    )}
                  >
                    <div className={cn(
                      "w-3.5 h-3.5 rounded-full bg-black transition-transform",
                      settings['maks_welcome_bonus_enabled'] !== 'false' ? "translate-x-5" : "translate-x-0"
                    )} />
                  </button>
                </div>
                <p className="text-[11px] text-zinc-400">
                  Начисляет новому пользователю стартовую сумму на баланс сразу после регистрации.
                </p>

                {settings['maks_welcome_bonus_enabled'] !== 'false' && (
                  <div className="space-y-2 pt-2 border-t border-zinc-800">
                    <label htmlFor="welcome-bonus-amount" className="text-[10px] font-bold text-zinc-300 uppercase tracking-[0.15em] block">Сумма бонуса (рублей)</label>
                    <div className="relative">
                      <span className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-500 text-[10px] font-bold">₽</span>
                      <input
                        id="welcome-bonus-amount"
                        type="number"
                        min="0"
                        step="50"
                        value={settings['maks_welcome_bonus_amount'] ?? '300'}
                        onChange={(e) => {
                          setSettings({ ...settings, maks_welcome_bonus_amount: e.target.value });
                          setHasUnsavedChanges(true);
                        }}
                        className={cn(inputClasses, "pl-8")}
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          </section>
        </div>

        {/* PARSING CARD */}
        <div className="flex h-full flex-col rounded-xl border border-zinc-700 bg-zinc-900 p-4 sm:p-6">
          <div className="flex items-center justify-between gap-3 mb-6">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 border border-zinc-700 bg-zinc-950 rounded-none flex items-center justify-center text-white"><Activity size={14} /></div>
              <h3 className="font-bold text-[10px] uppercase tracking-[0.2em] text-zinc-400">Лог событий</h3>
            </div>
            <div className="flex items-center gap-2">
              {logs.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const text = logs.map((l) => `[${l.time}] ${l.msg}`).join('\n');
                    navigator.clipboard?.writeText(text).then(() => {
                      setLogsCopied(true);
                      setTimeout(() => setLogsCopied(false), 2000);
                    }).catch(() => {});
                  }}
                  title="Скопировать весь лог"
                  className="flex items-center gap-1 rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-[8px] font-bold uppercase tracking-wider text-zinc-300 transition-colors hover:border-zinc-500 hover:text-white"
                >
                  {logsCopied ? <Check size={10} className="text-green-500" /> : <Copy size={10} />}
                  <span>{logsCopied ? 'Скопировано' : 'Копировать'}</span>
                </button>
              )}
              <span className="flex items-center gap-1 text-[7px] font-bold uppercase tracking-[0.2em] text-zinc-500">
                {syncing && <Loader2 className="animate-spin" size={8} />}
                {syncing ? 'ПАРСИНГ' : 'ГОТОВ'}
              </span>
            </div>
          </div>
          
          <div className="bg-zinc-950 p-3 rounded-lg border border-zinc-700 mb-6 flex flex-col shrink-0 h-[180px] overflow-hidden">
            <div role="region" aria-label="Журнал событий парсинга" tabIndex={0} className="flex-1 min-h-0 overflow-auto text-[9px] font-mono font-bold leading-4 text-zinc-400 custom-scrollbar space-y-1">
              {logs.length === 0 ? (
                <div className="text-zinc-600 italic h-full flex items-center justify-center">Ожидание...</div>
              ) : (
                logs.map((log, i) => (
                  <div key={i} className={cn("flex min-h-4 items-start gap-2", log.type === 'success' ? "text-green-500" : log.type === 'error' ? "text-red-500" : "")}>
                    <span className="shrink-0 whitespace-nowrap">[{log.time}]</span>
                    <span className="min-w-0 flex-1 whitespace-pre-wrap break-words select-text" title={log.msg}>{log.msg}</span>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="flex flex-col gap-4 mb-6">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 border border-zinc-700 bg-zinc-950 rounded-none flex items-center justify-center text-white"><Bot size={14} /></div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-bold text-[10px] uppercase tracking-[0.2em] text-zinc-400">Очередь чатов</h3>
                    <span
                      aria-label={`Сохранено чатов: ${parsingChats.length}`}
                      className="inline-flex min-w-5 items-center justify-center rounded border border-accent bg-accent px-1.5 py-0.5 text-[9px] font-black leading-none text-black"
                    >
                      {parsingChats.length}
                    </span>
                  </div>
                  <p className="text-[8px] text-zinc-500 font-bold uppercase tracking-[0.2em]">Статус парсера</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => handleAutoParseToggle(!autoParseEnabled)}
                disabled={!isInsideParsingWindow()}
                className={cn(
                  'px-4 py-2 border border-zinc-700 rounded-lg text-[9px] font-bold uppercase transition-all',
                  !isInsideParsingWindow() ? 'opacity-50 cursor-not-allowed bg-zinc-800 text-zinc-500' :
                  autoParseEnabled ? 'bg-accent text-black' : 'bg-zinc-900 text-zinc-400 hover:bg-zinc-800 hover:text-white'
                )}
              >
                {autoParseEnabled ? 'АВТО ВКЛ' : 'АВТО ВЫКЛ'}
              </button>
            </div>
            <div className="flex min-w-0 items-center justify-between gap-3 text-[10px] uppercase tracking-[0.2em] text-zinc-400 font-bold">
              <span className="min-w-0 truncate">
                {syncing ? 'РАБОТАЕТ СЕЙЧАС' : 
                 !autoParseEnabled ? 'РУЧНОЙ РЕЖИМ' : 
                 !isInsideParsingWindow() ? 'СТОП' : 
                 nextRunSeconds === 0 ? 'ЗАПУСК АВТОПАРСИНГА...' :
                 `СЛЕДУЮЩИЙ ЧЕРЕЗ ${Math.floor(nextRunSeconds/60)}:${String(nextRunSeconds % 60).padStart(2,'0')}`}
              </span>
              <select
                value={parseInterval}
                onChange={(e) => handleIntervalChange(parseInt(e.target.value, 10))}
                disabled={!autoParseEnabled}
                className="shrink-0 bg-zinc-950 border border-zinc-700 rounded-lg py-1.5 px-3 text-[9px] font-bold text-white uppercase focus:ring-1 focus:ring-black appearance-none cursor-pointer outline-none disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <option value="60">1 МИН</option>
                <option value="180">3 МИН</option>
                <option value="300">5 МИН</option>
                <option value="600">10 МИН</option>
                <option value="900">15 МИН</option>
                <option value="1800">30 МИН</option>
              </select>
            </div>

            
            <div className="flex min-w-0 items-center justify-between gap-3 text-[10px] uppercase tracking-[0.2em] text-zinc-400 font-bold mt-2">
              <span className="min-w-0 truncate">ВРЕМЯ РАБОТЫ (МСК)</span>
              <div className="flex items-center gap-3">
                <button 
                  onClick={() => { setParseTimeEnabled(!parseTimeEnabled); setHasUnsavedChanges(true); }}
                  className={cn("w-8 h-4 rounded-full flex items-center transition-colors px-1 shrink-0", parseTimeEnabled ? "bg-accent" : "bg-zinc-700")}
                >
                  <div className={cn("w-2.5 h-2.5 rounded-full bg-black transition-transform", parseTimeEnabled ? "translate-x-3.5" : "translate-x-0")} />
                </button>
                {parseTimeEnabled && (
                  <div className="flex items-center gap-2">
                    <input
                      type="time"
                      value={parseTimeStart}
                      onChange={(e) => {
                        setParseTimeStart(e.target.value);
                        setHasUnsavedChanges(true);
                      }}
                      className="bg-zinc-950 border border-zinc-700 rounded-lg py-1 px-2 text-[10px] font-bold text-white focus:ring-1 focus:ring-black outline-none"
                    />
                    <span>-</span>
                    <input
                      type="time"
                      value={parseTimeEnd}
                      onChange={(e) => {
                        setParseTimeEnd(e.target.value);
                        setHasUnsavedChanges(true);
                      }}
                      className="bg-zinc-950 border border-zinc-700 rounded-lg py-1 px-2 text-[10px] font-bold text-white focus:ring-1 focus:ring-black outline-none"
                    />
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="flex gap-2 mb-4">
            <div className="relative flex-1">
              <Globe className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-500" size={14} />
              <input 
                type="text" 
                value={newChat}
                onChange={(e) => setNewChat(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && addChat()}
                placeholder="max.ru/..." 
                className={inputClasses}
              />
            </div>
            <button onClick={addChat} className="bg-zinc-800 text-white rounded-lg px-4 border border-zinc-700 hover:bg-zinc-700 transition-all"><Plus size={16}/></button>
          </div>

          <div className="flex-1 space-y-2 overflow-y-auto pr-2 custom-scrollbar min-h-[150px] max-h-[300px] mb-6">
            {parsingChats.map((chat) => (
              <div key={chat.url} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-1.5 overflow-hidden border border-zinc-700 bg-zinc-950 rounded-lg p-2.5 sm:gap-3 sm:p-3.5">
                <button type="button" className="min-w-0 cursor-pointer overflow-hidden text-left" onClick={() => editChatName(chat.url)} title={chat.name}>
                  <div className="flex min-w-0 items-center gap-1.5 overflow-hidden">
                      <div className="relative shrink-0">
                        <div className={cn(
                          "h-2 w-2 rounded-full",
                          currentParsingChat === chat.url
                            ? "bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.8)]"
                            : sessions.length === 0
                              ? "bg-zinc-600"
                              : chat.parseAll
                                ? "bg-green-400 shadow-[0_0_8px_rgba(74,222,128,0.8)]"
                                : "bg-yellow-400 shadow-[0_0_8px_rgba(250,204,21,0.85)]"
                        )} />
                        {currentParsingChat === chat.url && <div className="absolute inset-0 h-2 w-2 rounded-full bg-amber-400 animate-ping" />}
                      </div>
                      <span className={cn(
                        "min-w-0 flex-1 truncate text-[10px] font-bold uppercase tracking-tight text-white transition-colors hover:text-accent"
                      )}>
                        {chat.name}
                      </span>
                      {chat.parseAll && <span className={cn("shrink-0 px-1 text-[7px] font-bold uppercase tracking-wider", sessions.length > 0 ? "text-green-400" : "text-zinc-500")}>ВСЁ</span>}
                      {!chat.parseAll && <span className={cn("shrink-0 px-1 text-[7px] font-bold uppercase tracking-wider", sessions.length > 0 ? "text-yellow-300" : "text-zinc-500")}>ЦЕЛЕВЫЕ</span>}
                    </div>
                  <span className="block truncate text-[8px] font-bold uppercase tracking-[0.12em] text-zinc-500">{chat.url}</span>
                  {chat.lastParsedAt && (
                    <span className="mt-1 block truncate text-[8px] font-bold uppercase tracking-[0.12em] text-zinc-400">Последний парсинг: {new Date(chat.lastParsedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                  )}
                </button>
                <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
                  <button 
                    onClick={() => toggleChatMode(chat.url)} 
                    className={cn(
                      "shrink-0 border border-zinc-700 rounded-lg p-2 transition-all sm:p-2.5",
                      chat.parseAll 
                        ? "bg-green-900/30 text-green-400 hover:bg-green-100" 
                        : "bg-yellow-900/30 text-yellow-400 hover:bg-yellow-100"
                    )}
                    title={chat.parseAll ? "Парсинг всего контента" : "Парсинг по категориям"}
                  >
                    <Activity size={14}/>
                  </button>
                  <span
                    className="w-14 whitespace-nowrap text-right text-[7px] font-bold uppercase tracking-tight text-zinc-500 sm:w-16 sm:text-[8px]"
                    title={chat.lastRunLeadsCount == null ? 'Количество новых лидов появится после следующего завершённого прохода' : 'Новые лиды, добавленные из этого чата за последний завершённый проход'}
                  >
                    {chat.lastRunLeadsCount == null ? '— за проход' : `+${chat.lastRunLeadsCount} за проход`}
                  </span>
                  <button onClick={() => removeChat(chat.url)} className="shrink-0 p-2 text-zinc-500 transition-colors hover:text-red-500"><Trash2 size={12}/></button>
                </div>
              </div>
            ))}
          </div>

          <div className="mb-4 space-y-1.5 ml-1 shrink-0">
            <div className="flex items-center gap-2">
              <div className="h-2.5 w-2.5 rounded-full bg-green-400 shadow-[0_0_8px_rgba(74,222,128,0.75)] shrink-0"></div>
              <span className="text-[9px] text-zinc-300 font-bold uppercase tracking-wider">— Зелёный («Всё»): парсятся абсолютно все сообщения</span>
            </div>
            <div className="flex items-center gap-2">
              <div className="h-2.5 w-2.5 rounded-full bg-yellow-400 shadow-[0_0_8px_rgba(250,204,21,0.75)] shrink-0"></div>
              <span className="text-[9px] text-zinc-300 font-bold uppercase tracking-wider">— Жёлтый («Целевые»): парсятся только подходящие под категории</span>
            </div>
          </div>

          <div className="pt-4 border-t border-zinc-700 mb-4 space-y-2.5 shrink-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="spam-keywords" className="text-[10px] font-bold text-zinc-300 uppercase tracking-[0.15em] flex items-center gap-2">
                <ShieldCheck size={14} className="text-zinc-400" />
                Антиспам / Стоп-слова
              </label>
              <div className="flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-wider">
                <span
                  className={cn(
                    "h-2 w-2 rounded-full shrink-0",
                    targetedChatsEnabled
                      ? "bg-yellow-400 shadow-[0_0_8px_rgba(250,204,21,0.8)]"
                      : "bg-green-400 shadow-[0_0_8px_rgba(74,222,128,0.75)]"
                  )}
                />
                <span className={targetedChatsEnabled ? "text-yellow-300" : "text-green-400"}>
                  {targetedChatsEnabled ? 'Активен (жёлтый режим)' : 'Не ограничивает (режим «Всё»)'}
                </span>
              </div>
            </div>
            <div className="relative">
              <ShieldCheck className="absolute left-4 top-3 text-zinc-500" size={12} />
              <textarea
                id="spam-keywords"
                value={settings['maks_spam_keywords'] || ''}
                disabled={!targetedChatsEnabled}
                aria-describedby="spam-filter-help"
                onChange={(e) => {
                  setSettings({ ...settings, maks_spam_keywords: e.target.value });
                  setHasUnsavedChanges(true);
                }}
                placeholder="стоимость размещения, купить рекламу в нашем канале"
                className={cn(inputClasses, "min-h-[76px] py-2.5 resize-y rounded-lg disabled:opacity-50 disabled:cursor-not-allowed")}
              />
            </div>
            <p className="text-[10px] text-zinc-400 leading-relaxed">
              <span id="spam-filter-help">{targetedChatsEnabled
                ? 'Введите фразы через запятую. Действует только для жёлтых чатов («Целевые») — совпадение отправляет объявление в «Лиды → Спам» даже при выключенном ИИ. На зелёные чаты («Всё») стоп-слова не влияют.'
                : (targetChats === undefined && settings['maks_active_target_chats'] === undefined
                  ? 'Загружаем режимы чатов…'
                  : 'Сейчас нет ни одного жёлтого чата в режиме «Целевые» — список сохранён и начнёт действовать, как только включите жёлтый режим хотя бы у одного чата.')}</span>
            </p>
          </div>

          <div className="pt-4 border-t border-zinc-700 shrink-0">
            {!autoParseEnabled && (
              <button 
                onClick={handleSync}
                disabled={syncing || sessions.length === 0 || !isInsideParsingWindow()}
                className={cn(
                  "neon-button w-full flex items-center justify-center gap-3 rounded-lg",
                  sessions.length === 0 ? "opacity-50 cursor-not-allowed hover:bg-accent" : "",
                  !isInsideParsingWindow() ? "opacity-50 cursor-not-allowed bg-zinc-800 border-zinc-700 text-zinc-500 hover:bg-zinc-800" : ""
                )}
              >
                <div className="flex items-center justify-center gap-3 w-full">
                  {syncing ? <Loader2 className="animate-spin" size={14} /> : <RefreshCw size={14} />}
                  <span className="leading-none text-xs sm:text-sm font-bold uppercase">{syncing ? 'ПАРСИНГ В ФОНЕ' : 'ЗАПУСТИТЬ ПАРСИНГ'}</span>
                </div>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ИИ-АНАЛИЗ (НА ВСЮ ШИРИНУ) */}
      <div className="mt-4">
        <section aria-labelledby="ai-card-title" className="flex flex-col rounded-xl border border-zinc-700 bg-zinc-900 p-4 sm:p-6">
          <div className="flex items-center gap-3 mb-5">
            <div className="w-8 h-8 border border-zinc-700 bg-zinc-950 rounded-none flex items-center justify-center text-white"><Sparkles size={14} /></div>
            <div>
              <h3 id="ai-card-title" className="font-bold text-[10px] uppercase tracking-[0.2em] text-zinc-400">ИИ-анализ</h3>
              <p className="text-[11px] text-zinc-500">Выбор нейросети, ключей доступа и модели для разбора объявлений</p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 lg:items-start">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <label htmlFor="ai-analysis" className="text-xs font-semibold text-white">Использовать ИИ для анализа</label>
                <button
                  id="ai-analysis"
                  type="button"
                  role="switch"
                  aria-checked={aiEnabled}
                  onClick={() => {
                    setSettings({ ...settings, [AI_ENABLED_KEY]: aiEnabled ? 'false' : 'true', [AI_PROVIDER_KEY]: aiProvider });
                    setHasUnsavedChanges(true);
                    setAiSelectionDirty(true);
                  }}
                  className={cn(
                    "w-10 h-5 rounded-full flex items-center transition-colors px-1 shrink-0",
                    aiEnabled ? "bg-accent" : "bg-zinc-700"
                  )}
                >
                  <div className={cn(
                    "w-3.5 h-3.5 rounded-full bg-black transition-transform",
                    aiEnabled ? "translate-x-5" : "translate-x-0"
                  )} />
                </button>
              </div>
              <fieldset disabled={!aiEnabled} className="grid grid-cols-2 gap-1 rounded-lg border border-zinc-700 bg-zinc-950 p-1 disabled:opacity-50">
                <legend className="sr-only">Провайдер ИИ</legend>
                {AI_PROVIDERS.map(({ id, label }) => (
                  <label key={id} className="relative">
                    <input
                      type="radio"
                      name="ai-provider"
                      value={id}
                      checked={aiProvider === id}
                      className="peer sr-only"
                      onChange={() => {
                        setSettings({ ...settings, [AI_PROVIDER_KEY]: id });
                        setHasUnsavedChanges(true);
                        setAiSelectionDirty(true);
                      }}
                    />
                    <span className={cn(
                      'block cursor-pointer rounded-md px-2 py-2 text-center text-xs font-semibold peer-focus-visible:ring-2 peer-focus-visible:ring-white peer-disabled:cursor-default',
                      aiProvider === id ? 'bg-accent text-black' : 'text-zinc-400',
                    )}>
                      {label}
                    </span>
                  </label>
                ))}
              </fieldset>
              <p className="text-xs text-zinc-400">
                {aiEnabled ? 'ИИ определяет рубрику и город. «Целевые» также учитывают оценку и спам.' : 'В обоих режимах действуют локальные правила.'}
              </p>
              {aiSelectionDirty && <p className="text-xs text-amber-300" role="status">Нажмите «Сохранить» в шапке страницы, чтобы применить выбор ИИ.</p>}
            </div>

            <div className="min-w-0">
              {aiEnabled && aiProvider === 'deepseek' && (
                <DeepSeekSettings
                  saved={settings['maks_ai_api_key'] === SECRET_MASK}
                  onKeySaved={() => setSettings(current => ({ ...current, maks_ai_api_key: SECRET_MASK }))}
                />
              )}

              {aiEnabled && aiProvider === 'position-api' && (
                <PositionApiSettings parserRunning={syncing} lastParserRun={lastParserRun} providerSaved={!aiSelectionDirty} />
              )}
            </div>
          </div>
        </section>
      </div>

      <style jsx global>{`
        .custom-scrollbar::-webkit-scrollbar { width: 3px; }
        .custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: rgba(0,0,0,0.2); }
      `}</style>

      {/* Серверная QR-авторизация MAX */}
      {authStep !== 'idle' && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-zinc-950/90 p-4 backdrop-blur-sm">
          <div className="max-h-[90vh] w-full max-w-sm space-y-4 overflow-y-auto rounded-2xl border border-zinc-700 bg-zinc-900 p-5 text-center shadow-2xl">
            {authStep === 'starting' && (
              <div className="space-y-4 py-8">
                <Loader2 className="mx-auto animate-spin text-accent" size={40} />
                <div><h2 className="text-base font-bold uppercase text-white">Запускаю защищённый вход MAX</h2><p className="mt-2 text-xs text-zinc-400">Сервер открывает web.max.ru и готовит QR-код. Обычно это занимает до 20 секунд.</p></div>
              </div>
            )}
            {authStep === 'qr' && authQR && (
              <>
                <div><h2 className="text-base font-bold uppercase text-white">Отсканируйте QR-код</h2><p className="mt-1.5 text-xs text-zinc-400">Откройте MAX на телефоне и подтвердите вход. QR обновится автоматически.</p></div>
                <div className="mx-auto w-fit rounded-xl border border-zinc-700 bg-white p-3">
                  <Image src={authQR} alt="QR-код авторизации MAX" width={240} height={240} unoptimized className="mx-auto h-56 w-56 object-contain [image-rendering:crisp-edges]" />
                </div>
                <div className="flex items-center justify-center gap-2 text-xs font-bold text-accent"><Loader2 className="animate-spin" size={14} /> Ожидаю подтверждение входа…</div>
              </>
            )}
            {authStep === 'success' && (
              <div className="space-y-4 py-6">
                <CheckCircle2 className="mx-auto text-green-400" size={48} />
                <div><h2 className="font-bold uppercase text-white">Аккаунт подключён</h2><p className="mt-2 text-sm text-zinc-300">Сессия сохранена, аккаунт активен и показан в списке ниже.</p></div>
              </div>
            )}
            {authStep === 'error' && (
              <div className="space-y-4 py-6">
                <AlertCircle className="mx-auto text-red-400" size={48} />
                <div><h2 className="font-bold uppercase text-white">Авторизация не выполнена</h2><p className="mt-2 break-words text-sm text-red-300">{authError}</p></div>
              </div>
            )}
            <button type="button" onClick={closeAuthDialog} className="w-full rounded-xl border border-zinc-700 bg-zinc-950 py-3 text-xs font-bold uppercase text-white transition-colors hover:bg-zinc-800">
              {authStep === 'error' ? 'Закрыть' : authStep === 'success' ? 'Готово' : 'Отменить авторизацию'}
            </button>
          </div>
        </div>
      )}
      {/* Unsaved Changes Modal */}
      {showUnsavedModal && (
        <div className="fixed inset-0 bg-zinc-950/80 z-50 flex items-center justify-center p-4 rounded-lg">
          <div className="bg-zinc-900 border-2 border-zinc-700 p-4 sm:p-6 rounded-xl max-w-sm w-full text-center space-y-6 shadow-2xl rounded-xl">
            <div className="w-16 h-16 border-2 border-zinc-700 bg-accent flex items-center justify-center mx-auto text-black mb-4">
              <AlertCircle size={32} />
            </div>
            <h2 className="text-lg font-bold text-white uppercase tracking-widest">Несохраненные изменения</h2>
            <p className="text-xs sm:text-sm font-bold text-zinc-400">Вы внесли изменения в настройки, но не сохранили их. Если вы уйдете сейчас, изменения будут потеряны.</p>
            <div className="space-y-3 pt-4">
              <button 
                onClick={async () => {
                  await handleSave();
                  window.location.href = showUnsavedModal;
                }} 
                className="bg-accent text-black font-bold uppercase tracking-widest border border-accent hover:bg-[#F2FF00] active:scale-95 transition-all rounded-lg w-full text-xs py-3"
              >
                Сохранить и выйти
              </button>
              <button 
                onClick={() => window.location.href = showUnsavedModal} 
                className="w-full py-3 bg-red-100 border border-red-500 text-red-600 font-bold uppercase tracking-widest text-xs hover:bg-red-200 transition-colors"
              >
                Выйти без сохранения
              </button>
              <button 
                onClick={() => setShowUnsavedModal(null)} 
                className="w-full py-3 bg-zinc-800 border border-zinc-700 text-zinc-400 font-bold uppercase tracking-widest text-xs hover:bg-zinc-700 hover:text-white transition-colors"
              >
                Отмена
              </button>
            </div>
          </div>
        </div>
      )}
      
      {/* Help Modal */}
      {showHelp && (
        <div className="fixed inset-0 bg-zinc-950/80 z-50 flex items-center justify-center p-4 rounded-lg">
          <div className="bg-zinc-900 border-2 border-zinc-700 p-4 sm:p-6 rounded-xl max-w-lg w-full shadow-2xl rounded-xl">
            <h2 className="text-xs sm:text-sm font-bold text-white uppercase tracking-widest mb-6 flex items-center gap-2">
              <HelpCircle className="text-white" /> Инструкция
            </h2>
            <div className="space-y-4 text-xs text-zinc-400 leading-relaxed font-bold">
              <p>Настройки платформы Макс позволяют управлять парсингом лидов:</p>
              <ul className="list-disc pl-4 space-y-3 mt-4">
                <li><strong className="text-white">Аккаунты:</strong> добавьте прокси и авторизуйте аккаунт мессенджера <span className="text-accent bg-zinc-950 px-1 border border-zinc-700">Max</span> по QR-коду.</li>
                <li><strong className="text-white">Очередь чатов:</strong> добавьте ссылки на чаты (вида web.max.ru/...).</li>
                <li><strong className="text-white">Режим парсинга:</strong> кнопка <Activity className="inline-block" size={10}/> напротив чата позволяет выбрать:
                  <div className="mt-2 pl-2 space-y-1">
                    <div className="text-green-500 font-bold py-1">«Зеленый статус» — собираются абсолютно все сообщения.</div>
                    <div className="text-yellow-500 font-bold py-1">«Желтый статус» — только целевые (подходящие под категории).</div>
                  </div>
                </li>
                <li><strong className="text-white">Антиспам / Стоп-слова:</strong> отсеивает нежелательные объявления в спам только для чатов в <span className="text-yellow-400">жёлтом режиме</span>.</li>
                <li><strong className="text-white">Дополнительные блоки:</strong> подключение ИИ-анализа и правила монетизации с бонусами вынесены отдельными карточками ниже.</li>
              </ul>
            </div>
            <button onClick={() => setShowHelp(false)} className="mt-8 w-full py-3 bg-zinc-950 hover:bg-zinc-700 text-white font-bold uppercase tracking-widest text-xs transition-colors border border-zinc-700">
              Понятно, закрыть
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
