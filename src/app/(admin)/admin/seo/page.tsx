'use client';

import { useBranding } from '@/components/BrandingProvider';
import { SeoSettingsSection } from '../branding/SeoSettingsSection';

export default function AdminSeoPage() {
  const brand = useBranding();

  return (
    <div className="admin-page">
      <header className="admin-page-header !block">
        <h1 className="text-xl font-black sm:text-2xl">Поисковое продвижение (SEO)</h1>
        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-zinc-400">
          Заголовки, описания, коды подтверждения Яндекс и Google, счётчики аналитики, быстрый обход IndexNow и аудит готовности сайта к поиску.
        </p>
      </header>
      <SeoSettingsSection brand={brand} standalone />
    </div>
  );
}
