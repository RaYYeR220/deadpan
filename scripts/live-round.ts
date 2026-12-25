/** usage: live-round.ts <base url> <standard|evidence> [fault id]. Plays one round against a running server. */
const [base, mode, fault] = process.argv.slice(2);
const post = (path: string, body: object) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const last = async (res: Response) => {
  const lines = (await res.text()).trim().split('\n').map((l) => JSON.parse(l));
  return { end: lines.at(-1), steps: lines.length - 1 };
};
const t0 = Date.now();
const lap = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;
const { end: round, steps } = await last(await post('/api/round', { mode, fault }));
if (round.type !== 'done') throw new Error(JSON.stringify(round));
if (fault && JSON.stringify({ ...round, options: [] }).includes(fault)) throw new Error('the answer leaked');
console.log(lap(), 'patient', steps, 'steps |', round.reply.slice(0, 110), '|', round.options.length, 'options');
const res = await post('/api/trace', { token: round.token });
const trace = await res.json();
console.log(lap(), 'trace', res.status, trace.spans?.length ?? trace.message, 'red', trace.red?.length, 'odd', trace.odd);
const { end: reveal, steps: read } = await last(await post('/api/detective', { token: round.token, guess: fault ?? 'healthy' }));
console.log(lap(), 'detective', read, 'steps | right', reveal.detectiveRight, reveal.same, '|', reveal.verdict?.ruling, reveal.verdict?.fault, '| answer', reveal.answer?.id, '| guess', reveal.guessRight, reveal.message ?? '');
export {};
