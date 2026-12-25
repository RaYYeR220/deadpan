import { readFileSync, writeFileSync } from 'node:fs';

/** usage: readme.ts. Writes the results section of the README from results/summary.json. */
const s = JSON.parse(readFileSync('results/summary.json', 'utf8'));
const p = (c: { hit: number; of: number }) => `${c.hit} of ${c.of}`;
const { standard: a, evidence: b } = s.all;
const { standard: ha, evidence: hb } = s.heldOut;
const row = (name: string, ...cells: string[]) => `| ${name} | ${cells.join(' | ')} |`;
const block = [
  row('Broken runs noticed by', 'Usual trace', 'With bodies', 'Held-out trips, usual', 'Held-out trips, with bodies'),
  '|---|---|---|---|---|',
  row('A failing span status', p(a.red), p(b.red), p(ha.red), p(hb.red)),
  row('Count rules (tokens, calls, model, finish reason)*', p(a.odd), p(b.odd), p(ha.odd), p(hb.odd)),
  row('Detective v1, names the bug', p(a.v1.named), p(b.v1.named), p(ha.v1.named), p(hb.v1.named)),
  row('Detective v2, names the bug', `**${p(a.v2.named)}**`, `**${p(b.v2.named)}**`, p(ha.v2.named), p(hb.v2.named)),
  row('Healthy runs accused by v2', p(a.v2.falseAccusations), p(b.v2.falseAccusations), p(ha.v2.falseAccusations), p(hb.v2.falseAccusations)),
  '',
  '*They say that something is unusual, not what broke.',
  '',
  '<details><summary>Every bug, three runs each</summary>',
  '',
  'Cells are runs out of 3.',
  '',
  row('Bug', 'Wrong result', 'Red span', 'v2, usual trace', 'v2, with bodies'),
  '|---|---|---|---|---|',
  ...s.byFault.map((f: any) => row(`\`${f.id}\``, f.evidence.wrong, f.evidence.red, f.standard.v2, f.evidence.v2)),
  '',
  '</details>',
].join('\n');
const text = readFileSync('README.md', 'utf8').replace(/(<!-- results:start -->)[\s\S]*(<!-- results:end -->)/, (_m, x, y) => `${x}\n${block}\n${y}`);
writeFileSync('README.md', text);
