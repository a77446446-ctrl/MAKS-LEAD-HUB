import type { Metadata } from 'next';
import { prisma } from '@/lib/prisma';
import { getBranding } from '@/lib/branding-server';
import {
  buildCanonicalUrl,
  buildCategorySeoMeta,
  buildDefaultSeoDescription,
  buildDefaultSeoTitle,
  normalizeSiteUrl,
} from '@/lib/seo';
import { getSeoSettings } from '@/lib/seo-server';
import { LoginClient } from './LoginClient';

interface LoginPageProps {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}

export async function generateMetadata({ searchParams }: LoginPageProps): Promise<Metadata> {
  const resolvedParams = searchParams ? await searchParams : {};
  const [brand, seo] = await Promise.all([getBranding(), getSeoSettings()]);
  const siteUrl = normalizeSiteUrl();
  const canonical = buildCanonicalUrl(siteUrl, '/login', resolvedParams);
  const canonicalCategory = new URL(canonical).searchParams.get('category');

  let title = seo.seoTitle || buildDefaultSeoTitle(brand.name, brand.tagline);
  let description = seo.seoDescription || buildDefaultSeoDescription(brand.name, brand.description);

  if (canonicalCategory) {
    let categoryName: string | null = null;
    try {
      const category = await prisma.category.findFirst({
        where: { slug: canonicalCategory, active: true },
        select: { name: true },
      });
      categoryName = category?.name ?? null;
    } catch {
      categoryName = null;
    }
    const categoryMeta = buildCategorySeoMeta({
      brandName: brand.name,
      categoryName,
      categorySlug: canonicalCategory,
    });
    title = categoryMeta.title;
    description = categoryMeta.description;
  }

  const previewImage = brand.heroImageUrl || '/preview-banner.jpg';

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
      images: [
        {
          url: previewImage,
          width: 1200,
          height: 630,
          alt: `Превью приложения ${brand.name || 'По Делам'}`,
        },
      ],
      locale: 'ru_RU',
      type: 'website',
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [previewImage],
    },
  };
}

export default function LoginPage() {
  return <LoginClient />;
}
