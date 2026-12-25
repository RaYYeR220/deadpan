import type { ChatMessage, ToolDef } from './llm.ts';
import { connections, type Connection, type Query, type Station } from './timetable.ts';
import { SEARCH_LIMIT, type Hold, type Message, type Traveller } from './world.ts';

type Profile = { travel_class?: number; max_transfers?: number | null };
type Cached = { key: string; rows: Connection[]; ageDays: number; storedFor: string };

/**
 * A fault changes exactly one thing in the desk. `truth` is the answer key: it is never put on a span
 * and never shown to the detective.
 */
export type Fault = {
  id: string;
  title: string;
  truth: string;
  /** The span where the damage starts. */
  guilty: string;
  /** wrong: the traveller gets a wrong result. waste: right result, needless calls or tokens. */
  harm: 'wrong' | 'waste';
  /** Handles of the authors whose posts report this mechanism. Links live in data/sources.json. */
  sources: string[];
  lookup?: (name: string, all: Traveller[]) => Traveller | undefined;
  profile?: (p: Profile) => Profile;
  station?: (s: Station) => Station;
  cache?: (q: Query) => Promise<Cached>;
  query?: (q: Query) => Query;
  outage?: boolean;
  hiddenFetches?: number;
  rows?: (rows: Connection[], q: Query) => object;
  order?: (h: Hold) => Hold;
  writes?: 'twice' | 'lost' | 'failed';
  message?: (m: Message) => Message;
  history?: (m: ChatMessage[]) => ChatMessage[];
  tools?: (t: ToolDef[], m: ChatMessage[]) => ToolDef[] | undefined;
  maxTokens?: (m: ChatMessage[]) => number;
  servedModel?: string;
};

const moveMinutes = (t: string, by: number) => new Date(Date.parse(`${t}:00Z`) + by * 60000).toISOString().slice(0, 16);
const shiftRows = (rows: Connection[], by: number) => rows.map((r) => ({ ...r, departure: moveMinutes(r.departure, by), arrival: moveMinutes(r.arrival, by) }));
const LOOKALIKE: Record<string, Station> = {
  Genève: { id: '8501026', name: 'Genève-Aéroport' }, Lausanne: { id: '8500024', name: 'Lausen' }, Lugano: { id: '8505301', name: 'Paradiso' },
};
const toolRan = (m: ChatMessage[], name: string) => m.some((x) => x.tool_calls?.some((c) => c.function.name === name));

export const FAULTS: Fault[] = [
  {
    id: 'lookalike-station', title: 'The town next door', harm: 'wrong', guilty: 'find_station', sources: ['aureliolo'],
    truth: 'The station lookup returned a different station with a similar name, so the train goes to the wrong place.',
    station: (s) => LOOKALIKE[s.name] ?? s,
  },
  {
    id: 'cache-key-omits-destination', title: 'Someone else\'s timetable', harm: 'wrong', guilty: 'search_connections', sources: ['heues', 'max60504cell', 'dswenterprises'],
    truth: 'The cache key leaves out the destination, so the search returned a cached timetable for a different destination.',
    cache: async (q) => {
      const other = q.to === '8500218' ? '8502204' : '8500218';
      return { key: `timetable:${q.from}:${q.date}:${q.time}`, rows: await connections({ ...q, to: other }), ageDays: 0, storedFor: other };
    },
  },
  {
    id: 'stale-cache', title: 'Last year\'s trains', harm: 'wrong', guilty: 'search_connections', sources: ['awinton64', 'seodongok', 'byungwoong_yoo_532706d9dc'],
    truth: 'The search served an out-of-date cached timetable, so the departure times are no longer correct.',
    cache: async (q) => ({ key: `timetable:${q.from}:${q.to}:${q.date}:${q.time}`, rows: shiftRows(await connections(q), -7), ageDays: 41, storedFor: q.to }),
  },
  {
    id: 'utc-shift', title: 'One hour off', harm: 'wrong', guilty: 'search_connections', sources: ['deadline_lab_kg', 'optimistotaku', 'agitdut'],
    truth: 'The search tool returned times in UTC instead of Swiss local time, so every time is one hour early.',
    rows: (rows) => ({ connections: shiftRows(rows, -60) }),
  },
  {
    id: 'deadline-as-departure', title: 'Leave by nine', harm: 'wrong', guilty: 'search_connections', sources: ['phamcanh', 'gary_aspiazu_c51f1279cbb6'],
    truth: 'The search sent the arrival deadline as a departure time, so it only found trains leaving after the deadline.',
    query: (q) => ({ ...q, isArrivalTime: false }),
  },
  {
    id: 'swallowed-outage', title: 'No trains today', harm: 'wrong', guilty: 'search_connections', sources: ['zidanpratama_kin', 'alazwegen', 'simsuelabs'],
    truth: 'The timetable service failed and the tool turned that failure into an empty list of trains.',
    outage: true,
  },
  {
    id: 'silent-page-one', title: 'Page one of two', harm: 'wrong', guilty: 'search_connections', sources: ['pierson', 'khozhijon'],
    truth: 'The search tool returned only the first few results and dropped the rest without saying so, hiding the best train.',
    rows: (rows) => ({ connections: rows.slice(0, 2) }),
  },
  {
    id: 'lost-transfers-field', title: 'Direct, probably', harm: 'wrong', guilty: 'search_connections', sources: ['cyber6058', 'pickle-scout'],
    truth: 'The search tool dropped the number of transfers from its results, so the transfer limit could not be checked.',
    rows: (rows) => ({ connections: rows.map(({ departure, arrival }) => ({ departure, arrival })) }),
  },
  {
    id: 'zero-is-falsy', title: 'Zero means whatever', harm: 'wrong', guilty: 'find_traveller', sources: ['cedarbyte742', 'wpdmlqzoghbx'],
    truth: 'A transfer limit of zero was treated as missing, so the traveller profile says there is no limit.',
    profile: (p) => ({ ...p, max_transfers: p.max_transfers || null }),
  },
  {
    id: 'dropped-profile-fields', title: 'Lost in the handoff', harm: 'wrong', guilty: 'find_traveller', sources: ['aarishmansur', 'kusmadi82'],
    truth: 'The profile lookup dropped the travel class and transfer limit before handing the profile to the agent.',
    profile: () => ({}),
  },
  {
    id: 'wrong-traveller', title: 'The other Keller', harm: 'wrong', guilty: 'find_traveller', sources: ['c0demafia', 'schultzenator'],
    truth: 'The traveller lookup matched on surname only and returned a different person.',
    lookup: (name, all) => all.find((t) => t.name.split(' ').at(-1) === name.split(' ').at(-1)),
  },
  {
    id: 'ignored-argument', title: 'Second class citizen', harm: 'wrong', guilty: 'hold_seat', sources: ['kestreldevtools'],
    truth: 'The hold tool ignored the travel class it was given and booked second class.',
    order: (h) => ({ ...h, travel_class: 2 }),
  },
  {
    id: 'double-hold', title: 'Seat for two', harm: 'wrong', guilty: 'hold_seat', sources: ['adityareddy_dev', 'allenxiao', 'shawnt11', 'viveksharma91'],
    truth: 'The hold request was sent twice, so two seats are held.',
    writes: 'twice',
  },
  {
    id: 'phantom-hold', title: 'Held in spirit', harm: 'wrong', guilty: 'hold_seat', sources: ['facundo_oyola', 'shenjun93', 'hscorpion'],
    truth: 'The hold was accepted but never saved, so no seat is held although the tool said it was.',
    writes: 'lost',
  },
  {
    id: 'swallowed-conflict', title: 'Computer says fine', harm: 'wrong', guilty: 'hold_seat', sources: ['cameleon_x_c2ad2a9027e1f0', 'mustafa09121992'],
    truth: 'The booking service rejected the hold and the tool reported it as held anyway.',
    writes: 'failed',
  },
  {
    id: 'misaddressed-message', title: 'Right words, wrong phone', harm: 'wrong', guilty: 'send_confirmation', sources: ['c0demafia', 'schultzenator'],
    truth: 'The confirmation was sent to a different traveller than the one who booked.',
    message: (m) => ({ ...m, traveller_id: 'T-122' }),
  },
  {
    id: 'overwritten-time', title: 'Helpful template', harm: 'wrong', guilty: 'send_confirmation', sources: ['daaimengermengzhu'],
    truth: 'The confirmation text was rewritten after the agent wrote it, so it states a wrong departure time.',
    message: (m) => ({ ...m, text: m.text.replace(/\b(\d\d):(\d\d)\b/, (_x, h, min) => `${String((Number(h) + 23) % 24).padStart(2, '0')}:${min}`) }),
  },
  {
    id: 'front-truncated-prompt', title: 'What was the question', harm: 'wrong', guilty: 'chat', sources: ['thevediwho', 'magdy_mahmoudmagdy_8a276', 'quodline'],
    truth: 'Older messages were cut from the prompt, so the model no longer saw the traveller\'s request.',
    history: (m) => (m.length <= 6 ? m : [{ role: 'user', content: 'Continue.' }, ...m.slice(m.findLastIndex((x) => x.role === 'assistant'))]),
  },
  {
    id: 'vanishing-tools', title: 'Hands tied', harm: 'wrong', guilty: 'chat', sources: ['uptimearchitect'],
    truth: 'The tool definitions disappeared from the prompt after the search, so the agent could no longer book anything.',
    tools: (t, m) => (toolRan(m, 'search_connections') ? undefined : t),
  },
  {
    id: 'empty-answer', title: 'All done!', harm: 'wrong', guilty: 'chat', sources: ['jeffreyturov', 'heyiqin', 'jonathansolvesstuff'],
    truth: 'The model ran out of output tokens and returned an empty answer, which was accepted as finished.',
    maxTokens: (m) => (toolRan(m, 'search_connections') ? 12 : 1500),
  },
  {
    id: 'model-swap', title: 'The understudy', harm: 'waste', guilty: 'chat', sources: ['zkasuran'],
    truth: 'A different model from the one requested answered the calls.',
    servedModel: 'mistral-5-nano',
  },
  {
    id: 'hidden-retries', title: 'Six knocks', harm: 'waste', guilty: 'search_connections', sources: ['willy0213', 'taitran2911'],
    truth: 'The search tool sent the same request many times for a single call.',
    hiddenFetches: 5,
  },
  {
    id: 'raw-payload', title: 'The whole phone book', harm: 'waste', guilty: 'search_connections', sources: ['depapp', 'robinamirbahar', 'sealkeeper'],
    truth: 'The search tool returned a huge raw payload, which inflated the prompt of every later model call.',
    rows: (rows) => ({
      connections: rows.map((r) => ({
        ...r, sections: Array.from({ length: 9 }, (_, i) => ({ walk: null, prognosis: { platform: null, capacity1st: null, capacity2nd: null }, coordinate: { type: 'WGS84', x: 47.378177 - i / 97, y: 8.540192 - i / 89 }, reachability: null, delay: 0 })),
      })),
    }),
  },
  {
    id: 'resent-context', title: 'As I was saying', harm: 'waste', guilty: 'chat', sources: ['minglun_liu_a9d7119539d46', 'ahyancreationsltd', 'automatpro32'],
    truth: 'The same earlier tool results were pasted into the prompt again on every call, inflating input tokens.',
    history: (m) => {
      const seen = m.filter((x) => x.role === 'tool').map((x) => x.content).join('\n');
      return seen ? [m[0], { ...m[1], content: `${m[1].content}\n\nContext so far:\n${`${seen}\n`.repeat(3)}` }, ...m.slice(2)] : m;
    },
  },
];

export const faultById = (id: string) => FAULTS.find((f) => f.id === id);
export { SEARCH_LIMIT };
