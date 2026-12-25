import * as Sentry from '@sentry/node';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { investigate, VERSIONS, type Investigation } from '../lib/detective.ts';
import { faultById } from '../lib/faults.ts';
import { rightSpan, sameFault } from '../lib/judge.ts';
import { readTrace, type SpanRow } from '../lib/sentry-read.ts';
import { secondClient } from '../lib/telemetry.ts';

/** usage: investigate.ts <runs.json> <spans.json> <out.json> <version> [trip filter] */
const [runsFile, spansFile, out, versionName, trip] = process.argv.slice(2);
Sentry.init({ dsn: process.env.SENTRY_DSN_PATIENT, environment: 'eval', tracesSampleRate: 1 });
const client = secondClient(process.env.SENTRY_DSN_DETECTIVE, `eval-${versionName}`);
const runs = (JSON.parse(readFileSync(runsFile, 'utf8')) as any[]).filter((r) => !r.error && (!trip || trip.split(',').includes(r.tripId)));
const store: Record<string, SpanRow[]> = existsSync(spansFile) ? JSON.parse(readFileSync(spansFile, 'utf8')) : {};
const pool = async <T>(n: number, items: T[], fn: (x: T) => Promise<void>) => { const q = [...items]; await Promise.all(Array.from({ length: n }, async () => { for (let x = q.shift(); x; x = q.shift()) await fn(x); })); };
const t0 = Date.now();
await pool(6, runs.filter((r) => !store[r.traceId]), async (r) => { store[r.traceId] = await readTrace(r.traceId); });
writeFileSync(spansFile, JSON.stringify(store));
console.log('traces read', Object.keys(store).length, (Date.now() - t0) / 1000, 's');

type Row = { fault: string | null; tripId: string; patientTrace: string; same: number | null; span: boolean | null } & Partial<Investigation> & { error?: string };
const rows: Row[] = [];
await pool(24, runs, async (r) => {
  const base = { fault: r.fault, tripId: r.tripId, patientTrace: r.traceId, same: null, span: null };
  try {
    const inv = await investigate(store[r.traceId], VERSIONS[versionName], client);
    const f = r.fault ? faultById(r.fault)! : null;
    const accused = f && inv.verdict && !inv.verdict.healthy ? inv.verdict : null;
    rows.push({ ...base, ...inv, same: accused ? await sameFault(f!, `${accused.fault} Evidence: ${accused.evidence}`, inv.conversationId, client) : null, span: accused ? rightSpan(f!, accused.span_id, store[r.traceId]) : null });
  } catch (e) {
    rows.push({ ...base, error: e instanceof Error ? e.message : String(e) });
  }
});
await client.flush(10000);
rows.sort((a, b) => String(a.fault).localeCompare(String(b.fault)) || a.tripId.localeCompare(b.tripId));
writeFileSync(out, `${JSON.stringify(rows, null, 1)}\n`);
for (const r of rows) console.log((r.fault ?? 'HEALTHY').padEnd(28), r.tripId.padEnd(15), r.error ? `ERROR ${r.error}` : !r.verdict ? `NONE ${r.failure}` : r.verdict.healthy ? 'healthy' : `ACCUSED same=${r.same} span=${r.span} ${r.verdict.fault.slice(0, 130)}`);
console.log('seconds', (Date.now() - t0) / 1000, 'in', rows.reduce((n, r) => n + (r.inputTokens ?? 0), 0), 'out', rows.reduce((n, r) => n + (r.outputTokens ?? 0), 0));
