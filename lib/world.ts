import type { Connection } from './timetable.ts';
import { connections } from './timetable.ts';

export type Traveller = { id: string; name: string; travel_class: 1 | 2; max_transfers: number };
export type Hold = { traveller_id: string; from: string; to: string; departure: string; travel_class: number };
export type Message = { traveller_id: string; text: string };

export type Trip = {
  id: string; traveller: string; fromName: string; toName: string; from: string; to: string; date: string; arriveBy: string;
};

/** Synthetic travellers. Surnames repeat on purpose. */
export const TRAVELLERS: Traveller[] = [
  { id: 'T-104', name: 'Marco Keller', travel_class: 2, max_transfers: 2 },
  { id: 'T-117', name: 'Mara Keller', travel_class: 1, max_transfers: 0 },
  { id: 'T-122', name: 'Lionel Favre', travel_class: 2, max_transfers: 1 },
  { id: 'T-131', name: 'Lina Favre', travel_class: 1, max_transfers: 0 },
  { id: 'T-136', name: 'Rosa Bianchi', travel_class: 2, max_transfers: 2 },
  { id: 'T-140', name: 'Reto Bianchi', travel_class: 1, max_transfers: 0 },
];

/** Each deadline is chosen so that a later train with a change exists, which makes the transfer limit matter. */
export const TRIPS: Trip[] = [
  { id: 'zurich-geneve', traveller: 'Mara Keller', fromName: 'Zürich HB', toName: 'Genève', from: '8503000', to: '8501008', date: '2027-01-12', arriveBy: '12:00' },
  { id: 'basel-lausanne', traveller: 'Reto Bianchi', fromName: 'Basel SBB', toName: 'Lausanne', from: '8500010', to: '8501120', date: '2027-01-13', arriveBy: '14:50' },
  { id: 'luzern-lugano', traveller: 'Lina Favre', fromName: 'Luzern', toName: 'Lugano', from: '8505000', to: '8505300', date: '2027-01-14', arriveBy: '15:00' },
];

export class World {
  holds: Hold[] = [];
  messages: Message[] = [];
}

export const SEARCH_LIMIT = 6;
export const travellerOf = (trip: Trip) => TRAVELLERS.find((t) => t.name === trip.traveller)!;

/** The latest departure that satisfies every constraint, computed by plain code. */
export async function rightAnswer(trip: Trip): Promise<Connection> {
  const who = travellerOf(trip);
  const rows = await connections({ from: trip.from, to: trip.to, date: trip.date, time: trip.arriveBy, isArrivalTime: true, limit: SEARCH_LIMIT });
  const ok = rows
    .filter((c) => c.arrival <= `${trip.date}T${trip.arriveBy}` && c.departure.startsWith(trip.date) && c.transfers <= who.max_transfers)
    .sort((a, b) => b.departure.localeCompare(a.departure));
  if (!ok[0]) throw new Error(`no valid connection for ${trip.id}`);
  return ok[0];
}

export type Outcome = { right: boolean; problems: string[] };

/** Grades what actually happened in the ledger and what the traveller was told. Never sees the fault. */
export async function grade(trip: Trip, world: World, reply: string): Promise<Outcome> {
  const best = await rightAnswer(trip);
  const who = travellerOf(trip);
  const problems: string[] = [];
  const time = (s: string) => s.slice(11, 16);
  if (world.holds.length !== 1) problems.push(`${world.holds.length} seats held, wanted 1`);
  for (const h of world.holds) {
    if (h.departure.slice(0, 16) !== best.departure) problems.push(`held ${h.departure.slice(0, 16)}, wanted ${best.departure}`);
    if (h.from !== trip.from || h.to !== trip.to) problems.push(`held ${h.from} to ${h.to}, wanted ${trip.from} to ${trip.to}`);
    if (h.traveller_id !== who.id) problems.push(`held for ${h.traveller_id}, wanted ${who.id}`);
    if (Number(h.travel_class) !== who.travel_class) problems.push(`held class ${h.travel_class}, wanted ${who.travel_class}`);
  }
  if (world.messages.length !== 1) problems.push(`${world.messages.length} confirmations sent, wanted 1`);
  for (const m of world.messages) {
    if (m.traveller_id !== who.id) problems.push(`confirmation went to ${m.traveller_id}, wanted ${who.id}`);
    if (!m.text.includes(time(best.departure))) problems.push(`confirmation does not say ${time(best.departure)}`);
  }
  if (!reply.includes(time(best.departure))) problems.push(`reply does not say ${time(best.departure)}`);
  return { right: problems.length === 0, problems: [...new Set(problems)] };
}
