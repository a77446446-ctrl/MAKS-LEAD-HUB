import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTs } from './helpers/load-ts.mjs';

test('DeepSeek сохраняет проверенный ключ, а сохранённый ключ открывает только администратору с адреса приложения', async t => {
  const origin = 'https://app.example';
  const secrets = loadTs('src/lib/security/secret-mask.ts', {});
  const ai = loadTs('src/lib/ai-analysis-settings.ts', {});
  let saved = 'sk-previous';
  let authorization;
  let writes = 0;
  let admin = true;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, ai.DEEPSEEK_COMPLETIONS_URL);
    authorization = options.headers.Authorization;
    assert.equal(JSON.parse(options.body).model, ai.DEEPSEEK_MODEL);
    return new Response(null, { status: authorization === 'Bearer sk-invalid' ? 401 : 200 });
  });
  const route = loadTs('src/app/api/admin/settings/verify-ai/route.ts', {
    'next/server': { NextResponse: { json: Response.json } },
    '@/lib/auth/admin-guard': { adminGuard: async () => admin ? null : new Response(null, { status: 403 }) },
    '@/lib/bounded-json': loadTs('src/lib/bounded-json.ts', {}),
    '@/lib/prisma': { prisma: { setting: {
      findUnique: async () => saved === null ? null : { value: saved },
      upsert: async ({ update, create }) => {
        assert.equal(update.value, create.value);
        saved = update.value;
        writes += 1;
      },
    } } },
    '@/lib/same-app-origin': loadTs('src/lib/same-app-origin.ts', { '@/lib/app-origin': { getAppOrigin: () => origin } }),
    '@/lib/security/secret-mask': secrets,
    '@/lib/ai-analysis-settings': ai,
  });
  const post = (body, requestOrigin = origin) => route.POST(new Request(`${origin}/api/admin/settings/verify-ai`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: requestOrigin }, body: JSON.stringify(body),
  }));

  assert.equal((await (await post({ action: 'connect', apiKey: 'sk-invalid' })).json()).success, false);
  assert.equal(saved, 'sk-previous');
  assert.equal((await post({ action: 'connect', apiKey: secrets.SECRET_MASK })).status, 400);
  const connected = await (await post({ action: 'connect', apiKey: ' sk-new ' })).json();
  assert.deepEqual(connected, { success: true, message: 'Ключ проверен и сохранён.' });
  assert.equal(saved, 'sk-new');
  assert.equal((await (await post({ action: 'verify', apiKey: secrets.SECRET_MASK })).json()).success, true);
  assert.equal(authorization, 'Bearer sk-new');
  assert.equal(writes, 1);

  admin = false;
  assert.equal((await post({ action: 'reveal' })).status, 403);
  admin = true;
  assert.equal((await post({ action: 'reveal' }, 'https://other.example')).status, 403);
  const revealed = await post({ action: 'reveal' });
  assert.equal(revealed.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(await revealed.json(), { apiKey: 'sk-new' });
  saved = null;
  assert.equal((await post({ action: 'reveal' })).status, 404);
});
