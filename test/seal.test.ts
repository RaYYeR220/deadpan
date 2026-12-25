import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FAULTS } from '../lib/faults.ts';
import { HEALTHY, optionsFor } from '../lib/round.ts';
import { open, seal } from '../lib/seal.ts';

process.env.ROUND_SECRET = 'test';

test('a sealed round opens again, hides the answer and refuses changes', () => {
  const token = seal({ fault: 'double-hold' });
  assert.deepEqual(open(token), { fault: 'double-hold' });
  assert.ok(!Buffer.from(token, 'base64url').toString('latin1').includes('double-hold'));
  assert.equal(open(`${token.slice(0, -2)}${token.endsWith('A') ? 'BB' : 'AA'}`), null);
  assert.equal(open(seal({ a: 1 }, -1)), null);
  assert.equal(open('junk'), null);
});

test('four options, the right one always among them, nothing-is-broken always last', () => {
  for (const f of [...FAULTS, null]) {
    const o = optionsFor(f);
    assert.equal(o.length, 4);
    assert.equal(new Set(o.map((x) => x.id)).size, 4);
    assert.equal(o[3].id, HEALTHY);
    assert.ok(o.some((x) => x.id === (f?.id ?? HEALTHY)));
  }
});
