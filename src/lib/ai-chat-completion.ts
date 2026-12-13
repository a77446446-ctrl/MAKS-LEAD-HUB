export type AiChatMessage = { role: 'system' | 'user'; content: string };

export type AiChatCompletion = { content: string; totalTokens: number | null };

export function readAiChatCompletion(value: unknown): AiChatCompletion | null {
  const payload = value as { choices?: { message?: { content?: unknown } }[]; usage?: { total_tokens?: unknown } } | null;
  if (!Array.isArray(payload?.choices)) return null;
  const count = payload?.usage?.total_tokens;
  const totalTokens = typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? count : null;
  for (const choice of payload.choices) {
    const content = choice?.message?.content;
    if (typeof content === 'string' && content.trim()) return { content: content.trim(), totalTokens };
  }
  return null;
}
