type SettingRow = { key: string; value: string };

class RetryableSettingsLoadError extends Error {}

async function readSettings(url: string, signal: AbortSignal, timeoutMs: number): Promise<SettingRow[]> {
  const deadline = AbortSignal.timeout(timeoutMs);
  const requestSignal = AbortSignal.any([signal, deadline]);
  try {
    const response = await fetch(url, { cache: 'no-store', signal: requestSignal });
    if (!response.ok) {
      if (response.status === 401) throw new Error('Сессия истекла. Войдите повторно.');
      if (response.status === 403) throw new Error('Нет доступа к настройкам администратора.');
      if (response.status === 500) {
        const body = await response.json().catch(() => null);
        const reason = body?.error === 'Не удалось проверить права администратора'
          ? 'Сервер не смог проверить права администратора'
          : body?.error === 'Не удалось прочитать настройки из базы'
            ? 'Сервер не смог прочитать настройки из базы'
            : 'Произошла внутренняя ошибка сервера';
        throw new RetryableSettingsLoadError(`${reason} (HTTP 500). Повторите загрузку.`);
      }
      const message = `Не удалось прочитать настройки. Сервер вернул HTTP ${response.status}.`;
      if ([502, 503, 504].includes(response.status)) throw new RetryableSettingsLoadError(message);
      throw new Error(message);
    }
    const rows: unknown = await response.json();
    requestSignal.throwIfAborted();
    if (!Array.isArray(rows) || !rows.every((row) => row && typeof row.key === 'string' && typeof row.value === 'string')) {
      throw new Error('Сервер вернул настройки в неожиданном формате.');
    }
    return rows;
  } catch (error) {
    signal.throwIfAborted();
    if (deadline.aborted || (error instanceof Error && error.name === 'TimeoutError')) {
      throw new RetryableSettingsLoadError('Сервер не успел загрузить настройки. Попробуйте ещё раз.');
    }
    if (error instanceof Error && error.name === 'AbortError') {
      throw new RetryableSettingsLoadError('Загрузка настроек прервалась. Попробуйте ещё раз.');
    }
    if (error instanceof TypeError) {
      throw new RetryableSettingsLoadError('Не удалось подключиться к серверу настроек. Попробуйте ещё раз.');
    }
    if (error instanceof SyntaxError) throw new Error('Сервер вернул настройки в неожиданном формате.');
    throw error;
  }
}

export async function loadAdminSettings(signal: AbortSignal, runtimeOnly = false): Promise<SettingRow[]> {
  signal.throwIfAborted();
  if (runtimeOnly) return readSettings('/api/admin/settings?runtime=true', signal, 12_000);

  const url = '/api/admin/settings?view=base';
  try {
    return await readSettings(url, signal, 10_000);
  } catch (error) {
    signal.throwIfAborted();
    if (!(error instanceof RetryableSettingsLoadError)) throw error;
    return readSettings(url, signal, 15_000);
  }
}
