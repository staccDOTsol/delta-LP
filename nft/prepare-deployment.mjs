// Produces only unsigned, zero-value contract deployment/configuration calls.
// This never reads a key, broadcasts, seeds inventory, swaps or opens mints.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createPublicClient,http,encodeDeployData,encodeFunctionData,getCreate2Address,keccak256,toHex,concat,parseAbi} from 'viem';
const studio=process.argv.includes('--studio');
const fireball=process.argv.includes('--fireball');
if(fireball&&!studio)throw Error('Fireball editions require the Studio V3 route: pass --studio --fireball.');
const editionContract=fireball?'DnPendingSeaDropEditionV3':studio?'DnPendingSeaDropEditionV2':'DnPendingSeaDropEdition';
const planDir=process.argv.find(x=>x.startsWith('--plan-dir='))?.slice(11)||'artifacts/nft-deployment';
const factory='0x4e59b44847b379578588920cA78FbF26c0B4956C';
const targetPath=process.argv.find(x=>x.startsWith('--target='))?.slice(9);
const version=process.argv.find(x=>x.startsWith('--version='))?.slice(10);
if(!targetPath&&!version)throw Error('Supply --target=path or --version=v4 for the verified replacement stack. Legacy v3 cannot satisfy the new 3%/6% policy.');
if(targetPath&&version)throw Error('Use only one target source');
if(version&&(!/^v[1-9][0-9]*$/.test(version)||Number(version.slice(1))<4))throw Error('Replacement version must be v4 or later');
if(fireball&&(!version||Number(version.slice(1))<7))throw Error('Fireball requires a fresh tokenized --version=v7 or later.');
const source=JSON.parse(readFileSync(targetPath||`evm/deployments/4663-tokenized-${version}.json`,'utf8'));
if(version&&source.controllerName!==(fireball?'SplitFeeMemberControllerFireball':'SplitFeeMemberController'))throw Error('Manifest controller version mismatch');
if(fireball&&source.dependencies?.fanout?.toLowerCase()!=='0x0a87da84277232720e0908cc7470e3a7f925748f')throw Error('Fireball fanout mismatch');
const owner=fireball?source.owner:'0x26E8134eCC3af5cCE32f34B03E7BD2f318B25158';
const houseFees=fireball?source.steps?.HouseFeeRouterFireball?.address:'0xBfac70063f04e116F5a509cC746BEeb2F053467D';
if(!owner||!houseFees)throw Error('Fireball owner or primary house router missing');
if(fireball&&owner.toLowerCase()!=='0x26e8134ecc3af5cce32f34b03e7bd2f318b25158')throw Error('Unexpected Fireball NFT owner');
const target=targetPath?source:{chainId:source.chainId,receipt:source.steps.NeutralVault,weightedFanout:source.steps.WeightedNftFeeFanout};
if(target.chainId!==4663||!target.receipt?.address||!target.receipt?.runtimeCodeHash||!target.weightedFanout?.address||!target.weightedFanout?.runtimeCodeHash)throw Error('Target requires chainId, receipt and weightedFanout addresses/code hashes');
const receipt=target.receipt.address;
const client=createPublicClient({transport:http(process.env.ROBINHOOD_RPC_URL||'https://rpc.mainnet.chain.robinhood.com')});
const art=name=>JSON.parse(readFileSync(`evm/out/${name}.sol/${name}.json`,'utf8'));
const assets=JSON.parse(readFileSync('artifacts/nft-publication/editions.json','utf8'));
if(assets.length!==4||[1,2,5,10].some(d=>assets.filter(a=>a.denomination===d&&a.count===10000&&a.verifiedAt).length!==1))throw Error('All four published and verified editions are required.');
if(await client.getChainId()!==4663)throw Error('Wrong chain');
const block=await client.getBlock();
const dependencies={create2:factory,receipt,weightedFanout:target.weightedFanout.address,houseFees,seaDrop:'0x00005EA00Ac477B1030CE78506496e8C2dE24bf5',registry:'0x000000006551c19487814612e58FE06813775758',accountImplementation:'0x41C8f39463A868d3A88af00cd0fe7102F30E44eC',poolManager:'0x8366a39CC670B4001A1121B8F6A443A643e40951',swapHook:'0xC74E7983718DAEEfE5dA80690Afbd65d7eF74088',usdg:'0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168'};
const pinned={};
for(const [name,address] of Object.entries(dependencies)){
 const code=await client.getCode({address,blockNumber:block.number});if(!code||code==='0x')throw Error(`Missing ${name}`);
 pinned[name]={address,runtimeCodeHash:keccak256(code)};
}
const expectedReceiptHash=target.receipt.runtimeCodeHash;
if(pinned.receipt.runtimeCodeHash!==expectedReceiptHash)throw Error('Canonical receipt hash mismatch');
if(pinned.weightedFanout.runtimeCodeHash!==target.weightedFanout.runtimeCodeHash)throw Error('Fanout hash mismatch');
const abi=parseAbi(['function totalSupply() view returns(uint256)','function entriesOpen() view returns(bool)','function controller() view returns(address)','function ENTRY_FEE_BPS() view returns(uint256)','function EXIT_FEE_BPS() view returns(uint256)','function FEE_FANOUT() view returns(address)','function nftFanout() view returns(address)','function configured() view returns(bool)','function initializer() view returns(address)','function tokenCount() view returns(uint256)','function totalWeight() view returns(uint256)','function MAX_EXECUTION_LOSS_BPS() view returns(uint256)']);
const read=(address,functionName)=>client.readContract({address,abi,functionName,blockNumber:block.number});
const controller=await read(receipt,'controller');
if(await read(receipt,'MAX_EXECUTION_LOSS_BPS')!==100n)throw Error('Pending launch requires the corrected fee-aware vault with a bounded 1% execution-loss budget');
if(await read(controller,'ENTRY_FEE_BPS')!==300n||await read(controller,'EXIT_FEE_BPS')!==600n)throw Error('Replacement controller must charge 3%/6%');
const splitRouter=await read(controller,'FEE_FANOUT');
if((await read(splitRouter,'nftFanout')).toLowerCase()!==target.weightedFanout.address.toLowerCase())throw Error('Controller points to a different NFT fanout');
if(await read(target.weightedFanout.address,'configured')||(await read(target.weightedFanout.address,'initializer')).toLowerCase()!==owner.toLowerCase())throw Error('Expected unconfigured fanout initialized by the collection operator');
if(await read(target.weightedFanout.address,'tokenCount')!==40000n||await read(target.weightedFanout.address,'totalWeight')!==180000n)throw Error('Fanout must cover exactly the four launch collections');
const supply=await client.readContract({address:receipt,abi,functionName:'totalSupply',blockNumber:block.number});
const open=await client.readContract({address:receipt,abi,functionName:'entriesOpen',blockNumber:block.number});
const calls=[];
const deployments=[];
function deploy(name,args,label){
 const artifact=art(name),init=encodeDeployData({abi:artifact.abi,bytecode:artifact.bytecode.object,args});
 if((artifact.deployedBytecode.object.length-2)/2>24576||(init.length-2)/2>49152)throw Error('Contract size limit');
 const salt=keccak256(toHex(`deltaLP:nft:pending:v1:${label}`));
 const address=getCreate2Address({from:factory,salt,bytecodeHash:keccak256(init)});
 const data=concat([salt,init]);
 calls.push({label:`Deploy ${label}`,to:factory,data,value:'0'});
 deployments.push({label,contract:name,address,constructorArgs:args,creationCodeHash:keccak256(init)});
 return address;
}
function configure(contract,address,fn,args=[]){calls.push({label:`${address}: ${fn}`,to:address,data:encodeFunctionData({abi:art(contract).abi,functionName:fn,args}),value:'0'});}
const adapter=deploy('DnPendingAdapter',[owner,receipt,expectedReceiptHash],'pending-adapter');
const collections=[];
for(const edition of assets){
 // Read back the public collection and boundary tokens before encoding immutable URIs.
 for(const url of [edition.contractURI,`${edition.baseURI}1`,`${edition.baseURI}10000`]){
  const r=await fetch(url,{signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error(`Unavailable public metadata for $${edition.denomination}`);
  const m=await r.json();if(!m.image||m.image.includes('REPLACE_WITH_CID'))throw Error('Invalid public image URL');
 }
 const address=deploy(editionContract,[`Money Doubler $${edition.denomination}`,`DLP${edition.denomination}`,BigInt(edition.denomination),owner,adapter,houseFees],`edition-${edition.denomination}`);
 configure(editionContract,address,'configure');
 configure(editionContract,address,'setBaseURI',[edition.baseURI]);
 configure(editionContract,address,'setContractURI',[edition.contractURI]);
 configure(editionContract,address,'setProvenanceHash',[edition.provenanceHash]);
 configure(editionContract,address,'updateDropURI',[dependencies.seaDrop,edition.contractURI]);
 configure('DnPendingAdapter',adapter,'setEdition',[address,true]);
 collections.push({...edition,address});
}
configure('WeightedNftFeeFanout',target.weightedFanout.address,'configure',[collections.map(x=>x.address)]);
const bundle={version:fireball?4:studio?3:2,editionContract,launchMode:'pending-contribution',status:'unsigned-paused-deployment',chainId:4663,owner,observedAt:new Date(Number(block.timestamp)*1000).toISOString(),block:String(block.number),receiptSupply:String(supply),entriesOpen:open,adapter,collections,dependencies:pinned,deployments,calls,
 openingRequirements:['Explicit pending-USDG contribution display, fixed NFT-account withdrawal and later actual-receipt claims. No seed receipt inventory is required.','Fresh bounded ETH/USDG swap quotes and exact ETH prices, sale schedule, and per-wallet mint limit.','Canonical single-writer transaction submission; do not compete with the keeper EOA.','Verified deployed source/configuration and OpenSea indexing/compatibility check.'],
 explicitlyExcluded:['No USDG/ETH capital funding, swap, trade, approval, deposit, mint or unpause transaction is included.']};
mkdirSync(planDir,{recursive:true});
writeFileSync(`${planDir}/unsigned.json`,JSON.stringify(bundle,(_,v)=>typeof v==='bigint'?String(v):v,2));
console.log(JSON.stringify({adapter,collections:collections.map(x=>({denomination:x.denomination,address:x.address})),calls:calls.length,receiptSupply:String(supply),status:bundle.status}));
