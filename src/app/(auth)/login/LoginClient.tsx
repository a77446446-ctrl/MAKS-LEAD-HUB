'use client';

import { useBranding } from '@/components/BrandingProvider';
import { Logo } from '@/components/Logo';
import React, { useEffect, useState } from 'react';
import { ExternalLink, Loader2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { isPublicationId, publicationPath } from '@/lib/publication-links';
import { useUser } from '@/store/useUser';
import type { User } from '@/types';

function startDestination(initData?: string): string {
  const startParam = initData ? new URLSearchParams(initData).get('start_param') : null;
  const fallbackParam = typeof window === 'undefined'
    ? null
    : new URLSearchParams(window.location.search).get('WebAppStartParam');
  const payload = startParam || fallbackParam || '';
  const match = /^(lead|listen|purchase)_([0-9a-f-]{36})$/i.exec(payload);
  if (!match || !isPublicationId(match[2])) return '/dashboard';
  const leadId = encodeURIComponent(match[2]);
  return match[1] === 'purchase' ? `/my-leads?lead=${leadId}` : publicationPath(match[2], match[1] === 'listen');
}

async function destinationAfterLegal(user: User, destination: string): Promise<string> {
  if (user.role === 'admin') return destination;
  const response = await fetch('/api/legal/acceptance', { cache: 'no-store' });
  if (!response.ok) throw new Error('Не удалось проверить документы');
  const acceptance = await response.json() as { accepted?: boolean };
  return acceptance.accepted ? destination : `/consent?next=${encodeURIComponent(destination)}`;
}

export function LoginClient() {
  const brand = useBranding();
  const router = useRouter();
  const setUser = useUser((state) => state.setUser);
  const [loading, setLoading] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);
  const [maxUrl, setMaxUrl] = useState('/api/auth/max-link');
  const [telegramUrl, setTelegramUrl] = useState('/api/auth/telegram/start');
  const [error, setError] = useState('');
  const [isInsideMax, setIsInsideMax] = useState<boolean | null>(null);

  useEffect(() => {
    const errors: Record<string, string> = {
      max_not_configured: 'Администратор ещё не настроил вход через MAX.',
      session_expired: 'Срок входа истёк. Войдите снова.',
      telegram_cancelled: 'Вход через Telegram отменён.',
      telegram_failed: 'Не удалось подтвердить вход через Telegram.',
      telegram_blocked: 'Учётная запись заблокирована.',
      telegram_not_configured: 'Администратор ещё не настроил вход через Telegram.',
    };
    const params = new URLSearchParams(location.search);
    const message = errors[params.get('error') || ''];
    const lead = params.get('lead');
    const listen = params.get('listen') === '1';
    if (isPublicationId(lead)) {
      const query = new URLSearchParams({ lead });
      if (listen) query.set('listen', '1');
      setTelegramUrl('/api/auth/telegram/start?' + query);
      setMaxUrl('/api/auth/max-link?' + query);
    }
    if (message) setError(message);
    window.WebApp?.ready?.();
    window.WebApp?.expand?.();

    setIsInsideMax(!!window.WebApp?.initData);

    fetch('/api/profile', { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) return null;
        return response.json() as Promise<User>;
      })
      .then(async (profile) => {
        if (!profile) return;
        const destination = !window.WebApp?.initData && isPublicationId(lead)
          ? publicationPath(lead, listen)
          : startDestination(window.WebApp?.initData);
        const target = await destinationAfterLegal(profile, destination);
        setUser(profile);
        router.replace(target);
      })
      .catch(() => setError('Не удалось проверить текущую сессию'))
      .finally(() => setCheckingSession(false));
  }, [router, setUser]);

  const authenticate = async () => {
    setError('');
    const initData = window.WebApp?.initData;
    if (!initData) {
      setError('Откройте приложение кнопкой из официального бота MAX.');
      return;
    }

    setLoading(true);
    try {
      const response = await fetch('/api/auth/max', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initData }),
      });
      const data = await response.json() as { user?: User; error?: string };
      if (!response.ok || !data.user) throw new Error(data.error || 'Не удалось войти через MAX');
      const destination = startDestination(initData);
      const target = await destinationAfterLegal(data.user, destination);
      setUser(data.user);
      router.replace(target);
      router.refresh();
    } catch (authenticationError) {
      setError(authenticationError instanceof Error ? authenticationError.message : 'Не удалось войти через MAX');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-white flex flex-col items-center justify-between p-4 sm:p-6 overflow-hidden relative font-sans">
      <div className="pt-2 flex items-center justify-center w-full">
        {brand.name !== 'По Делам' || brand.logoUrl ? <Logo /> : <img
          src="/logo-new.png"
          alt="Логотип По Делам"
          className="w-full max-w-[250px] h-auto object-contain"
        />}
      </div>

      <div className="flex-1 w-full max-w-sm flex items-center justify-center my-2">
        <img
          src={brand.heroImageUrl || '/hero-illustration.jpg'}
          alt={`Мастера сервиса ${brand.name || 'По Делам'}`}
          className={brand.heroImageUrl ? 'w-full h-auto object-contain' : 'w-full h-auto object-contain brightness-110 contrast-125 grayscale mix-blend-darken'}
          onError={(event) => { event.currentTarget.style.display = 'none'; }}
        />
      </div>

      <div className="w-full max-w-sm space-y-4 pb-6 relative z-10">
        <div className="bg-white border-2 border-black p-6 space-y-4">
          <h1 className="text-black font-black text-lg uppercase tracking-tight leading-tight">{brand.tagline}</h1>
          <p className="text-[#555] text-sm font-medium leading-relaxed">
            {brand.description}
          </p>
          {brand.welcomeText && <p>{brand.welcomeText}</p>}
        </div>

        {error && (
          <div role="alert" className="bg-red-50 border-2 border-red-600 px-4 py-3 text-sm font-bold text-red-700">
            {error}
          </div>
        )}

        {isInsideMax === true && (
          <button
            type="button"
            onClick={authenticate}
            disabled={loading || checkingSession}
            className="w-full bg-accent text-black border-2 border-black py-4 px-2 text-xs sm:text-sm font-black uppercase tracking-wider hover:bg-[#F2FF00] disabled:opacity-60 disabled:cursor-not-allowed active:scale-[0.98] transition-all flex items-center justify-center gap-2 text-center"
          >
            {(loading || checkingSession) && <Loader2 size={18} aria-hidden="true" className="animate-spin shrink-0" />}
            <span>{checkingSession ? 'ПРОВЕРЯЕМ СЕССИЮ' : loading ? 'ВХОДИМ ЧЕРЕЗ MAX' : '[ НАЧАТЬ РАБОТУ ]'}</span>
          </button>
        )}

        {isInsideMax === false && <a className="block border-2 border-black p-4 text-center font-bold" href={telegramUrl}>Войти через Telegram</a>}
        {isInsideMax === false && (
          <a
            href={maxUrl}
            className="w-full bg-accent text-black border-2 border-black py-4 px-2 text-xs sm:text-sm font-bold uppercase tracking-wider hover:bg-[#F2FF00] active:scale-[0.98] transition-all flex items-center justify-center gap-2 text-center"
          >
            <ExternalLink size={18} aria-hidden="true" className="shrink-0" />
            <span>Открыть приложение в MAX Web</span>
          </a>
        )}

        <div className="pt-2 text-center text-[10px] font-black uppercase tracking-widest text-zinc-400">
          ПО ДЕЛАМ &copy; {new Date().getFullYear()}
        </div>
      </div>
    </div>
  );
}
