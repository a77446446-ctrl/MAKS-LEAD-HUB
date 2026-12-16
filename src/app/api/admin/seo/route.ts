import { NextRequest, NextResponse } from 'next/server';
import { adminGuard } from '@/lib/auth/admin-guard';
import { readBoundedJson } from '@/lib/bounded-json';
import { isSameAppOrigin } from '@/lib/same-app-origin';
import { prisma } from '@/lib/prisma';
import { getBranding } from '@/lib/branding-server';
import {
  buildDefaultSeoDescription,
  buildDefaultSeoTitle,
  evaluateSeoAudit,
  normalizeSiteUrl,
} from '@/lib/seo';
import { collectPublicSeoUrls, getSeoSettings, notifyIndexNowInBackground, saveSeoSettings } from '@/lib/seo-server';
import { submitIndexNow } from '@/lib/indexnow';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

async function buildSeoPayload() {
  const [seo, brand, activeCategoriesCount, publicUrls] = await Promise.all([
    getSeoSettings(),
    getBranding(),
    prisma.category.count({ where: { active: true } }).catch(() => 0),
    collectPublicSeoUrls(),
  ]);
  const siteUrl = normalizeSiteUrl();
  const audit = evaluateSeoAudit({
    seo,
    fallbackTitle: buildDefaultSeoTitle(brand.name, brand.tagline),
    fallbackDescription: buildDefaultSeoDescription(brand.name, brand.description),
    bodyText: `${brand.description} ${brand.welcomeText}`.trim(),
    hasCoverImage: true,
    activeCategoriesCount,
    siteUrl,
  });

  return {
    seo,
    siteUrl,
    activeCategoriesCount,
    publicUrlsCount: publicUrls.length,
    audit,
  };
}

export async function GET() {
  const denied = await adminGuard();
  if (denied) return denied;
  return NextResponse.json(await buildSeoPayload(), { headers: NO_STORE });
}

export async function POST(request: NextRequest) {
  const denied = await adminGuard();
  if (denied) return denied;
  if (!isSameAppOrigin(request)) {
    return NextResponse.json({ error: 'Запрос с другого сайта запрещён.' }, { status: 403, headers: NO_STORE });
  }
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
    return NextResponse.json({ error: 'Ожидается запрос в формате JSON.' }, { status: 415, headers: NO_STORE });
  }

  let body: unknown;
  try {
    body = await readBoundedJson(request, 32 * 1024);
  } catch {
    return NextResponse.json({ error: 'Некорректное тело запроса.' }, { status: 400, headers: NO_STORE });
  }

  const record = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  const action = typeof record.action === 'string' ? record.action : 'save';

  if (action === 'indexnow') {
    const seo = await getSeoSettings();
    if (!seo.indexnowKey) {
      return NextResponse.json(
        {
          submitted: false,
          missingKey: true,
          message: 'Ключ быстрого обхода IndexNow не задан. Придумайте ключ из 8–64 латинских букв/цифр и сохраните настройки SEO.',
        },
        { status: 400, headers: NO_STORE },
      );
    }
    const siteUrl = normalizeSiteUrl();
    const urls = await collectPublicSeoUrls(siteUrl);
    const result = await submitIndexNow({ baseUrl: siteUrl, key: seo.indexnowKey, urls });
    if (result.skippedReason) {
      return NextResponse.json(
        { submitted: false, message: result.skippedReason, ...result },
        { status: 200, headers: NO_STORE },
      );
    }
    const okList = result.results.filter((item) => item.ok).map((item) => item.endpoint);
    const message = result.submitted
      ? `Отправлено адресов: ${result.urlCount}. Подтвердили приём: ${okList.join(', ')}.`
      : `Поисковые системы не подтвердили запрос (адресов: ${result.urlCount}). Проверьте доступность проверочного файла и повторите позже.`;
    return NextResponse.json({ message, ...result }, { headers: NO_STORE });
  }

  try {
    const saved = await saveSeoSettings(record.seo ?? record);
    const siteUrl = normalizeSiteUrl();
    if (saved.indexnowKey) {
      const urls = await collectPublicSeoUrls(siteUrl);
      notifyIndexNowInBackground(urls, saved.indexnowKey, siteUrl);
    }
    return NextResponse.json(
      { ...(await buildSeoPayload()), message: 'Настройки SEO сохранены.' },
      { headers: NO_STORE },
    );
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Не удалось сохранить настройки SEO.' },
      { status: 400, headers: NO_STORE },
    );
  }
}
