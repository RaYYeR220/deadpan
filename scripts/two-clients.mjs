import * as Sentry from '@sentry/node';
const got = { A: [], B: [] };
const tr = (k) => () => ({ send: async (e) => { got[k].push(JSON.stringify(e)); return { statusCode: 200 }; }, flush: async () => true });
const a = Sentry.init({ dsn: 'https://a@o1.ingest.sentry.io/1', tracesSampleRate: 1, transport: tr('A') });
const b = new Sentry.NodeClient({ ...a.getOptions(), dsn: 'https://b@o1.ingest.sentry.io/2', transport: tr('B') }); b.init();
const run = (client, name) => Sentry.withIsolationScope(() => Sentry.withScope((s) => { if (client) s.setClient(client); return Sentry.startNewTrace(() => Sentry.startSpan({ name, op: 'gen_ai.invoke_agent' }, () => Sentry.startSpan({ name: name + '-child', op: 'gen_ai.chat', attributes: { 'gen_ai.operation.name': 'chat' } }, () => new Promise((r) => setTimeout(r, 20))))); }));
await Promise.all([run(null, 'patient'), run(b, 'detective'), run(null, 'patient2'), run(b, 'detective2')]);
await a.flush(3000); await b.flush(3000);
for (const k of ['A', 'B']) console.log(k, ['patient', 'patient-child', 'detective', 'detective-child'].map((n) => n + '=' + got[k].join('').split(`"${n}"`).length).join(' '));
