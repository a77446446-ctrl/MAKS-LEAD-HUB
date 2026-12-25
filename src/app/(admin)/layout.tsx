'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard,
  Database,
  Tags,
  Users,
  CreditCard,
  Settings,
  Search,
  Globe,
  Plug,
  Link2,
  Palette,
  ArrowLeft,
  Menu,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Logo } from '@/components/Logo';

const adminNav = [
  { icon: LayoutDashboard, label: 'Обзор', href: '/admin' },
  { icon: Database, label: 'Лиды', href: '/admin/leads' },
  { icon: Tags, label: 'Категории', href: '/admin/categories' },
  { icon: Users, label: 'Пользователи', href: '/admin/users' },
  { icon: CreditCard, label: 'Платежи', href: '/admin/payments' },
  { icon: Settings, label: 'Настройки', href: '/admin/settings' },
  { icon: Search, label: 'Детектив', href: '/admin/discovery' },
  { icon: Globe, label: 'SEO', href: '/admin/seo' },
  { icon: Plug, label: 'Интеграции', href: '/admin/instance' },
  { icon: Link2, label: 'MasterSlot', href: '/admin/masterslot' },
  { icon: Palette, label: 'Бренд', href: '/admin/branding' },
];

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  useEffect(() => {
    setIsMobileMenuOpen(false);
  }, [pathname]);

  const navigation = (
    <>
      <nav aria-label="Разделы админки" className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overscroll-contain lg:gap-1.5">
        {adminNav.map((item) => {
          const isActive = pathname === item.href;
          return (
            <Link
              key={item.href}
              href={item.href}
              onNavigate={() => setIsMobileMenuOpen(false)}
              aria-current={isActive ? 'page' : undefined}
              className={cn(
                'flex min-h-11 shrink-0 items-center gap-3 rounded-xl border border-transparent px-3 py-2 text-xs font-bold uppercase transition-all lg:text-sm',
                isActive
                  ? 'border-accent bg-accent text-black shadow-[0_0_15px_color-mix(in_srgb,var(--accent)_30%,transparent)]'
                  : 'text-zinc-400 hover:border-zinc-700 hover:bg-zinc-800 hover:text-white',
              )}
            >
              <item.icon className="w-4 h-4 sm:w-[18px] sm:h-[18px]" strokeWidth={isActive ? 2.5 : 2} />
              {item.label}
            </Link>
          );
        })}
      </nav>

      <Link
        href="/dashboard"
        onNavigate={() => setIsMobileMenuOpen(false)}
        className="flex min-h-11 shrink-0 items-center gap-3 rounded-xl border border-transparent px-3 py-2 text-sm font-bold uppercase text-zinc-400 transition-all hover:border-zinc-700 hover:bg-zinc-800 hover:text-white"
      >
        <ArrowLeft className="w-4 h-4 sm:w-[18px] sm:h-[18px]" />
        В приложение
      </Link>
    </>
  );

  const adminBrand = (
    <div className="flex min-w-0 shrink-0 flex-col items-start gap-1">
      <Logo size="md" className="max-w-full" />
      <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-300">Административная панель</span>
    </div>
  );

  return (
    <div className="flex min-h-screen min-w-0 bg-zinc-950 text-white">
      <aside className="sticky top-0 hidden h-dvh w-56 shrink-0 flex-col gap-4 self-start rounded-br-2xl rounded-tr-2xl border-r border-zinc-800 bg-zinc-900 p-4 lg:flex">
        {adminBrand}

        {navigation}
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-40 flex min-h-16 items-center justify-between gap-2 border-b border-zinc-800 bg-zinc-950/95 px-3 backdrop-blur lg:hidden">
          {adminBrand}
          <button
            type="button"
            onClick={() => setIsMobileMenuOpen(true)}
            aria-label="Открыть меню администратора"
            aria-expanded={isMobileMenuOpen}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-zinc-700 bg-zinc-900 text-white"
          >
            <Menu size={22} />
          </button>
        </header>

        <main className="min-w-0 flex-1 px-3 pb-8 pt-4 sm:px-5 sm:pt-5 lg:px-7 lg:pt-6">
          {children}
        </main>
      </div>

      {isMobileMenuOpen && (
        <div data-admin-mobile-menu className="fixed inset-x-0 top-0 z-50 h-dvh lg:hidden" role="dialog" aria-modal="true" aria-label="Меню администратора">
          <button
            type="button"
            aria-label="Закрыть меню"
            onClick={() => setIsMobileMenuOpen(false)}
            className="absolute inset-0 bg-black/70 backdrop-blur-sm"
          />
          <aside className="absolute inset-y-0 right-0 flex w-[min(86vw,22rem)] min-w-0 flex-col gap-2 border-l border-zinc-700 bg-zinc-900 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-2xl">
            <div className="flex shrink-0 items-center justify-between gap-2">
              {adminBrand}
              <button
                type="button"
                onClick={() => setIsMobileMenuOpen(false)}
                aria-label="Закрыть меню администратора"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-zinc-700 bg-zinc-950 text-white"
              >
                <X size={22} />
              </button>
            </div>
            {navigation}
          </aside>
        </div>
      )}
    </div>
  );
}
