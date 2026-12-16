'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Check, AlertTriangle, ChevronDown, ChevronUp, Plus, Trash2, Send } from 'lucide-react';
import type { Branding } from '@/lib/branding';
import {
  DEFAULT_SEO_SETTINGS,
  DEFAULT_SITE_URL,
  buildDefaultSeoDescription,
  buildDefaultSeoTitle,
  evaluateSeoAudit,
  parseSeoSettings,
  type SeoSettings,
} from '@/lib/seo';

interface SeoApiPayload {
  seo: SeoSettings;
  siteUrl: string;
  activeCategoriesCount: number;
  publicUrlsCount: number;
  message?: string;
  error?: string;
}

export function SeoSettingsSection({ brand, standalone = false }: { brand: Branding; standalone?: boolean }) {
  const [open, setOpen] = useState(standalone);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [sendingIndexNow, setSendingIndexNow] = useState(false);
  const [siteUrl, setSiteUrl] = useState(DEFAULT_SITE_URL);
  const [activeCategoriesCount, setActiveCategoriesCount] = useState(0);
  const [publicUrlsCount, setPublicUrlsCount] = useState(5);
  const [draft, setDraft] = useState<SeoSettings>(DEFAULT_SEO_SETTINGS);
  const [saved, setSaved] = useState<SeoSettings>(DEFAULT_SEO_SETTINGS);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [indexNowNotice, setIndexNowNotice] = useState<{ type: 'ok' | 'warn' | 'err'; text: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/admin/seo', { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('Не удалось загрузить настройки SEO.');
        const data = (await response.json()) as SeoApiPayload;
        if (controller.signal.aborted) return;
        const parsed = parseSeoSettings(data.seo, false);
        setDraft(parsed);
        setSaved(parsed);
        setSiteUrl(data.siteUrl || DEFAULT_SITE_URL);
        setActiveCategoriesCount(data.activeCategoriesCount || 0);
        setPublicUrlsCount(data.publicUrlsCount || 5);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Ошибка загрузки SEO.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, []);

  const hasChanges = JSON.stringify(draft) !== JSON.stringify(saved);

  const fallbackTitle = buildDefaultSeoTitle(brand.name, brand.tagline);
  const fallbackDescription = buildDefaultSeoDescription(brand.name, brand.description);

  const audit = useMemo(
    () =>
      evaluateSeoAudit({
        seo: draft,
        fallbackTitle,
        fallbackDescription,
        bodyText: `${brand.description} ${brand.welcomeText}`.trim(),
        hasCoverImage: true,
        activeCategoriesCount,
        siteUrl,
      }),
    [draft, fallbackTitle, fallbackDescription, brand.description, brand.welcomeText, activeCategoriesCount, siteUrl],
  );

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    setError('');
    setMessage('');
    setIndexNowNotice(null);
    let validated: SeoSettings;
    try {
      validated = parseSeoSettings(draft, true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Проверьте заполнение полей SEO.');
      return;
    }

    setSaving(true);
    try {
      const response = await fetch('/api/admin/seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'save', seo: validated }),
      });
      const data = (await response.json()) as SeoApiPayload;
      if (!response.ok) throw new Error(data.error || 'Не удалось сохранить настройки SEO.');
      const persisted = parseSeoSettings(data.seo, false);
      setDraft(persisted);
      setSaved(persisted);
      setSiteUrl(data.siteUrl || siteUrl);
      setActiveCategoriesCount(data.activeCategoriesCount ?? activeCategoriesCount);
      setPublicUrlsCount(data.publicUrlsCount ?? publicUrlsCount);
      setMessage(data.message || 'Настройки SEO сохранены.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Ошибка сохранения SEO.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSendIndexNow() {
    setIndexNowNotice(null);
    setError('');
    if (!saved.indexnowKey) {
      setIndexNowNotice({
        type: 'warn',
        text: 'Сначала придумайте и сохраните ключ быстрого обхода IndexNow в поле выше (8–64 латинских букв/цифр).',
      });
      return;
    }
    setSendingIndexNow(true);
    try {
      const response = await fetch('/api/admin/seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'indexnow' }),
      });
      const data = (await response.json()) as { submitted?: boolean; missingKey?: boolean; message?: string; error?: string };
      if (!response.ok) {
        setIndexNowNotice({
          type: data.missingKey ? 'warn' : 'err',
          text: data.message || data.error || 'Не удалось отправить запрос в IndexNow.',
        });
        return;
      }
      setIndexNowNotice({
        type: data.submitted ? 'ok' : 'warn',
        text: data.message || 'Запрос обработан.',
      });
    } catch {
      setIndexNowNotice({ type: 'err', text: 'Сетевая ошибка при отправке в IndexNow.' });
    } finally {
      setSendingIndexNow(false);
    }
  }

  function addFaqItem() {
    if (draft.faqItems.length >= 12) return;
    setDraft({ ...draft, faqItems: [...draft.faqItems, { question: '', answer: '' }] });
    setMessage('');
  }

  function updateFaqItem(index: number, field: 'question' | 'answer', value: string) {
    const next = draft.faqItems.map((item, idx) => (idx === index ? { ...item, [field]: value } : item));
    setDraft({ ...draft, faqItems: next });
    setMessage('');
  }

  function removeFaqItem(index: number) {
    setDraft({ ...draft, faqItems: draft.faqItems.filter((_, idx) => idx !== index) });
    setMessage('');
  }

  const effectiveTitleLength = (draft.seoTitle || fallbackTitle).trim().length;
  const effectiveDescLength = (draft.seoDescription || fallbackDescription).trim().length;

  return (
    <section aria-label="Поисковое продвижение (SEO)" className={standalone ? 'rounded-2xl border border-zinc-800 bg-zinc-900' : 'mt-8 rounded-2xl border border-zinc-800 bg-zinc-900'}>
      {!standalone && (
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          aria-expanded={open}
          className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left transition-colors hover:bg-zinc-800/60"
        >
          <div>
            <h2 className="text-base font-black text-white sm:text-lg">Поисковое продвижение (SEO)</h2>
            <p className="mt-1 text-xs text-zinc-400">
              Заголовки, описание, коды Яндекс и Google, быстрый обход IndexNow и аудит готовности ({audit.score} из {audit.total})
            </p>
          </div>
          <span className="flex shrink-0 items-center gap-2 text-xs font-bold uppercase text-zinc-300">
            <span>{open ? 'Свернуть' : 'Открыть'}</span>
            {open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          </span>
        </button>
      )}

      {(standalone || open) && (
        <div className={standalone ? 'p-5' : 'border-t border-zinc-800 p-5'}>
          {loading && <p role="status" className="mb-4 text-sm text-zinc-400">Загружаем настройки SEO…</p>}
          {error && <p role="alert" className="mb-4 rounded-xl border border-red-500 bg-red-950 p-3 text-sm text-red-100">{error}</p>}
          {message && <p role="status" className="mb-4 rounded-xl border border-green-600 bg-green-950 p-3 text-sm text-green-100">{message}</p>}

          <div className="grid items-start gap-6 lg:grid-cols-2">
            <form onSubmit={handleSave} className="space-y-4">
              <fieldset disabled={saving || loading} className="space-y-4 disabled:opacity-60">
                <label className="block text-sm font-bold text-white">
                  Поисковый заголовок (Title)
                  <input
                    type="text"
                    maxLength={120}
                    placeholder={`${brand.name} — ${brand.tagline || 'свежие заказы и работа'}`}
                    value={draft.seoTitle}
                    onChange={(event) => { setDraft({ ...draft, seoTitle: event.target.value }); setMessage(''); }}
                    className="mt-2 block w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2.5 text-sm font-normal text-white"
                  />
                  <span className="mt-1 block text-xs font-normal text-zinc-400">
                    Сейчас: {effectiveTitleLength} симв. Оптимально: 45–75 символов. Если оставить пустым, используется название бренда.
                  </span>
                </label>

                <label className="block text-sm font-bold text-white">
                  Поисковое описание (Description)
                  <textarea
                    rows={3}
                    maxLength={260}
                    placeholder={brand.description}
                    value={draft.seoDescription}
                    onChange={(event) => { setDraft({ ...draft, seoDescription: event.target.value }); setMessage(''); }}
                    className="mt-2 block w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2.5 text-sm font-normal text-white"
                  />
                  <span className="mt-1 block text-xs font-normal text-zinc-400">
                    Сейчас: {effectiveDescLength} симв. Оптимально: 120–160 символов. Если пусто, используется описание бренда.
                  </span>
                </label>

                <label className="block text-sm font-bold text-white">
                  Ключевые фразы (через запятую)
                  <input
                    type="text"
                    maxLength={400}
                    placeholder="заказы для мастеров, подработка, грузчики, ремонт, вакансии"
                    value={draft.keywords}
                    onChange={(event) => { setDraft({ ...draft, keywords: event.target.value }); setMessage(''); }}
                    className="mt-2 block w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2.5 text-sm font-normal text-white"
                  />
                </label>

                <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-4 space-y-3">
                  <p className="text-xs font-bold uppercase tracking-wider text-zinc-300">Быстрый обход (IndexNow)</p>
                  <label className="block text-sm font-bold text-white">
                    Ключ IndexNow
                    <input
                      type="text"
                      maxLength={64}
                      placeholder="Например: podelam-2026-seo-key"
                      value={draft.indexnowKey}
                      onChange={(event) => { setDraft({ ...draft, indexnowKey: event.target.value }); setMessage(''); }}
                      className="mt-2 block w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm font-mono font-normal text-white"
                    />
                    <span className="mt-1 block text-xs font-normal text-zinc-400">
                      От 8 до 64 латинских букв, цифр и дефисов. Достаточно придумать и сохранить один ключ — сайт сам отдаст файл подтверждения и начнёт оповещать Яндекс и партнёров IndexNow.
                    </span>
                  </label>
                  <button
                    type="button"
                    onClick={handleSendIndexNow}
                    disabled={sendingIndexNow || loading}
                    className="inline-flex items-center gap-2 rounded-lg border border-zinc-600 bg-zinc-900 px-3.5 py-2 text-xs font-bold text-white transition-colors hover:border-accent hover:text-accent disabled:opacity-50"
                  >
                    <Send size={13} />
                    <span>{sendingIndexNow ? 'Отправляем…' : `Отправить страницы на быстрый переобход (${publicUrlsCount})`}</span>
                  </button>
                  {indexNowNotice && (
                    <p
                      role="status"
                      className={`rounded-lg border p-2.5 text-xs ${
                        indexNowNotice.type === 'ok'
                          ? 'border-green-700 bg-green-950/60 text-green-200'
                          : indexNowNotice.type === 'warn'
                            ? 'border-yellow-700 bg-yellow-950/50 text-yellow-200'
                            : 'border-red-700 bg-red-950/60 text-red-200'
                      }`}
                    >
                      {indexNowNotice.text}
                    </p>
                  )}
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block text-xs font-bold text-zinc-200">
                    Код Яндекс Вебмастера
                    <input
                      type="text"
                      maxLength={128}
                      placeholder="Из meta yandex-verification"
                      value={draft.yandexVerification}
                      onChange={(event) => { setDraft({ ...draft, yandexVerification: event.target.value }); setMessage(''); }}
                      className="mt-1.5 block w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-mono font-normal text-white"
                    />
                  </label>

                  <label className="block text-xs font-bold text-zinc-200">
                    Код Google Search Console
                    <input
                      type="text"
                      maxLength={128}
                      placeholder="Из meta google-site-verification"
                      value={draft.googleVerification}
                      onChange={(event) => { setDraft({ ...draft, googleVerification: event.target.value }); setMessage(''); }}
                      className="mt-1.5 block w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-mono font-normal text-white"
                    />
                  </label>

                  <label className="block text-xs font-bold text-zinc-200">
                    Номер счётчика Яндекс Метрики
                    <input
                      type="text"
                      maxLength={12}
                      placeholder="Например: 98765432"
                      value={draft.yandexMetrikaId}
                      onChange={(event) => { setDraft({ ...draft, yandexMetrikaId: event.target.value }); setMessage(''); }}
                      className="mt-1.5 block w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-mono font-normal text-white"
                    />
                  </label>

                  <label className="block text-xs font-bold text-zinc-200">
                    Google Analytics 4 (GA4)
                    <input
                      type="text"
                      maxLength={32}
                      placeholder="G-XXXXXXXXXX"
                      value={draft.ga4Id}
                      onChange={(event) => { setDraft({ ...draft, ga4Id: event.target.value }); setMessage(''); }}
                      className="mt-1.5 block w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-mono font-normal text-white"
                    />
                  </label>
                </div>

                <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold uppercase tracking-wider text-zinc-300">Вопросы и ответы (FAQ для сниппета)</p>
                    <button
                      type="button"
                      onClick={addFaqItem}
                      disabled={draft.faqItems.length >= 12}
                      className="inline-flex items-center gap-1 rounded border border-zinc-700 px-2 py-1 text-[11px] font-bold text-zinc-200 hover:border-zinc-500 disabled:opacity-40"
                    >
                      <Plus size={12} />
                      <span>Добавить</span>
                    </button>
                  </div>
                  {draft.faqItems.length === 0 ? (
                    <p className="text-xs text-zinc-500">Добавьте от 3 вопросов и ответов, чтобы поисковики могли показывать расширенный блок FAQ.</p>
                  ) : (
                    <div className="space-y-3">
                      {draft.faqItems.map((item, idx) => (
                        <div key={idx} className="space-y-2 rounded-lg border border-zinc-800 bg-zinc-900 p-3">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-bold text-zinc-400">Вопрос {idx + 1}</span>
                            <button
                              type="button"
                              onClick={() => removeFaqItem(idx)}
                              className="text-zinc-500 hover:text-red-400"
                              aria-label={`Удалить вопрос ${idx + 1}`}
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                          <input
                            type="text"
                            maxLength={180}
                            placeholder="Например: Как получить свежие заказы в своём городе?"
                            value={item.question}
                            onChange={(event) => updateFaqItem(idx, 'question', event.target.value)}
                            className="block w-full rounded border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-white"
                          />
                          <textarea
                            rows={2}
                            maxLength={600}
                            placeholder="Короткий и понятный ответ"
                            value={item.answer}
                            onChange={(event) => updateFaqItem(idx, 'answer', event.target.value)}
                            className="block w-full rounded border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-white"
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={saving || loading || !hasChanges}
                  className="block w-full rounded-lg bg-accent px-5 py-3.5 text-sm font-black text-black hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {saving ? 'Сохраняем…' : !hasChanges && message ? 'Сохранено' : 'Сохранить настройки SEO'}
                </button>
              </fieldset>
            </form>

            <div className="space-y-4">
              <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-black text-white">Аудит поисковой готовности</h3>
                  <span className="rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-xs font-black text-accent">
                    Готовность к поиску: {audit.score} из {audit.total}
                  </span>
                </div>
                <ul className="mt-3 space-y-2">
                  {audit.items.map((item) => (
                    <li key={item.id} className="flex items-start gap-2.5 rounded-lg border border-zinc-800/80 bg-zinc-900/60 p-2.5 text-xs">
                      {item.ok ? (
                        <Check size={15} className="mt-0.5 shrink-0 text-green-500" aria-label="Выполнено" />
                      ) : (
                        <AlertTriangle size={15} className="mt-0.5 shrink-0 text-yellow-400" aria-label="Требует внимания" />
                      )}
                      <div className="min-w-0">
                        <p className="font-bold text-zinc-100">{item.label}</p>
                        <p className="mt-0.5 text-zinc-400">{item.detail}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-4 text-xs text-zinc-300">
                <h3 className="text-sm font-black text-white">Памятка по подключению</h3>
                <ol className="mt-3 list-decimal space-y-1.5 pl-4 leading-relaxed text-zinc-400">
                  <li>Яндекс Вебмастер: скопируйте код из мета-тега подтверждения, вставьте выше и укажите карту сайта.</li>
                  <li>Google Search Console: вставьте код подтверждения из мета-тега, подтвердите права и добавьте карту сайта.</li>
                  <li>Яндекс Метрика и GA4: впишите номер счётчика (только цифры) или идентификатор G-XXXXXXXXXX.</li>
                  <li>IndexNow: придумайте один ключ из 8–64 латинских букв/цифр и сохраните — проверочный файл откроется сам.</li>
                </ol>
                <div className="mt-3 space-y-1 rounded-lg border border-zinc-800 bg-zinc-900 p-3 font-mono text-[11px] text-zinc-300">
                  <p className="break-all">Карта сайта: {siteUrl}/sitemap.xml</p>
                  <p className="break-all">Правила роботов: {siteUrl}/robots.txt</p>
                  {saved.indexnowKey && (
                    <p className="break-all text-green-400">Файл IndexNow: {siteUrl}/{saved.indexnowKey}.txt</p>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
