'use client';

import Link from 'next/link';
import { MessengerPublicationRouting } from '@/components/MessengerPublicationRouting';
import { MaxPublicationSettings } from '@/components/MaxPublicationSettings';
import { useEffect, useState } from 'react';

type Field = { value: string; configured: boolean };
type Snapshot = Record<string, Field>;
type Feedback = { ok: boolean; message: string };
type DeliveryStatus = {
  enabled: boolean;
  paused: boolean;
  connection: Feedback;
  last: { status: string; lastError: string | null; updatedAt: string } | null;
};

const fieldDefaults: Record<string, string> = {
  LEGAL_OPERATOR_TYPE: 'SOLE_PROPRIETOR',
};

type Definition = { key: string; label: string; hint: string; secret?: boolean; inactiveForSelfEmployed?: boolean };

const groups: Array<{ title: string; description: string; fields: Definition[] }> = [
  {
    title: 'MAX', description: 'Подключение бота для входа пользователей в мини-приложение и публикации вакансий.',
    fields: [
      { key: 'MAX_BOT_TOKEN', label: 'Токен бота MAX', hint: 'Скопируйте токен из кабинета MAX для партнёров.', secret: true },
      { key: 'MAX_BOT_USERNAME', label: 'Никнейм бота', hint: 'Укажите имя бота после max.ru/. Например, example_bot.' },
      { key: 'MAX_WEBHOOK_SECRET', label: 'Секрет webhook', hint: 'Нужен для получения событий и обнаружения канала. Используйте случайную строку из латинских букв, цифр, подчёркиваний и дефисов.', secret: true },
    ],
  },
  {
    title: 'Telegram · Вход', description: 'Пара Client ID и Client Secret для входа пользователей на сайт. Оба значения выдаёт BotFather в разделе Login Widget выбранного бота.',
    fields: [
      { key: 'TELEGRAM_CLIENT_ID', label: 'Client ID', hint: 'Числовой ID из раздела Login Widget.' },
      { key: 'TELEGRAM_CLIENT_SECRET', label: 'Client Secret', hint: 'Вставьте секрет из Login Widget. Сервер использует его для подтверждения входа через Telegram.', secret: true },
    ],
  },
  {
    title: 'Telegram · Публикация лидов', description: 'Добавьте бота в группу с правом отправки сообщений или в администраторы канала с правом публикации.',
    fields: [
      { key: 'TELEGRAM_BOT_TOKEN', label: 'Токен бота Telegram', hint: 'Токен Bot API из BotFather. Сохраните его перед пробной отправкой.', secret: true },
      { key: 'TELEGRAM_PUBLISH_CHAT_ID', label: 'ID группы или канала', hint: 'Вставьте отрицательное число. Например, для ссылки t.me/c/1234567890/42 ID будет -1001234567890.' },
      { key: 'TELEGRAM_PUBLISH_EMOJI_ID', label: 'ID эмодзи кнопки', hint: 'Необязательный числовой ID пользовательского эмодзи. Если он не задан или Telegram отклоняет публикацию с ним, на кнопке «Контакт в приложении» появится 👆.' },
    ],
  },
  {
    title: 'ЮKassa', description: 'Реквизиты магазина клиента. Реальные платежи требуют заполненных юридических данных ниже.',
    fields: [
      { key: 'YOOKASSA_SHOP_ID', label: 'Shop ID', hint: 'Числовой идентификатор магазина ЮKassa.' },
      { key: 'YOOKASSA_SECRET_KEY', label: 'Секретный ключ API', hint: 'Из кабинета ЮKassa → Интеграция → Ключи API.', secret: true },
      { key: 'YOOKASSA_VAT_CODE', label: 'Код НДС', hint: 'Код из настроек чеков магазина; 1 означает «Без НДС».' },
    ],
  },
  {
    title: 'Оператор сервиса', description: 'Данные владельца экземпляра, который оказывает услугу конечным пользователям и принимает их платежи.',
    fields: [
      { key: 'LEGAL_OPERATOR_TYPE', label: 'Статус оператора', hint: 'Если у вас есть статус ИП, выберите «ИП», в том числе при применении НПД.' },
      { key: 'LEGAL_DOCUMENT_VERSION', label: 'Версия документов', hint: 'Например, 2026-09-16. Измените при обновлении документов.' },
      { key: 'LEGAL_EFFECTIVE_DATE', label: 'Дата начала действия', hint: 'Например, 16 сентября 2026 года.' },
      { key: 'LEGAL_OPERATOR_NAME', label: 'Имя или название', hint: 'Настоящее имя самозанятого, ИП или название организации.' },
      { key: 'LEGAL_TAX_ID', label: 'ИНН', hint: 'Настоящий ИНН оператора.' },
      { key: 'LEGAL_REGISTRATION_ID', label: 'ОГРН / ОГРНИП', hint: 'ОГРН организации или ОГРНИП предпринимателя.', inactiveForSelfEmployed: true },
      { key: 'LEGAL_ADDRESS', label: 'Юридический адрес', hint: 'Адрес организации или ИП для реквизитов сервиса.', inactiveForSelfEmployed: true },
      { key: 'LEGAL_EMAIL', label: 'Email оператора', hint: 'Адрес для юридических обращений пользователей.' },
      { key: 'LEGAL_SUPPORT_EMAIL', label: 'Email поддержки', hint: 'Адрес для вопросов и обращений пользователей.' },
    ],
  },
];

export default function InstancePage() {
  const [snapshot, setSnapshot] = useState<Snapshot>({});
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [fieldFeedback, setFieldFeedback] = useState<(Feedback & { key: string }) | null>(null);
  const [telegramTest, setTelegramTest] = useState<Feedback | null>(null);
  const [deliveryStatus, setDeliveryStatus] = useState<DeliveryStatus | null>(null);
  const [maxPublicationBusy, setMaxPublicationBusy] = useState(false);
  const [maxCredentialsRevision, setMaxCredentialsRevision] = useState(0);
  const [maxMiniAppUrl, setMaxMiniAppUrl] = useState<string | null>(null);
  const [maxCopyFeedback, setMaxCopyFeedback] = useState('');
  const [deliveryError, setDeliveryError] = useState('');
  const isSelfEmployed = draft.LEGAL_OPERATOR_TYPE === 'SELF_EMPLOYED';

  useEffect(() => {
    fetch('/api/admin/instance-config', { cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error('Не удалось загрузить настройки');
        const data = await response.json() as Snapshot;
        setMaxMiniAppUrl(response.headers.get('X-Max-Mini-App-Url') ?? '');
        setSnapshot(data);
        setDraft(Object.fromEntries(Object.entries(data).map(([key, item]) => [key, item.value || fieldDefaults[key] || ''])));
      })
      .catch(cause => setError(cause instanceof Error ? cause.message : 'Ошибка загрузки'));
  }, []);

  async function copyMaxMiniAppUrl() {
    if (!maxMiniAppUrl) return;
    try {
      await navigator.clipboard.writeText(maxMiniAppUrl);
      setMaxCopyFeedback('Адрес скопирован.');
    } catch {
      setMaxCopyFeedback('Выделите адрес и скопируйте его вручную.');
    }
  }

  async function checkTelegramDelivery() {
    setBusy('telegram-check');
    setDeliveryStatus(null);
    setDeliveryError('');
    try {
      const response = await fetch('/api/admin/telegram-publishing', { cache: 'no-store' });
      const data = await response.json() as DeliveryStatus & { error?: string };
      if (!response.ok) throw new Error(data.error || 'Не удалось прочитать состояние публикаций.');
      setDeliveryStatus(data);
    } catch (cause) {
      setDeliveryError(cause instanceof Error ? cause.message : 'Не удалось прочитать состояние публикаций.');
    } finally { setBusy(''); }
  }

  async function testTelegramDelivery() {
    setBusy('telegram-test');
    setTelegramTest(null);
    try {
      const response = await fetch('/api/admin/telegram-publishing', { method: 'POST' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Не удалось отправить пробное сообщение.');
      setTelegramTest({ ok: true, message: 'Пробное сообщение отправлено в Telegram.' });
    } catch (cause) {
      setTelegramTest({ ok: false, message: cause instanceof Error ? cause.message : 'Не удалось отправить пробное сообщение.' });
    } finally { setBusy(''); }
  }

  async function save(key: string, clear = false) {
    const submitted = draft[key] ?? '';
    setBusy(key);
    setFieldFeedback(null);
    try {
      const response = await fetch('/api/admin/instance-config', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ field: key, value: clear ? '' : submitted }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Не удалось сохранить');
      setSnapshot(data as Snapshot);
      setDraft(previous => previous[key] === submitted
        ? { ...previous, [key]: (data as Snapshot)[key]?.value || fieldDefaults[key] || '' }
        : previous);
      if (key === 'TELEGRAM_BOT_TOKEN' || key === 'TELEGRAM_PUBLISH_CHAT_ID') setTelegramTest(null);
      if (key === 'TELEGRAM_BOT_TOKEN' || key.startsWith('TELEGRAM_PUBLISH_')) {
        setDeliveryStatus(null);
        setDeliveryError('');
      }
      if (key.startsWith('MAX_')) setMaxCredentialsRevision(previous => previous + 1);
      setFieldFeedback({ key, ok: true, message: clear ? 'Настройка удалена.' : 'Настройка сохранена.' });
    } catch (cause) {
      setFieldFeedback({ key, ok: false, message: cause instanceof Error ? cause.message : 'Ошибка сохранения' });
    } finally { setBusy(''); }
  }

  return <div className="admin-page">
    <header className="admin-page-header !block">
    <h1 className="text-xl font-black sm:text-2xl">Интеграции и реквизиты</h1>
    <p className="mt-3 text-sm leading-relaxed text-zinc-400">Настройки этого экземпляра. Секреты хранятся зашифрованными и после сохранения больше не отображаются. Пустое поле секрета оставляет прежнее значение.</p>
    </header>
    {error && <p role="alert" className="mt-5 rounded-lg border border-red-500 bg-red-950 p-4 text-red-100">{error}</p>}
    {groups.map(group => <section key={group.title} className="rounded-xl border border-zinc-700 bg-zinc-900 p-3 sm:p-4">
      <h2 className="text-xl font-black">{group.title}</h2>
      <p className="mt-2 text-sm text-zinc-400">{group.description}</p>
      <div className="mt-3 space-y-3">
        {group.fields.map(field => {
          const inactive = isSelfEmployed && field.inactiveForSelfEmployed;
          const label = isSelfEmployed && field.key === 'LEGAL_OPERATOR_NAME' ? 'ФИО' : field.label;
          const value = draft[field.key] || '';
          const hasChanges = field.secret ? Boolean(value.trim()) : value.trim() !== (snapshot[field.key]?.value || fieldDefaults[field.key] || '').trim();
          const fieldBusy = Boolean(busy) || (maxPublicationBusy && field.key.startsWith('MAX_'));
          const feedback = fieldFeedback?.key === field.key ? fieldFeedback : null;
          const change = (next: string) => {
            setDraft(previous => ({ ...previous, [field.key]: next }));
            setFieldFeedback(previous => previous?.key === field.key ? null : previous);
          };
          const controlClass = 'min-h-11 w-full min-w-0 rounded-lg border border-zinc-600 bg-zinc-950 px-3 py-2 text-white sm:w-auto sm:flex-1';
          const control = field.key === 'LEGAL_OPERATOR_TYPE' ? (
            <select id={field.key} value={value || 'SOLE_PROPRIETOR'} onChange={event => change(event.target.value)} className={controlClass}>
              <option value="SOLE_PROPRIETOR">ИП</option><option value="COMPANY">Организация</option><option value="SELF_EMPLOYED">Самозанятый без ИП</option>
            </select>
          ) : (
            <input id={field.key} type={field.secret ? 'password' : 'text'} autoComplete="off" disabled={inactive} value={inactive ? '' : value} onChange={event => change(event.target.value)} placeholder={inactive ? '' : field.secret && snapshot[field.key]?.configured ? 'Сохранено — введите новое значение только для замены' : 'Введите значение'} className={`${controlClass} disabled:opacity-40`} />
          );
          return <div key={field.key} className="border-t border-zinc-700 pt-4">
            <label htmlFor={field.key} className="block text-sm font-bold">{label}</label>
            <p className="mt-1 text-xs text-zinc-400">{inactive ? 'Поле доступно для ИП и организаций.' : field.hint}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {control}
              <button type="button" disabled={inactive || fieldBusy || !snapshot[field.key] || !hasChanges} onClick={() => save(field.key)} className="rounded-lg bg-accent px-4 py-2 font-bold text-black disabled:cursor-not-allowed disabled:opacity-40">{busy === field.key ? 'Сохраняем…' : !hasChanges && feedback?.ok ? 'Сохранено' : 'Сохранить'}</button>
              {field.secret && snapshot[field.key]?.configured && <button type="button" disabled={fieldBusy} onClick={() => save(field.key, true)} className="rounded-lg border border-zinc-600 px-3 py-2 text-sm">Удалить</button>}
            </div>
            {feedback && <p role={feedback.ok ? 'status' : 'alert'} className={feedback.ok ? 'mt-2 text-sm text-green-300' : 'mt-2 text-sm text-red-300'}>{feedback.message}</p>}
            {field.secret && <p className={snapshot[field.key]?.configured ? "mt-2 text-xs font-bold text-green-300" : "mt-2 text-xs font-bold text-amber-300"}>{snapshot[field.key]?.configured ? 'Секрет настроен' : 'Секрет не настроен'}</p>}
          </div>;
        })}
      </div>
      {group.title === 'MAX' && <>
        <div className="mt-6 space-y-3 rounded-lg border border-zinc-700 bg-zinc-950 p-4">
          <h3 className="text-sm font-bold">Мини-приложение MAX</h3>
          <p className="text-xs text-zinc-400">В кабинете MAX для партнёров откройте нужного бота, добавьте мини-приложение и укажите адрес ниже. Затем проверьте вход кнопкой «Открыть мини-приложение в MAX».</p>
          {maxMiniAppUrl && <div>
            <label htmlFor="max-mini-app-url" className="text-xs font-bold">Адрес мини-приложения</label>
            <div className="mt-1 flex flex-wrap gap-2">
              <input id="max-mini-app-url" readOnly value={maxMiniAppUrl} onFocus={event => event.currentTarget.select()}
                className="min-w-0 flex-1 rounded-lg border border-zinc-600 bg-zinc-950 px-3 py-2 text-sm text-white" />
              <button type="button" onClick={copyMaxMiniAppUrl} className="rounded-lg border border-zinc-500 px-3 py-2 text-xs font-bold">Скопировать адрес</button>
            </div>
            {maxCopyFeedback && <p role="status" className="mt-1 text-xs text-zinc-400">{maxCopyFeedback}</p>}
          </div>}
          {maxMiniAppUrl === '' && <p className="text-xs text-zinc-400">Укажите публичный HTTPS-домен в настройке NEXT_PUBLIC_APP_URL.</p>}
          {snapshot.MAX_BOT_TOKEN?.configured && snapshot.MAX_BOT_USERNAME?.configured &&
            <a href="/api/auth/max-link" target="_blank" rel="noopener noreferrer"
              className="inline-flex rounded-lg border border-zinc-500 px-4 py-3 text-sm font-bold">Открыть мини-приложение в MAX</a>}
          <Link href="/admin/settings" className="block text-xs text-accent underline">Настройки аккаунтов и парсинга MAX</Link>
        </div>
        <MaxPublicationSettings integrationBusy={busy.startsWith('MAX_')}
          maxConfigured={Boolean(snapshot.MAX_BOT_TOKEN?.configured && snapshot.MAX_WEBHOOK_SECRET?.configured)}
          credentialsRevision={maxCredentialsRevision} onBusyChange={setMaxPublicationBusy} />
      </>}
      {group.title === 'Telegram · Публикация лидов' && <div className="mt-5 space-y-3 border-t border-zinc-700 pt-4">
        <MessengerPublicationRouting key={snapshot.TELEGRAM_PUBLISH_CHAT_ID?.value}
          credentialsReady={Boolean(snapshot.TELEGRAM_BOT_TOKEN?.configured && snapshot.TELEGRAM_PUBLISH_CHAT_ID?.configured)}
          disabled={Boolean(busy)} />
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={Boolean(busy) || !snapshot.TELEGRAM_BOT_TOKEN?.configured || !snapshot.TELEGRAM_PUBLISH_CHAT_ID?.configured} onClick={testTelegramDelivery} className="rounded-lg border border-zinc-500 px-4 py-2 text-sm font-bold disabled:opacity-40">Отправить пробное сообщение</button>
          <button type="button" disabled={Boolean(busy)} onClick={checkTelegramDelivery} className="rounded-lg border border-zinc-500 px-4 py-2 text-sm font-bold disabled:opacity-40">Проверить состояние</button>
        </div>
        {telegramTest && <p role={telegramTest.ok ? 'status' : 'alert'} className={telegramTest.ok ? 'text-sm text-green-300' : 'text-sm text-red-300'}>{telegramTest.message}</p>}
        {deliveryError && <p role="alert" className="text-sm text-red-300">{deliveryError}</p>}
        {deliveryStatus && <div role="status" className="space-y-2 text-sm text-zinc-300">
          <p className={deliveryStatus.connection.ok ? 'text-green-300' : 'text-red-300'}>{deliveryStatus.connection.message}</p>
          <p>{deliveryStatus.paused ? 'Автопубликация на паузе.' : deliveryStatus.enabled ? 'Автопубликация включена.' : 'Автопубликация выключена.'}</p>
          <p>{deliveryStatus.last?.lastError || (deliveryStatus.last?.status === 'SENT'
            ? `Последняя отправка ${new Date(deliveryStatus.last.updatedAt).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' })} МСК`
            : deliveryStatus.last ? 'Лид отправляется…' : 'Отправленных лидов пока нет.')}</p>
        </div>}
      </div>}
    </section>)}
  </div>;
}
