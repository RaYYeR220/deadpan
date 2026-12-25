import { bad, busy, stream, tooMany } from '../../../lib/http.ts';
import { detect, type Round } from '../../../lib/round.ts';
import { open, seal } from '../../../lib/seal.ts';

export const maxDuration = 180;

/** Starts as soon as the trace is on screen, so the visitor and the detective really race. */
export async function POST(req: Request) {
  const round = open<Round>(String((await req.json().catch(() => null))?.token ?? ''));
  if (!round) return bad('This round has expired. Start another one.');
  if (!round.recorded && tooMany(req)) return busy();
  return stream(async (send) => {
    const finding = await detect(round, (s) => send({ type: 'step', ...s }));
    send({ type: 'done', ms: finding.ms, report: seal({ traceId: round.traceId, finding }) });
  });
}
