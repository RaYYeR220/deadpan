'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Reveal, TraceView } from '../lib/round.ts';
import { clamp, ease, MAP_RATIO, SwissMap, type RouteId } from '../lib/swiss-map.ts';

type Mode = 'standard' | 'evidence';
type Shown = { request: string; reply: string; traceId: string; inputTokens: number; outputTokens: number; ms: number; options: { id: string; text: string }[]; token: string; recorded: boolean };
type Step = { kind: 'chat' | 'tool'; name: string; ms: number };
type Look = { tool: string; detail: string };
type Phase = 'idle' | 'running' | 'ingest' | 'guess' | 'waiting' | 'reveal' | 'error';
type Score = { rounds: number; you: number; detective: number };

const post = (path: string, body: object, signal: AbortSignal) => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Reads JSON lines and hands them over one by one. Recorded rounds are paced so they can be followed. */
async function events(res: Response, pace: number, on: (e: any) => void) {
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.message ?? 'The server did not answer.');
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let rest = '';
  for (;;) {
    const { value, done } = await reader.read();
    rest += value ?? '';
    const lines = rest.split('\n');
    rest = lines.pop()!;
    for (const l of lines.filter(Boolean)) {
      const e = JSON.parse(l);
      if (e.type === 'error') throw new Error(e.message);
      if (pace) await wait(pace);
      on(e);
    }
    if (done) return;
  }
}

/** The country, with the train moving as Rail Desk works. */
function Travel({ route, progress }: { route: RouteId | null; progress: number }) {
  const box = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const goal = useRef({ route, progress });
  goal.current = { route, progress };
  useEffect(() => {
    const el = box.current!, map = new SwissMap(canvas.current!), calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let raf = 0, at = 0, plan = 0, last: RouteId | null = null;
    const size = () => map.layout(el.clientWidth, el.clientHeight, 0, (el.clientHeight - el.clientWidth * MAP_RATIO) / 2, el.clientWidth);
    const frame = () => {
      const g = goal.current;
      if (g.route !== last) { last = g.route; at = plan = 0; }
      plan = calm ? 1 : Math.min(1, plan + 0.02);
      at = calm ? g.progress : at + (g.progress - at) * 0.05;
      map.draw({ route: g.route, plan: ease(plan), dotted: false, train: clamp(at), wrong: 0, zoom: 1, ring: -1, cursor: null });
      raf = requestAnimationFrame(frame);
    };
    size();
    frame();
    const watch = new ResizeObserver(size);
    watch.observe(el);
    return () => { cancelAnimationFrame(raf); watch.disconnect(); };
  }, []);
  return <div className="travel" ref={box}><canvas ref={canvas} aria-hidden="true" /></div>;
}

/** Keeps a date on one line. */
const dated = (t: string) => t.split(/(\d{4}-\d\d-\d\d)/).map((x, i) => (i % 2 ? <span key={i} className="date">{x}</span> : x));

const pretty = (v: string | number | boolean) => {
  if (typeof v !== 'string') return String(v);
  try { return JSON.stringify(JSON.parse(v), null, 2); } catch { return v; }
};
const LABEL: Record<string, string> = { 'gen_ai.invoke_agent': 'agent', 'gen_ai.chat': 'model', 'gen_ai.execute_tool': 'tool', 'http.client': 'http', 'cache.get': 'cache' };

function Trace({ view, read, accused, guilty }: { view: TraceView; read: Set<string>; accused?: string; guilty?: string | null }) {
  const [open, setOpen] = useState<string | null>(null);
  const { spans } = view;
  const start = Math.min(...spans.map((s) => s.start)), root = spans.find((s) => !s.parent) ?? spans[0];
  const total = Math.max(root.ms, ...spans.map((s) => (s.start - start) * 1000 + s.ms));
  const depth = useMemo(() => {
    const up = new Map(spans.map((s) => [s.id, s.parent]));
    return new Map(spans.map((s) => { let d = 0, p = s.parent; while (p && up.has(p)) { d++; p = up.get(p) ?? null; } return [s.id, d]; }));
  }, [spans]);
  return (
    <ol className="trace">
      {spans.map((s) => {
        const left = (((s.start - start) * 1000) / total) * 100, isOpen = open === s.id;
        const mark = accused === s.id ? 'accused' : '';
        const planted = guilty && guilty !== 'chat' && s.op === 'gen_ai.execute_tool' && s.name.endsWith(` ${guilty}`);
        return (
          <li key={s.id} className={`${mark} ${isOpen ? 'open' : ''}`}>
            <button aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : s.id)}>
              <span className="sn" style={{ paddingLeft: (depth.get(s.id) ?? 0) * 14 }}><i>{LABEL[s.op] ?? s.op}</i>{s.name.replace(/^(invoke_agent|chat|execute_tool) /, '')}</span>
              <span className="sb"><i style={{ left: `${Math.min(left, 99)}%`, width: `${Math.max((s.ms / total) * 100, 0.6)}%` }} /></span>
              <span className="sm">{s.ms < 10 ? s.ms.toFixed(1) : Math.round(s.ms)} ms</span>
              <span className={view.red.includes(s.id) ? 'so bad' : 'so'}>{view.red.includes(s.id) ? 'error' : 'ok'}</span>
              <span className={read.has(s.id) ? 'eye on' : 'eye'} title={read.has(s.id) ? 'Read by the detective' : undefined} />
            </button>
            {(mark || planted) && <p className="tag" style={{ paddingLeft: (depth.get(s.id) ?? 0) * 14 + 50 }}>{[planted && 'the bug is here', mark && 'accused by the detective'].filter(Boolean).join(', ')}</p>}
            {isOpen && (
              <dl className="attrs">
                {Object.entries(s.attributes).map(([k, v]) => <div key={k}><dt>{k}</dt><dd><pre>{pretty(v)}</pre></dd></div>)}
                {s.absent.map((k) => <div key={k}><dt>{k}</dt><dd className="gone">not here, but recorded on similar spans</dd></div>)}
                {!Object.keys(s.attributes).length && <div><dd className="gone">Nothing else was recorded on this span.</dd></div>}
              </dl>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function verdictLine(r: Reveal) {
  if (!r.verdict) return `It filed no verdict: ${r.failure ?? 'unknown reason'}.`;
  if (r.verdict.ruling === 'healthy') return 'It called the run healthy.';
  if (r.verdict.ruling === 'unproven') return `It could not tell. Missing from the trace: ${r.verdict.missing}`;
  return r.verdict.fault;
}

export default function Round({ bugs }: { bugs: { id: string; title: string }[] }) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [mode, setMode] = useState<Mode>('evidence');
  const [bug, setBug] = useState('');
  const [trip, setTrip] = useState<{ trip: RouteId; request: string } | null>(null);
  const [steps, setSteps] = useState<Step[]>([]);
  const [shown, setShown] = useState<Shown | null>(null);
  const [view, setView] = useState<TraceView | null>(null);
  const [looks, setLooks] = useState<Look[]>([]);
  const [report, setReport] = useState<string | null>(null);
  const [guess, setGuess] = useState<string | null>(null);
  const [first, setFirst] = useState<'you' | 'detective' | null>(null);
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const [error, setError] = useState('');
  const [hint, setHint] = useState(false);
  const [score, setScore] = useState<Score>({ rounds: 0, you: 0, detective: 0 });
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    const q = new URLSearchParams(location.search).get('bug');
    if (q && bugs.some((b) => b.id === q)) setBug(q);
    try { const s = JSON.parse(localStorage.getItem('deadpan-score') ?? ''); if (s?.rounds) setScore(s); } catch { /* first visit */ }
    return () => abort.current?.abort();
  }, [bugs]);

  const fail = (e: unknown, signal: AbortSignal) => {
    if (signal.aborted) return;
    setError(e instanceof Error ? e.message : 'Something went wrong.');
    setPhase('error');
  };

  const start = useCallback(async (recorded = false) => {
    abort.current?.abort();
    const { signal } = (abort.current = new AbortController());
    setPhase('running'); setTrip(null); setSteps([]); setShown(null); setView(null); setLooks([]); setReport(null);
    setGuess(null); setFirst(null); setReveal(null); setError(''); setHint(false);
    scrollTo({ top: 0 });
    try {
      let done: Shown | null = null;
      await events(await post('/api/round', { mode, fault: bug || undefined, recorded }, signal), recorded ? 260 : 0, (e) => {
        if (signal.aborted) return;
        if (e.type === 'start') setTrip(e);
        if (e.type === 'step') setSteps((s) => [...s, e]);
        if (e.type === 'done') done = e;
      });
      if (signal.aborted) return;
      if (!done) throw new Error('The run ended early. Start another one.');
      const run = done as Shown;
      setShown(run);
      setPhase('ingest');
      const res = await post('/api/trace', { token: run.token }, signal);
      const body = await res.json();
      if (!res.ok) throw new Error(body.message);
      setView(body);
      setPhase('guess');
      await events(await post('/api/detective', { token: run.token }, signal), recorded ? 5000 : 0, (e) => {
        if (signal.aborted) return;
        if (e.type === 'step') setLooks((l) => [...l, e]);
        if (e.type === 'done') { setReport(e.report); setFirst((f) => f ?? 'detective'); }
      });
    } catch (e) {
      fail(e, signal);
    }
  }, [bug, mode]);

  const file = (id: string) => {
    if (guess) return;
    setGuess(id);
    setFirst((f) => f ?? 'you');
    setPhase('waiting');
  };

  useEffect(() => {
    if (!guess || !report || !shown || reveal) return;
    const signal = abort.current!.signal;
    (async () => {
      const res = await post('/api/reveal', { token: shown.token, report, guess }, signal);
      const body = await res.json();
      if (!res.ok) throw new Error(body.message);
      setReveal(body);
      setPhase('reveal');
      setScore((s) => {
        const next = { rounds: s.rounds + 1, you: s.you + Number(body.guessRight), detective: s.detective + Number(body.detectiveRight) };
        try { localStorage.setItem('deadpan-score', JSON.stringify(next)); } catch { /* private window */ }
        return next;
      });
    })().catch((e) => fail(e, signal));
  }, [guess, report, shown, reveal]);

  const read = useMemo(() => {
    const ids = new Set<string>();
    for (const l of looks) if (l.tool === 'read_spans') try { for (const id of JSON.parse(l.detail).span_ids ?? []) ids.add(id); } catch { /* the model sent broken arguments */ }
    return ids;
  }, [looks]);

  const setup = (
    <div className="setup">
      <fieldset>
        <legend>What the trace keeps</legend>
        <div className="switch">
          <button aria-pressed={mode === 'evidence'} onClick={() => setMode('evidence')}>Raw bodies</button>
          <button aria-pressed={mode === 'standard'} onClick={() => setMode('standard')}>Usual trace</button>
        </div>
      </fieldset>
      <label>The bug
        <select value={bug} onChange={(e) => setBug(e.target.value)}>
          <option value="">Surprise me, or nothing at all</option>
          {bugs.map((b) => <option key={b.id} value={b.id}>{b.title}</option>)}
        </select>
      </label>
    </div>
  );

  if (phase === 'idle' || phase === 'running' || phase === 'ingest' || phase === 'error') {
    const tools = steps.filter((s) => s.kind === 'tool').length;
    return (
      <main className="stage">
        <div className="lead">
          {phase === 'idle' && (<>
            <h1>Find the bug before the detective does.</h1>
            <p className="sub">Rail Desk books a train now, with one silent bug planted or none. You read its trace. A second agent reads the same one.</p>
            {setup}
            <div className="cta"><button className="btn" onClick={() => start()}>Start a round</button><button className="txt" onClick={() => start(true)}>Play a recorded one</button></div>
          </>)}
          {(phase === 'running' || phase === 'ingest') && (<>
            <h1 className="mid">{phase === 'running' ? 'Rail Desk is booking.' : 'Reading the trace back from Sentry.'}</h1>
            {trip && <p className="ask">“{dated(trip.request)}”</p>}
            <ol className="feed" aria-live="polite">
              {steps.map((s, i) => <li key={i}><span>{s.kind === 'chat' ? 'model call' : s.name}</span><i>ok</i></li>)}
              <li className="busy"><span>{phase === 'running' ? 'working' : 'waiting for the last spans to arrive'}</span></li>
            </ol>
          </>)}
          {phase === 'error' && (<>
            <h1 className="mid">This round stopped.</h1>
            <p className="sub">{error}</p>
            <div className="cta"><button className="btn" onClick={() => start(true)}>Play a recorded one</button><button className="txt" onClick={() => start()}>Try live again</button></div>
          </>)}
        </div>
        <Travel route={trip?.trip ?? null} progress={phase === 'ingest' ? 1 : Math.min(tools / 6, 0.96)} />
      </main>
    );
  }

  const s = shown!, v = view!;
  const errors = v.red.length;
  return (
    <main className="desk">
      <section className="left" aria-label="Trace">
        <header>
          <h2>{v.spans.length} spans, {errors ? `${errors} failed` : 'all ok'}</h2>
          <p>{(s.ms / 1000).toFixed(1)} s, {s.inputTokens.toLocaleString('en-US')} tokens in, {s.outputTokens.toLocaleString('en-US')} out{s.recorded && <b className="rec">Recorded run</b>}</p>
        </header>
        <Trace view={v} read={read} accused={reveal?.verdict?.ruling === 'fault' ? reveal.verdict.span_id : undefined} guilty={reveal?.answer.guilty} />
        <p className="id"><span><i className="eye on" /> read by the detective</span><span>trace {s.traceId}</span></p>
      </section>

      <section className="right">
        <div className="talk"><p className="ask">“{dated(s.request)}”</p><p className="ans">{dated(s.reply)}</p></div>

        {phase !== 'reveal' ? (<>
          <h2>What broke?</h2>
          <div className="opts">
            {s.options.map((o) => <button key={o.id} disabled={!!guess} className={guess === o.id ? 'mine' : ''} onClick={() => file(o.id)}>{o.text}</button>)}
          </div>
          {!guess && (hint
            ? <p className="hint">{v.odd.length ? `Compared with healthy runs: ${v.odd.join('; ')}.` : 'Every count looks like a healthy run.'}</p>
            : <button className="txt small" onClick={() => setHint(true)}>Compare with healthy runs</button>)}
          <div className="det" aria-live="polite">
            <b>{report ? 'The detective has filed its report.' : guess ? 'You were first. The detective is still reading.' : 'The detective is reading.'}</b>
            <p>{looks.length === 0 ? 'Opening the trace' : `${read.size} of ${v.spans.length} spans read`}{!guess && report ? '. It stays sealed until you answer.' : ''}</p>
          </div>
        </>) : reveal && (
          <div className="out">
            <h2>{reveal.answer.title}</h2>
            <p className="truth">{reveal.answer.truth}</p>
            {reveal.answer.harm === 'waste' && <p className="truth">The booking itself was right. The bug only wasted calls or tokens.</p>}
            {reveal.answer.problems.length > 0 && <ul className="prob">{reveal.answer.problems.map((p) => <li key={p}>{p.replace(/\d{4}-\d\d-\d\dT/g, '')}</li>)}</ul>}
            <dl className="board">
              <div><dt>Sentry status</dt><dd>{errors ? `${errors} failed ${errors === 1 ? 'span' : 'spans'}` : 'all ok'}</dd></div>
              <div><dt>You{first === 'you' ? ', first' : ''}</dt><dd className={reveal.guessRight ? 'yes' : 'no'}>{reveal.guessRight ? 'right' : 'wrong'}</dd></div>
              <div><dt>Detective{first === 'detective' ? ', first' : ''}</dt><dd className={reveal.detectiveRight ? 'yes' : 'no'}>{reveal.detectiveRight ? 'right' : 'wrong'}</dd></div>
            </dl>
            <p className="said">{verdictLine(reveal)}</p>
            {reveal.overruled && <p className="hint">The grader accepted this answer. A human struck it out: it {reveal.overruled}.</p>}
            <p className="hint">{(reveal.ms / 1000).toFixed(0)} s, {reveal.inputTokens.toLocaleString('en-US')} tokens in, {reveal.outputTokens.toLocaleString('en-US')} out.</p>
            {reveal.answer.sources.length > 0 && (
              <div className="src"><h3>Who reported it</h3>{reveal.answer.sources.map((x) => <p key={x.url}><a href={x.url} target="_blank" rel="noreferrer">@{x.handle}</a> “{x.quote}”</p>)}</div>
            )}
            {setup}
            <div className="cta"><button className="btn" onClick={() => start()}>Next round</button><p className="proof">You {score.you}, detective {score.detective}, after {score.rounds} {score.rounds === 1 ? 'round' : 'rounds'}</p></div>
          </div>
        )}
      </section>
    </main>
  );
}
