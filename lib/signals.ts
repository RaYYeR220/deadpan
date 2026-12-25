import type { SpanRow } from './sentry-read.ts';

/** What a dashboard or an alert can know without reading any content. */
export type Shape = { inputTokens: number; chats: number; tools: number; wire: number };
export const shapeOf = (spans: SpanRow[]): Shape => ({
  inputTokens: spans.filter((s) => s.op === 'gen_ai.chat').reduce((n, s) => n + Number(s.attributes['gen_ai.usage.input_tokens'] ?? 0), 0),
  chats: spans.filter((s) => s.op === 'gen_ai.chat').length,
  tools: spans.filter((s) => s.op === 'gen_ai.execute_tool').length,
  wire: spans.filter((s) => s.op === 'http.client' && !s.name.includes('venice')).length,
});

/** Red: at least one span carries a failing status. */
export const redSpans = (spans: SpanRow[]) => spans.filter((s) => s.status !== 'ok');

/** Odd: cheap rules over counts, models and finish reasons, compared with separate healthy runs. */
export function oddities(spans: SpanRow[], healthy: Shape[]): string[] {
  const s = shapeOf(spans);
  const range = (k: keyof Shape) => [Math.min(...healthy.map((h) => h[k])), Math.max(...healthy.map((h) => h[k]))] as const;
  const out: string[] = [];
  const [lowTokens, highTokens] = range('inputTokens');
  if (s.inputTokens > highTokens * 1.25) out.push(`input tokens ${s.inputTokens}, healthy tops out at ${highTokens}`);
  if (s.inputTokens < lowTokens * 0.75) out.push(`input tokens ${s.inputTokens}, healthy starts at ${lowTokens}`);
  for (const k of ['chats', 'tools', 'wire'] as const) {
    const [low, high] = range(k);
    if (s[k] < low || s[k] > high) out.push(`${s[k]} ${{ chats: 'model calls', tools: 'tool calls', wire: 'requests' }[k]}, healthy has ${low === high ? low : `${low} to ${high}`}`);
  }
  for (const c of spans.filter((x) => x.op === 'gen_ai.chat')) {
    const a = c.attributes;
    if (a['gen_ai.response.model'] && a['gen_ai.response.model'] !== a['gen_ai.request.model']) { out.push(`asked for ${a['gen_ai.request.model']}, got ${a['gen_ai.response.model']}`); break; }
  }
  if (spans.some((x) => String(x.attributes['gen_ai.response.finish_reasons'] ?? '').includes('length'))) out.push('a model call stopped at its token limit');
  return out;
}
