'use client';

import { useEffect, useRef, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import type { PositionApiBalance, PositionApiKeyStatus } from '@/lib/position-api';
import { AiApiKeyField } from './AiApiKeyField';

const endpoint = '/api/admin/settings/position-api';
const keyCheckIntervalMs = 15_000;
const inputClass = 'min-w-0 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white placeholder:text-zinc-500';
const buttonClass = 'min-h-9 rounded-lg border border-zinc-700 px-3 py-2 text-xs font-bold text-white hover:bg-zinc-800 disabled:opacity-50';

interface SettingsResponse {
  configured: boolean;
  model: string | null;
  models: string[];
  keyUnreadable?: boolean;
  keyStatus?: PositionApiKeyStatus;
  modelTestedAt?: string | null;
  error?: string;
  balance?: PositionApiBalance | null;
  balanceError?: string;
}

type Action = 'connect' | 'connect-with-model' | 'save-model' | 'test-model' | 'refresh-balance';
type BalanceResponse = Pick<SettingsResponse, 'balance' | 'balanceError'>;
const formatTokens = new Intl.NumberFormat('ru-RU');
const formatVerification = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Moscow',
});

const keyStatusLabels: Record<PositionApiKeyStatus, { label: string; color: string }> = {
  active: { label: 'Ключ активен', color: 'text-green-400' },
  inactive: { label: 'Ключ неактивен', color: 'text-red-400' },
  restricted: { label: 'Доступ к каталогу ограничен', color: 'text-amber-300' },
  'no-funds': { label: 'Недостаточно средств', color: 'text-red-400' },
  unavailable: { label: 'Проверка ключа недоступна', color: 'text-amber-300' },
};

function mergeBalance(current: SettingsResponse | null, { balance, balanceError }: BalanceResponse) {
  return current ? { ...current, balance: balanceError ? current.balance : balance, balanceError } : current;
}

async function readResponse<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    throw new Error(data?.error || 'Не удалось выполнить запрос.');
  }
  return data as T;
}

export function PositionApiSettings({ parserRunning, lastParserRun, providerSaved }: {
  parserRunning: boolean;
  lastParserRun: number;
  providerSaved: boolean;
}) {
  const [settings, setSettings] = useState<SettingsResponse | null>(null);
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState('');
  const [loading, setLoading] = useState(true);
  const [action, setAction] = useState<Action | null>(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [manualModelAllowed, setManualModelAllowed] = useState(false);
  const balanceRefreshPending = useRef(false);
  const observedParserRun = useRef(lastParserRun);
  const configured = settings?.configured;
  const keyUnreadable = settings?.keyUnreadable;
  const hasNewKey = Boolean(apiKey.trim());

  useEffect(() => {
    const controller = new AbortController();
    fetch(endpoint, { cache: 'no-store', signal: controller.signal })
      .then(readResponse<SettingsResponse>)
      .then((data) => {
        setSettings(data);
        setModel(data.model ?? '');
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) {
          setError(failure instanceof Error ? failure.message : 'Не удалось загрузить настройки.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!configured || keyUnreadable || loading || action) return;

    const controller = new AbortController();
    let checking = false;
    async function checkKeyStatus() {
      if (checking || document.hidden) return;
      checking = true;
      let keyStatus: PositionApiKeyStatus = 'unavailable';
      try {
        const response = await fetch(`${endpoint}?status=1`, {
          cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]),
        });
        keyStatus = (await readResponse<{ keyStatus: PositionApiKeyStatus }>(response)).keyStatus ?? 'unavailable';
      } catch {
        // При сетевом сбое состояние ключа неизвестно до следующей проверки.
      } finally {
        checking = false;
      }
      if (!controller.signal.aborted) {
        setSettings(current => current ? { ...current, keyStatus } : current);
      }
    }

    const interval = window.setInterval(checkKeyStatus, keyCheckIntervalMs);
    document.addEventListener('visibilitychange', checkKeyStatus);
    return () => {
      controller.abort();
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', checkKeyStatus);
    };
  }, [action, configured, keyUnreadable, loading]);

  useEffect(() => {
    if (lastParserRun > observedParserRun.current) balanceRefreshPending.current = true;
    observedParserRun.current = lastParserRun;
    if (parserRunning) {
      balanceRefreshPending.current = true;
      return;
    }
    if (!balanceRefreshPending.current || loading || action || !configured) return;

    const controller = new AbortController();
    fetch(`${endpoint}?balance=1`, {
      cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
    })
      .then(readResponse<BalanceResponse>)
      .then((data) => {
        if (controller.signal.aborted) return;
        setSettings(current => mergeBalance(current, data));
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setSettings(current => mergeBalance(current, { balanceError: 'Не удалось обновить остаток после прохода.' }));
      })
      .finally(() => {
        if (!controller.signal.aborted) balanceRefreshPending.current = false;
      });

    return () => controller.abort();
  }, [action, configured, lastParserRun, loading, parserRunning]);

  async function submit(nextAction: Action) {
    setAction(nextAction);
    setError('');
    setStatus('');

    try {
      const testsModel = nextAction === 'test-model' || nextAction === 'connect-with-model';
      const replacesKey = nextAction === 'connect' || nextAction === 'connect-with-model';
      const response = nextAction === 'refresh-balance'
        ? await fetch(`${endpoint}?balance=1`, { cache: 'no-store', signal: AbortSignal.timeout(15_000) })
        : await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(testsModel ? 90_000 : 15_000),
            body: JSON.stringify({ action: nextAction, model: model.trim(), ...(replacesKey ? { apiKey } : {}) }),
          });

      if (nextAction === 'test-model') {
        const { totalTokens, modelTestedAt } = await readResponse<{ totalTokens?: number | null; modelTestedAt: string }>(response);
        setSettings(current => current ? { ...current, modelTestedAt, keyStatus: 'active' } : current);
        balanceRefreshPending.current = true;
        setStatus(typeof totalTokens === 'number'
          ? `Модель ответила. Токенов в отчёте модели — ${formatTokens.format(totalTokens)}.`
          : 'Модель ответила. Число токенов провайдер не передал.');
        return;
      }

      if (nextAction === 'refresh-balance') {
        const data = await readResponse<BalanceResponse>(response);
        setSettings(current => mergeBalance(current, data));
        return;
      }

      if (nextAction === 'connect' && !response.ok) {
        const data = await response.json().catch(() => null);
        setManualModelAllowed(data?.canTestModel === true);
        throw new Error(data?.error || 'Не удалось проверить ключ.');
      }

      const data = await readResponse<SettingsResponse & { totalTokens?: number | null }>(response);
      setSettings(current => nextAction === 'save-model'
        ? { ...current, error: undefined, ...data, keyStatus: 'active' }
        : { ...data, keyStatus: 'active' });
      setModel(data.model ?? '');
      if (replacesKey) {
        setApiKey('');
        setManualModelAllowed(false);
        if (nextAction === 'connect-with-model') {
          balanceRefreshPending.current = true;
          setStatus(typeof data.totalTokens === 'number'
            ? `Модель ответила, новый ключ сохранён. Токенов в отчёте модели — ${formatTokens.format(data.totalTokens)}.`
            : 'Модель ответила, новый ключ сохранён.');
        } else {
          setStatus(data.models.length
            ? 'Ключ проверен и сохранён.'
            : 'Ключ сохранён. PositionAPI пока не предоставил доступных моделей.');
        }
      } else {
        setStatus('Модель сохранена.');
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Не удалось выполнить запрос.');
    } finally {
      setAction(null);
    }
  }

  const disabled = loading || action !== null;
  const hasModels = Boolean(settings?.models.length);
  const balance = settings?.balance;
  const manualModel = hasNewKey && manualModelAllowed && !hasModels && !settings?.model;
  const testsNewKey = hasNewKey && Boolean(model.trim());
  const modelTestedAt = Date.parse(settings?.modelTestedAt ?? '');
  const keyStatus = settings?.keyStatus;
  const badge = keyStatus ? keyStatusLabels[keyStatus] : null;

  return (
    <section className="space-y-3 border-t border-zinc-700 pt-4" aria-labelledby="position-api-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="position-api-title" className="text-[10px] font-bold uppercase tracking-widest text-white">
          PositionAPI
        </h2>
        {configured && (
          <span role="status" className={`flex items-center gap-1.5 text-xs ${hasNewKey ? 'text-zinc-300' : keyUnreadable ? 'text-amber-300' : badge?.color ?? 'text-zinc-300'}`}>
            {!hasNewKey && !keyUnreadable && keyStatus === 'active' && <CheckCircle2 size={14} aria-hidden="true" />}
            {hasNewKey ? 'Новый ключ ещё не сохранён' : keyUnreadable ? 'Подключите ключ повторно' : badge?.label ?? 'Проверяем ключ…'}
          </span>
        )}
      </div>

      <AiApiKeyField
        id="position-api-key"
        label="API-ключ PositionAPI"
        endpoint={endpoint}
        value={apiKey}
        saved={Boolean(configured)}
        savedKeyUnreadable={settings?.keyUnreadable}
        disabled={disabled}
        checking={action === 'connect' || action === 'connect-with-model'}
        canVerify={hasNewKey}
        onChange={value => {
          setApiKey(value);
          if (!value.trim() && manualModel) {
            setManualModelAllowed(false);
            setModel(settings?.model ?? '');
          }
          setError('');
          setStatus('');
        }}
        onVerify={() => void submit(testsNewKey ? 'connect-with-model' : 'connect')}
      />

      {settings?.configured && !hasNewKey && <p className="text-xs text-zinc-400">Чтобы заменить ключ, вставьте новый в это поле.</p>}
      {testsNewKey && <p className="text-xs text-zinc-400">Для проверки отправится короткий запрос к модели. PositionAPI может списать токены.</p>}
      {status && <p className="text-xs text-green-400" role="status">{status}</p>}
      {error && <p className="text-xs text-red-400" role="alert">{error}</p>}
      {manualModel && (
        <>
          <label htmlFor="position-api-manual-model" className="block text-xs text-zinc-300">Модель для проверки</label>
          <input
            id="position-api-manual-model"
            className={inputClass}
            value={model}
            onChange={(event) => setModel(event.target.value)}
            placeholder="Например, deepseek-v4-pro"
            spellCheck={false}
            maxLength={200}
            disabled={disabled}
          />
        </>
      )}
      {settings && !settings.configured && <p className="text-xs text-amber-300">Сохраните ключ, чтобы подключить PositionAPI к парсингу.</p>}
      {settings?.configured && !settings.model && !settings.error && (
        <p className="text-xs text-amber-300">Ключ подключён. Выберите модель и нажмите «Сохранить модель», чтобы ИИ использовался при парсинге.</p>
      )}
      {settings?.configured && (
        <>
          {!manualModel && (
            <>
              <label htmlFor="position-api-model" className="block text-xs text-zinc-300">Модель</label>
              <select
                id="position-api-model"
                className={inputClass}
                disabled={disabled || !hasModels}
                value={model}
                onChange={(event) => setModel(event.target.value)}
              >
                <option value="">{hasModels ? 'Выберите модель' : 'Список моделей недоступен'}</option>
                {settings.model && !settings.models.includes(settings.model) && <option value={settings.model}>{settings.model}</option>}
                {settings.models.map((id) => <option key={id} value={id}>{id}</option>)}
              </select>
            </>
          )}
          {settings.model && (
            <div className="space-y-1 text-xs text-zinc-300">
              <p className="break-all">{providerSaved ? 'Модель для парсинга — ' : 'Сохранённая модель — '}{settings.model}</p>
              {Number.isFinite(modelTestedAt)
                ? <p className="text-green-400">Последний успешный тест — {formatVerification.format(modelTestedAt)} МСК</p>
                : <p className="text-zinc-400">Нажмите «Тест модели», чтобы проверить ответ с сохранённым ключом.</p>}
            </div>
          )}
          {!hasNewKey && Boolean(model) && model !== settings.model && settings.model && (
            <p className="text-xs text-amber-300">Нажмите «Сохранить модель», чтобы применить выбранную модель.</p>
          )}
          {!hasNewKey && <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={buttonClass}
              disabled={disabled || !settings.models.includes(model) || model === settings.model}
              onClick={() => void submit('save-model')}
            >
              {action === 'save-model' ? 'Сохраняем…' : 'Сохранить модель'}
            </button>
            <button
              type="button"
              className={buttonClass}
              disabled={disabled || !model || model !== settings.model}
              onClick={() => void submit('test-model')}
            >
              {action === 'test-model' ? 'Ждём ответ…' : 'Тест модели'}
            </button>
          </div>}
          <div className="space-y-2 rounded-lg border border-zinc-700 px-3 py-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <span className="font-semibold text-zinc-200">{balance && settings.balanceError ? 'Последний полученный остаток' : 'Остаток токенов'}{hasNewKey ? ' сохранённого ключа' : ''}</span>
              <button type="button" className="text-accent underline disabled:opacity-50" disabled={disabled} onClick={() => void submit('refresh-balance')}>
                {action === 'refresh-balance' ? 'Обновляем…' : 'Обновить'}
              </button>
            </div>
            {balance && (
              <>
                <p className="font-semibold tabular-nums text-white">{formatTokens.format(balance.remaining)} из {formatTokens.format(balance.quota)}</p>
                {balance.quota > 0 && (
                  <div role="progressbar" aria-label="Остаток токенов PositionAPI" aria-valuenow={Math.min(balance.remaining, balance.quota)} aria-valuemax={balance.quota} className="h-1.5 overflow-hidden rounded-full bg-zinc-800">
                    <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, balance.remaining / balance.quota * 100)}%` }} />
                  </div>
                )}
                <p className="tabular-nums text-zinc-400">Потрачено {formatTokens.format(balance.used)}</p>
              </>
            )}
            {settings.balanceError && <p className="text-zinc-400">{settings.balanceError}</p>}
            {!balance && !settings.balanceError && <p className="text-zinc-400">Для этого ключа нет данных о пакете токенов.</p>}
            <a className="text-accent underline" href="https://positionapi.top/check" target="_blank" rel="noreferrer">Проверить на PositionAPI</a>
          </div>
        </>
      )}
      {loading && <p className="text-xs text-zinc-300" role="status">Загружаем настройки PositionAPI…</p>}
      {settings?.error && <p className="text-xs text-zinc-400">{settings.error}</p>}
    </section>
  );
}
