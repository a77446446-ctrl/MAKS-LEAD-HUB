import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { INDEXNOW_FILE_PATTERN } from '@/lib/seo';
import { getSeoSettings } from '@/lib/seo-server';

export const dynamic = 'force-dynamic';

function keysEqual(candidate: string, saved: string): boolean {
  const left = Buffer.from(candidate, 'utf8');
  const right = Buffer.from(saved, 'utf8');
  if (left.length !== right.length || left.length === 0) return false;
  return timingSafeEqual(left, right);
}

async function resolveKeyResponse(fileParam: string, headOnly: boolean): Promise<NextResponse> {
  const noStoreHeaders = {
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    'Content-Type': 'text/plain; charset=utf-8',
  };

  const match = INDEXNOW_FILE_PATTERN.exec(fileParam);
  if (!match) {
    return new NextResponse('Not Found', { status: 404, headers: noStoreHeaders });
  }

  const requestedKey = match[1];
  const { indexnowKey } = await getSeoSettings();
  if (!indexnowKey || !keysEqual(requestedKey, indexnowKey)) {
    return new NextResponse('Not Found', { status: 404, headers: noStoreHeaders });
  }

  return new NextResponse(headOnly ? null : indexnowKey, {
    status: 200,
    headers: noStoreHeaders,
  });
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ indexnowFile: string }> },
) {
  const { indexnowFile } = await context.params;
  return resolveKeyResponse(indexnowFile, false);
}

export async function HEAD(
  _request: Request,
  context: { params: Promise<{ indexnowFile: string }> },
) {
  const { indexnowFile } = await context.params;
  return resolveKeyResponse(indexnowFile, true);
}
