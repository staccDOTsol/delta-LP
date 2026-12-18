/** Pure render shared by the signer-free preview and the confirmed publisher. */
export function renderStackBindings({deployment,neutral,nftBinding,nftOwner,nftPins,confirmed=true}){
  return {
    'strategy/member-deployment.ts':`const deployment = ${JSON.stringify(deployment,null,2)} as const;\nexport default deployment;\n`,
    'strategy/neutral-deployment.ts':`import type {Address,Hash} from 'viem';\nexport type NeutralDeployment={symbol:'ETH';address:Address;runtimeCodeHash:Hash;block:string;tiers:number};\nexport const neutralDeployments:readonly NeutralDeployment[]=${JSON.stringify(neutral,null,2)};\n`,
    'strategy/nft-deployment.ts':`import type {Address,Hash} from 'viem';\nexport type NftDeployment={adapter:Address;adapterRuntimeCodeHash:Hash;receipt:Address;collections:readonly {denomination:number;address:Address}[]};\nexport const nftDeployment:NftDeployment|null=${JSON.stringify(nftBinding,null,2)};\n`,
    'strategy/nft-pins.ts':`// ${confirmed?'Confirmed deployment fingerprints':'Local fork simulation fingerprints; not deployed'}; no signing material.\nexport const nftOwner='${nftOwner}' as const;\nexport const nftPins=${JSON.stringify(nftPins,null,2)} as const;\n`,
  };
}
