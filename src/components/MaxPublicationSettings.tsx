'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  maxPublicationOf, readAdminCategories, sameMaxPublication, saveMaxPublication,
  type AdminCategoryWithPublication, type MaxPublication,
} from '@/lib/admin-category-publication';

type Channel = { chatId: string; title: string | null; kind: string; active: boolean };
type Action = 'webhook' | 'discover' | 'refresh' | 'check' | 'save';
type Feedback = { ok: boolean; message: string };
type NetworkIssue = 'certificate' | 'tls' | 'dns' | 'timeout' | 'network';
type ConnectionResult = { kind: 'response'; status: number; usedToken: boolean }
  | { kind: 'bot'; username: string; matches: boolean }
  | { kind: 'configuration' }
  | { kind: 'invalid' }
  | { kind: NetworkIssue };
const channelUrl = '/api/admin/bot/chats';
const selectClass = 'mt-auto min-h-11 w-full min-w-0 rounded-lg border border-zinc-600 bg-zinc-950 px-3 py-2 text-white disabled:opacity-40';
const buttonClass = 'min-h-11 w-full rounded-lg border border-zinc-500 px-3 py-2 text-sm font-bold disabled:opacity-40';
const hintClass = 'mt-1 text-xs text-zinc-400';
const networkIssues: Record<NetworkIssue, string> = {
  certificate: 'Node.js не доверяет цепочке сертификатов MAX. В Coolify пересоберите приложение из актуального Dockerfile. Для собственной сборки проверьте, что NODE_EXTRA_CA_CERTS указывает на доступный PEM-файл с доверенными сертификатами MAX.',
  tls: 'Контейнер не смог установить защищённое соединение с MAX. Проверьте сертификаты и TLS на сервере.',
  dns: 'Контейнер не смог разрешить имя platform-api2.max.ru. Проверьте DNS контейнера.',
  timeout: 'MAX не ответил вовремя. Проверьте исходящее HTTPS-соединение контейнера с platform-api2.max.ru на порту 443.',
  network: 'Сервер «По Делам» не смог подключиться к platform-api2.max.ru. Проверьте исходящее HTTPS-соединение на порту 443 из контейнера «По Делам».',
};

function PublicationFeedback({ feedback }: { feedback: Feedback | null }) {
  return feedback && <p role={feedback.ok ? 'status' : 'alert'} className={`text-sm ${feedback.ok ? 'text-green-300' : 'text-red-300'}`}>{feedback.message}</p>;
}

async function readChannels(signal: AbortSignal): Promise<Channel[]> {
  const response = await fetch(channelUrl, { cache: 'no-store', signal });
  const data = await response.json().catch(() => null);
  if (!response.ok || !Array.isArray(data)) throw new Error(data?.error || 'Не удалось загрузить MAX-каналы');
  return data.filter(channel => channel.active);
}

export function MaxPublicationSettings({ integrationBusy, maxConfigured, credentialsRevision, onBusyChange }: {
  integrationBusy: boolean;
  maxConfigured: boolean;
  credentialsRevision: number;
  onBusyChange: (busy: boolean) => void;
}) {
  const [categories, setCategories] = useState<AdminCategoryWithPublication[]>([]);
  const [categoriesLoading, setCategoriesLoading] = useState(true);
  const [categoryError, setCategoryError] = useState('');
  const [channels, setChannels] = useState<Channel[] | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [scope, setScope] = useState<'all' | 'selected'>('selected');
  const [drafts, setDrafts] = useState<Record<string, MaxPublication>>({});
  const [busy, setBusy] = useState<Action | null>(null);
  const [webhookFeedback, setWebhookFeedback] = useState<Feedback | null>(null);
  const [channelFeedback, setChannelFeedback] = useState<Feedback | null>(null);
  const [diagnosticFeedback, setDiagnosticFeedback] = useState<Feedback | null>(null);
  const [saveFeedback, setSaveFeedback] = useState<Feedback | null>(null);
  const [saveProgress, setSaveProgress] = useState('');
  const activeRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    activeRequest.current = controller;
    const { signal } = controller;
    const requestedCategory = new URLSearchParams(window.location.search).get('category');
    void readAdminCategories(signal).then(items => {
      if (signal.aborted) return;
      const available = items.filter(item => item.slug !== 'global_pro');
      setCategories(available);
      if (requestedCategory && available.some(item => item.id === requestedCategory)) setSelectedIds([requestedCategory]);
    }).catch(error => {
      if (!signal.aborted) setCategoryError(error.message);
    }).finally(() => {
      if (!signal.aborted) setCategoriesLoading(false);
    });
    void readChannels(signal).then(items => {
      if (!signal.aborted) setChannels(items);
    }).catch(error => {
      if (!signal.aborted) setChannelFeedback({ ok: false, message: error.message });
    });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    setWebhookFeedback(null);
    setDiagnosticFeedback(null);
  }, [credentialsRevision]);

  const selected = categories.filter(category => scope === 'all' || selectedIds.includes(category.id)).map(category => ({
    category, draft: drafts[category.id] ?? maxPublicationOf(category),
  }));
  const changed = selected.filter(({ category, draft }) => !sameMaxPublication(draft, maxPublicationOf(category)));
  const missingChannel = changed.some(({ draft }) => draft.showcaseEnabled && !draft.showcaseChatId);
  const anyEnabled = selected.some(({ draft }) => draft.showcaseEnabled);
  const allEnabled = Boolean(selected.length) && selected.every(({ draft }) => draft.showcaseEnabled);
  const firstDraft = selected[0]?.draft;
  const channelValue = selected.every(({ draft }) => draft.showcaseChatId === firstDraft?.showcaseChatId)
    ? firstDraft?.showcaseChatId ?? '' : 'mixed';
  const kindValue = selected.every(({ draft }) => draft.showcaseKind === firstDraft?.showcaseKind)
    ? firstDraft?.showcaseKind ?? 'PUBLIC' : 'mixed';
  const disabled = integrationBusy || busy !== null;

  function changeDraft(patch: Partial<MaxPublication>) {
    setSaveFeedback(null);
    setDrafts(previous => {
      const next = { ...previous };
      for (const { category } of selected) {
        const saved = maxPublicationOf(category);
        const draft = { ...(previous[category.id] ?? saved), ...patch };
        if (sameMaxPublication(draft, saved)) delete next[category.id];
        else next[category.id] = draft;
      }
      return next;
    });
  }

  async function run(action: Action, setFeedback: (feedback: Feedback | null) => void, work: (signal: AbortSignal) => Promise<void>) {
    const signal = activeRequest.current?.signal;
    if (!signal || signal.aborted || disabled) return;
    setBusy(action);
    onBusyChange(true);
    setFeedback(null);
    try {
      await work(signal);
    } catch (error) {
      if (!signal.aborted) setFeedback({ ok: false, message: error instanceof Error ? error.message : 'Операцию выполнить не удалось' });
    } finally {
      if (!signal.aborted) {
        setBusy(null);
        onBusyChange(false);
      }
    }
  }

  function connectWebhook(discover: boolean) {
    const setFeedback = discover ? setChannelFeedback : setWebhookFeedback;
    void run(discover ? 'discover' : 'webhook', setFeedback, async signal => {
      const knownChatIds = new Set(discover ? (await readChannels(signal)).map(channel => channel.chatId) : []);
      const response = await fetch(channelUrl, { method: 'POST', signal });
      const data = await response.json().catch(() => null);
      if (signal.aborted) return;
      if (!response.ok || data?.ok !== true) {
        if (data?.error === 'MAX API временно недоступен') {
          const message = 'Сервер «По Делам» не получил ответ от MAX API. Нажмите «Проверить связь с MAX», чтобы уточнить причину.';
          setWebhookFeedback({ ok: false, message });
          if (discover) setChannelFeedback({ ok: false, message: 'Обнаружение не запущено: webhook MAX не подключился.' });
          return;
        }
        throw new Error(data?.error || 'Не удалось подключить webhook MAX');
      }
      setWebhookFeedback({ ok: true, message: 'Webhook MAX подключён.' });
      setDiagnosticFeedback(null);
      if (!discover) return;

      setFeedback({ ok: true, message: 'Опубликуйте любой новый пост в канале MAX. Ожидание до 60 секунд.' });
      for (let attempt = 0; attempt < 30; attempt += 1) {
        await new Promise(resolve => window.setTimeout(resolve, 2_000));
        if (signal.aborted) return;
        const items = await readChannels(signal);
        if (signal.aborted) return;
        setChannels(items);
        const detectedChat = items.find(channel => !knownChatIds.has(channel.chatId));
        if (detectedChat) {
          if (selected.length === 1) changeDraft({ showcaseEnabled: true, showcaseChatId: detectedChat.chatId });
          setFeedback({ ok: true, message: selected.length === 1
            ? 'Канал обнаружен и выбран. Сохраните настройки публикации.'
            : 'Канал обнаружен. Укажите его в настройках выбранных категорий.' });
          return;
        }
      }
      setFeedback({ ok: false, message: 'Новый канал пока не обнаружен. Проверьте права бота и повторите обнаружение.' });
    });
  }

  function checkConnection() {
    void run('check', setDiagnosticFeedback, async signal => {
      const response = await fetch('/api/admin/integrations/max-connection', { cache: 'no-store', signal });
      if (!response.ok) throw new Error('Не удалось проверить связь с MAX. Повторите проверку.');
      const result = await response.json() as ConnectionResult;
      if (signal.aborted) return;
      if (result.kind === 'response') {
        const message = !result.usedToken && result.status === 401
          ? 'HTTPS-соединение с MAX установлено. Сохраните токен бота и повторите проверку.'
          : result.usedToken && (result.status === 401 || result.status === 403)
            ? 'MAX отклонил токен бота или ограничил к нему доступ. Скопируйте токен из настроек нужного бота в MAX для партнёров.'
            : `MAX API ответил с кодом HTTP ${result.status}. Повторите проверку позже.`;
        setDiagnosticFeedback({ ok: !result.usedToken && result.status === 401, message });
      } else if (result.kind === 'bot') {
        const name = result.username ? '@' + result.username : '';
        setDiagnosticFeedback({ ok: result.matches, message: result.matches
          ? `MAX подтвердил бота ${name}. Теперь можно подключить webhook. Для входа откройте Mini App этого бота.`
          : name ? `Токен принадлежит боту ${name}. В настройках входа укажите этот никнейм или сохраните токен нужного бота.`
            : 'MAX принял токен, но не вернул никнейм. Проверьте публичное имя бота в MAX для партнёров.' });
      } else if (result.kind === 'configuration' || result.kind === 'invalid') {
        setDiagnosticFeedback({ ok: false, message: result.kind === 'configuration'
          ? 'Серверу не удалось прочитать сохранённые настройки MAX.'
          : 'MAX API вернул ответ без данных бота. Повторите проверку.' });
      } else {
        setDiagnosticFeedback({ ok: false, message: networkIssues[result.kind] });
      }
    });
  }

  function save() {
    if (!changed.length || missingChannel) return;
    void run('save', setSaveFeedback, async signal => {
      const conflicts: string[] = [];
      const failures: string[] = [];
      let saved = 0;
      for (const [index, { category, draft }] of changed.entries()) {
        if (signal.aborted) return;
        setSaveProgress(`Сохранение ${index + 1} из ${changed.length} · ${category.name}`);
        try {
          const { updated, conflict } = await saveMaxPublication(category, draft);
          if (signal.aborted) return;
          setCategories(previous => previous.map(item => item.id === updated.id ? updated : item));
          setDrafts(previous => {
            const next = { ...previous };
            delete next[updated.id];
            return next;
          });
          if (conflict) conflicts.push(category.name);
          else saved += 1;
        } catch (error) {
          failures.push(`${category.name} (${error instanceof Error ? error.message : 'ошибка сохранения'})`);
        }
      }
      if (signal.aborted) return;
      setSaveProgress('');
      setSaveFeedback({
        ok: !conflicts.length && !failures.length,
        message: [
          saved ? `Сохранено категорий: ${saved} из ${changed.length}.` : '',
          conflicts.length ? `Загружены актуальные настройки категорий, изменённых параллельно: ${conflicts.join(', ')}.` : '',
          failures.length ? `Не удалось сохранить: ${failures.join(', ')}. Можно повторить сохранение.` : '',
        ].filter(Boolean).join(' '),
      });
    });
  }

  return <div id="max-publication" className="mt-5 scroll-mt-24 space-y-3 border-t border-zinc-700 pt-4">
    <h3 className="text-base font-black">Публикация в MAX</h3>
    <div className="space-y-2">
      <p id="max-check-hint" className={hintClass}>Начните с проверки связи. Она покажет, отвечает ли MAX API и относится ли сохранённый токен к указанному боту.</p>
      <button type="button" aria-describedby="max-check-hint" className={`${buttonClass} sm:w-auto`} disabled={disabled} onClick={checkConnection}>
        {busy === 'check' ? 'Проверяем связь…' : 'Проверить связь с MAX'}
      </button>
      <PublicationFeedback feedback={diagnosticFeedback} />
    </div>
    <div className="grid gap-3 md:grid-cols-3">
      <div>
        <button type="button" aria-describedby="max-webhook-hint" className={buttonClass} disabled={disabled || !maxConfigured} onClick={() => connectWebhook(false)}>
          {busy === 'webhook' ? 'Подключаем…' : 'Подключить webhook MAX'}
        </button>
        <p id="max-webhook-hint" className={hintClass}>Подключите или обновите получение событий MAX после сохранения токена и секрета. Адрес webhook приложение формирует автоматически.</p>
      </div>
      <div>
        <button type="button" aria-describedby="max-discovery-hint" className={buttonClass} disabled={disabled || !maxConfigured} onClick={() => connectWebhook(true)}>
          {busy === 'discover' ? 'Идёт обнаружение…' : 'Начать обнаружение'}
        </button>
        <p id="max-discovery-hint" className={hintClass}>Назначьте бота администратором канала с правом читать и публиковать сообщения. Кнопка подключит webhook и начнёт поиск. Когда появится подсказка, опубликуйте новый пост в канале.</p>
      </div>
      <div>
        <button type="button" aria-describedby="max-refresh-hint" className={buttonClass} disabled={disabled} onClick={() => void run('refresh', setChannelFeedback, async signal => {
          const items = await readChannels(signal);
          if (signal.aborted) return;
          setChannels(items);
          setChannelFeedback(null);
        })}>
          {busy === 'refresh' ? 'Обновляем…' : 'Обновить список каналов'}
        </button>
        <p id="max-refresh-hint" className={hintClass}>Загружает список каналов, которые бот уже обнаружил.</p>
      </div>
    </div>
    <PublicationFeedback feedback={webhookFeedback} />
    <PublicationFeedback feedback={channelFeedback} />
    {channels && <p role="status" className="text-sm text-zinc-400">
      {channels.length ? `Подключённых MAX-каналов: ${channels.length}` : 'Подключённых MAX-каналов пока нет.'}
    </p>}
    {categoryError && <p role="alert" className="text-sm text-red-300">{categoryError}</p>}
    <fieldset aria-describedby="max-category-hint" disabled={disabled || categoriesLoading || !categories.length} className="min-w-0">
      <legend className="sr-only">Рубрики для MAX</legend>
      <p id="max-category-hint" className={hintClass}>Рубрики настраиваются в разделе <Link href="/admin/categories" className="underline">«Категории»</Link>. Выбор рубрик, канала и типа витрины для MAX сохраняется отдельно от Telegram.</p>
      {categories.length ? <>
        <label className="mt-3 block space-y-1 text-sm font-bold">
          <span>Что публиковать</span>
          <select value={scope} aria-describedby="max-scope-hint" className={selectClass}
            onChange={event => { setScope(event.target.value === 'all' ? 'all' : 'selected'); setSaveFeedback(null); }}>
            <option value="all">Все рубрики</option>
            <option value="selected">Только выбранные рубрики</option>
          </select>
        </label>
        <p id="max-scope-hint" className={hintClass}>{scope === 'all'
          ? `Настройка применится ко всем текущим рубрикам (${categories.length}). Для новых рубрик задайте публикацию после их добавления.`
          : 'Отметьте рубрики, для которых хотите изменить настройки. Уже сохранённые настройки остальных рубрик действуют.'}</p>
        {scope === 'selected' && <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {categories.map(item => <label key={item.id} className="flex items-baseline gap-2 text-sm">
            <input type="checkbox" checked={selectedIds.includes(item.id)}
              onChange={event => {
                const checked = event.target.checked;
                setSelectedIds(previous => checked ? [...previous, item.id] : previous.filter(id => id !== item.id));
                setSaveFeedback(null);
              }} />
            <span>{item.name}{(drafts[item.id] || item.showcaseEnabled) && <span className="text-xs text-zinc-400">
              {drafts[item.id] ? ' · есть изменения' : ' · публикация включена'}
            </span>}</span>
          </label>)}
        </div>}
      </> : !categoryError && <p className="mt-2 text-sm text-zinc-400">{categoriesLoading ? 'Загрузка категорий…' : 'Нет доступных категорий'}</p>}
    </fieldset>
    <fieldset disabled={disabled || !selected.length} hidden={!selected.length} className="min-w-0 space-y-3">
      <legend className="sr-only">Настройки выбранных категорий</legend>
      <label className="flex items-center gap-2 text-sm font-bold">
        <input type="checkbox" aria-describedby="max-enabled-hint" checked={allEnabled}
          ref={input => { if (input) input.indeterminate = anyEnabled && !allEnabled; }}
          onChange={event => changeDraft({ showcaseEnabled: event.target.checked })} />
        Публиковать в MAX
      </label>
      <p id="max-enabled-hint" className="text-xs text-zinc-400">Включает отправку анонсов контактных лидов выбранных категорий в MAX.</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col">
          <label htmlFor="max-publication-channel" className="text-sm font-bold">Канал для публикации лидов</label>
          <p id="max-channel-hint" className={`${hintClass} mb-2`}>Выберите канал, куда бот будет отправлять анонсы.</p>
          <select id="max-publication-channel" aria-describedby="max-channel-hint" className={selectClass} value={channelValue} disabled={!anyEnabled}
            onChange={event => changeDraft({ showcaseChatId: event.target.value || null })}>
            <option value="">Выберите подключённый MAX-канал</option>
            {channelValue === 'mixed' && <option value="mixed" disabled>У категорий разные каналы</option>}
            {channels?.map(channel => <option key={channel.chatId} value={channel.chatId}>{channel.title || `Чат ${channel.chatId}`}</option>)}
            {channelValue && channelValue !== 'mixed' && !channels?.some(channel => channel.chatId === channelValue) &&
              <option value={channelValue}>Текущий ID канала: {channelValue}</option>}
          </select>
        </div>
        <div className="flex min-w-0 flex-col">
          <label htmlFor="max-publication-kind" className="text-sm font-bold">Тип витрины</label>
          <p id="max-kind-hint" className={`${hintClass} mb-2`}>Укажите тип канала как в MAX. Права участников задаются в самом MAX.</p>
          <select id="max-publication-kind" aria-describedby="max-kind-hint" className={selectClass} value={kindValue} disabled={!anyEnabled}
            onChange={event => changeDraft({ showcaseKind: event.target.value === 'PRIVATE' ? 'PRIVATE' : 'PUBLIC' })}>
            {kindValue === 'mixed' && <option value="mixed" disabled>У категорий разные типы витрины</option>}
            <option value="PUBLIC">Публичная</option>
            <option value="PRIVATE">Приватная</option>
          </select>
        </div>
      </div>
      {missingChannel && <p className="text-xs text-zinc-400">Выберите канал для категорий, у которых включена публикация.</p>}
      <button type="button" onClick={save} disabled={!changed.length || missingChannel}
        className="rounded-lg bg-accent px-5 py-3 text-sm font-bold text-black disabled:cursor-not-allowed disabled:opacity-40">
        {busy === 'save' ? 'Сохраняем…' : !changed.length && saveFeedback?.ok ? 'Сохранено' : 'Сохранить публикацию'}
      </button>
      {saveProgress && <p role="status" className="text-sm text-zinc-400">{saveProgress}</p>}
      <PublicationFeedback feedback={saveFeedback} />
    </fieldset>
  </div>;
}
