import { BrandingProvider } from '@/components/BrandingProvider';
import { getBranding } from '@/lib/branding-server';
import {
  BASE_YANDEX_VERIFICATIONS,
  buildDefaultSeoDescription,
  buildDefaultSeoTitle,
  normalizeSiteUrl,
  resolveYandexMetrikaId,
  safeJsonLd,
} from '@/lib/seo';
import { getSeoSettings } from '@/lib/seo-server';
export const dynamic = 'force-dynamic';
import type { Metadata, Viewport } from "next";
import Script from "next/script";
import "./globals.css";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
};

export async function generateMetadata(): Promise<Metadata> {
  const [brand, seo] = await Promise.all([getBranding(), getSeoSettings()]);
  const siteUrl = normalizeSiteUrl();
  const title = seo.seoTitle || buildDefaultSeoTitle(brand.name, brand.tagline);
  const description = seo.seoDescription || buildDefaultSeoDescription(brand.name, brand.description);
  const yandexCodes = Array.from(new Set([...BASE_YANDEX_VERIFICATIONS, ...(seo.yandexVerification ? [seo.yandexVerification] : [])]));
  const previewImage = brand.heroImageUrl || "/preview-banner.jpg";

  return {
    metadataBase: new URL(siteUrl),
    title,
    description,
    ...(seo.keywords ? { keywords: seo.keywords.split(',').map((item) => item.trim()).filter(Boolean) } : {}),
    icons: {
      icon: "/icon.png",
      apple: "/icon.png",
    },
    verification: {
      yandex: yandexCodes,
      ...(seo.googleVerification ? { google: seo.googleVerification } : {}),
    },
    openGraph: {
      title,
      description,
      url: siteUrl,
      siteName: brand.name || "ПО ДЕЛАМ",
      images: [
        {
          url: previewImage,
          width: 1200,
          height: 630,
          alt: `Превью приложения ${brand.name || 'ПО ДЕЛАМ'}`,
        },
      ],
      locale: "ru_RU",
      type: "website",
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [previewImage],
    },
  };
}

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [brand, seo] = await Promise.all([getBranding(), getSeoSettings()]);
  const siteUrl = normalizeSiteUrl();
  const yandexMetrikaId = resolveYandexMetrikaId(seo.yandexMetrikaId);
  const rgb = [1, 3, 5].map(i => parseInt(brand.accent.slice(i, i + 2), 16)).join(' ');
  const organizationJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: brand.name || 'ПО ДЕЛАМ',
    url: siteUrl,
    logo: `${siteUrl}${brand.logoUrl || '/icon.png'}`,
    description: seo.seoDescription || brand.description,
    ...(brand.supportEmail ? { email: brand.supportEmail } : {}),
  };
  const faqJsonLd = seo.faqItems.length > 0
    ? {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: seo.faqItems.map((item) => ({
          '@type': 'Question',
          name: item.question,
          acceptedAnswer: {
            '@type': 'Answer',
            text: item.answer,
          },
        })),
      }
    : null;

  return (
    <html lang="ru" style={{ "--accent-rgb": rgb } as React.CSSProperties}>
      <head>
        <meta name="color-scheme" content="only light" />
        <meta name="theme-color" content="#ffffff" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&display=swap" rel="stylesheet" />
        <Script src="https://st.max.ru/js/max-web-app.js" strategy="beforeInteractive" />
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(organizationJsonLd) }} />
        {faqJsonLd && (
          <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(faqJsonLd) }} />
        )}
      </head>
      <body className="bg-[#efefef] text-black antialiased">
        <BrandingProvider value={brand}>{children}</BrandingProvider>
        {yandexMetrikaId && (
          <>
            <Script id="yandex-metrika" strategy="afterInteractive">
              {`(function(m,e,t,r,i,k,a){m[i]=m[i]||function(){(m[i].a=m[i].a||[]).push(arguments)};m[i].l=1*new Date();for(var j=0;j<document.scripts.length;j++){if(document.scripts[j].src===r){return;}}k=e.createElement(t),a=e.getElementsByTagName(t)[0],k.async=1,k.src=r,a.parentNode.insertBefore(k,a)})(window,document,"script","https://mc.yandex.ru/metrika/tag.js","ym");ym(${yandexMetrikaId},"init",{clickmap:true,trackLinks:true,accurateTrackBounce:true});`}
            </Script>
            <noscript>
              <div>
                <img
                  src={`https://mc.yandex.ru/watch/${yandexMetrikaId}`}
                  style={{ position: 'absolute', left: '-9999px' }}
                  alt=""
                />
              </div>
            </noscript>
          </>
        )}
        {seo.ga4Id && (
          <>
            <Script src={`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(seo.ga4Id)}`} strategy="afterInteractive" />
            <Script id="google-analytics-4" strategy="afterInteractive">
              {`window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config',${JSON.stringify(seo.ga4Id)});`}
            </Script>
          </>
        )}
      </body>
    </html>
  );
}
