import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTs } from './helpers/load-ts.mjs';

test('администратор подключает PositionAPI, сохраняет модель и проверяет её после чтения из базы', async t => {
  const oldSecret = process.env.AUTH_SESSION_SECRET;
  process.env.AUTH_SESSION_SECRET = 'position-api-test-session-secret-123456';
  t.after(() => {
    if (oldSecret === undefined) delete process.env.AUTH_SESSION_SECRET;
    else process.env.AUTH_SESSION_SECRET = oldSecret;
  });

  const provider = loadTs('src/lib/position-api.ts', {
    'server-only': {}, '@/lib/ai-chat-completion': loadTs('src/lib/ai-chat-completion.ts', {}),
  });
  const secrets = loadTs('src/lib/security/secret-mask.ts', {});
  const settings = new Map();
  const apiKey = 'sk-test-position-api';
  const newKey = 'sk-test-position-api-replacement';
  const model = 'deepseek-v4-pro';
  const balance = { quota: 100_000_000, used: 29_484_884, remaining: 70_515_116 };
  let balanceResponse = { tokens: balance, loyalty: { affCode: 'private' } };
  let testRequests = 0;
  let catalogRequests = 0;
  let catalogStatus = 200;
  let modelStatus = 200;
  let models = [model];
  let testedKey = null;
  let updateInParallel = null;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.redirect, 'error');
    if (url === 'https://positionapi.top/api/check') {
      assert.equal(options.method, 'POST');
      assert.equal(options.headers.Authorization, undefined);
      assert.ok([apiKey, newKey].includes(JSON.parse(options.body).key));
      return Response.json(balanceResponse);
    }
    assert.ok([`Bearer ${apiKey}`, `Bearer ${newKey}`].includes(options.headers.Authorization));
    if (url === 'https://positionapi.top/v1/models') {
      catalogRequests += 1;
      assert.equal(options.method, 'GET');
      if (catalogStatus !== 200) return Response.json({ error: options.headers.Authorization }, { status: catalogStatus });
      return Response.json({ data: [...models.map(id => ({ id })), { id: model }, { id: 'недопустимое имя' }] });
    }
    assert.equal(url, 'https://positionapi.top/v1/chat/completions');
    const request = JSON.parse(options.body);
    assert.equal(request.model, model);
    assert.deepEqual(request.thinking, { type: 'disabled' });
    testRequests += 1;
    testedKey = options.headers.Authorization;
    if (updateInParallel) settings.set(secrets.POSITION_API_SETTING_KEY, { value: updateInParallel });
    if (modelStatus !== 200) return Response.json({ error: testedKey }, { status: modelStatus });
    return Response.json({ choices: [{ message: { content: 'OK' } }], usage: { total_tokens: 23 } });
  });

  const prisma = { setting: {
    findUnique: async ({ where }) => settings.get(where.key),
    createMany: async ({ data, skipDuplicates }) => {
      assert.equal(skipDuplicates, true);
      if (settings.has(data.key)) return { count: 0 };
      settings.set(data.key, data);
      return { count: 1 };
    },
    updateMany: async ({ where, data }) => {
      if (settings.get(where.key)?.value !== where.value) return { count: 0 };
      settings.set(where.key, data);
      return { count: 1 };
    },
  } };
  const origin = 'https://app.example';
  let denied = false;
  const route = loadTs('src/app/api/admin/settings/position-api/route.ts', {
    'next/server': { NextResponse: { json: Response.json } },
    '@/lib/auth/admin-guard': { adminGuard: async () => denied ? new Response(null, { status: 403 }) : null },
    '@/lib/bounded-json': loadTs('src/lib/bounded-json.ts', {}),
    '@/lib/position-api': provider,
    '@/lib/prisma': { prisma },
    '@/lib/same-app-origin': loadTs('src/lib/same-app-origin.ts', { '@/lib/app-origin': { getAppOrigin: () => origin } }),
    '@/lib/security/secret-mask': secrets,
  });
  const post = (body, requestOrigin = origin) => route.POST(new Request(`${origin}/api/admin/settings/position-api`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: requestOrigin }, body: JSON.stringify(body),
  }));

  assert.deepEqual(await (await route.GET()).json(), { configured: false, model: null, models: [] });
  denied = true;
  assert.equal((await route.GET()).status, 403);
  assert.equal((await post({ action: 'connect', apiKey })).status, 403);
  assert.equal((await post({ action: 'reveal' })).status, 403);
  denied = false;
  assert.equal((await post({ action: 'connect', apiKey }, 'https://other.example')).status, 403);
  assert.equal((await post({ action: 'reveal' }, 'https://other.example')).status, 403);
  assert.equal((await post({ action: 'reveal' })).status, 404);
  assert.equal((await post({ action: 'connect', apiKey: 'x'.repeat(4096) })).status, 400);
  assert.equal(settings.size, 0);

  const connection = await post({ action: 'connect', apiKey });
  assert.equal(connection.status, 200);
  assert.deepEqual(await connection.json(), { configured: true, model: null, models: [model], balance });
  const revealed = await post({ action: 'reveal' });
  assert.equal(revealed.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(await revealed.json(), { apiKey });
  assert.equal((await post({ action: 'test-model', model })).status, 409);
  assert.equal((await post({ action: 'save-model', model: 'несуществующая' })).status, 400);
  assert.equal((await post({ action: 'save-model', model: 'different-model' })).status, 422);
  assert.equal((await post({ action: 'save-model', model })).status, 200);

  const stored = settings.get(secrets.POSITION_API_SETTING_KEY).value;
  assert.equal(stored.includes(apiKey), false);
  assert.deepEqual(provider.decryptPositionApiConfig(stored), { apiKey, model });
  const config = await route.GET();
  assert.equal(config.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(await config.json(), { configured: true, model, models: [model], keyStatus: 'active', balance });
  const catalogsBeforeBalance = catalogRequests;
  const balanceRequest = { nextUrl: new URL(`${origin}/api/admin/settings/position-api?balance=1`) };
  assert.deepEqual(await (await route.GET(balanceRequest)).json(), { balance });
  assert.equal(catalogRequests, catalogsBeforeBalance);
  const tested = await (await post({ action: 'test-model', model })).json();
  assert.equal(Number.isFinite(Date.parse(tested.modelTestedAt)), true);
  assert.deepEqual(tested, { success: true, totalTokens: 23, modelTestedAt: tested.modelTestedAt });
  assert.equal(testRequests, 1);

  const statusRequest = { nextUrl: new URL(`${origin}/api/admin/settings/position-api?status=1`) };
  const fetchCountBeforeStatus = globalThis.fetch.mock.callCount();
  const catalogCountBeforeStatus = catalogRequests;
  for (const [httpStatus, keyStatus] of [
    [200, 'active'], [401, 'inactive'], [403, 'restricted'], [402, 'no-funds'],
    [503, 'unavailable'], [429, 'unavailable'], [200, 'active'],
  ]) {
    catalogStatus = httpStatus;
    const status = await route.GET(statusRequest);
    assert.equal(status.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(await status.json(), { keyStatus });
  }
  assert.equal(catalogRequests - catalogCountBeforeStatus, 7);
  assert.equal(globalThis.fetch.mock.callCount() - fetchCountBeforeStatus, 7);
  assert.equal(testRequests, 1);

  balanceResponse = { tokens: null };
  assert.deepEqual(await (await route.GET()).json(), {
    configured: true, model, models: [model], keyStatus: 'active', balance: null, modelTestedAt: tested.modelTestedAt,
  });
  balanceResponse = { tokens: { ...balance, remaining: -1 } };
  assert.deepEqual(await (await route.GET()).json(), {
    configured: true, model, models: [model], keyStatus: 'active', balance: null,
    modelTestedAt: tested.modelTestedAt,
    balanceError: 'Не удалось получить остаток токенов. PositionAPI вернул некорректный остаток токенов.',
  });

  balanceResponse = { tokens: balance };
  const normalReplacement = await post({ action: 'connect', apiKey: newKey });
  assert.deepEqual(await normalReplacement.json(), { configured: true, model, models: [model], balance });
  assert.deepEqual(provider.decryptPositionApiConfig(settings.get(secrets.POSITION_API_SETTING_KEY).value), { apiKey: newKey, model });

  catalogStatus = 403;
  const failedConnection = await post({ action: 'connect', apiKey });
  assert.equal(failedConnection.status, 422);
  const { error, canTestModel } = await failedConnection.json();
  assert.match(error, /список моделей.*HTTP 403.*Баланс ключа получен/);
  assert.equal(canTestModel, true);
  assert.equal(error.includes(apiKey), false);
  assert.equal(testRequests, 1);
  assert.deepEqual(provider.decryptPositionApiConfig(settings.get(secrets.POSITION_API_SETTING_KEY).value), { apiKey: newKey, model });

  assert.equal((await post({ action: 'connect-with-model', apiKey, model }, 'https://other.example')).status, 403);
  assert.equal((await post({ action: 'connect-with-model', apiKey, model: 'неверная модель' })).status, 400);
  modelStatus = 403;
  const rejectedModelTest = await post({ action: 'connect-with-model', apiKey, model });
  assert.equal(rejectedModelTest.status, 422);
  const modelError = (await rejectedModelTest.json()).error;
  assert.match(modelError, /запрос к модели \(HTTP 403\)/);
  assert.equal(modelError.includes(apiKey), false);
  assert.deepEqual(provider.decryptPositionApiConfig(settings.get(secrets.POSITION_API_SETTING_KEY).value), { apiKey: newKey, model });

  modelStatus = 200;
  updateInParallel = provider.encryptPositionApiConfig({ apiKey: newKey, model });
  assert.equal((await post({ action: 'connect-with-model', apiKey, model })).status, 409);
  assert.equal(settings.get(secrets.POSITION_API_SETTING_KEY).value, updateInParallel);
  updateInParallel = null;

  const modelConnection = await post({ action: 'connect-with-model', apiKey, model });
  assert.equal(modelConnection.status, 200);
  const testedReplacement = await modelConnection.json();
  assert.equal(Number.isFinite(Date.parse(testedReplacement.modelTestedAt)), true);
  assert.deepEqual(testedReplacement, {
    configured: true, model, models: [], totalTokens: 23,
    modelTestedAt: testedReplacement.modelTestedAt,
    error: 'Не удалось загрузить список моделей. PositionAPI отказал в доступе (HTTP 403). Проверьте ограничения ключа.',
  });
  assert.equal(testedKey, `Bearer ${apiKey}`);
  assert.deepEqual(provider.decryptPositionApiConfig(settings.get(secrets.POSITION_API_SETTING_KEY).value), {
    apiKey, model, modelTestedAt: testedReplacement.modelTestedAt,
  });
  assert.deepEqual(await (await route.GET(balanceRequest)).json(), { balance });

  catalogStatus = 200;
  const sameModel = await post({ action: 'save-model', model });
  assert.equal((await sameModel.json()).modelTestedAt, testedReplacement.modelTestedAt);
  const otherModel = 'deepseek-v4-flash';
  models = [model, otherModel];
  const changed = await post({ action: 'save-model', model: otherModel });
  assert.equal((await changed.json()).modelTestedAt, null);
  assert.deepEqual(provider.decryptPositionApiConfig(settings.get(secrets.POSITION_API_SETTING_KEY).value), { apiKey, model: otherModel });
});
