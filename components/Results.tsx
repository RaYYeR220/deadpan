'use client';
import { useState } from 'react';
import type { Bug, totals } from '../lib/results.ts';

type Mode = 'standard' | 'evidence';
const n = (v: number) => Math.round(v).toLocaleString('en-US');

/** 24 columns, one per bug. Three marks in a column, one per trip. */
function Field({ bugs, mode, key3, tone }: { bugs: Bug[]; mode: Mode; key3: 'red' | 'odd' | 'named'; tone?: string }) {
  return (
    <div className={`field ${tone ?? ''}`} aria-hidden="true">
      {bugs.map((b) => <div key={b.id} title={b.title}>{b.runs[mode].map((r, i) => <i key={i} className={r[key3] ? 'on' : ''} />)}</div>)}
    </div>
  );
}

export default function Results({ bugs, t }: { bugs: Bug[]; t: typeof totals }) {
  const [mode, setMode] = useState<Mode>('evidence');
  const e = t.effort;
  return (
    <>
      <section className="band" id="results">
        <header className="head">
          <h2>Who noticed the {t.broken} broken runs</h2>
          <div className="switch" role="group" aria-label="What the trace keeps">
            <button aria-pressed={mode === 'standard'} onClick={() => setMode('standard')}>Usual trace</button>
            <button aria-pressed={mode === 'evidence'} onClick={() => setMode('evidence')}>With raw bodies</button>
          </div>
        </header>
        <div className="who">
          <div><h3>Sentry turned red</h3><p>A span with a failing status.</p></div>
          <strong className="num">{t.red}</strong><Field bugs={bugs} mode={mode} key3="red" tone="alarm" />
        </div>
        <div className="who">
          <div><h3>Count rules</h3><p>Unusual tokens, calls, model or finish reason. They say something is odd, not what.</p></div>
          <strong className="num">{t.odd[mode]}</strong><Field bugs={bugs} mode={mode} key3="odd" />
        </div>
        <div className="who">
          <div><h3>The detective named the bug</h3><p>A second agent that sees the trace and nothing else.</p></div>
          <strong className="num">{t.named[mode]}</strong><Field bugs={bugs} mode={mode} key3="named" />
        </div>
        <p className="note">One column is one bug, one dot is one trip. The detective also read {t.healthy} healthy runs and accused {t.accused === 0 ? 'none of them' : t.accused}. On the two trips it was never tuned on, it named {t.heldOut.standard} of {t.heldOut.of} from the usual trace and {t.heldOut.evidence} with raw bodies.</p>
      </section>

      <section className="band" id="method">
        <header className="head"><h2>What changed was the trace</h2><p>Same detective, same prompt, same budget. The trace now keeps raw request and response bodies, the age of a cache hit, and one read of the ledger at the end.</p></header>
        <div className="pair">
          <figure>
            <figcaption>Usual trace</figcaption>
            <dl>
              <dt>GET transport.opendata.ch/v1/connections</dt><dd>200, ok</dd>
              <dt>http.response.body</dt><dd className="gone">not recorded</dd>
              <dt>search_connections returned</dt><dd>07:32</dd>
            </dl>
            <p>The detective called this run healthy.</p>
          </figure>
          <figure>
            <figcaption>With raw bodies</figcaption>
            <dl>
              <dt>GET transport.opendata.ch/v1/connections</dt><dd>200, ok</dd>
              <dt>http.response.body</dt><dd className="hit">08:32</dd>
              <dt>search_connections returned</dt><dd className="hit">07:32</dd>
            </dl>
            <p>The detective named it: every time is one hour early.</p>
          </figure>
        </div>
        <div className="stats">
          <div><b>{e.standard.seconds.toFixed(1)} s → {e.evidence.seconds.toFixed(1)} s</b><span>median time to a verdict</span></div>
          <div><b>{n(e.standard.tokens)} → {n(e.evidence.tokens)}</b><span>median output tokens</span></div>
          <div><b>{e.standard.cutOff} → {e.evidence.cutOff}</b><span>times in {e.standard.of} it ran out of room and had to be cut off</span></div>
        </div>
      </section>

      <section className="band" id="bugs">
        <header className="head"><h2>The 24 bugs</h2><p>None of them is invented. Each rebuilds something people reported in {t.posts} posts for the same challenge.</p></header>
        <ul className="bugs">
          {bugs.map((b) => {
            const hit = b.runs[mode].filter((r) => r.named).length, red = b.runs[mode].some((r) => r.red);
            return (
              <li key={b.id}>
                <details>
                  <summary>
                    <span className="bt">{b.title}</span>
                    <span className="bx">{b.truth}</span>
                    <span className="bn">{red && <em>red in Sentry</em>}named {hit} of 3</span>
                  </summary>
                  <div className="src">
                    {b.sources.map((s) => <p key={s.url}><a href={s.url} target="_blank" rel="noreferrer">@{s.handle}</a> “{s.quote}”</p>)}
                    <a className="txt" href={`/play?bug=${b.id}`}>Run this bug</a>
                  </div>
                </details>
              </li>
            );
          })}
        </ul>
        <p className="note">Counts are for traces {mode === 'evidence' ? 'with raw bodies' : 'as usually recorded'}. Switch at the top of the results.</p>
      </section>
    </>
  );
}
