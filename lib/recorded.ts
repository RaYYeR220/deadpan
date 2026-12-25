import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Verdict } from './detective.ts';
import type { SpanRow } from './sentry-read.ts';

/** A finished run from the evaluation, replayed when a live round cannot run. The page always labels it as recorded. */
export type RecordedRound = {
  fault: string | null; mode: 'standard' | 'evidence'; trip: string; traceId: string; conversationId: string; right: boolean; problems: string[];
  request: string; reply: string; inputTokens: number; outputTokens: number; ms: number;
  steps: { kind: 'chat' | 'tool'; name: string; ms: number }[]; spans: SpanRow[];
  detective: { verdict: Verdict | null; failure?: string; same: number | null; rightSpan: boolean | null; read: string[]; overruled?: string; inputTokens: number; outputTokens: number; ms: number };
};

export const recorded = (mode: string, fault: string | null): RecordedRound =>
  JSON.parse(readFileSync(join(process.cwd(), 'data', 'recorded', `${mode}-${fault ?? 'healthy'}.json`), 'utf8'));
