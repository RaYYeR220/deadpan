/** Reads one trace back out of Sentry. Everything the detective knows about a run comes through here. */
export type SpanRow = {
  id: string; parent: string | null; op: string; name: string; status: string; ms: number; start: number; attributes: Record<string, string | number | boolean>;
};

const CORE = ['span_id', 'parent_span', 'span.op', 'span.name', 'span.status', 'span.duration', 'precise.start_ts'];
const ATTRIBUTES = [
  'http.query', 'http.request.body', 'http.response.status_code', 'http.response.body', 'cache.key', 'cache.hit', 'cache.age_days', 'cache.stored_for',
  'gen_ai.tool.call.arguments', 'gen_ai.tool.call.result', 'gen_ai.request.model', 'gen_ai.response.model', 'gen_ai.response.finish_reasons',
  'gen_ai.usage.input_tokens', 'gen_ai.usage.output_tokens', 'gen_ai.system_instructions', 'gen_ai.tool.definitions', 'gen_ai.input.messages', 'gen_ai.output.messages',
];
const HOST = process.env.SENTRY_API ?? 'https://de.sentry.io';
const ORG = process.env.SENTRY_ORG ?? 'yehors-org';

async function page(traceId: string, fields: string[]): Promise<Record<string, any>[]> {
  const url = new URL(`${HOST}/api/0/organizations/${ORG}/events/`);
  for (const [k, v] of Object.entries({ query: `trace:${traceId}`, dataset: 'spans', statsPeriod: '7d', per_page: '100', sort: 'precise.start_ts' })) url.searchParams.set(k, v);
  for (const f of fields) url.searchParams.append('field', f);
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers: { authorization: `Bearer ${process.env.SENTRY_READ_TOKEN}` }, signal: AbortSignal.timeout(20000) });
    if (res.status === 429 && attempt < 5) {
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      continue;
    }
    if (!res.ok) throw new Error(`Sentry answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return (await res.json()).data;
  }
}

/** Waits until the root span has arrived and the span count has stopped growing. */
export async function readTrace(traceId: string, timeoutMs = 60000): Promise<SpanRow[]> {
  const until = Date.now() + timeoutMs;
  let last = -1;
  for (;;) {
    const rows = await page(traceId, CORE);
    const complete = rows.some((r) => r['span.op'] === 'gen_ai.invoke_agent') && rows.every((r) => !r.parent_span || rows.some((p) => p.span_id === r.parent_span));
    if (complete && rows.length === last) {
      const half = Math.ceil(ATTRIBUTES.length / 2);
      const [a, b] = await Promise.all([page(traceId, ['span_id', 'precise.start_ts', ...ATTRIBUTES.slice(0, half)]), page(traceId, ['span_id', 'precise.start_ts', ...ATTRIBUTES.slice(half)])]);
      return rows
        .map((r) => {
          const all = { ...a.find((x) => x.span_id === r.span_id), ...b.find((x) => x.span_id === r.span_id) };
          return {
            id: r.span_id, parent: r.parent_span || null, op: r['span.op'], name: r['span.name'], status: r['span.status'], ms: Math.round(r['span.duration'] * 10) / 10, start: r['precise.start_ts'],
            attributes: Object.fromEntries(ATTRIBUTES.filter((k) => all[k] !== null && all[k] !== undefined && all[k] !== '').map((k) => [k, all[k]])),
          };
        })
        .sort((x, y) => x.start - y.start || (x.parent === null ? -1 : 0));
    }
    last = complete ? rows.length : -1;
    if (Date.now() > until) throw new Error(`trace ${traceId} is still incomplete after ${timeoutMs / 1000}s (${rows.length} spans)`);
    await new Promise((r) => setTimeout(r, 1200));
  }
}
