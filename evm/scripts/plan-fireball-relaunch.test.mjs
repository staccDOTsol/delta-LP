import assert from 'node:assert/strict';
import { test } from 'node:test';
import { target } from './plan-fireball-relaunch.mjs';

test('new fanout plan cannot overwrite an old deployment', () => {
  assert.throws(() => target({}), /DELTA_FIREBALL_FANOUT/);
  assert.throws(() => target({ DELTA_FIREBALL_FANOUT: '0x1b88A6c6516FD2918905186F21Bb9F5CaA1a15c8' }), /legacy Homecoming/);
  const t = target({ DELTA_FIREBALL_FANOUT: '0x1111111111111111111111111111111111111111' });
  assert.match(t.planFile, /4663-fireball-plan\.json$/);
});
