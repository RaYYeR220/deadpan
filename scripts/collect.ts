import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { readTrace } from '../lib/sentry-read.ts';

/** usage: collect.ts <runs.json> <spans.json>. Reads every trace back out of Sentry once. */
const [runsFile, out] = process.argv.slice(2);
const store = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : {};
const queue = JSON.parse(readFileSync(runsFile, 'utf8')).filter((r: any) => !r.error && !store[r.traceId]);
const failed: string[] = [];
await Promise.all(Array.from({ length: 8 }, async () => {
  for (let r = queue.shift(); r; r = queue.shift()) await readTrace(r.traceId).then((s) => { store[r.traceId] = s; }, (e) => failed.push(`${r.traceId} ${e.message}`));
}));
writeFileSync(out, JSON.stringify(store));
console.log('traces', Object.keys(store).length, 'failed', failed);
