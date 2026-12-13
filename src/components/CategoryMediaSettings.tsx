'use client';

import { PublicationSpeechSetting } from '@/components/PublicationSpeechSetting';
import React, { useEffect, useMemo, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

type Category = { id: string; name: string; capturePhotos?: boolean; showReactions?: boolean };
type SavedMediaState = { photos: boolean; reactions: boolean };

export function CategoryMediaSettings({ categories, fallbackName, onSaved }: { categories: Category[]; fallbackName: string; onSaved?: () => void }) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [photos, setPhotos] = useState(false);
  const [reactions, setReactions] = useState(true);
  const [saved, setSaved] = useState<Record<string, SavedMediaState>>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  const selectedCategories = useMemo(
    () => categories.filter(item => selectedIds.includes(item.id)),
    [categories, selectedIds],
  );
  const allSelected = categories.length > 0 && selectedCategories.length === categories.length;
  const hasSelection = selectedCategories.length > 0;

  const getPersisted = (item: Category): SavedMediaState => ({
    photos: saved[item.id]?.photos ?? item.capturePhotos ?? false,
    reactions: saved[item.id]?.reactions ?? item.showReactions ?? true,
  });

  // Если выбрана одна рубрика — подставляем её настройки; если несколько — общие по выбранным.
  useEffect(() => {
    if (selectedCategories.length === 0) {
      setPhotos(false);
      setReactions(true);
      return;
    }
    if (selectedCategories.length === 1) {
      const current = getPersisted(selectedCategories[0]);
      setPhotos(current.photos);
      setReactions(current.reactions);
      return;
    }
    const states = selectedCategories.map(getPersisted);
    setPhotos(states.every(state => state.photos));
    setReactions(states.every(state => state.reactions));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedIds.join(','), categories, saved]);

  const unchanged = hasSelection && selectedCategories.every(item => {
    const persisted = getPersisted(item);
    return persisted.photos === photos && persisted.reactions === reactions;
  });

  function toggleCategory(id: string) {
    setNotice('');
    setSelectedIds(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id]);
  }

  function toggleAll() {
    setNotice('');
    setSelectedIds(allSelected ? [] : categories.map(item => item.id));
  }

  const selectionLabel = (() => {
    if (!hasSelection) return 'Выберите категории (можно несколько или все)';
    if (allSelected) return `Выбраны все категории (${categories.length})`;
    if (selectedCategories.length === 1) return selectedCategories[0].name;
    return `Выбрано категорий: ${selectedCategories.length} из ${categories.length}`;
  })();

  async function save() {
    if (!hasSelection) return;
    setBusy(true);
    setNotice('');
    try {
      const payload = allSelected
        ? { applyToAll: true, capturePhotos: photos, showReactions: reactions }
        : { categoryIds: selectedCategories.map(item => item.id), capturePhotos: photos, showReactions: reactions };

      const response = await fetch('/api/admin/category-media', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Не удалось сохранить');
      if (data.capturePhotos !== photos || data.showReactions !== reactions) {
        throw new Error('Сервер не подтвердил настройку медиа');
      }

      setSaved(current => {
        const next = { ...current };
        for (const item of selectedCategories) {
          next[item.id] = { photos, reactions };
        }
        return next;
      });
      setDropdownOpen(false);
      setNotice(
        allSelected
          ? `Настройки применены ко всем рубрикам (${selectedCategories.length}).`
          : selectedCategories.length === 1
            ? `Настройки рубрики «${selectedCategories[0].name}» сохранены.`
            : `Настройки применены к выбранным рубрикам: ${selectedCategories.length}.`,
      );
      onSaved?.();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Не удалось сохранить');
    } finally {
      setBusy(false);
    }
  }

  return <section className="rounded-xl border border-zinc-700 bg-zinc-900 p-5 space-y-4">
    <h2 className="font-bold text-white">Медиа из чата</h2>
    <p className="text-sm text-zinc-400">Отметьте одну, несколько или сразу все рубрики в списке ниже, выберите нужные параметры фото и реакций и нажмите сохранить.</p>

    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-expanded={dropdownOpen}
          aria-label="Выбор категорий для медиа"
          disabled={busy || categories.length === 0}
          onClick={() => setDropdownOpen(open => !open)}
          className="flex w-full min-w-0 items-center justify-between rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-3 text-left text-sm text-white transition-colors hover:border-zinc-500 disabled:opacity-50 sm:flex-1"
        >
          <span className="truncate">{selectionLabel}</span>
          <ChevronDown aria-hidden="true" size={14} className={`ml-2 shrink-0 text-zinc-400 transition-transform ${dropdownOpen ? 'rotate-180' : ''}`} />
        </button>
        {categories.length > 0 && (
          <button
            type="button"
            disabled={busy}
            onClick={toggleAll}
            className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-3 text-xs font-bold uppercase tracking-wider text-accent transition-colors hover:bg-zinc-800 disabled:opacity-50"
          >
            {allSelected ? 'Снять все' : `Выбрать все (${categories.length})`}
          </button>
        )}
      </div>

      {dropdownOpen && categories.length > 0 && (
        <div className="max-h-64 overflow-y-auto rounded-lg border border-zinc-700 bg-zinc-950 p-2 space-y-1">
          <label className="flex cursor-pointer items-center justify-between rounded px-2.5 py-2 text-xs font-bold uppercase tracking-wider text-accent hover:bg-zinc-900 border-b border-zinc-800">
            <span className="flex items-center gap-2.5">
              <input type="checkbox" checked={allSelected} disabled={busy} onChange={toggleAll} />
              <span>Все категории ({categories.length})</span>
            </span>
            {allSelected && <Check size={14} />}
          </label>
          {categories.map(item => {
            const checked = selectedIds.includes(item.id);
            const state = getPersisted(item);
            return (
              <label key={item.id} className="flex cursor-pointer items-center justify-between gap-3 rounded px-2.5 py-2 text-sm text-white hover:bg-zinc-900">
                <span className="flex min-w-0 items-center gap-2.5">
                  <input type="checkbox" checked={checked} disabled={busy} onChange={() => toggleCategory(item.id)} />
                  <span className="truncate">{item.name}</span>
                </span>
                <span className="flex shrink-0 items-center gap-1.5 text-[10px] font-bold uppercase">
                  {state.photos && <span className="rounded border border-sky-800 bg-sky-900/30 px-1.5 py-0.5 text-sky-300">Фото</span>}
                  {state.reactions ? (
                    <span className="rounded border border-amber-700 bg-amber-900/30 px-1.5 py-0.5 text-amber-300">Реакции</span>
                  ) : (
                    <span className="rounded border border-zinc-700 bg-zinc-800 px-1.5 py-0.5 text-zinc-400">Без реакций</span>
                  )}
                </span>
              </label>
            );
          })}
        </div>
      )}
    </div>

    <label className="flex items-center gap-3 text-sm text-white"><input type="checkbox" checked={photos} disabled={!hasSelection || busy} onChange={event => { setPhotos(event.target.checked); setNotice(''); }} />Сохранять фотографии исходного сообщения</label>
    <label className="flex items-center gap-3 text-sm text-white"><input type="checkbox" checked={hasSelection && reactions} disabled={!hasSelection || busy} onChange={event => { setReactions(event.target.checked); setNotice(''); }} />Показывать реакции исходного сообщения в ленте</label>
    <label className="flex items-center gap-3 text-sm text-zinc-400"><input type="checkbox" disabled />Сохранять видео исходного сообщения — временно недоступно</label>
    <p className="text-sm text-zinc-400">В режиме «Всё» сообщения без совпадений попадают в рубрику «{fallbackName}». Медиа для них включаются у этой категории. Она появится после первого такого сообщения.</p>
    <p className="text-sm text-zinc-400">Срок бесплатных публикаций задаётся полем «Время жизни» категории: 180 минут — 3 часа, 1440 — сутки. По окончании срока удаляются текст и медиа. Купленные лиды сохраняются по прежним правилам.</p>
    <p className="text-sm text-zinc-400">До 6 фотографий по 5 МБ на сообщение (для видео сохраняется превью-кадр). Фотографии сразу отображаются в ленте, боте и чатах MAX.</p>
    <button type="button" onClick={save} disabled={!hasSelection || busy || unchanged} className="rounded bg-accent px-4 py-3 font-bold text-black disabled:cursor-not-allowed disabled:opacity-40">
      {busy ? 'Сохранение…' : unchanged ? 'Сохранено' : selectedCategories.length > 1 ? `Применить (${selectedCategories.length})` : 'Сохранить медиа'}
    </button>
    {notice && <p role="status" className="text-sm text-white">{notice}</p>}
    <PublicationSpeechSetting />
  </section>;
}
