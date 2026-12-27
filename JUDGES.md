# Check it in five minutes

1. **Play a round.** Open https://deadpan-trace.vercel.app/play and press **Start a round**. An agent books a train with one bug planted, or none. The trace you read comes back from Sentry. A round takes about a minute.
2. **Try a bug that stays green.** https://deadpan-trace.vercel.app/play?bug=utc-shift moves every departure by an hour. Every span says `ok`.
3. **Try one the detective gets wrong.** https://deadpan-trace.vercel.app/play?bug=dropped-profile-fields
4. **Read the results.** The table in [README.md](README.md) is generated from `results/`. `npm test` runs without keys.
5. **Check a claim.** [CLAIMS.md](CLAIMS.md) says where each number comes from and what is made up.

| Asked for | Where |
|---|---|
| Agent, model and tool spans, token usage | `lib/patient.ts`, `lib/llm.ts` |
| Conversations | One `gen_ai.conversation.id` per run, `lib/telemetry.ts` |
| Decision spans | `lib/judge.ts` |
| Traces used by code, not only by people | `lib/sentry-read.ts` feeds the detective |
| Broken tool calls | 24 of them, `lib/faults.ts` |
| Wasted tokens | `raw-payload`, `resent-context` and `hidden-retries` in the results table |
