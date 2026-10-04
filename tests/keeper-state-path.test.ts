import test from 'node:test';
import assert from 'node:assert/strict';
import {cloudStatePath} from '../keeper/state-path.js';

test('a v7 Fly worker gets a fresh state directory and rejects the old v6 directory',()=>{
  assert.equal(cloudStatePath('v7'),'/data/keeper-v7');
  assert.equal(cloudStatePath('v7','/data/keeper-v7'),'/data/keeper-v7');
  assert.throws(()=>cloudStatePath('v7','/data/keeper-v6'),/does not match/);
  assert.equal(cloudStatePath('v6'),'/data/keeper-v6');
});
