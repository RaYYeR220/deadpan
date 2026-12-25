/** Streams JSON lines, so the page can show each step while the agents work. */
export function stream(work: (send: (event: object) => void) => Promise<void>): Response {
  const enc = new TextEncoder();
  return new Response(
    new ReadableStream({
      async start(ctrl) {
        const send = (event: object) => ctrl.enqueue(enc.encode(`${JSON.stringify(event)}\n`));
        try {
          await work(send);
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e);
          console.error(message);
          send({ type: 'error', message: /answered (402|429)/.test(message) ? 'The model budget for today is used up, or the provider is busy. Try a recorded round.' : 'This round failed on our side. Start another one.' });
        }
        ctrl.close();
      },
    }),
    { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' } },
  );
}

const seen = new Map<string, number[]>();
/** A light brake per visitor and instance. The hard daily cap sits on the model provider's key. */
export function tooMany(req: Request, max = 12, windowMs = 10 * 60 * 1000): boolean {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? 'local';
  const now = Date.now();
  const recent = (seen.get(ip) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= max) return true;
  if (seen.size > 5000) seen.clear();
  seen.set(ip, [...recent, now]);
  return false;
}
export const busy = () => Response.json({ message: 'Too many rounds from this address. Wait a few minutes.' }, { status: 429 });
export const bad = (message: string) => Response.json({ message }, { status: 400 });
