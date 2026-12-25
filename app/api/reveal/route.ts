import { bad } from '../../../lib/http.ts';
import { reveal, type Finding, type Round } from '../../../lib/round.ts';
import { open } from '../../../lib/seal.ts';

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const round = open<Round>(String(body?.token ?? ''));
  const report = open<{ traceId: string; finding: Finding }>(String(body?.report ?? ''));
  if (!round || !report || report.traceId !== round.traceId) return bad('This round has expired. Start another one.');
  if (typeof body.guess !== 'string') return bad('File a guess first.');
  return Response.json(reveal(round, body.guess, report.finding));
}
