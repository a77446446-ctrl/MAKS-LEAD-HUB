import type { Metadata } from 'next';
import { LegalPage } from '@/components/legal/LegalPage';
import { getBranding } from '@/lib/branding-server';
import { getLegalConfig } from '@/lib/legal';
import { buildCanonicalUrl, buildPublicPageSeoMeta, normalizeSiteUrl } from '@/lib/seo';

export async function generateMetadata(): Promise<Metadata> {
  const brand = await getBranding();
  const siteUrl = normalizeSiteUrl();
  const canonical = buildCanonicalUrl(siteUrl, '/legal/privacy');
  const { title, description } = buildPublicPageSeoMeta('privacy', brand.name);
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

export default function PrivacyPage() {
  const c = getLegalConfig();
  return <LegalPage title="Политика конфиденциальности">
    <section><h2 className="text-xl font-black">1. Оператор</h2><p>Оператор персональных данных: {c.operatorName}; адрес: {c.address || 'не указан'}; email для обращений субъектов: {c.email || 'не указан'}.</p></section>
    <section><h2 className="text-xl font-black">2. Данные и цели</h2><p>Сервис обрабатывает MAX ID, отображаемое имя, настройки категорий и уведомлений, историю входов, покупок, платежей и обращений, а также технические журналы безопасности. Цели: авторизация, исполнение договора, выдача лидов, поддержка, предотвращение злоупотреблений, бухгалтерский и обязательный правовой учёт.</p></section>
    <section><h2 className="text-xl font-black">3. Данные в источниках лидов</h2><p>Сервис анализирует сообщения доступных MAX-чатов для выявления запросов на услуги. Публикация сообщения в чате сама по себе не должна толковаться пользователем сервиса как безусловное согласие автора на любую последующую обработку. По обоснованному обращению оператор проверяет источник, ограничивает выдачу и удаляет либо обезличивает сведения, когда для обработки отсутствует законное основание.</p></section>
    <section><h2 className="text-xl font-black">4. Правовые основания</h2><p>Обработка выполняется для заключения и исполнения договора, выполнения обязанностей оператора, реализации законных интересов при соблюдении прав субъектов, а в необходимых случаях — на основании согласия. Отдельное согласие не заменяет иные обязательные правовые основания.</p></section>
    <section><h2 className="text-xl font-black">5. Передача и хранение</h2><p>Данные могут передаваться инфраструктурным подрядчикам, MAX и платёжному провайдеру только в объёме, необходимом для работы функции. Оператор применяет разграничение доступа, шифрование секретов, журналирование и резервное копирование. Срок хранения ограничивается целями обработки, договорными сроками, требованиями закона и сроками защиты правовых требований.</p></section>
    <section><h2 className="text-xl font-black">6. Права субъекта</h2><p>Субъект вправе запросить сведения об обработке, уточнение, блокирование или удаление данных, отозвать согласие и обжаловать действия оператора. Запрос направляется на {c.email || 'email оператора'}; для предотвращения чужого удаления оператор вправе запросить подтверждение принадлежности контакта.</p></section>
    <section><h2 className="text-xl font-black">7. Изменения</h2><p>Актуальная версия публикуется по этому адресу. При существенных изменениях сервис запросит повторное принятие до следующей покупки.</p></section>
  </LegalPage>;
}
