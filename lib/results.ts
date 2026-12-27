import runs from '../results/runs.json' with { type: 'json' };
import summary from '../results/summary.json' with { type: 'json' };
import sources from '../data/sources.json' with { type: 'json' };
import { FAULTS } from './faults.ts';

type Mode = 'standard' | 'evidence';
export type Bug = {
  id: string; title: string; truth: string; harm: 'wrong' | 'waste';
  sources: { handle: string; title: string; url: string; quote: string }[];
  /** Per mode, for the same three trips: did each observer catch the run? */
  runs: Record<Mode, { red: boolean; odd: boolean; named: boolean }[]>;
};

/** Quotes come from Markdown posts. */
export const plain = (s: string) => s.replace(/\*\*|`/g, '');

const TRIPS = ['zurich-geneve', 'basel-lausanne', 'luzern-lugano'];
const of = (mode: Mode, fault: string | null) => runs.filter((r) => r.mode === mode && (r.fault ?? null) === fault).sort((a, b) => TRIPS.indexOf(a.trip) - TRIPS.indexOf(b.trip));

export const bugs: Bug[] = FAULTS.map((f) => ({
  id: f.id, title: f.title, truth: f.truth, harm: f.harm,
  sources: (sources as Record<string, Bug['sources']>)[f.id].map(({ handle, title, url, quote }) => ({ handle, title, url, quote: plain(quote) })),
  runs: Object.fromEntries((['standard', 'evidence'] as const).map((m) => [m, of(m, f.id).map((r) => ({ red: r.red.length > 0, odd: r.odd.length > 0, named: r.detective.v2.named }))])) as Bug['runs'],
}));

const median = (list: number[]) => {
  const s = [...list].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const effort = (mode: Mode) => {
  const d = runs.filter((r) => r.mode === mode).map((r) => r.detective.v2);
  return { seconds: median(d.map((x) => x.ms)) / 1000, tokens: median(d.map((x) => x.outputTokens)), cutOff: d.filter((x) => x.pressed).length, of: d.length };
};

export const totals = {
  broken: summary.all.standard.red.of, red: summary.all.standard.red.hit,
  odd: { standard: summary.all.standard.odd.hit, evidence: summary.all.evidence.odd.hit },
  named: { standard: summary.all.standard.v2.named.hit, evidence: summary.all.evidence.v2.named.hit },
  heldOut: { of: summary.heldOut.standard.v2.named.of, standard: summary.heldOut.standard.v2.named.hit, evidence: summary.heldOut.evidence.v2.named.hit },
  healthy: summary.all.standard.v2.falseAccusations.of + summary.all.evidence.v2.falseAccusations.of,
  accused: summary.all.standard.v2.falseAccusations.hit + summary.all.evidence.v2.falseAccusations.hit,
  posts: new Set(Object.values(sources as Record<string, { url: string }[]>).flat().map((s) => s.url)).size,
  effort: { standard: effort('standard'), evidence: effort('evidence') },
};
