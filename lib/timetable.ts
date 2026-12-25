import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** One row of the Swiss public timetable, times in Swiss local time ("YYYY-MM-DDTHH:MM"). */
export type Connection = { departure: string; arrival: string; transfers: number; trains: string[] };
export type Query = { from: string; to: string; date: string; time: string; isArrivalTime: boolean; limit: number };
export type Station = { id: string; name: string };

export const TIMETABLE_HOST = 'transport.opendata.ch';
const DIR = join(process.cwd(), 'data', 'timetable');
const slug = (s: string) => s.normalize('NFKD').replace(/[^\w-]+/g, '_');

/** Reads the committed snapshot; asks the live API only when a query has never been seen. */
async function snapshot<T>(key: string, live: () => Promise<T>): Promise<T> {
  const file = join(DIR, `${slug(key)}.json`);
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8')) as T;
  const value = await live();
  try {
    mkdirSync(DIR, { recursive: true });
    writeFileSync(file, `${JSON.stringify(value)}\n`);
  } catch {
    // Read-only filesystem in production: serve the live answer without keeping it.
  }
  return value;
}

async function get(path: string, params: Record<string, string>) {
  const res = await fetch(`https://${TIMETABLE_HOST}/v1/${path}?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`${TIMETABLE_HOST} answered ${res.status}`);
  return res.json();
}

export function queryString(q: Query) {
  return new URLSearchParams({
    from: q.from, to: q.to, date: q.date, time: q.time, limit: String(q.limit), ...(q.isArrivalTime ? { isArrivalTime: '1' } : {}),
  }).toString();
}

export const connections = (q: Query) =>
  snapshot<Connection[]>(`c_${q.from}_${q.to}_${q.date}_${q.time}_${q.isArrivalTime ? 'arr' : 'dep'}_${q.limit}`, async () => {
    const body = await get('connections', Object.fromEntries(new URLSearchParams(queryString(q))));
    return body.connections.map((c: any) => ({
      departure: c.from.departure.slice(0, 16), arrival: c.to.arrival.slice(0, 16), transfers: c.transfers, trains: c.products,
    }));
  });

export const stations = (query: string) =>
  snapshot<Station[]>(`s_${query}`, async () => {
    const body = await get('locations', { query, type: 'station' });
    return body.stations.filter((s: any) => s.id).slice(0, 6).map((s: any) => ({ id: s.id, name: s.name }));
  });
