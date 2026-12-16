import type { Metadata } from 'next';
import { LegalPage } from '@/components/legal/LegalPage';
import { getBranding } from '@/lib/branding-server';
import { getLegalConfig } from '@/lib/legal';
import { buildCanonicalUrl, buildPublicPageSeoMeta, normalizeSiteUrl } from '@/lib/seo';

export async function generateMetadata(): Promise<Metadata> {
  const brand = await getBranding();
  const siteUrl = normalizeSiteUrl();
  const canonical = buildCanonicalUrl(siteUrl, '/legal/offer');
  const { title, description } = buildPublicPageSeoMeta('offer', brand.name);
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

export default function OfferPage() {
  const c = getLegalConfig();
  return <LegalPage title="Публичная оферта">
    <section><h2 className="text-xl font-black">1. Общие положения</h2><p>{c.operatorName}, далее «Исполнитель», предлагает совершеннолетним дееспособным пользователям заключить договор оказания информационных услуг на изложенных ниже условиях. Акцептом является принятие документов в приложении и совершение заказа.</p></section>
    <section><h2 className="text-xl font-black">2. Предмет договора</h2><p>Исполнитель предоставляет пользователю доступ к структурированной информации о потенциальных заказах («лидах»), найденной в доступных Исполнителю источниках. Услуга не является гарантией заключения сделки, оплаты работ, достоверности намерений автора сообщения или актуальности заказа на момент обращения.</p></section>
    <section><h2 className="text-xl font-black">3. Заказ и доступ</h2><p>До подтверждения покупки контакты скрыты. Стоимость показывается в рублях до списания. После успешного списания доступ предоставляется в Mini App и, если пользователь включил уведомления, через MAX Bot. Повторное списание за тот же лид одному пользователю не производится.</p></section>
    <section><h2 className="text-xl font-black">4. Баланс и бонусы</h2><p>Внутренний баланс используется только для оплаты услуг сервиса и не является банковским счётом или электронным средством платежа. Стартовый бонус не вносится пользователем, не обменивается на деньги и может иметь ограниченный срок действия, если это заранее указано в интерфейсе.</p></section>
    <section><h2 className="text-xl font-black">5. Качество и обращения</h2><p>Если переданный контакт технически недоступен, является подтверждённым дублем либо содержание карточки существенно не соответствует показанному описанию, пользователь вправе направить обращение в поддержку с идентификатором покупки. Исполнитель проверяет обращение и применяет предусмотренный законом и правилами сервиса способ урегулирования. Законные права потребителя не ограничиваются настоящей офертой.</p></section>
    <section><h2 className="text-xl font-black">6. Обязанности пользователя</h2><p>Пользователь обязан использовать сведения законно, не рассылать спам, не публиковать полученные контакты, не передавать доступ к аккаунту и уважать отказ потенциального заказчика от общения. Запрещены автоматизированная выгрузка базы и перепродажа данных.</p></section>
    <section><h2 className="text-xl font-black">7. Ответственность</h2><p>Стороны отвечают в пределах, установленных законодательством Российской Федерации. Исполнитель не является стороной договора между мастером и заказчиком и не отвечает за качество, сроки и оплату работ между ними.</p></section>
    <section><h2 className="text-xl font-black">8. Реквизиты</h2><p>Исполнитель: {c.operatorName}. ИНН: {c.taxId || 'не указан'}. ОГРН/ОГРНИП: {c.registrationId || 'не указан'}. Адрес: {c.address || 'не указан'}. Email: {c.email || 'не указан'}.</p></section>
  </LegalPage>;
}
