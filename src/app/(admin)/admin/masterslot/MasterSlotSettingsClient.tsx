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
  allCities: boolean;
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
  cities,
}: {
  initial: InitialState;
  categories: CategoryOption[];
  cities: string[];
}) {
  const [enabled, setEnabled] = useState(initial.enabled);
  const [hasToken, setHasToken] = useState(initial.hasToken);
  const [token, setToken] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [category, setCategory] = useState(initial.category);
  const [city, setCity] = useState(initial.city);
  const [allCities, setAllCities] = useState(initial.allCities || !initial.city);
  const [savedSnapshot, setSavedSnapshot] = useState({
    enabled: initial.enabled,
    category: initial.category,
    city: initial.city,
    allCities: initial.allCities || !initial.city,
  });
  const [cardsCount, setCardsCount] = useState<number | null>(initial.cardsCount);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(
    initial.error ? { type: 'error', text: initial.error } : null,
  );

  const currentCity = allCities ? '' : city;
  const savedCity = savedSnapshot.allCities ? '' : savedSnapshot.city;
  const hasChanges =
    token.trim().length > 0 ||
    enabled !== savedSnapshot.enabled ||
    category !== savedSnapshot.category ||
    allCities !== savedSnapshot.allCities ||
    currentCity !== savedCity;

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
          allCities,
        }),
      });
      const data = (await response.json()) as {
        enabled?: boolean;
        hasToken?: boolean;
        category?: string;
        city?: string;
        allCities?: boolean;
        cardsCount?: number | null;
        error?: string;
      };
      if (!response.ok) {
        throw new Error(data.error || 'Не удалось сохранить настройки.');
      }
      const nextEnabled = Boolean(data.enabled);
      const nextCategory = data.category ?? category;
      const nextCity = data.city ?? city;
      const nextAllCities = data.allCities ?? allCities;
      setEnabled(nextEnabled);
      setHasToken(Boolean(data.hasToken));
      setCategory(nextCategory);
      setCity(nextCity);
      setAllCities(nextAllCities);
      setSavedSnapshot({
        enabled: nextEnabled,
        category: nextCategory,
        city: nextCity,
        allCities: nextAllCities,
      });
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
        <p className="max-w-3xl text-xs leading-relaxed text-zinc-400">
          «По Делам» передаёт подходящие объявления в MasterSlot. Эта настройка управляет только выдачей объявлений и не ограничивает регистрацию мастеров или их города в MasterSlot.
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
                onChange={(e) => { setToken(e.target.value); setNotice(null); }}
                autoComplete="off"
                spellCheck={false}
                placeholder={
                  hasToken
                    ? 'Оставьте пустым, чтобы сохранить текущий ключ'
                    : 'Сгенерируйте ключ здесь и задайте тот же в MasterSlot'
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
            Используйте один общий ключ в обоих приложениях. Сгенерируйте его здесь, скопируйте до сохранения и вставьте в настройки MasterSlot. Не создавайте отдельный ключ в каждом приложении. После сохранения ключ скрывается.
          </p>
          <p className="text-xs text-amber-300">
            Если MasterSlot сообщает HTTP 401 или «Источник отклонил запрос», ключи не совпадают. Сгенерируйте ключ здесь, скопируйте его до сохранения, затем сохраните и вставьте это же значение в MasterSlot.
          </p>
        </div>

        {/* Рубрики и города выдачи */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <label htmlFor="ms-category" className="text-xs font-bold text-white">
              Категория для выдачи
            </label>
            <select
              id="ms-category"
              value={category}
              onChange={(e) => { setCategory(e.target.value); setNotice(null); }}
              className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3.5 py-2.5 text-sm text-white outline-none focus:border-accent"
            >
              <option value="">Выберите категорию…</option>
              <option value="all">Все лиды — все активные рубрики</option>
              {categories.map((item) => (
                <option key={item.slug} value={item.slug}>
                  {item.name} ({item.slug})
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2">
            <label htmlFor="ms-city" className="text-xs font-bold text-white">
              Город объявлений
            </label>
            <select
              id="ms-city"
              value={allCities ? '' : city}
              onChange={(e) => {
                const selectedCity = e.target.value;
                setAllCities(selectedCity === '');
                setCity(selectedCity);
                setNotice(null);
              }}
              className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3.5 py-2.5 text-sm text-white outline-none focus:border-accent"
            >
              <option value="">Все города</option>
              {cities.length === 0 && <option value="__none__" disabled>Пока нет городов в свежих лидах</option>}
              {cities.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
            <p className="text-xs text-zinc-500">
              Список берётся из городов свежих лидов. Выбор ограничивает только объявления в ленте MasterSlot; «Все города» передаёт город, указанный в каждой карточке.
            </p>
          </div>
        </div>

        {/* Переключатель */}
        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-zinc-800 bg-zinc-950/70 p-4">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => { setEnabled(e.target.checked); setNotice(null); }}
            className="mt-0.5 h-4 w-4 accent-[var(--accent)]"
          />
          <div className="space-y-0.5">
            <div className="text-sm font-bold text-white">Включить выдачу объявлений для MasterSlot</div>
            <p className="text-xs text-zinc-400">
              Передаются подходящие объявления за последние 24 часа, не более 20 за запрос. Контакты не передаются: они открываются только в «По Делам». Публичный раздел на стороне MasterSlot включается отдельно.
            </p>
          </div>
        </label>

        {enabled && cardsCount !== null && (
          <div className="rounded-xl border border-zinc-800 bg-zinc-950 px-4 py-3 text-xs text-zinc-300">
            {cardsCount === 0
              ? 'Подходящих карточек за последние 24 часа нет. Проверьте, что в выбранной рубрике и городе есть свежие объявления с доступным контактом.'
              : 'Подходящих карточек за последние 24 часа:'}{' '}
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
          disabled={saving || !hasChanges}
          onClick={() => void submit()}
          className="inline-flex items-center gap-2 rounded-xl bg-accent px-5 py-3 text-xs font-bold uppercase tracking-wider text-black transition-all hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
          {saving ? 'Сохраняю…' : !hasChanges && notice?.type === 'success' ? 'Сохранено' : 'Сохранить настройки'}
        </button>
      </div>

      {/* Короткая инструкция */}
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5 sm:p-6 space-y-3">
        <h2 className="text-sm font-bold text-white">Короткая инструкция по подключению</h2>
        <ol className="list-decimal space-y-2 pl-5 text-xs leading-relaxed text-zinc-300">
          <li>
            Нажмите «Сгенерировать» здесь, сразу скопируйте ключ и сохраните настройки. Вставьте это же значение в поле ключа MasterSlot. Ключ должен быть одинаковым в обоих приложениях.
          </li>
          <li>
            Выберите «Все лиды» или одну рубрику, затем «Все города» или город из списка. Включите выдачу и сохраните настройки.
          </li>
          <li>
            В MasterSlot укажите адрес «По Делам» (например, https://podelam24.ru), сохраните адрес и ключ, затем нажмите «Проверить заново». Переключатель публичного раздела MasterSlot включается отдельно.
          </li>
        </ol>
        <div className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs leading-relaxed text-zinc-400">
          HTTP 401 означает, что ключи отличаются. HTTP 404 означает, что выдача в «По Делам» выключена. Если подключение прошло, но карточек 0, проверьте фильтры и наличие подходящих лидов за последние сутки.
        </div>
      </div>
    </section>
  );
}
