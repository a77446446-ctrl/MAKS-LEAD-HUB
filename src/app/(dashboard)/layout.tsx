'use client';

import React, { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { ArrowUp, Loader2, Wallet } from 'lucide-react';
import { Logo } from '@/components/Logo';
import { BottomNav } from '@/components/ui/BottomNav';
import { LegalFooter } from '@/components/legal/LegalFooter';
import { PaymentReturnWatcher } from '@/components/payments/PaymentReturnWatcher';
import { isPublicationId } from '@/lib/publication-links';
import { useUser } from '@/store/useUser';
import type { User } from '@/types';

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const wideGrid = pathname === '/dashboard' || pathname === '/my-leads' || pathname === '/archive';
  const { user, setUser, logout } = useUser();
  const [authLoading, setAuthLoading] = useState(true);
  const [showScrollTop, setShowScrollTop] = useState(false);

  useEffect(() => {
    const controller = new AbortController();

    const loadUser = async () => {
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]);
        const profileResponse = await fetch('/api/profile', { cache: 'no-store', signal });
        if (profileResponse.status === 401 && !controller.signal.aborted) {
          const query = new URLSearchParams({ error: 'session_expired' });
          const params = new URLSearchParams(window.location.search);
          const lead = params.get('lead');
          if (window.location.pathname === '/dashboard' && isPublicationId(lead)) {
            query.set('lead', lead);
            if (params.get('listen') === '1') query.set('listen', '1');
          }
          logout();
          router.replace('/login?' + query);
          return;
        }
        if (!profileResponse.ok) throw new Error('UNAUTHORIZED');
        const profile = await profileResponse.json() as User;

        if (profile.role === 'user') {
          const acceptanceResponse = await fetch('/api/legal/acceptance', { cache: 'no-store', signal });
          if (!acceptanceResponse.ok) throw new Error('LEGAL_STATUS_UNAVAILABLE');
          const acceptance = await acceptanceResponse.json() as { accepted?: boolean };
          if (!acceptance.accepted) {
            if (!controller.signal.aborted) setUser(null);
            const next = `${window.location.pathname}${window.location.search}`;
            router.replace(`/consent?next=${encodeURIComponent(next)}`);
            return;
          }
        }

        if (!controller.signal.aborted) setUser(profile);
      } catch {
        if (controller.signal.aborted) return;
        logout();
        router.replace('/login');
      } finally {
        if (!controller.signal.aborted) setAuthLoading(false);
      }
    };

    void loadUser();
    return () => { controller.abort(); };
  }, [logout, router, setUser]);
  useEffect(() => {
    const handleScroll = () => setShowScrollTop(window.scrollY > 300);
    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  if (authLoading || !user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#efefef]">
        <Loader2 className="animate-spin text-black" size={32} />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#efefef] text-black pb-24 relative">
      <header className="sticky top-0 z-40 bg-white border-b border-black px-6 py-4 flex justify-between items-center">
        <Logo size="md" />
        {user.monetizationEnabled !== false && (
          <div className="flex items-center gap-2 bg-white px-3 py-1.5 border border-black shadow-[2px_2px_0px_0px_rgba(0,0,0,1)]">
            <Wallet size={16} className="text-black" />
            <span className="text-sm font-black">{user.balance} ₽</span>
          </div>
        )}
      </header>

      <main className={`px-6 py-6 mx-auto ${wideGrid ? 'max-w-5xl' : 'max-w-2xl'}`}>{children}</main>
      <LegalFooter />
      <PaymentReturnWatcher />

      {showScrollTop && (
        <button
          type="button"
          aria-label="Наверх"
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          className="fixed bottom-24 right-4 z-40 bg-accent text-black p-3 border border-black shadow-[4px_4px_0_0_#000] hover:bg-[#F2FF00] hover:-translate-y-1 transition-all"
        >
          <ArrowUp size={24} className="stroke-[3]" />
        </button>
      )}
      <BottomNav />
    </div>
  );
}
