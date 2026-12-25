'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { clamp, ease, kmBetween, MAP_RATIO, ROUTES, STATIONS, SwissMap, type RouteId } from '../lib/swiss-map.ts';

type Tab = { route: RouteId; label: string; train: string; steps: [string, string][]; seconds: number };
/** Three real runs from the evaluation. */
const TABS: Tab[] = [
  {
    route: 'basel-lausanne', label: 'Basel to Lausanne, @aureliolo’s bug', train: 'S3 at 14:30', seconds: 15,
    steps: [['find_station', 'Lausanne → 8500024'], ['search_connections', 'S3, 14:30 to 14:50'], ['hold_seat', 'to 8500024, held'], ['The reply', '“arrives in Lausanne at 14:50”']],
  },
  {
    route: 'zurich-geneve', label: 'Zürich to Genève, healthy', train: 'IC 1 at 08:32', seconds: 8,
    steps: [['find_station', 'Genève → 8501008'], ['search_connections', 'IC 1, 08:32 to 11:25'], ['hold_seat', '08:32, held'], ['The reply', '“arrives in Genève at 11:25”']],
  },
  {
    route: 'luzern-lugano', label: 'Luzern to Lugano, healthy', train: 'IC 21 at 12:18', seconds: 8,
    steps: [['find_station', 'Lugano → 8505300'], ['search_connections', 'IC 21, 12:18 to 14:48'], ['hold_seat', '12:18, held'], ['The reply', '“arrives in Lugano at 14:48”']],
  },
];
const SHORT_BY = Math.round(kmBetween(STATIONS.lausen.at, STATIONS.lausanne.at));
const ZOOM = 3.4;

/** Moves in on Basel, lets the train arrive, then pulls back until Lausanne comes into view. */
function scene(tab: number, t: number) {
  if (tab !== 0) return { plan: ease(clamp((t - 0.15) / 1.5)), train: ease(clamp((t - 1.7) / 3.2)), wrong: 0, zoom: 1, ring: -1, dotted: false };
  const back = ease(clamp((t - 4.6) / 2.2));
  return { plan: ease(clamp((t - 5.6) / 1.8)), train: 0, wrong: ease(clamp((t - 1.6) / 2)), zoom: 1 + (ZOOM - 1) * (1 - back), ring: t - 3.7, dotted: true };
}
const STEP_AT = [[0.5, 1.2, 2, 4], [1.4, 2, 2.6, 5], [1.4, 2, 2.6, 5]];

export default function Hero({ broken, red }: { broken: number; red: number }) {
  const hero = useRef<HTMLElement>(null), canvas = useRef<HTMLCanvasElement>(null), copy = useRef<HTMLDivElement>(null);
  const from = useRef<HTMLDivElement>(null), to = useRef<HTMLDivElement>(null), stop = useRef<HTMLDivElement>(null), tip = useRef<HTMLDivElement>(null);
  const clock = useRef({ start: 0, held: false });
  const [tab, setTab] = useState(0);
  const [lit, setLit] = useState(0);
  const current = useRef(0);

  const choose = (i: number, held: boolean) => {
    current.current = i;
    clock.current = { start: performance.now(), held };
    setLit(0);
    setTab(i);
  };

  useEffect(() => {
    const el = hero.current!, map = new SwissMap(canvas.current!);
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let cursor: [number, number] | null = null, raf = 0, shown = -1, small = false, width = 0;
    clock.current.start = performance.now();

    const size = () => {
      const w = (width = el.clientWidth), h = el.clientHeight;
      small = w <= 820;
      if (small) {
        const top = copy.current!.offsetTop + copy.current!.offsetHeight + 40;
        map.layout(w, h, 10, top, w - 20);
      } else {
        const pad = parseFloat(getComputedStyle(copy.current!).left), room = h - 104;
        const mw = Math.min(w * 0.665, (room - 116) / MAP_RATIO, 1230);
        map.layout(w, h, w - mw - Math.max(24, pad * 0.55), 86 + (room - 86 - mw * MAP_RATIO) / 2, mw, copy.current!.offsetLeft + copy.current!.offsetWidth - 20);
      }
      shown = -1;
    };
    const put = (l: HTMLDivElement, place: string, dx: number, dy: number, on: boolean) => {
      const [x, y] = map.at(STATIONS[place].at);
      l.style.transform = `translate(${Math.min(x + dx, width - l.offsetWidth - 8)}px, ${y + dy}px)`;
      l.classList.toggle('on', on);
    };
    const frame = (now: number) => {
      const i = current.current, T = TABS[i], R = ROUTES[T.route];
      const t = calm ? 99 : (now - clock.current.start) / 1000;
      if (!calm && t > T.seconds) {
        if (clock.current.held) clock.current.start = now;
        else choose((i + 1) % TABS.length, false);
      }
      const s = scene(i, t);
      map.draw({ ...s, ring: calm ? -1 : s.ring, route: T.route, cursor });
      put(from.current!, R.from, small ? 8 : 14, i === 0 ? -46 : -40, t > 0.2);
      put(to.current!, R.to, small ? 10 : 16, 4, i === 0 ? s.plan > 0.98 : s.train > 0.97);
      put(stop.current!, 'lausen', small ? 12 : 18, -12, i === 0 && s.wrong > 0.95);
      const n = STEP_AT[i].filter((a) => t > a).length;
      if (n !== shown) setLit((shown = n));
      if (!calm) raf = requestAnimationFrame(frame);
    };
    const move = (e: PointerEvent) => {
      const b = el.getBoundingClientRect();
      cursor = [e.clientX - b.left, e.clientY - b.top];
      const hit = Object.keys(STATIONS).find((k) => { const p = map.at(STATIONS[k].at); return Math.hypot(p[0] - cursor![0], p[1] - cursor![1]) < 13; });
      if (hit) {
        tip.current!.textContent = `${STATIONS[hit].name} ${STATIONS[hit].id}`;
        put(tip.current!, hit, 12, 16, true);
      } else tip.current!.classList.remove('on');
      if (calm) frame(0);
    };
    const leave = () => { cursor = null; tip.current!.classList.remove('on'); if (calm) frame(0); };
    const resize = () => { size(); if (calm) frame(0); };

    size();
    raf = requestAnimationFrame(frame);
    document.fonts.ready.then(resize);
    addEventListener('resize', resize);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerleave', leave);
    // Reduced motion draws single frames, so a tab change has to ask for one.
    const redraw = () => calm && requestAnimationFrame(frame);
    el.addEventListener('click', redraw);
    return () => {
      cancelAnimationFrame(raf);
      removeEventListener('resize', resize);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerleave', leave);
      el.removeEventListener('click', redraw);
    };
  }, []);

  const T = TABS[tab], R = ROUTES[T.route];
  return (
    <section className="hero" ref={hero}>
      <canvas ref={canvas} role="img" aria-label="Map of Switzerland. A train booked from Basel to Lausanne stops in Lausen, near Basel, while every step of the trace says ok." />
      <div className="copy" ref={copy}>
        <h1>Nothing failed.<br />The train<br />was wrong.</h1>
        <p className="sub">Deadpan plants a silent bug in a train-booking agent and sends the trace to Sentry. Find it before the detective agent does.</p>
        <div className="cta"><Link className="btn" href="/play">Start a round</Link><a className="txt" href="#results">See the results</a></div>
        <p className="proof">{broken} broken runs. {red} turned red.</p>
      </div>
      <div className="lb" ref={from}><b>{STATIONS[R.from].name}</b><em>{T.train}</em></div>
      <div className="lb" ref={to}><b>{STATIONS[R.to].name}</b><em>{tab === 0 ? 'where they asked to go' : 'as asked'}</em></div>
      <div className="lb bad" ref={stop}><b>Lausen</b><em>the seat is held here, {SHORT_BY} km short</em></div>
      <div className="lb tip" ref={tip} />
      <div className="gap" />
      <div className="foot">
        <div className="tabs" role="group" aria-label="Runs">
          {TABS.map((x, i) => <button key={x.route} aria-pressed={i === tab} onClick={() => choose(i, true)}>{x.label}</button>)}
        </div>
        <div className="steps">
          {T.steps.map(([name, value], i) => (
            <div key={name} className={i < lit ? 'st on' : 'st'}><span>{name}</span><i>ok</i><p className={i === 3 ? 'say' : ''}>{value}</p></div>
          ))}
        </div>
      </div>
    </section>
  );
}
