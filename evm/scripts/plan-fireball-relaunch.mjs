#!/usr/bin/env node
/** A staged migration plan only: current delta-LP router/controller/edition bytecode fixes old Wizards. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, getAddress, http, parseAbi, zeroAddress } from 'viem';

const EVM = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MEMBER_FILE = path.join(EVM, 'deployments/4663-tokenized-v6.json');
const NFT_FILE = path.join(EVM, 'deployments/4663-nft-v6.json');
const OLD = ['0x04C9229Fba6AFDC6ac9eD4312acb4BC74f1a436e', '0x1b88A6c6516FD2918905186F21Bb9F5CaA1a15c8'];
const FANOUT = parseAbi(['function fireball() view returns (address)', 'function weth() view returns (address)']);
const CORE = parseAbi(['function fanout() view returns (address)']);

export function target(env = process.env) {
  if (!env.DELTA_FIREBALL_FANOUT) throw new Error('Set DELTA_FIREBALL_FANOUT to the deployed Robinhood fanout.');
  const fanout = getAddress(env.DELTA_FIREBALL_FANOUT);
  if (fanout === zeroAddress || OLD.some(old => old.toLowerCase() === fanout.toLowerCase())) {
    throw new Error('New Fireball fanout required; legacy Homecoming addresses are refused.');
  }
  const planFile = path.resolve(env.DELTA_FIREBALL_PLAN_OUT || path.join(EVM, 'deployments/4663-fireball-plan.json'));
  if (planFile === MEMBER_FILE || planFile === NFT_FILE) throw new Error('A relaunch plan cannot overwrite a deployed manifest.');
  return { fanout, planFile };
}

async function verify(plan, env) {
  const client = createPublicClient({ transport: http(env.ROBINHOOD_RPC_URL || 'https://rpc.mainnet.chain.robinhood.com') });
  const [chainId, code] = await Promise.all([client.getChainId(), client.getCode({ address: plan.newFanout })]);
  if (chainId !== 4663 || !code || code === '0x') {
    throw new Error('New fanout is absent or the RPC is on the wrong chain.');
  }
  const [fireball, weth] = await Promise.all([
    client.readContract({ address: plan.newFanout, abi: FANOUT, functionName: 'fireball' }),
    client.readContract({ address: plan.newFanout, abi: FANOUT, functionName: 'weth' }),
  ]);
  const bound = await client.readContract({ address: fireball, abi: CORE, functionName: 'fanout' });
  if (bound.toLowerCase() !== plan.newFanout.toLowerCase()) throw new Error('Fireball core is not bound to this fanout.');
  return { checkedAt: new Date().toISOString(), chainId: 4663, fireball, weth };
}

export async function main(args = process.argv.slice(2), env = process.env) {
  if (args.length > 1 || (args[0] && !['--plan', '--verify', '--verify-and-write'].includes(args[0]))) {
    throw new Error('Use --plan (default), --verify, or --verify-and-write.');
  }
  const mode = args[0] || '--plan';
  const cfg = target(env);
  const [members, nfts] = await Promise.all([
    fs.readFile(MEMBER_FILE, 'utf8').then(JSON.parse),
    fs.readFile(NFT_FILE, 'utf8').then(JSON.parse),
  ]);
  if (members.chainId !== 4663 || nfts.chainId !== 4663 || members.controllerName !== 'SplitFeeMemberController') {
    throw new Error('Unexpected v6 deployment identity.');
  }
  const plan = {
    status: 'successor-source-staged-no-broadcast', chainId: 4663,
    newFanout: cfg.fanout, oldFanout: members.dependencies.fanout,
    predecessor: {
      memberVersion: members.version, memberStatus: members.status,
      controller: members.steps.SplitFeeMemberController?.address,
      splitRouter: members.steps.SplitHouseFeeRouter?.address,
      nftStatus: nfts.status, nftEditions: nfts.collections.map(x => x.address),
    },
    targetManifest: cfg.planFile,
    successorSource: {
      memberController: 'SplitFeeMemberControllerFireball',
      memberHouseRouter: 'SplitHouseFeeRouterFireball',
      nftPrimaryRouter: 'HouseFeeRouterFireball',
      nftEdition: 'DnPendingSeaDropEditionV3',
      minimumManifestVersion: 'v7',
    },
    activationGates: [
      'Re-run forge build and FireballSuccessorsForkTest against a current Robinhood fork before signing.',
      'Use a fresh v7 or later journal; the v6 controller, routers, editions, manifests, claims and existing deposits stay on the old fanout.',
      'Coordinate the 0x26E8 owner/initializer signer for NFT setup; the 0x3Cac deployer alone cannot configure the new editions.',
      'Prepare and simulate a new paused NFT bundle, then validate source and owner/fee wiring before publishing new site/worker bindings.',
      'Preserve existing 50/50 house-fee split and 1% primary Wizard fee unless an economic change is separately approved.',
      'Recheck that USDG is active and its balance is booked in the new fanout before opening fees; the 2026-10-04 snapshot showed it active.',
      'Reconcile existing member deposits/NFT mint state before cutover; no live router or mint should change before the full new stack is verified.',
    ],
  };
  if (mode !== '--plan') plan.liveVerification = await verify(plan, env);
  if (mode === '--verify-and-write') {
    await fs.mkdir(path.dirname(cfg.planFile), { recursive: true });
    await fs.writeFile(cfg.planFile, JSON.stringify(plan, null, 2) + '\n', { flag: 'wx' });
  }
  console.log(JSON.stringify(plan, null, 2));
  return plan;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(`delta-LP Fireball plan: ${error.shortMessage || error.message}`); process.exitCode = 1; });
}
