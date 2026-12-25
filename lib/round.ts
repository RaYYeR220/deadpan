import * as Sentry from '@sentry/node';
import healthyShapes from '../data/healthy-shapes.json' with { type: 'json' };
import sources from '../data/sources.json' with { type: 'json' };
import { absent, investigate, VERSIONS, type Verdict } from './detective.ts';
import { FAULTS, faultById, type Fault } from './faults.ts';
import { rightSpan, sameFault } from './judge.ts';
import { requestFor, runPatient, type Step } from './patient.ts';
import { recorded } from './recorded.ts';
import { readTrace, type SpanRow } from './sentry-read.ts';
import { oddities, redSpans } from './signals.ts';
import { secondClient } from './telemetry.ts';
import { TRIPS } from './world.ts';

export type Mode = 'standard' | 'evidence';
/** Sealed into the token. The page only ever sees `options` until a guess is filed. */
export type Round = { fault: string | null; mode: Mode; trip: string; traceId: string; right: boolean; problems: string[]; recorded?: boolean };
export type Start = { trip: string; request: string };
export type Option = { id: string; text: string };
export const HEALTHY = 'healthy';

let detectiveClient: Sentry.NodeClient | undefined;
function telemetry() {
  if (!Sentry.getClient()) Sentry.init({ dsn: process.env.SENTRY_DSN_PATIENT, environment: 'live', tracesSampleRate: 1 });
  detectiveClient ??= secondClient(process.env.SENTRY_DSN_DETECTIVE, 'live');
  return detectiveClient;
}

const pick = <T>(list: T[]) => list[Math.floor(Math.random() * list.length)];
const shuffle = <T>(list: T[]) => list.map((x) => [Math.random(), x] as const).sort((a, b) => a[0] - b[0]).map(([, x]) => x);

/** The right answer, two wrong ones and "nothing is broken". One round in five is healthy. */
export function optionsFor(fault: Fault | null): Option[] {
  const decoys = shuffle(FAULTS.filter((f) => f.id !== fault?.id)).slice(0, fault ? 2 : 3);
  return [...shuffle([...(fault ? [fault] : []), ...decoys]).map((f) => ({ id: f.id, text: f.truth })), { id: HEALTHY, text: 'Nothing. The traveller got the right train.' }];
}

const choose = (want: string | undefined) => (want === HEALTHY ? null : want ? faultById(want) ?? null : Math.random() < 0.2 ? null : pick(FAULTS));

/** Same shape as a live round, taken from the evaluation. */
export function replayRound(want: string | undefined, mode: Mode, onStep: (s: Pick<Step, 'kind' | 'name' | 'ms'>) => void, onStart?: (s: Start) => void) {
  const fault = choose(want);
  const run = recorded(mode, fault?.id ?? null);
  onStart?.({ trip: run.trip, request: run.request });
  run.steps.forEach(onStep);
  const round: Round = { fault: run.fault, mode, trip: run.trip, traceId: run.traceId, right: run.right, problems: run.problems, recorded: true };
  return { round, shown: { request: run.request, reply: run.reply, traceId: run.traceId, conversationId: run.conversationId, inputTokens: run.inputTokens, outputTokens: run.outputTokens, ms: run.ms, mode, options: optionsFor(fault) } };
}

export async function startRound(want: string | undefined, mode: Mode, onStep: (s: Step) => void, onStart?: (s: Start) => void) {
  telemetry();
  const fault = choose(want);
  const trip = pick(TRIPS);
  onStart?.({ trip: trip.id, request: requestFor(trip) });
  const run = await runPatient(trip, fault, { evidence: mode === 'evidence', onStep });
  await Sentry.flush(5000);
  const round: Round = { fault: fault?.id ?? null, mode, trip: trip.id, traceId: run.traceId, right: run.outcome.right, problems: run.outcome.problems };
  return { round, shown: { request: run.request, reply: run.reply, traceId: run.traceId, conversationId: run.conversationId, inputTokens: run.inputTokens, outputTokens: run.outputTokens, ms: run.ms, mode, options: optionsFor(fault) } };
}

/** `absent` names attributes that similar spans have and this one lacks. The detective is told the same. */
export type TraceView = { spans: (SpanRow & { absent: string[] })[]; red: string[]; odd: string[] };

export async function traceOf(round: Round): Promise<TraceView> {
  const spans = round.recorded ? recorded(round.mode, round.fault).spans : await readTrace(round.traceId, 90000);
  return { spans: spans.map((s) => ({ ...s, absent: absent(s, spans) })), red: redSpans(spans).map((s) => s.id), odd: oddities(spans, healthyShapes[round.mode]) };
}

export type Reveal = {
  verdict: Verdict | null; failure?: string; same: number | null; rightSpan: boolean | null; detectiveRight: boolean;
  /** Set on recorded rounds when a human struck out the grader's credit. */
  overruled?: string;
  answer: { id: string; title: string; truth: string; guilty: string | null; harm: string | null; problems: string[]; sources: { handle: string; title: string; url: string; quote: string }[] };
  guessRight: boolean; inputTokens: number; outputTokens: number; ms: number;
};

export type Finding = Pick<Reveal, 'verdict' | 'failure' | 'same' | 'rightSpan' | 'detectiveRight' | 'overruled' | 'inputTokens' | 'outputTokens' | 'ms'>;

async function investigateLive(round: Round, fault: Fault | null, onStep: (s: { tool: string; detail: string }) => void): Promise<Finding> {
  const client = telemetry();
  const spans = await readTrace(round.traceId, 90000);
  const inv = await investigate(spans, VERSIONS.v2, healthyShapes[round.mode], client, onStep);
  const accused = inv.verdict?.ruling === 'fault' ? inv.verdict : null;
  const same = fault && accused ? await sameFault(fault, `${accused.fault} Evidence: ${accused.evidence}`, inv.conversationId, client) : null;
  await client.flush(5000);
  return {
    verdict: inv.verdict, failure: inv.failure, same, rightSpan: fault && accused ? rightSpan(fault, accused.span_id, spans) : null,
    detectiveRight: fault ? (same ?? 0) >= 0.5 : inv.verdict?.ruling === 'healthy', inputTokens: inv.inputTokens, outputTokens: inv.outputTokens, ms: inv.ms,
  };
}

function investigateRecorded(round: Round, onStep: (s: { tool: string; detail: string }) => void): Finding {
  const { read, ...d } = recorded(round.mode, round.fault).detective;
  onStep({ tool: 'list_spans', detail: '{}' });
  if (read.length) onStep({ tool: 'read_spans', detail: JSON.stringify({ span_ids: read }) });
  onStep({ tool: 'report', detail: '' });
  return { ...d, detectiveRight: round.fault ? (d.same ?? 0) >= 0.5 && !d.overruled : d.verdict?.ruling === 'healthy' };
}

/** Runs while the visitor is still reading. The report stays sealed until a guess is filed. */
export async function detect(round: Round, onStep: (s: { tool: string; detail: string }) => void): Promise<Finding> {
  // The report call carries the verdict in its arguments.
  const quiet = (s: { tool: string; detail: string }) => onStep(s.tool === 'report' ? { tool: 'report', detail: '' } : s);
  return round.recorded ? investigateRecorded(round, quiet) : investigateLive(round, round.fault ? faultById(round.fault)! : null, quiet);
}

export function reveal(round: Round, guess: string, finding: Finding): Reveal {
  const fault = round.fault ? faultById(round.fault)! : null;
  return {
    ...finding,
    answer: fault
      ? { id: fault.id, title: fault.title, truth: fault.truth, guilty: fault.guilty, harm: fault.harm, problems: round.problems, sources: (sources as any)[fault.id].map(({ handle, title, url, quote }: any) => ({ handle, title, url, quote: quote.replace(/\*\*|`/g, '') })) }
      : { id: HEALTHY, title: 'Nothing was broken', truth: 'A healthy run. The traveller got the right train.', guilty: null, harm: null, problems: round.problems, sources: [] },
    guessRight: guess === (round.fault ?? HEALTHY),
  };
}
