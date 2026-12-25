import { FAULTS } from '../../../lib/faults.ts';
import { bad, busy, stream, tooMany } from '../../../lib/http.ts';
import { HEALTHY, replayRound, startRound } from '../../../lib/round.ts';
import { seal } from '../../../lib/seal.ts';

export const maxDuration = 120;

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const mode = body?.mode === 'standard' ? 'standard' : 'evidence';
  const want = body?.fault;
  if (want !== undefined && want !== HEALTHY && !FAULTS.some((f) => f.id === want)) return bad('Unknown bug.');
  const replay = body?.recorded === true;
  if (!replay && tooMany(req)) return busy();
  return stream(async (send) => {
    // Arguments and results stay out of the live feed: the trace is where the visitor should look.
    const onStep = (s: { kind: string; name: string; ms: number }) => send({ type: 'step', kind: s.kind, name: s.name, ms: s.ms });
    const onStart = (s: { trip: string; request: string }) => send({ type: 'start', ...s });
    const { round, shown } = replay ? replayRound(want, mode, onStep, onStart) : await startRound(want, mode, onStep, onStart);
    send({ type: 'done', recorded: replay, ...shown, token: seal(round) });
  });
}
