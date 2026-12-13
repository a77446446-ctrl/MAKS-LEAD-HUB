import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifyBearerSecret } from '@/lib/security/api-secret';
import { maxParser } from '@/services/max-parser';
import { acquireParserLease, releaseParserLease } from '@/lib/parser-lease';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  if (!verifyBearerSecret(request.headers.get('authorization'), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let lease: string | null = null;
  try {
    const autoParseSetting = await prisma.setting.findUnique({ where: { key: 'maks_parser_auto' } });
    if (autoParseSetting?.value !== 'true') {
      return NextResponse.json({ skipped: true, message: 'Auto parse disabled' });
    }

    const intervalSetting = await prisma.setting.findUnique({ where: { key: 'maks_parser_interval' } });
    const intervalSeconds = Number.parseInt(intervalSetting?.value || '60', 10);
    const intervalMs = Math.max(10, Number.isFinite(intervalSeconds) ? intervalSeconds : 60) * 1000;

    const timeEnabledSetting = await prisma.setting.findUnique({ where: { key: 'maks_parser_time_enabled' } });
    const timeStartSetting = await prisma.setting.findUnique({ where: { key: 'maks_parser_time_start' } });
    const timeEndSetting = await prisma.setting.findUnique({ where: { key: 'maks_parser_time_end' } });
    if (timeEnabledSetting?.value !== 'false' && timeStartSetting?.value && timeEndSetting?.value) {
      const now = new Date();
      const mskHours = (now.getUTCHours() + 3) % 24;
      const currentMin = mskHours * 60 + now.getUTCMinutes();
      const startMin = parseInt(timeStartSetting.value.split(':')[0]) * 60 + parseInt(timeStartSetting.value.split(':')[1]);
      const endMin = parseInt(timeEndSetting.value.split(':')[0]) * 60 + parseInt(timeEndSetting.value.split(':')[1]);
      let isInsideWindow = false;
      if (startMin <= endMin) {
        isInsideWindow = currentMin >= startMin && currentMin <= endMin;
      } else {
        isInsideWindow = currentMin >= startMin || currentMin <= endMin;
      }
      if (!isInsideWindow) {
        return NextResponse.json({ skipped: true, message: 'Outside of allowed parsing hours' });
      }
    }
    const lastRunSetting = await prisma.setting.findUnique({ where: { key: 'maks_parser_last_run' } });
    const lastRun = lastRunSetting ? Number.parseInt(lastRunSetting.value, 10) : 0;
    const now = Date.now();

    if (now - lastRun < intervalMs) {
      return NextResponse.json({ skipped: true, message: 'Interval not reached yet' });
    }

    lease = await acquireParserLease();
    if (!lease) return NextResponse.json({ skipped: true, message: 'Парсер уже работает' });
    const startedAt = Date.now().toString();
    await prisma.setting.upsert({
      where: { key: 'maks_parser_last_run' },
      update: { value: startedAt },
      create: { key: 'maks_parser_last_run', value: startedAt },
    });

    const result = await maxParser.sync(lease, { trigger: 'auto' });
    const finishedAt = Date.now().toString();
    await prisma.setting.upsert({
      where: { key: 'maks_parser_last_run' },
      update: { value: finishedAt },
      create: { key: 'maks_parser_last_run', value: finishedAt },
    }).catch(() => {});
    return NextResponse.json(result);
  } catch (error) {
    if (lease) await releaseParserLease(lease, 'ERROR').catch(() => console.error('[ПАРСЕР] Не удалось снять блокировку'));
    return NextResponse.json({ success: false, message: String(error) }, { status: 500 });
  }
}
