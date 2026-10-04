import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {prepareCutoverPreview} from './preview-v7-cutover.mjs';

test('preview maps the paused v7 successor without mutating active v6 bindings',()=>{
  const root=new URL('../../',import.meta.url);
  const current=['member-deployment','neutral-deployment','nft-deployment','nft-pins']
    .map(name=>readFileSync(new URL(`strategy/${name}.ts`,root),'utf8'));
  const preview=prepareCutoverPreview();
  assert.equal(preview.planHash,'0x3ca1748a3fca13ce2e6d4febdef89d9ce53114ae19a56bd8c13bbbc6e4f47c44');
  assert.equal(preview.deployment.version,'v7');
  assert.equal(preview.deployment.registryFile,'4663-neutral-v7-registry.json');
  assert.equal(preview.deployment.wizardFanout.toLowerCase(),'0x0a87da84277232720e0908cc7470e3a7f925748f');
  assert.equal(preview.deployment.contracts.MemberController.address.toLowerCase(),'0xf09232aee5c1daae27b966f4f5aefeb86662f1ec');
  assert.equal(preview.nftBinding.receipt.toLowerCase(),preview.deployment.contracts.NeutralVault.address.toLowerCase());
  assert.deepEqual(preview.nftBinding.collections.map(item=>item.denomination),[1,2,5,10]);
  assert.equal(Object.keys(preview.files).length,4);
  assert.match(preview.files['strategy/nft-pins.ts'],/Local fork simulation fingerprints; not deployed/);
  assert.notEqual(preview.files['strategy/member-deployment.ts'],current[0]);
  assert.deepEqual(['member-deployment','neutral-deployment','nft-deployment','nft-pins']
    .map(name=>readFileSync(new URL(`strategy/${name}.ts`,root),'utf8')),current);
});
