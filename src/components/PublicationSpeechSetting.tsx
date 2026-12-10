'use client';

import { useEffect, useState } from 'react';
import { Volume2 } from 'lucide-react';

const endpoint = '/api/admin/publication-speech';

export function PublicationSpeechSetting() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(true);
  const [notice, setNotice] = useState('');

  async function load(signal?: AbortSignal) {
    setBusy(true);
    setNotice('');
    try {
      const response = await fetch(endpoint, { cache: 'no-store', signal });
      const data = await response.json();
      if (!response.ok || typeof data.enabled !== 'boolean') throw new Error();
      if (!signal?.aborted) setEnabled(data.enabled);
    } catch {
      if (!signal?.aborted) setNotice('Не удалось загрузить настройку озвучки.');
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, []);

  async function toggle() {
    if (busy) return;
    if (enabled === null) return load();
    setBusy(true);
    setNotice('');
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: !enabled }),
      });
      const data = await response.json();
      if (!response.ok || data.enabled !== !enabled) throw new Error();
      setEnabled(data.enabled);
      setNotice(data.enabled ? 'Озвучка включена.' : 'Озвучка выключена.');
    } catch {
      setNotice('Не удалось подтвердить сохранение.');
      setEnabled(null);
    } finally {
      setBusy(false);
    }
  }

  return <div className="space-y-2 border-t border-zinc-700 pt-4">
    <h3 className="text-sm font-bold text-white">Озвучка публикаций</h3>
    <p className="text-sm text-zinc-400">Управляет кнопкой «Озвучка» в карточках вакансий и в новых сообщениях Telegram и MAX. В мессенджерах кнопка открывает карточку. Уже отправленные сообщения сохраняют прежний вид.</p>
    <button type="button" disabled={busy} onClick={toggle} aria-busy={busy}
      className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-zinc-700 px-4 text-sm font-bold text-white hover:bg-zinc-800 disabled:opacity-50">
      <Volume2 size={16} aria-hidden="true" />
      {busy ? (enabled === null ? 'Загрузка…' : 'Сохранение…') : enabled === null ? 'Повторить загрузку' : enabled ? 'Выключить озвучку' : 'Включить озвучку'}
    </button>
    {notice && <p role="status" className="text-sm text-zinc-300">{notice}</p>}
  </div>;
}
