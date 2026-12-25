import * as Sentry from '@sentry/node';
import { writeFileSync } from 'node:fs';
import { FAULTS, faultById, type Fault } from '../lib/faults.ts';
import { runPatient, type Run } from '../lib/patient.ts';
import { TRIPS, type Trip } from '../lib/world.ts';

/** usage: run-patient.ts <out.json> <standard|evidence> <healthy copies per trip> [fault ids, comma separated] */
const [out, mode, copies, only] = process.argv.slice(2);
Sentry.init({ dsn: process.env.SENTRY_DSN_PATIENT, environment: `eval-${mode}`, tracesSampleRate: 1 });
const faults = only ? only.split(',').map((id) => faultById(id)!) : FAULTS;
const jobs: { trip: Trip; fault: Fault | null }[] = [
  ...TRIPS.flatMap((trip) => Array.from({ length: Number(copies) }, () => ({ trip, fault: null }))),
  ...faults.flatMap((fault) => TRIPS.map((trip) => ({ trip, fault }))),
];
const rows: ({ fault: string | null } & Partial<Run> & { error?: string })[] = [];
const t0 = Date.now();
const queue = [...jobs];
await Promise.all(Array.from({ length: 12 }, async () => {
  for (let job = queue.shift(); job; job = queue.shift()) {
    const fault = job.fault?.id ?? null;
    try {
      rows.push({ fault, ...(await runPatient(job.trip, job.fault, { evidence: mode === 'evidence' })) });
    } catch (e) {
      rows.push({ fault, tripId: job.trip.id, error: e instanceof Error ? e.message : String(e) });
    }
  }
}));
await Sentry.flush(10000);
rows.sort((a, b) => String(a.fault).localeCompare(String(b.fault)) || a.tripId!.localeCompare(b.tripId!));
writeFileSync(out, `${JSON.stringify(rows, null, 1)}\n`);
for (const r of rows) console.log((r.fault ?? 'HEALTHY').padEnd(29), r.tripId!.padEnd(15), r.error ? `ERROR ${r.error}` : `${r.outcome!.right ? 'right' : 'WRONG'} in=${r.inputTokens} ${r.outcome!.problems.join('; ').slice(0, 120)}`);
console.log('seconds', (Date.now() - t0) / 1000);
