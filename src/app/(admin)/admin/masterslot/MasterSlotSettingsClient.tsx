'use client';

import React, { useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  Loader2,
  Save,
  Trash2,
  AlertCircle,
} from 'lucide-react';
import { cn } from '@/lib/utils';

interface CategoryOption {
  name: string;
  slug: string;
}

interface InitialState {
  enabled: boolean;
  hasToken: boolean;
  category: string;
  city: string;
  source: 'db' | 'env' | 'none';
  cardsCount: number | null;
  error?: string;
}

function generateHexKey(): string {
  const bytes = new Uint8Array(32);
  window.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function MasterSlotSettingsClient({
  initial,
  categories,
}: {
  initial: InitialState;
  categories: CategoryOption[];
}) {
  const [enabled, setEnabled] = useState(initial.enabled);
  const [hasToken, setHasToken] = useState(initial.hasToken);
  const [token, setToken] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [category, setCategory] = useState(initial.category);
  const [city, setCity] = useState(initial.city);
  const [cardsCount, setCardsCount] = useState<number | null>(initial.cardsCount);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(
    initial.error ? { type: 'error', text: initial.error } : null,
  );

  const handleGenerate = () => {
    setToken(generateHexKey());
    setShowToken(true);
    setCopied(false);
    setNotice(null);
  };

  const handleCopy = async () => {
    if (!token.trim()) return;
    try {
      await navigator.clipboard.writeText(token.trim());
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setNotice({ type: 'error', text: 'Не удалось скопировать ключ автоматически. Скопируйте его вручную из поля.' });
    }
  };

  const submit = async (options?: { clearToken?: boolean }) => {
    setSaving(true);
    setNotice(null);
    try {
      const response = await fetch('/api/admin/integrations/masterslot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: options?.clearToken ? false : enabled,
          token: options?.clearToken ? '' : token,
          clearToken: Boolean(options?.clearToken),
          category,
          city,
        }),
      });
      const data = (await response.json()) as {
        enabled?: boolean;
        hasToken?: boolean;
        category?: string;
        city?: string;
        cardsCount?: number | null;
        error?: string;
      };
      if (!response.ok) {
        throw new Error(data.error || 'Не удалось сохранить настройки.');
      }
      setEnabled(Boolean(data.enabled));
      setHasToken(Boolean(data.hasToken));
      setCategory(data.category ?? category);
      setCity(data.city ?? city);
      setCardsCount(typeof data.cardsCount === 'number' ? data.cardsCount : null);
      if (options?.clearToken) {
        setToken('');
        setNotice({ type: 'success', text: 'Ключ удалён, выдача для MasterSlot выключена.' });
      } else {
        setToken('');
        setShowToken(false);
        const cardsInfo =
          data.enabled && typeof data.cardsCount === 'number'
            ? ` Свежих карточек к выдаче за 24 ч: ${data.cardsCount}.`
            : '';
        setNotice({
          type: 'success',
          text: `Настройки сохранены и уже действуют.${cardsInfo}`,
        });
      }
    } catch (error) {
      setNotice({
        type: 'error',
        text: error instanceof Error ? error.message : 'Ошибка при сохранении настроек.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleClearToken = () => {
    if (!confirm('Очистить сохранённый ключ и выключить выдачу для MasterSlot?')) return;
    void submit({ clearToken: true });
  };

  return (
    <section className="mx-auto max-w-4xl space-y-6">
      <header className="space-y-1">
        <h1 className="text-xl font-bold text-accent sm:text-2xl">Интеграция с MasterSlot</h1>
        <p className="text-sm text-zinc-400">
          {enabled
            ? 'Выдача объявлений для MasterSlot сейчас включена.'
            : 'Выдача объявлений для MasterSlot сейчас выключена.'}
        </p>
      </header>

      <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-zinc-700 bg-zinc-950 text-accent">
              <Link2 size={18} />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">Подключение выдачи</h2>
              <p className="text-xs text-zinc-400">
                Настройки сохраняются прямо в базе данных и вступают в силу сразу, без перезапуска Coolify.
              </p>
            </div>
          </div>
          <span
            className={cn(
              'rounded-lg border px-3 py-1 text-[10px] font-bold uppercase tracking-wider',
              enabled
                ? 'border-accent/40 bg-accent/15 text-accent'
                : 'border-zinc-700 bg-zinc-950 text-zinc-400',
            )}
          >
            {enabled ? 'Включена' : 'Выключена'}
          </span>
        </div>

        {/* Секретный ключ */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="ms-token" className="text-xs font-bold text-white">
              Секретный ключ интеграции (64 символа)
            </label>
            <span className={cn('text-xs font-medium', hasToken ? 'text-accent' : 'text-zinc-500')}>
              {hasToken ? 'Ключ сохранён в настройках админки' : 'Ключ не задан'}
            </span>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="relative flex-1">
              <input
                id="ms-token"
                type={showToken ? 'text' : 'password'}
                value={token}
                onChange={(e) => setToken(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                placeholder={
                  hasToken
                    ? 'Оставьте пустым, чтобы не менять текущий ключ'
                    : 'Вставьте ключ из MasterSlot или нажмите «Сгенерировать»'
                }
                className="w-full rounded-xl border border-zinc-700 bg-zinc-950 py-2.5 pl-3.5 pr-10 font-mono text-xs text-white placeholder:font-sans placeholder:text-zinc-500 outline-none focus:border-accent"
              />
              <button
                type="button"
                onClick={() => setShowToken((prev) => !prev)}
                aria-label={showToken ? 'Скрыть ключ' : 'Показать ключ'}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white"
              >
                {showToken ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleGenerate}
                className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-800 px-3.5 py-2.5 text-xs font-bold text-white transition-colors hover:bg-zinc-700"
              >
                <KeyRound size={14} />
                Сгенерировать
              </button>

              {token.trim().length > 0 && (
                <button
                  type="button"
                  onClick={handleCopy}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-800 px-3.5 py-2.5 text-xs font-bold text-white transition-colors hover:bg-zinc-700"
                >
                  <Copy size={14} />
                  {copied ? 'Скопировано' : 'Копировать'}
                </button>
              )}

              {hasToken && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleClearToken}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-red-900/70 bg-red-950/50 px-3.5 py-2.5 text-xs font-bold text-red-300 transition-colors hover:bg-red-900/50 disabled:opacity-50"
                >
                  <Trash2 size={14} />
                  Очистить ключ
                </button>
              )}
            </div>
          </div>

          <p className="text-xs text-zinc-500">
            Этот же ключ должен быть указан в настройках MasterSlot. После сохранения ключ скрывается в целях безопасности.
          </p>
        </div>

        {/* Категория и город */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <label htmlFor="ms-category" className="text-xs font-bold text-white">
              Категория для выдачи
            </label>
            <select
              id="ms-category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3.5 py-2.5 text-sm text-white outline-none focus:border-accent"
            >
              <option value="">Выберите категорию…</option>
              {categories.map((item) => (
                <option key={item.slug} value={item.slug}>
                  {item.name} ({item.slug})
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2">
            <label htmlFor="ms-city" className="text-xs font-bold text-white">
              Город
            </label>
            <input
              id="ms-city"
              type="text"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              placeholder="Например: Москва или Казань"
              className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-500 outline-none focus:border-accent"
            />
          </div>
        </div>

        {/* Переключатель */}
        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-zinc-800 bg-zinc-950/70 p-4">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
            className="mt-0.5 h-4 w-4 accent-[var(--accent)]"
          />
          <div className="space-y-0.5">
            <div className="text-sm font-bold text-white">Включить выдачу объявлений для MasterSlot</div>
            <p className="text-xs text-zinc-400">
              Передаются только короткие заголовки свежих объявлений за последние 24 часа без контактов — контакты открываются только в «По делам».
            </p>
          </div>
        </label>

        {enabled && cardsCount !== null && (
          <div className="rounded-xl border border-zinc-800 bg-zinc-950 px-4 py-3 text-xs text-zinc-300">
            Сейчас к выдаче готово свежих карточек за 24 часа:{' '}
            <span className="font-bold text-accent">{cardsCount}</span>
          </div>
        )}

        {notice && (
          <div
            className={cn(
              'flex items-start gap-2.5 rounded-xl border px-4 py-3 text-xs font-medium',
              notice.type === 'success'
                ? 'border-accent/40 bg-accent/10 text-accent'
                : 'border-red-800 bg-red-950/60 text-red-300',
            )}
          >
            {notice.type === 'success' ? (
              <CheckCircle2 size={16} className="mt-0.5 shrink-0" />
            ) : (
              <AlertCircle size={16} className="mt-0.5 shrink-0" />
            )}
            <span>{notice.text}</span>
          </div>
        )}

        <button
          type="button"
          disabled={saving}
          onClick={() => void submit()}
          className="inline-flex items-center gap-2 rounded-xl bg-accent px-5 py-3 text-xs font-bold uppercase tracking-wider text-black transition-all hover:opacity-90 disabled:opacity-50"
        >
          {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
          {saving ? 'Сохраняю…' : 'Сохранить настройки'}
        </button>
      </div>

      {/* Короткая инструкция */}
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5 sm:p-6 space-y-3">
        <h2 className="text-sm font-bold text-white">Короткая инструкция по подключению</h2>
        <ol className="list-decimal space-y-2 pl-5 text-xs leading-relaxed text-zinc-300">
          <li>
            Вставьте сюда секретный ключ из настроек MasterSlot (или нажмите «Сгенерировать», скопируйте ключ и вставьте его в MasterSlot).
          </li>
          <li>
            Выберите нужную категорию, укажите город, поставьте галочку «Включить выдачу» и нажмите «Сохранить настройки».
          </li>
          <li>
            В админке MasterSlot укажите адрес вашего сайта «По делам» (например, https://podelam24.ru), сохраните и нажмите «Проверить заново» — в предпросмотре появятся карточки.
          </li>
        </ol>
      </div>
    </section>
  );
}
