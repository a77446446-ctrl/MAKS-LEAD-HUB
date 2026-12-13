/** Остаток до следующего прохода в секундах по часам сервера. */
export function remainingParserSeconds(lastRunMs: number, intervalSeconds: number, serverNowMs: number): number {
  if (lastRunMs <= 0) return 0;
  const elapsedSeconds = Math.max(0, Math.floor((serverNowMs - lastRunMs) / 1000));
  return Math.max(0, intervalSeconds - elapsedSeconds);
}
