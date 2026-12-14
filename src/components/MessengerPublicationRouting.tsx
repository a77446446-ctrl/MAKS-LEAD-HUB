'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { PublicationRule, PublicationSettings } from '@/lib/telegram-publication-routing';

type Draft = Pick<PublicationRule, 'mode' | 'categoryIds' | 'enabled' | 'chatId'>;

function initialDraft(settings: PublicationSettings): Draft {
  return {
    mode: settings.rule?.mode ?? 'all',
    categoryIds: settings.rule?.categoryIds.filter(id => settings.categories.some(category => category.id === id)) ?? [],
    enabled: !settings.paused && (settings.rule?.enabled ?? settings.legacy),
    chatId: settings.chatId,
  };
}

export function MessengerPublicationRouting({ credentialsReady, disabled }: {
  credentialsReady: boolean;
  disabled?: boolean;
}) {
  const [settings, setSettings] = useState<PublicationSettings | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [reload, setReload] = useState(0);
  const url = '/api/admin/publication-routing';

  useEffect(() => {
    const controller = new AbortController();
    void fetch(url, { cache: 'no-store', signal: controller.signal }).then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Не удалось загрузить настройки публикации.');
      if (!controller.signal.aborted) {
        setSettings(data);
        setDraft(initialDraft(data));
      }
    }).catch(error => {
      if (!controller.signal.aborted) setFeedback({ ok: false, message: error.message });
    });
    return () => controller.abort();
  }, [url, reload]);

  async function save() {
    if (!settings || !draft) return;
    setSaving(true);
    setFeedback(null);
    try {
      const response = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...draft, revision: settings.revision }),
      });
      const data = await response.json();
      if (response.status === 409) {
        setSettings(null);
        setDraft(null);
        setReload(previous => previous + 1);
      }
      if (!response.ok) throw new Error(data.error || 'Не удалось сохранить настройки публикации.');
      const saved = { ...settings, rule: data.rule, revision: data.rule.revision, chatId: data.rule.chatId, paused: false, legacy: false };
      setSettings(saved);
      setDraft(initialDraft(saved));
      setFeedback({ ok: true, message: 'Настройки публикации сохранены.' });
    } catch (error) {
      setFeedback({ ok: false, message: error instanceof Error ? error.message : 'Не удалось сохранить настройки публикации.' });
    } finally { setSaving(false); }
  }

  function change(patch: Partial<Draft>) {
    setDraft(previous => previous && { ...previous, ...patch });
    setFeedback(null);
  }

  const saved = settings ? initialDraft(settings) : null;
  const dirty = saved && draft && (settings?.legacy || settings?.paused || draft.enabled !== saved.enabled || draft.chatId !== saved.chatId
    || draft.mode !== saved.mode || (draft.mode === 'selected' && (draft.categoryIds.length !== saved.categoryIds.length
      || draft.categoryIds.some(id => !saved.categoryIds.includes(id)))));
  const feedbackClass = feedback?.ok ? 'text-green-300' : 'text-red-300';
  const feedbackMessage = feedback && <p role={feedback.ok ? 'status' : 'alert'} className={`text-sm ${feedbackClass}`}>{feedback.message}</p>;
  const hint = 'text-xs text-zinc-400';
  if (!settings || !draft) {
    return <div className="space-y-2">{feedbackMessage || <p role="status" className={hint}>Загружаем настройки публикации…</p>}
      {feedback && <button type="button" className="text-sm underline" onClick={() => { setFeedback(null); setReload(previous => previous + 1); }}>Обновить настройки</button>}
    </div>;
  }

  return <div className="space-y-3">
    <p className={hint}>Рубрики настраиваются в разделе <Link href="/admin/categories" className="underline">«Категории»</Link>. После смены канала включите автопубликацию повторно.</p>
    {settings.paused && <p role="status" className="text-sm text-amber-300">Автопубликация на паузе. Проверьте рубрики и канал, затем включите её снова.</p>}
    {settings.legacy && <p className={hint}>Продолжает действовать прежняя настройка. Сохраните этот блок, чтобы перейти на выбор рубрик.</p>}
    <fieldset disabled={disabled || saving} className="space-y-4">
      <legend className="sr-only">Рубрики и автопубликация</legend>
      <label className="block space-y-1 text-sm font-bold">
        <span>Что публиковать</span>
        <select value={draft.mode} onChange={event => change({ mode: event.target.value === 'all' ? 'all' : 'selected' })}
          className="w-full rounded-lg border border-zinc-600 bg-zinc-950 px-3 py-2 text-white">
          <option value="all">Все рубрики</option><option value="selected">Только выбранные рубрики</option>
        </select>
      </label>
      <p className={hint}>{draft.mode === 'all' ? 'Новые рубрики будут подключаться автоматически.' : 'Отметьте нужные рубрики. Если список пуст, отправки не будет.'}</p>
      {draft.mode === 'selected' && <div className="grid gap-2 sm:grid-cols-2">
        {settings.categories.map(category => <label key={category.id} className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={draft.categoryIds.includes(category.id)} onChange={event => change({
            categoryIds: event.target.checked ? [...draft.categoryIds, category.id] : draft.categoryIds.filter(id => id !== category.id),
          })} />{category.name}
        </label>)}
      </div>}
      <label className="flex items-center gap-2 text-sm font-bold">
        <input type="checkbox" checked={draft.enabled} onChange={event => change({ enabled: event.target.checked })} />
        Автопубликация включена
      </label>
      <p className={hint}>{draft.enabled && !credentialsReady
        ? 'Сначала подключите бота и укажите канал.' : 'После сохранения отправляются только новые публикации.'}</p>
      <button type="button" onClick={save} disabled={!dirty || (draft.enabled && !credentialsReady)}
        className="rounded-lg bg-accent px-4 py-2 text-sm font-bold text-black disabled:cursor-not-allowed disabled:opacity-40">
        {saving ? 'Сохраняем…' : !dirty && feedback?.ok ? 'Сохранено' : 'Сохранить публикацию'}
      </button>
    </fieldset>
    {feedbackMessage}
  </div>;
}
