import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FAULTS } from '../lib/faults.ts';
import { detect, HEALTHY, replayRound, reveal, traceOf } from '../lib/round.ts';

test('every recorded round plays to the end without a network', async () => {
  for (const mode of ['standard', 'evidence'] as const) {
    for (const id of [...FAULTS.map((f) => f.id), HEALTHY]) {
      const { round, shown } = replayRound(id, mode, () => {});
      assert.ok(!JSON.stringify({ ...shown, options: [] }).includes(id === HEALTHY ? '"fault"' : id), `${id} leaks before the guess`);
      const { spans } = await traceOf(round);
      assert.ok(spans.length > 5 && !JSON.stringify(spans).includes(`"${id}"`));
      const steps: { tool: string; detail: string }[] = [];
      const finding = await detect(round, (s) => steps.push(s));
      assert.equal(steps.at(-1)!.tool, 'report');
      assert.equal(steps.at(-1)!.detail, '', 'the verdict must not travel with the steps');
      const end = reveal(round, id, finding);
      assert.equal(end.answer.id, id);
      assert.ok(end.guessRight);
      if (id === HEALTHY) assert.ok(end.detectiveRight);
      else assert.ok(end.answer.sources.length > 0);
    }
  }
});
