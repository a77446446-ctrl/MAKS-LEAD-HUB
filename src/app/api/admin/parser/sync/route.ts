import { after, NextResponse } from 'next/server';
import { adminGuard } from '@/lib/auth/admin-guard';
import { acquireParserLease, releaseParserLease } from '@/lib/parser-lease';
import { prisma } from '@/lib/prisma';
import { isSameAppOrigin } from '@/lib/same-app-origin';
import { maxParser } from '@/services/max-parser';
import { reconcilePayments } from '@/services/yookassa';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const denied = await adminGuard();
  if (denied) return denied;
  if (!isSameAppOrigin(request)) {
    return NextResponse.json({ message: 'Запрос с другого сайта запрещён.' }, { status: 403 });
  }

  let lease: string | null = null;
  try {
    lease = await acquireParserLease();
    if (!lease) return NextResponse.json({ running: true, alreadyRunning: true }, { status: 202 });

    const key = 'maks_parser_last_run';
    const value = Date.now().toString();
    await prisma.setting.upsert({ where: { key }, update: { value }, create: { key, value } });

    const reservedLease = lease;
    after(async () => {
      const [parser, payments] = await Promise.allSettled([
        maxParser.sync(reservedLease, { trigger: 'manual' }),
        reconcilePayments(),
      ]);
      if (parser.status === 'rejected') console.error('[ПАРСЕР] Не удалось завершить ручной проход');
      if (payments.status === 'rejected') console.error('[ПЛАТЕЖИ] Не удалось проверить статусы платежей');
    });
    return NextResponse.json({ running: true }, { status: 202 });
  } catch {
    if (lease) await releaseParserLease(lease, 'ERROR').catch(() => console.error('[ПАРСЕР] Не удалось снять блокировку'));
    return NextResponse.json({ message: 'Не удалось запустить парсинг.' }, { status: 500 });
  }
}
