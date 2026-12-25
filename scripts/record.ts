/** usage: record.ts. Copies one finished run per bug and mode into data/recorded, trips taken in turn, for when a live round cannot run. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { FAULTS } from '../lib/faults.ts';
import type { RecordedRound } from '../lib/recorded.ts';
import { TRIPS } from '../lib/world.ts';

const json = (f: string) => JSON.parse(readFileSync(f, 'utf8'));
const overruled: { mode: string; version: string; fault: string; trip: string; why: string }[] = json('results/hand-check.json').overruled;
mkdirSync('data/recorded', { recursive: true });
let n = 0;
for (const mode of ['standard', 'evidence'] as const) {
  const runs = json(`out/final-${mode}.json`), spans = json(`out/final-${mode}-spans.json`), found = json(`out/final-${mode}-v2.json`);
  for (const [i, id] of [...FAULTS.map((f) => f.id), null].entries()) {
    const trip = TRIPS[i % TRIPS.length].id;
    const run = runs.find((r: any) => (r.fault ?? null) === id && r.tripId === trip);
    const inv = found.find((v: any) => v.patientTrace === run.traceId);
    const round: RecordedRound = {
      fault: id, mode, trip, traceId: run.traceId, conversationId: run.conversationId, right: run.outcome.right, problems: run.outcome.problems,
      request: run.request, reply: run.reply, inputTokens: run.inputTokens, outputTokens: run.outputTokens, ms: run.ms,
      steps: run.steps.map(({ kind, name, ms }: any) => ({ kind, name, ms })), spans: spans[run.traceId],
      detective: {
        verdict: inv.verdict ?? null, failure: inv.failure, same: inv.same ?? null, rightSpan: inv.span ?? null, read: inv.read ?? [],
        overruled: overruled.find((o) => o.mode === mode && o.version === 'v2' && o.fault === id && o.trip === trip)?.why,
        inputTokens: inv.inputTokens, outputTokens: inv.outputTokens, ms: inv.ms,
      },
    };
    writeFileSync(`data/recorded/${mode}-${id ?? 'healthy'}.json`, `${JSON.stringify(round)}\n`);
    n++;
  }
}
console.log(n, 'recorded rounds');
