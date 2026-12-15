// Единая точка запуска не создаёт отдельный Node-процесс на каждый файл в Windows CI.
await import('./security-foundation.test.mjs');
await import('./admin-rbac.test.mjs');
await import('./dev-api-security.test.mjs');
await import('./api-security.test.mjs');
await import('./auth-security.test.mjs');
await import('./user-access-flow.test.mjs');
await import('./user-management.test.mjs');
await import('./lead-date.test.mjs');
await import('./lead-category.test.mjs');
await import('./lead-quality.test.mjs');
await import('./max-bot-stage-2.test.mjs');
await import('./cron-bot-reliability.test.mjs');
await import('./image-upload-security.test.mjs');
await import('./parser-stage-3.test.mjs');
await import('./auth-qr-regression.test.mjs');
await import('./runtime-and-settings-regression.test.mjs');
await import('./chat-discovery-stage-4.test.mjs');
await import('./legal-stage-5.test.mjs');
await import('./yookassa-stage-6.test.mjs');

await import('./lead-presentation.test.mjs');
await import('./lead-display-regression.test.mjs');

await import('./telegram-auth.test.mjs');
await import('./branding.test.mjs');
await import('./ai-provider.test.mjs');
await import('./deepseek-settings.test.mjs');
await import('./position-api.test.mjs');
await import('./commerce-sync.test.mjs');
await import('./masterslot-feed.test.mjs');
await import('./settings-persistence.test.mjs');
await import('./settings-save.test.mjs');
await import('./lead-media-feed.test.mjs');
await import('./seo.test.mjs');
