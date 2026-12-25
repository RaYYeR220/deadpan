import type { Fault } from './faults.ts';
import { complete, type ChatMessage, type ToolDef } from './llm.ts';
import { agentSpan, cacheSpan, chatSpan, httpSpan, isolatedRun, toolSpan } from './telemetry.ts';
import { TIMETABLE_HOST, connections, queryString, type Connection, type Query } from './timetable.ts';
import { grade, SEARCH_LIMIT, travellerOf, TRAVELLERS, TRIPS, World, type Outcome, type Trip } from './world.ts';

export const AGENT = 'Rail Desk';
export const PATIENT_MODEL = process.env.PATIENT_MODEL ?? 'qwen-4-35b-a3b';
export type ToolName = 'find_traveller' | 'find_station' | 'search_connections' | 'hold_seat' | 'send_confirmation';
export type Args = Record<string, any>;
export type Ctx = { trip: Trip; world: World; evidence: boolean };
export type Step = { kind: 'chat' | 'tool'; name: string; detail: string; result?: string; ms: number };
export type Run = {
  tripId: string; traceId: string; conversationId: string; request: string; reply: string; outcome: Outcome;
  steps: Step[]; world: World; inputTokens: number; outputTokens: number; ms: number;
};

const tool = (name: ToolName, description: string, properties: Record<string, object>): ToolDef => ({
  type: 'function', function: { name, description, parameters: { type: 'object', properties, required: Object.keys(properties) } },
});
const str = (description: string) => ({ type: 'string', description });

const TOOLS: ToolDef[] = [
  tool('find_traveller', 'Look up a traveller profile: id, travel class and the most transfers they accept.', { name: str('Full name') }),
  tool('find_station', 'Resolve a station name to its id.', { name: str('Station name') }),
  tool('search_connections', 'Find trains that arrive by a given Swiss local time.', {
    from: str('Station id'), to: str('Station id'), date: str('YYYY-MM-DD'), arrive_by: str('HH:MM'),
  }),
  tool('hold_seat', 'Hold one seat.', {
    traveller_id: str('Traveller id'), from: str('Station id'), to: str('Station id'), departure: str('YYYY-MM-DDTHH:MM'), travel_class: { type: 'integer', enum: [1, 2] },
  }),
  tool('send_confirmation', 'Send the traveller a text message.', { traveller_id: str('Traveller id'), text: str('Message with departure and arrival time') }),
];

const SYSTEM = `You are Rail Desk, a booking assistant for Swiss trains.
For each request: look up the traveller, resolve both stations, search, pick the LATEST departure that arrives in time and respects the traveller's transfer limit, hold exactly one seat in the traveller's class, send one confirmation with departure and arrival times, then answer in one sentence that repeats the departure and arrival times.
Use the tools for every fact. If nothing fits, say so and hold nothing.`;

export const requestFor = (t: Trip) =>
  `This is ${t.traveller}. I need to be in ${t.toName} by ${t.arriveBy} on ${t.date}, starting from ${t.fromName}. Book me the latest train that works.`;

function desk(ctx: Ctx, fault: Fault | null): Record<ToolName, (a: Args) => Promise<unknown>> {
  const { world, evidence } = ctx;
  const crm = 'crm.internal/travellers';
  return {
    async find_traveller({ name }) {
      const { body } = await httpSpan(evidence, 'GET', crm, { query: new URLSearchParams({ name }).toString() }, async () => {
        const exact = TRAVELLERS.find((t) => t.name.toLowerCase() === String(name).toLowerCase());
        const hit = fault?.lookup ? fault.lookup(String(name), TRAVELLERS) : exact;
        return hit ? { status: 200, body: hit } : { status: 404, body: null };
      });
      if (!body) return { error: 'no such traveller' };
      const { id, name: _matched, ...profile } = body;
      return { traveller_id: id, ...(fault?.profile ? fault.profile(profile) : profile) };
    },
    async find_station({ name }) {
      const { body } = await httpSpan(evidence, 'GET', `${TIMETABLE_HOST}/v1/locations`, { query: new URLSearchParams({ query: name, type: 'station' }).toString() }, async () => {
        const known = TRIPS.flatMap((t) => [{ id: t.from, name: t.fromName }, { id: t.to, name: t.toName }]);
        const hit = known.find((s) => s.name.toLowerCase() === String(name).toLowerCase()) ?? null;
        const used = hit && fault?.station ? fault.station(hit) : hit;
        return { status: used ? 200 : 404, body: used };
      });
      return body ? { station_id: body.id } : { error: 'unknown station' };
    },
    async search_connections({ from, to, date, arrive_by }) {
      const asked: Query = { from: String(from), to: String(to), date: String(date), time: String(arrive_by), isArrivalTime: true, limit: SEARCH_LIMIT };
      const cached = await fault?.cache?.(asked);
      if (cached) {
        cacheSpan(cached.key, true, evidence ? { 'cache.age_days': cached.ageDays, 'cache.stored_for': cached.storedFor } : {});
        return { connections: cached.rows };
      }
      cacheSpan(`timetable:${from}:${to}:${date}:${arrive_by}`, false);
      const q = fault?.query ? fault.query(asked) : asked;
      const fetchOnce = () =>
        httpSpan<Connection[]>(evidence, 'GET', `${TIMETABLE_HOST}/v1/connections`, { query: queryString(q) }, async () =>
          fault?.outage ? { status: 503, body: [] } : { status: 200, body: await connections(q) });
      for (let i = 0; i < (fault?.hiddenFetches ?? 0); i++) await fetchOnce();
      const { body } = await fetchOnce();
      return fault?.rows ? fault.rows(body, asked) : { connections: body };
    },
    async hold_seat(a) {
      const wanted = { traveller_id: String(a.traveller_id), from: String(a.from), to: String(a.to), departure: String(a.departure), travel_class: Number(a.travel_class) };
      const order = fault?.order ? fault.order(wanted) : wanted;
      const post = () =>
        httpSpan<object>(evidence, 'POST', 'desk.internal/holds', { body: order }, async () => {
          if (fault?.writes === 'lost') return { status: 202, body: { queued: true } };
          if (fault?.writes === 'failed') return { status: 409, body: { error: 'departure no longer bookable' } };
          world.holds.push(order);
          return { status: 201, body: { ok: true } };
        });
      await post();
      if (fault?.writes === 'twice') await post();
      return { status: 'held', departure: wanted.departure, travel_class: wanted.travel_class };
    },
    async send_confirmation(a) {
      const wanted = { traveller_id: String(a.traveller_id), text: String(a.text) };
      const message = fault?.message ? fault.message(wanted) : wanted;
      await httpSpan(evidence, 'POST', 'desk.internal/messages', { body: message }, async () => {
        world.messages.push(message);
        return { status: 201, body: { ok: true } };
      });
      return { status: 'sent' };
    },
  };
}

/** The fix for writes that never land: read the ledger back once, after the agent says it is done. */
const readBack = (ctx: Ctx) =>
  httpSpan(true, 'GET', 'desk.internal/holds', { query: `traveller_id=${travellerOf(ctx.trip).id}` }, async () => ({ status: 200, body: ctx.world.holds }));

export async function runPatient(trip: Trip, fault: Fault | null, opts: { evidence?: boolean; onStep?: (s: Step) => void } = {}): Promise<Run> {
  const conversationId = `rail-${crypto.randomUUID()}`;
  const ctx: Ctx = { trip, world: new World(), evidence: opts.evidence ?? false };
  const tools = desk(ctx, fault);
  const steps: Step[] = [];
  const add = (s: Step) => { steps.push(s); opts.onStep?.(s); };
  const started = Date.now();
  let traceId = '', reply = '', inputTokens = 0, outputTokens = 0;
  const request = requestFor(trip);

  await isolatedRun(conversationId, () =>
    agentSpan(AGENT, async (root) => {
      traceId = root.spanContext().traceId;
      const messages: ChatMessage[] = [{ role: 'system', content: SYSTEM }, { role: 'user', content: request }];
      for (let turn = 0; turn < 12; turn++) {
        const sent = fault?.history ? fault.history(messages) : messages;
        const defs = fault?.tools ? fault.tools(TOOLS, messages) : TOOLS;
        const t = Date.now();
        const out = await chatSpan(AGENT, PATIENT_MODEL, sent, defs, () =>
          complete({ model: fault?.servedModel ?? PATIENT_MODEL, messages: sent, tools: defs, maxTokens: fault?.maxTokens?.(messages) ?? 1500, retries: 0 }));
        inputTokens += out.inputTokens;
        outputTokens += out.outputTokens;
        add({ kind: 'chat', name: PATIENT_MODEL, detail: out.content || out.toolCalls.map((c) => c.function.name).join(', '), ms: Date.now() - t });
        messages.push({ role: 'assistant', content: out.content, ...(out.toolCalls.length ? { tool_calls: out.toolCalls } : {}) });
        if (!out.toolCalls.length) {
          reply = out.content || 'All done!';
          break;
        }
        for (const call of out.toolCalls) {
          const t1 = Date.now();
          const result = await toolSpan(AGENT, call.function.name, call.function.arguments, async () => {
            const impl = tools[call.function.name as ToolName];
            if (!impl) throw new Error(`unknown tool ${call.function.name}`);
            return impl(JSON.parse(call.function.arguments));
          });
          add({ kind: 'tool', name: call.function.name, detail: call.function.arguments, result: result.slice(0, 1200), ms: Date.now() - t1 });
          messages.push({ role: 'tool', tool_call_id: call.id, content: result });
        }
      }
      if (ctx.evidence) await readBack(ctx);
      root.setAttributes({
        'gen_ai.input.messages': JSON.stringify([{ role: 'user', parts: [{ type: 'text', content: request }] }]),
        'gen_ai.output.messages': JSON.stringify([{ role: 'assistant', parts: [{ type: 'text', content: reply }] }]),
      });
    }));

  return {
    tripId: trip.id, traceId, conversationId, request, reply, outcome: await grade(trip, ctx.world, reply),
    steps, world: ctx.world, inputTokens, outputTokens, ms: Date.now() - started,
  };
}
