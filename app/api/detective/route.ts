import { bad, busy, stream, tooMany } from '../../../lib/http.ts';
import { detect, type Round } from '../../../lib/round.ts';
import { open } from '../../../lib/seal.ts';

export const maxDuration = 180;

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const round = open<Round>(String(body?.token ?? ''));
  if (!round) return bad('This round has expired. Start another one.');
  if (typeof body.guess !== 'string') return bad('File a guess first.');
  if (!round.recorded && tooMany(req)) return busy();
  return stream(async (send) => {
    const reveal = await detect(round, body.guess, (s) => send({ type: 'step', ...s }));
    send({ type: 'done', ...reveal });
  });
}
