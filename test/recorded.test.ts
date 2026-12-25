import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FAULTS } from '../lib/faults.ts';
import { detect, HEALTHY, replayRound, traceOf } from '../lib/round.ts';

test('every recorded round plays to the end without a network', async () => {
  for (const mode of ['standard', 'evidence'] as const) {
    for (const id of [...FAULTS.map((f) => f.id), HEALTHY]) {
      const { round, shown } = replayRound(id, mode, () => {});
      assert.ok(!JSON.stringify({ ...shown, options: [] }).includes(id === HEALTHY ? '"fault"' : id), `${id} leaks before the guess`);
      const { spans } = await traceOf(round);
      assert.ok(spans.length > 5 && !JSON.stringify(spans).includes(`"${id}"`));
      const reveal = await detect(round, id, () => {});
      assert.equal(reveal.answer.id, id);
      assert.ok(reveal.guessRight);
      if (id === HEALTHY) assert.ok(reveal.detectiveRight);
      else assert.ok(reveal.answer.sources.length > 0);
    }
  }
});
