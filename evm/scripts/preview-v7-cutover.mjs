#!/usr/bin/env node
/** Render proposed v7 site/keeper bindings into ignored artifacts only. No RPC or signer. */
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {getAddress,keccak256,toHex} from 'viem';
import {renderStackBindings} from './stack-binding-render.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const source=file=>readFileSync(join(root,file),'utf8');
const json=file=>JSON.parse(source(file));
const equal=(a,b)=>a?.toLowerCase()===b?.toLowerCase();
const expectedFanout='0x0a87Da84277232720e0908CC7470e3A7f925748f';
const editionTiers=[1,2,5,10];

export function prepareCutoverPreview(){
  const manifest=json('evm/deployments/4663-tokenized-v7.json');
  const historical=json('evm/deployments/4663-tokenized-v6.json');
  const historicalNft=json('evm/deployments/4663-nft-v6.json');
  const planText=source('artifacts/nft-deployment-v7/unsigned.json');
  const plan=JSON.parse(planText),simulation=json('artifacts/nft-deployment-v7/fork-simulation.json');
  const planHash=keccak256(toHex(planText));
  if(manifest.chainId!==4663||manifest.version!=='v7'||manifest.status!=='deployed-empty'
    ||manifest.controllerName!=='SplitFeeMemberControllerFireball'||!equal(manifest.dependencies.fanout,expectedFanout))
    throw new Error('Unexpected v7 core identity or stage.');
  if(plan.chainId!==4663||plan.status!=='unsigned-paused-deployment'||plan.launchMode!=='pending-contribution'
    ||!equal(plan.owner,manifest.owner)||!equal(plan.dependencies.receipt.address,manifest.steps.NeutralVault.address)
    ||!equal(plan.dependencies.weightedFanout.address,manifest.steps.WeightedNftFeeFanout.address)
    ||!equal(plan.dependencies.houseFees.address,manifest.steps.HouseFeeRouterFireball.address)
    ||plan.calls.length!==30||plan.deployments.length!==5||plan.collections.length!==4
    ||plan.collections.some((item,i)=>item.denomination!==editionTiers[i]))
    throw new Error('Unsigned v7 NFT bundle does not match the deployed core.');
  if(simulation.status!=='local-fork-simulation-only'||simulation.planHash!==planHash
    ||simulation.receipts.length!==30)throw new Error('NFT fork simulation is absent or stale.');
  const snapshots=[
    ['strategy/member-deployment-v6.ts',historical.steps.SplitFeeMemberController.address],
    ['strategy/neutral-deployment-v6.ts',historical.steps.NeutralVault.address],
    ['strategy/nft-deployment-v6.ts',historicalNft.adapter],
    ['strategy/nft-pins-v6.ts',historicalNft.collections[0].address],
  ];
  for(const [file,address] of snapshots)if(!source(file).toLowerCase().includes(address.toLowerCase()))
    throw new Error(`Historical v6 binding missing: ${file}`);
  for(const [file,address] of [
    ['strategy/member-deployment.ts',historical.steps.SplitFeeMemberController.address],
    ['strategy/neutral-deployment.ts',historical.steps.NeutralVault.address],
    ['strategy/nft-deployment.ts',historicalNft.adapter],
  ])if(!source(file).toLowerCase().includes(address.toLowerCase()))
    throw new Error(`Active binding changed before v7 promotion: ${file}`);
  if(!source('web/main.tsx').includes("location.pathname==='/legacy-v6'")
    ||!source('web/LegacyV6Page.tsx').includes('historicalV6')
    ||!source('web/trading/historical-nft-client.ts').includes('nft-deployment-v6.js'))
    throw new Error('Historical v6 recovery route is not pinned.');
  if(/DELTA_KEEPER_STATE\s*=\s*["'][^"']*keeper-v6/.test(source('fly.toml')))
    throw new Error('Fly keeper is still pinned to the v6 state directory.');
  const steps=manifest.steps;
  const mapping={MemberController:'SplitFeeMemberControllerFireball',HouseFeeRouter:'SplitHouseFeeRouterFireball',
    WeightedNftFeeFanout:'WeightedNftFeeFanout',MemberV4Hook:'MemberV4Hook',NeutralEscrowFactory:'NeutralEscrowFactory',
    NeutralVault:'NeutralVault',NftPrimaryHouseFeeRouter:'HouseFeeRouterFireball'};
  const contracts={};
  for(const [label,name] of Object.entries(mapping)){
    const step=steps[name];
    if(step?.status!=='deployed'||!step.address||!step.runtimeCodeHash||!step.transactionHash)
      throw new Error(`Incomplete v7 contract pin: ${name}`);
    contracts[label]={address:getAddress(step.address),runtimeCodeHash:step.runtimeCodeHash,transactionHash:step.transactionHash};
  }
  if(!manifest.factory?.address||!manifest.factory?.runtimeCodeHash)throw new Error('Missing v7 factory pin.');
  contracts.MemberFactory={address:getAddress(manifest.factory.address),runtimeCodeHash:manifest.factory.runtimeCodeHash};
  const genesisBlock=String(Object.values(steps).map(step=>BigInt(step.blockNumber)).reduce((a,b)=>a<b?a:b));
  const deployment={chainId:4663,version:'v7',registryFile:'4663-neutral-v7-registry.json',genesisBlock,
    feePolicy:{entryFeeBps:300,exitFeeBps:600,wizardsBps:5000,nftsBps:5000},status:'prototype',contracts,
    fanout:contracts.HouseFeeRouter.address,wizardFanout:expectedFanout};
  const neutral=[{symbol:'ETH',address:contracts.NeutralVault.address,runtimeCodeHash:contracts.NeutralVault.runtimeCodeHash,
    block:steps.NeutralVault.blockNumber,tiers:50}];
  const adapter=plan.deployments.find(item=>item.contract==='DnPendingAdapter');
  if(!adapter||!equal(adapter.address,plan.adapter))throw new Error('Missing v7 NFT adapter.');
  const simulatedHash=address=>simulation.runtimeHashes[address.toLowerCase()];
  const nftPins=plan.deployments.map(item=>{
    const runtimeCodeHash=simulatedHash(item.address);
    if(!runtimeCodeHash)throw new Error(`Missing simulated runtime: ${item.address}`);
    return {address:item.address,runtimeCodeHash};
  });
  for(const item of Object.values(plan.dependencies)){
    if(!item.address||!item.runtimeCodeHash)throw new Error('Incomplete NFT dependency pin.');
    nftPins.push({address:item.address,runtimeCodeHash:item.runtimeCodeHash});
  }
  nftPins.push({address:'0x8Dc178eFB8111BB0973Dd9d722ebeFF267c98F94',
    runtimeCodeHash:'0xd707b1da8cb165e5ea35a3b4450d971eb562ec171e23492aa117036b78a868f6'});
  const nftBinding={adapter:adapter.address,adapterRuntimeCodeHash:simulatedHash(adapter.address),
    receipt:contracts.NeutralVault.address,collections:plan.collections.map(({denomination,address})=>({denomination,address}))};
  return {planHash,deployment,nftBinding,files:renderStackBindings({deployment,neutral,nftBinding,nftOwner:plan.owner,nftPins,confirmed:false})};
}

export function main(){
  if(process.argv.length!==2)throw new Error('The v7 cutover preview takes no arguments.');
  const preview=prepareCutoverPreview();
  const directory=join(root,'artifacts/cutover-v7-preview');
  for(const [file,content] of Object.entries(preview.files)){
    const target=join(directory,file);mkdirSync(join(target,'..'),{recursive:true});writeFileSync(target,content);
  }
  const report={status:'local-preview-only',planHash:preview.planHash,siteAndKeeperVersion:'v7',
    wizardFanout:preview.deployment.wizardFanout,controller:preview.deployment.contracts.MemberController.address,
    vault:preview.deployment.contracts.NeutralVault.address,nftAdapter:preview.nftBinding.adapter,
    collections:preview.nftBinding.collections,output:directory,
    remaining:['Register and verify 100 v7 members and configure the empty vault.',
      'Deploy and verify the paused NFT bundle with the owner.',
      'Keep v6 recovery open; coordinate old entry closure immediately before v7 site promotion.',
      'Run publish-stack-bindings.mjs --version=v7 against confirmed onchain state, then release the site and keeper.']};
  writeFileSync(join(directory,'report.json'),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify(report,null,2));
  return report;
}

if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){
  try{main();}catch(error){console.error(`v7 cutover preview: ${error.message}`);process.exitCode=1;}
}
