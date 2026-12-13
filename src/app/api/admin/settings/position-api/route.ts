import { NextRequest, NextResponse } from 'next/server';
import { adminGuard } from '@/lib/auth/admin-guard';
import { readBoundedJson } from '@/lib/bounded-json';
import {
  decryptPositionApiConfig,
  encryptPositionApiConfig,
  getPositionApiBalance,
  getPositionApiModels,
  isPositionApiKey,
  isPositionApiModel,
  PositionApiError,
  testPositionApiModel,
  type PositionApiConfig,
  type PositionApiKeyStatus,
} from '@/lib/position-api';
import { prisma } from '@/lib/prisma';
import { isSameAppOrigin } from '@/lib/same-app-origin';
import { POSITION_API_SETTING_KEY } from '@/lib/security/secret-mask';

export const dynamic = 'force-dynamic';
const setting = { key: POSITION_API_SETTING_KEY };

function json(data: object, status = 200) {
  return NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

async function readBalance(apiKey: string) {
  try {
    return { balance: await getPositionApiBalance(apiKey) };
  } catch (error) {
    if (!(error instanceof PositionApiError)) throw error;
    return { balance: null, balanceError: `Не удалось получить остаток токенов. ${error.message}` };
  }
}

async function readCatalog(apiKey: string) {
  try {
    return { models: await getPositionApiModels(apiKey), failure: null };
  } catch (error) {
    if (!(error instanceof PositionApiError)) throw error;
    return { models: [], failure: error };
  }
}

function catalogError(failure: PositionApiError) {
  return `Не удалось загрузить список моделей. ${failure.message}`;
}

function keyStatusFromCatalog(failure: PositionApiError | null): PositionApiKeyStatus {
  switch (failure?.providerStatus) {
    case 401: return 'inactive';
    case 402: return 'no-funds';
    case 403: return 'restricted';
    default: return failure ? 'unavailable' : 'active';
  }
}

async function saveConfig(config: PositionApiConfig, current: { value: string } | null) {
  const value = encryptPositionApiConfig(config);
  const result = current
    ? await prisma.setting.updateMany({ where: { ...setting, value: current.value }, data: { value } })
    : await prisma.setting.createMany({ data: { ...setting, value }, skipDuplicates: true });
  return result.count > 0;
}

export async function GET(request?: NextRequest) {
  const denied = await adminGuard();
  if (denied) return denied;

  try {
    const statusOnly = request?.nextUrl.searchParams.get('status') === '1';
    const current = await prisma.setting.findUnique({ where: setting, select: { value: true } });
    const balanceOnly = request?.nextUrl.searchParams.get('balance') === '1';
    if (!current) {
      if (statusOnly) return json({ keyStatus: 'inactive' });
      return balanceOnly
        ? json({ balance: null, balanceError: 'API-ключ PositionAPI ещё не сохранён.' })
        : json({ configured: false, model: null, models: [] });
    }

    let config;
    try {
      config = decryptPositionApiConfig(current.value);
    } catch {
      const error = 'Сохранённый ключ не удалось открыть. Введите ключ повторно.';
      if (statusOnly) return json({ keyStatus: 'unavailable' });
      if (balanceOnly) return json({ balance: null, balanceError: error });
      return json({
        configured: true,
        model: null,
        models: [],
        keyUnreadable: true,
        error,
      });
    }

    if (statusOnly) {
      const { failure } = await readCatalog(config.apiKey);
      return json({ keyStatus: keyStatusFromCatalog(failure) });
    }
    if (balanceOnly) return json(await readBalance(config.apiKey));

    const [catalog, balance] = await Promise.all([
      readCatalog(config.apiKey),
      readBalance(config.apiKey),
    ]);
    return json({
      configured: true,
      model: config.model,
      models: catalog.models,
      keyStatus: keyStatusFromCatalog(catalog.failure),
      ...(config.modelTestedAt ? { modelTestedAt: config.modelTestedAt } : {}),
      ...(catalog.failure ? { error: catalogError(catalog.failure) } : {}),
      ...balance,
    });
  } catch {
    return json({ error: 'Не удалось загрузить настройки PositionAPI.' }, 500);
  }
}

export async function POST(request: NextRequest) {
  const denied = await adminGuard();
  if (denied) return denied;
  if (!isSameAppOrigin(request)) return json({ error: 'Запрос с другого сайта запрещён.' }, 403);

  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
    return json({ error: 'Ожидается запрос в формате JSON.' }, 415);
  }
  const body = await readBoundedJson(request, 4096).catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return json({ error: 'Некорректный запрос.' }, 400);
  }
  if (body.action !== 'connect' && body.action !== 'connect-with-model' && body.action !== 'save-model' && body.action !== 'test-model' && body.action !== 'reveal') {
    return json({ error: 'Неизвестное действие.' }, 400);
  }

  try {
    if (body.action === 'reveal') {
      const current = await prisma.setting.findUnique({ where: setting, select: { value: true } });
      if (!current) return json({ error: 'API-ключ PositionAPI ещё не сохранён.' }, 404);
      try {
        return json({ apiKey: decryptPositionApiConfig(current.value).apiKey });
      } catch {
        return json({ error: 'Сохранённый ключ не удалось открыть. Введите ключ повторно.' }, 409);
      }
    }

    if (body.action === 'connect' || body.action === 'connect-with-model') {
      const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : null;
      if (!isPositionApiKey(apiKey)) return json({ error: 'Введите API-ключ PositionAPI.' }, 400);

      const current = await prisma.setting.findUnique({ where: setting, select: { value: true } });
      if (body.action === 'connect-with-model') {
        const model = body.model;
        if (!isPositionApiModel(model)) return json({ error: 'Выберите модель PositionAPI.' }, 400);
        const [totalTokens, catalog] = await Promise.all([testPositionApiModel(apiKey, model), readCatalog(apiKey)]);
        const modelTestedAt = new Date().toISOString();
        if (!(await saveConfig({ apiKey, model, modelTestedAt }, current))) {
          return json({ error: 'Настройки уже изменились. Обновите страницу.' }, 409);
        }
        return json({
          configured: true,
          model,
          models: catalog.models,
          modelTestedAt,
          ...(catalog.failure ? { error: catalogError(catalog.failure) } : {}),
          totalTokens,
        });
      }

      const [catalog, balance] = await Promise.all([readCatalog(apiKey), readBalance(apiKey)]);
      if (catalog.failure) {
        const canTestModel = Boolean(balance.balance);
        const confirmedBalance = canTestModel ? 'Баланс ключа получен. Укажите модель для проверки ключа. ' : '';
        return json({ error: `${catalogError(catalog.failure)} ${confirmedBalance}Ключ не сохранён.`, canTestModel }, catalog.failure.status);
      }

      let model = null;
      if (current) {
        try {
          const previousModel = decryptPositionApiConfig(current.value).model;
          if (previousModel && catalog.models.includes(previousModel)) model = previousModel;
        } catch {
          // Повторное подключение заменяет запись, которую больше нельзя расшифровать.
        }
      }
      if (!(await saveConfig({ apiKey, model }, current))) {
        return json({ error: 'Настройки уже изменились. Обновите страницу.' }, 409);
      }
      return json({ configured: true, model, models: catalog.models, ...balance });
    }

    const current = await prisma.setting.findUnique({ where: setting, select: { value: true } });
    if (!current) return json({ error: 'Сначала подключите API-ключ PositionAPI.' }, 409);
    const config = decryptPositionApiConfig(current.value);

    if (body.action === 'test-model') {
      if (!config.model || config.model !== body.model) {
        return json({ error: 'Сохраните выбранную модель перед проверкой.' }, 409);
      }
      const totalTokens = await testPositionApiModel(config.apiKey, config.model);
      const modelTestedAt = new Date().toISOString();
      if (!(await saveConfig({ ...config, modelTestedAt }, current))) {
        return json({ error: 'Настройки уже изменились. Обновите страницу.' }, 409);
      }
      return json({ success: true, totalTokens, modelTestedAt });
    }

    if (!isPositionApiModel(body.model)) return json({ error: 'Выберите модель PositionAPI.' }, 400);
    const models = await getPositionApiModels(config.apiKey);
    if (!models.includes(body.model)) {
      return json({ error: 'Выбранная модель недоступна для этого ключа.' }, 422);
    }

    if (config.model === body.model) {
      return json({ configured: true, model: body.model, models, modelTestedAt: config.modelTestedAt ?? null });
    }
    if (!(await saveConfig({ apiKey: config.apiKey, model: body.model }, current))) {
      return json({ error: 'Настройки уже изменились. Обновите страницу.' }, 409);
    }
    return json({ configured: true, model: body.model, models, modelTestedAt: null });
  } catch (error) {
    if (error instanceof PositionApiError) return json({ error: error.message }, error.status);
    return json({ error: 'Не удалось обновить настройки PositionAPI.' }, 500);
  }
}
