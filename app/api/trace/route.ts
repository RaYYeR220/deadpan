import { bad } from '../../../lib/http.ts';
import { traceOf, type Round } from '../../../lib/round.ts';
import { open } from '../../../lib/seal.ts';

export const maxDuration = 120;

export async function POST(req: Request) {
  const round = open<Round>(String((await req.json().catch(() => null))?.token ?? ''));
  if (!round) return bad('This round has expired. Start another one.');
  try {
    return Response.json(await traceOf(round));
  } catch (e) {
    console.error(e);
    return Response.json({ message: 'Sentry has not finished ingesting this trace. Try again in a moment.' }, { status: 503 });
  }
}
