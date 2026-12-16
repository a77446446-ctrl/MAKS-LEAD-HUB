import type { Metadata } from 'next';
import { LegalPage } from '@/components/legal/LegalPage';
import { getBranding } from '@/lib/branding-server';
import { getLegalConfig } from '@/lib/legal';
import { buildCanonicalUrl, buildPublicPageSeoMeta, normalizeSiteUrl } from '@/lib/seo';

export async function generateMetadata(): Promise<Metadata> {
  const brand = await getBranding();
  const siteUrl = normalizeSiteUrl();
  const canonical = buildCanonicalUrl(siteUrl, '/legal/consent');
  const { title, description } = buildPublicPageSeoMeta('consent', brand.name);
  return {
    title,
    description,
    alternates: {
      canonical,
    },
    openGraph: {
      title,
      description,
      url: canonical,
      siteName: brand.name || 'По Делам',
      locale: 'ru_RU',
      type: 'website',
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
    },
  };
}

export default function ConsentPage() {
  const c = getLegalConfig();
  return <LegalPage title="Согласие на обработку персональных данных">
    <p>При подтверждении в Mini App пользователь свободно, своей волей и в своём интересе предоставляет {c.operatorName} согласие на обработку MAX ID, отображаемого имени, настроек, истории действий, покупок, платежных статусов и обращений поддержки.</p>
    <p>Разрешённые действия: сбор, запись, систематизация, накопление, хранение, уточнение, извлечение, использование, предоставление уполномоченным обработчикам, блокирование, удаление и уничтожение с автоматизацией или без неё.</p>
    <p>Цели: создание профиля, авторизация, исполнение оферты, проведение и учёт платежей, уведомления по выбранным категориям, поддержка и обеспечение безопасности.</p>
    <p>Согласие действует до достижения целей или отзыва, если более длительный срок не требуется законом или договором. Отзыв направляется на {c.email || 'email оператора'}. Отзыв не влияет на законность обработки до его получения и не прекращает обработку, допустимую на ином законном основании.</p>
  </LegalPage>;
}
