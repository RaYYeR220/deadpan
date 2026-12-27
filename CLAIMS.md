# Claims

Every public number about Deadpan, how strong the evidence is, and where to check it.

**Reproducible**: recompute it from files in this repo. **Live**: open it and try. **By hand**: a person read every case.

| Claim | Evidence | Where |
|---|---|---|
| 24 bugs rebuilt from 52 posts | By hand | `data/sources.json`: post, author and quote for each bug |
| 6 of 72 broken runs have a failing span, from 2 of 24 bugs | Reproducible | `results/runs.json`, field `red`; `node scripts/score.ts` |
| Count rules flag 36 of 72, and 39 with bodies | Reproducible | `results/runs.json`, field `odd`; `lib/signals.ts` |
| The detective names 33 of 72, and 61 with bodies | Reproducible, then by hand | `results/summary.json`; the 10 answers struck out are in `results/hand-check.json` |
| No healthy run accused, in 48 | Reproducible | `results/summary.json`, `falseAccusations` |
| 22 of 48 on trips never used for tuning, and 40 with bodies | Reproducible | `results/summary.json`, `heldOut` |
| Median 29.5 s to 14.9 s, and 4,889 to 2,018 output tokens | Reproducible | `results/runs.json`, `detective.v2` |
| Rules fixed before the final runs | Reproducible | `results/PROTOCOL.md`, git tag `frozen` |
| A round on the page runs the agent, reads the trace back from Sentry and starts the detective | Live | https://deadpan-trace.vercel.app/play |

## Real and made up

| Real | Made up |
|---|---|
| Model calls, tokens and latency | The travellers and their profiles |
| Traces, written to and read back from Sentry | The seat ledger and the confirmation messages |
| The timetable: a saved copy of transport.opendata.ch | The bugs, planted on purpose |

When a live round cannot run, the page plays a recorded one and says so.

## Not claimed

- That these rates hold for other agents, other models or other bugs.
- That the detective would find a bug nobody has described. All 24 were known while it was written.
- That raw bodies always help. `dropped-profile-fields` went from 3 of 3 to 0 of 3.
- That one run per bug and trip is a precise measurement.
