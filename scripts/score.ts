import { readFileSync, writeFileSync } from 'node:fs';
import { FAULTS } from '../lib/faults.ts';
import { oddities, redSpans } from '../lib/signals.ts';
import { TRIPS } from '../lib/world.ts';

/** usage: score.ts. Joins runs, traces and verdicts from out/ into results/runs.json and results/summary.json. */
const read = (f: string) => JSON.parse(readFileSync(f, 'utf8'));
const shapes = read('data/healthy-shapes.json');
const MODES = ['standard', 'evidence'] as const;
const VERSIONS = ['v1', 'v2'] as const;
const overruled = new Set(read('results/hand-check.json').overruled.map((o: any) => [o.mode, o.version, o.fault, o.trip].join()));
const TUNED_ON = 'zurich-geneve';

const rows = MODES.flatMap((mode) => {
  const spans = read(`out/final-${mode}-spans.json`);
  const verdicts = Object.fromEntries(VERSIONS.map((v) => [v, new Map(read(`out/final-${mode}-${v}.json`).map((r: any) => [r.patientTrace, r]))]));
  return read(`out/final-${mode}.json`).map((r: any) => {
    if (r.error || !spans[r.traceId]) return { mode, fault: r.fault, trip: r.tripId, dropped: r.error ?? 'trace never arrived complete' };
    const detective = Object.fromEntries(VERSIONS.map((v) => {
      const d: any = verdicts[v].get(r.traceId);
      const accused = d?.verdict?.ruling === 'fault';
      return [v, {
        ruling: d?.verdict?.ruling ?? 'none', graderNamed: r.fault ? accused && d.same >= 0.5 : null, named: r.fault ? accused && d.same >= 0.5 && !overruled.has([mode, v, r.fault, r.tripId].join()) : null, same: d?.same ?? null, rightSpan: d?.span ?? null, said: d?.verdict?.fault ?? '', evidence: d?.verdict?.evidence ?? '',
        missing: d?.verdict?.missing ?? '', failure: d?.error ?? d?.failure ?? null, pressed: d?.pressed ?? false, inputTokens: d?.inputTokens ?? 0, outputTokens: d?.outputTokens ?? 0, ms: d?.ms ?? 0, trace: d?.traceId ?? null, conversation: d?.conversationId ?? null,
      }];
    }));
    return {
      mode, fault: r.fault, trip: r.tripId, heldOut: r.tripId !== TUNED_ON, trace: r.traceId, conversation: r.conversationId, right: r.outcome.right, problems: r.outcome.problems,
      inputTokens: r.inputTokens, outputTokens: r.outputTokens, ms: r.ms, spans: spans[r.traceId].length, red: redSpans(spans[r.traceId]).map((s) => s.name), odd: oddities(spans[r.traceId], shapes[mode]), detective,
    };
  });
});

const count = (list: any[], ok: (r: any) => boolean) => ({ hit: list.filter(ok).length, of: list.length });
const block = (list: any[]) => {
  const faulty = list.filter((r) => r.fault), healthy = list.filter((r) => !r.fault);
  return {
    red: count(faulty, (r) => r.red.length > 0), odd: count(faulty, (r) => r.odd.length > 0), redHealthy: count(healthy, (r) => r.red.length > 0), oddHealthy: count(healthy, (r) => r.odd.length > 0),
    ...Object.fromEntries(VERSIONS.flatMap((v) => [
      [v, { named: count(faulty, (r) => r.detective[v].named), graderNamed: count(faulty, (r) => r.detective[v].graderNamed), rightSpan: count(faulty, (r) => r.detective[v].named && r.detective[v].rightSpan), falseAccusations: count(healthy, (r) => r.detective[v].ruling === 'fault'), unproven: count(list, (r) => r.detective[v].ruling === 'unproven'), noVerdict: count(list, (r) => r.detective[v].ruling === 'none') }],
    ])),
  };
};
const kept = rows.filter((r: any) => !r.dropped);
const summary = {
  faults: FAULTS.length, trips: TRIPS.map((t) => t.id), tunedOn: TUNED_ON, dropped: rows.filter((r: any) => r.dropped),
  patient: Object.fromEntries(MODES.map((m) => { const l = kept.filter((r: any) => r.mode === m); return [m, { healthyRight: count(l.filter((r: any) => !r.fault), (r) => r.right), faultyWrong: count(l.filter((r: any) => r.fault), (r) => !r.right) }]; })),
  all: Object.fromEntries(MODES.map((m) => [m, block(kept.filter((r: any) => r.mode === m))])),
  heldOut: Object.fromEntries(MODES.map((m) => [m, block(kept.filter((r: any) => r.mode === m && r.heldOut))])),
  byFault: FAULTS.map((f) => ({
    id: f.id, title: f.title, harm: f.harm,
    ...Object.fromEntries(MODES.map((m) => { const l = kept.filter((r: any) => r.mode === m && r.fault === f.id); return [m, { of: l.length, wrong: l.filter((r: any) => !r.right).length, red: l.filter((r: any) => r.red.length).length, odd: l.filter((r: any) => r.odd.length).length, v1: l.filter((r: any) => r.detective.v1.named).length, v2: l.filter((r: any) => r.detective.v2.named).length }]; })),
  })),
};
writeFileSync('results/runs.json', `${JSON.stringify(rows, null, 1)}\n`);
writeFileSync('results/summary.json', `${JSON.stringify(summary, null, 1)}\n`);
const p = (c: any) => `${c.hit}/${c.of}`;
for (const [k, s] of [['ALL', summary.all], ['HELD OUT', summary.heldOut]] as const) for (const m of MODES) {
  const b: any = s[m];
  console.log(k, m, 'red', p(b.red), 'odd', p(b.odd), 'odd healthy', p(b.oddHealthy), ...VERSIONS.flatMap((v) => [v, 'named', p(b[v].named), 'grader', p(b[v].graderNamed), 'span', p(b[v].rightSpan), 'false', p(b[v].falseAccusations), 'unproven', p(b[v].unproven), 'none', p(b[v].noVerdict)]));
}
console.log('patient', JSON.stringify(summary.patient), 'dropped', summary.dropped.length);
for (const f of summary.byFault as any[]) console.log(f.id.padEnd(28), ...MODES.map((m) => `${m.slice(0, 3)} wrong ${f[m].wrong} red ${f[m].red} odd ${f[m].odd} v1 ${f[m].v1} v2 ${f[m].v2} /${f[m].of} |`));
