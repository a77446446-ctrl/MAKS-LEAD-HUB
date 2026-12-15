import type { MetadataRoute } from 'next';
import { normalizeSiteUrl } from '@/lib/seo';

export default function robots(): MetadataRoute.Robots {
  const siteUrl = normalizeSiteUrl();
  return {
    rules: [
      {
        userAgent: '*',
        allow: [
          '/',
          '/login',
          '/support',
          '/legal/',
          '/_next/static/',
          '/icon.png',
          '/preview-banner.jpg',
        ],
        disallow: [
          '/admin/',
          '/account/',
          '/checkout/',
          '/orders/',
          '/api/',
          '/health/',
          '/integrations/',
          '/dashboard/',
          '/my-leads/',
          '/archive/',
          '/profile/',
          '/consent/',
          '/subscriptions/',
          '/*?*q=',
          '/*?*search=',
          '/*?*page=',
          '/*?*sort=',
          '/*?*filter=',
          '/*?*next=',
          '/*?*error=',
        ],
      },
    ],
    sitemap: `${siteUrl}/sitemap.xml`,
    host: new URL(siteUrl).host,
  };
}
