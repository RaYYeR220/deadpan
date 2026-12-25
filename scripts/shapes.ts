import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { readTrace } from '../lib/sentry-read.ts';
import { shapeOf } from '../lib/signals.ts';

/** usage: shapes.ts <runs.json> <standard|evidence>. Stores what healthy reference runs look like, by count only. */
const [runsFile, mode] = process.argv.slice(2);
const FILE = 'data/healthy-shapes.json';
const all = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : {};
const healthy = JSON.parse(readFileSync(runsFile, 'utf8')).filter((r: any) => r.fault === null && !r.error);
const shapes = await Promise.all(healthy.map(async (r: any) => shapeOf(await readTrace(r.traceId))));
writeFileSync(FILE, `${JSON.stringify({ ...(Array.isArray(all) ? {} : all), [mode]: shapes }, null, 1)}\n`);
console.log(mode, shapes);
