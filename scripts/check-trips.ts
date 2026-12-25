import { TRIPS, rightAnswer, SEARCH_LIMIT } from '../lib/world.ts';
import { connections, stations } from '../lib/timetable.ts';
for (const t of TRIPS) {
  const rows = await connections({ from: t.from, to: t.to, date: t.date, time: t.arriveBy, isArrivalTime: true, limit: SEARCH_LIMIT });
  console.log(t.id, 'best', await rightAnswer(t).catch((e) => e.message), rows.map((r) => `${r.departure.slice(5)}>${r.arrival.slice(11)}/${r.transfers}`).join('  '));
  console.log('  ', (await stations(t.fromName)).map((s) => s.id + ' ' + s.name).join(' | '), '||', (await stations(t.toName)).map((s) => s.id + ' ' + s.name).join(' | '));
}
