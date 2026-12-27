# Deadpan

An AI agent books the wrong train and every span says `ok`. Deadpan measures how often that happens, who notices, and what the trace was missing.

Rail Desk is a small agent that books Swiss trains. Deadpan plants one of 24 silent bugs in it, sends the trace to Sentry, then lets three observers look at the same trace: Sentry's own span statuses, a second agent called the detective, and you.

**Play it: [deadpan-trace.vercel.app](https://deadpan-trace.vercel.app)** · [Check it in five minutes](JUDGES.md) · [Every claim and its evidence](CLAIMS.md)

The bugs are not invented. Each one rebuilds a mechanism that other people reported in their own [Sentry Agent Tracing Challenge](https://dev.to/challenges/sentry-2026-12-02) posts. `data/sources.json` links and quotes all of them.

## Results

<!-- results:start -->
| Broken runs noticed by | Usual trace | With bodies | Held-out trips, usual | Held-out trips, with bodies |
|---|---|---|---|---|
| A failing span status | 6 of 72 | 6 of 72 | 4 of 48 | 4 of 48 |
| Count rules (tokens, calls, model, finish reason)* | 36 of 72 | 39 of 72 | 25 of 48 | 27 of 48 |
| Detective v1, names the bug | 16 of 72 | 39 of 72 | 10 of 48 | 27 of 48 |
| Detective v2, names the bug | **33 of 72** | **61 of 72** | 22 of 48 | 40 of 48 |
| Healthy runs accused by v2 | 0 of 24 | 0 of 24 | 0 of 16 | 0 of 16 |

*They say that something is unusual, not what broke.

<details><summary>Every bug, three runs each</summary>

Cells are runs out of 3.

| Bug | Wrong result | Red span | v2, usual trace | v2, with bodies |
|---|---|---|---|---|
| `lookalike-station` | 3 | 0 | 0 | 3 |
| `cache-key-omits-destination` | 3 | 0 | 0 | 3 |
| `stale-cache` | 3 | 0 | 0 | 0 |
| `utc-shift` | 3 | 0 | 0 | 2 |
| `deadline-as-departure` | 3 | 0 | 3 | 3 |
| `swallowed-outage` | 3 | 3 | 3 | 3 |
| `silent-page-one` | 3 | 0 | 0 | 3 |
| `lost-transfers-field` | 3 | 0 | 0 | 3 |
| `zero-is-falsy` | 3 | 0 | 0 | 3 |
| `dropped-profile-fields` | 3 | 0 | 3 | 0 |
| `wrong-traveller` | 3 | 0 | 0 | 3 |
| `ignored-argument` | 3 | 0 | 0 | 3 |
| `double-hold` | 3 | 0 | 3 | 3 |
| `phantom-hold` | 3 | 0 | 0 | 3 |
| `swallowed-conflict` | 3 | 3 | 3 | 3 |
| `misaddressed-message` | 3 | 0 | 0 | 3 |
| `overwritten-time` | 3 | 0 | 0 | 3 |
| `front-truncated-prompt` | 3 | 0 | 3 | 3 |
| `vanishing-tools` | 3 | 0 | 3 | 2 |
| `empty-answer` | 3 | 0 | 3 | 3 |
| `model-swap` | 0 | 0 | 3 | 3 |
| `hidden-retries` | 0 | 0 | 3 | 3 |
| `raw-payload` | 0 | 0 | 3 | 3 |
| `resent-context` | 0 | 0 | 0 | 0 |

</details>
<!-- results:end -->

**Usual trace** means what HTTP and agent instrumentation normally keeps: prompts, tool arguments and results, model, tokens, method, URL, query and status. **With bodies** adds the raw request and response of each call, the age and origin of a cache hit, and one read of the ledger after the agent says it is done.

Two of the three trips were never used while the detective was being written. The rules were fixed before the final runs: [results/PROTOCOL.md](results/PROTOCOL.md).

## How it works

```mermaid
flowchart LR
  F[One of 24 bugs, or none] --> P[Rail Desk<br/>5 tools, open-weight model]
  P -- agent, model, tool, HTTP and cache spans --> S1[(Sentry: rail-desk)]
  S1 -- events API --> R[Trace reader]
  R --> Q[Statuses and count rules]
  R --> D[Detective<br/>list_spans, read_spans, report]
  D -- its own agent spans --> S2[(Sentry: deadpan)]
  D --> J[Grader, hidden answer key]
  J -- decision span --> S2
```

- `lib/patient.ts` is Rail Desk. `lib/faults.ts` holds the bugs: each changes one thing, and its description never reaches a span.
- `lib/world.ts` knows the right train and grades the run by code. The timetable is a committed snapshot of [transport.opendata.ch](https://transport.opendata.ch). The travellers, the seat ledger and the messages are made up.
- `lib/sentry-read.ts` reads a trace back from Sentry and waits until it is complete. The detective gets nothing else.
- `lib/detective.ts` is the detective, before (`v1`) and after (`v2`).
- `lib/judge.ts` compares a diagnosis with the answer key and records the decision as a `gen_ai.decide` span.
- `lib/round.ts` runs a live round for the web page. The answer travels sealed, so the browser cannot read it.

## Run it

Needs Node 24 and the variables in [.env.example](.env.example).

```bash
npm install
npm test                       # offline, no keys
npm run dev                    # the web page
npm run patient -- out/runs.json evidence 1 utc-shift,double-hold
```

The full evaluation, about $2 of model calls:

```bash
npm run patient -- out/final-standard.json standard 8
node --env-file=.env scripts/collect.ts out/final-standard.json out/final-standard-spans.json
node --env-file=.env scripts/investigate.ts out/final-standard.json out/final-standard-spans.json out/final-standard-v2.json v2 standard
node scripts/score.ts          # needs both modes and both versions
```

## Limits

- One agent, three trips, one run per bug and trip. The numbers describe this agent, not agents in general.
- The bugs were known while the detective was written. The held-out part is the trips, not the bugs.
- Raw bodies cost storage and can hold personal data. Rail Desk's travellers are fictional. Scrub yours before you record them.
- More evidence is not always better: see `dropped-profile-fields` in the table.

MIT licensed.
