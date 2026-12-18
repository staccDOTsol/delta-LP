#!/usr/bin/env node
// One-time, journaled conversion of only Superwizards #2-4 reroll WETH to ETH.
import {readFileSync,writeFileSync,existsSync,mkdirSync,renameSync} from 'node:fs';
import {createWalletClient,defineChain,http,parseAbi,parseAbiItem,encodeFunctionData,decodeEventLog,keccak256,formatEther} from 'viem';
import {client,rpc,loadSigner} from './preflight.mjs';

const broadcast=process.argv.includes('--broadcast');
if(process.argv.length>3||process.argv.slice(2).some(arg=>arg!=='--broadcast'))throw new Error('Use no arguments or --broadcast.');
const owner='0x26E8134eCC3af5cCE32f34B03E7BD2f318B25158';
const fanout='0x0a87Da84277232720e0908CC7470e3A7f925748f';
const weth='0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73';
const ids=[2n,3n,4n];
const fanoutAbi=parseAbi(['function fireball() view returns(address)','function weth() view returns(address)',
  'function pending(uint256) view returns(uint256)','function claimMany(uint256[],address) returns(uint256)']);
const nftAbi=parseAbi(['function ownerOf(uint256) view returns(address)']);
const wethAbi=parseAbi(['function balanceOf(address) view returns(uint256)','function withdraw(uint256)']);
const transfer=[parseAbiItem('event Transfer(address indexed from,address indexed to,uint256 value)')];
const dir=new URL('../../artifacts/owner-v7-launch/',import.meta.url);
const journalFile=new URL('rewards.json',dir);
const chain=defineChain({id:4663,name:'Robinhood Chain',nativeCurrency:{name:'ETH',symbol:'ETH',decimals:18},rpcUrls:{default:{http:[rpc]}}});
const signer=broadcast?loadSigner():null;
if(signer&&signer.address.toLowerCase()!==owner.toLowerCase())throw new Error('Wrong owner signer.');
const wallet=signer?createWalletClient({account:signer,chain,transport:http(rpc)}):null;
if(await client.getChainId()!==4663||
  (await client.readContract({address:fanout,abi:fanoutAbi,functionName:'weth'})).toLowerCase()!==weth.toLowerCase())
  throw new Error('Fireball fanout or chain identity mismatch.');
const fireball=await client.readContract({address:fanout,abi:fanoutAbi,functionName:'fireball'});
for(const id of ids)if((await client.readContract({address:fireball,abi:nftAbi,functionName:'ownerOf',args:[id]})).toLowerCase()!==owner.toLowerCase())
  throw new Error(`Superwizard #${id} is no longer owned by the launch wallet.`);
const pending=await Promise.all(ids.map(id=>client.readContract({address:fanout,abi:fanoutAbi,functionName:'pending',args:[id]})));
if(!broadcast){
  console.log(JSON.stringify({mode:'read-only',ids:ids.map(String),claimableWeth:formatEther(pending.reduce((a,b)=>a+b,0n)),
    eth:formatEther(await client.getBalance({address:owner})),
    weth:formatEther(await client.readContract({address:weth,abi:wethAbi,functionName:'balanceOf',args:[owner]}))}));
  process.exit(0);
}
mkdirSync(dir,{recursive:true,mode:0o700});
const journal=existsSync(journalFile)?JSON.parse(readFileSync(journalFile,'utf8')):{chainId:4663,owner,ids:ids.map(String),steps:{}};
if(journal.chainId!==4663||journal.owner.toLowerCase()!==owner.toLowerCase()||JSON.stringify(journal.ids)!==JSON.stringify(ids.map(String)))
  throw new Error('Launch rewards journal identity mismatch.');
function save(){const temp=new URL('rewards.json.tmp',dir);writeFileSync(temp,JSON.stringify(journal,null,2)+'\n',{mode:0o600});renameSync(temp,journalFile);}
async function send(key,to,data){
  let entry=journal.steps[key];
  if(entry&&entry.dataHash!==keccak256(data))throw new Error(`${key} transaction changed after signing.`);
  if(!entry){
    const [latest,nonce]=await Promise.all([client.getTransactionCount({address:owner,blockTag:'latest'}),client.getTransactionCount({address:owner,blockTag:'pending'})]);
    if(latest!==nonce)throw new Error('Owner has an unresolved pending nonce.');
    const gas=await client.estimateGas({account:owner,to,data})*120n/100n;
    const gasPrice=await client.getGasPrice()*125n/100n;
    if(gas*gasPrice>20_000_000_000_000n)throw new Error('Reward conversion gas exceeds the fixed cap.');
    if(await client.getBalance({address:owner})<gas*gasPrice)throw new Error('Insufficient gas balance.');
    const raw=await wallet.signTransaction({to,data,gas,gasPrice,nonce,type:'legacy'});
    const file=new URL(`${key}.signed`,dir);writeFileSync(file,raw,{mode:0o600});
    entry={status:'prepared',to,dataHash:keccak256(data),nonce,hash:keccak256(raw),rawFile:key+'.signed'};
    journal.steps[key]=entry;save();
  }
  let receipt=await client.getTransactionReceipt({hash:entry.hash}).catch(error=>{
    if(error.name==='TransactionReceiptNotFoundError')return null;throw error;
  });
  if(!receipt){
    const known=await client.getTransaction({hash:entry.hash}).catch(error=>{
      if(error.name==='TransactionNotFoundError')return null;throw error;
    });
    if(!known){
      if(await client.getTransactionCount({address:owner,blockTag:'pending'})!==entry.nonce)
        throw new Error(`${key} nonce moved without the journaled transaction.`);
      const raw=readFileSync(new URL(entry.rawFile,dir),'utf8');
      if(keccak256(raw)!==entry.hash)throw new Error('Signed transaction journal mismatch.');
      await client.sendRawTransaction({serializedTransaction:raw});
    }
    receipt=await client.waitForTransactionReceipt({hash:entry.hash,confirmations:2,pollingInterval:1000,timeout:90000});
  }
  if(receipt.status!=='success')throw new Error(`${key} reverted; inspect ${entry.hash}.`);
  entry.status='success';entry.block=String(receipt.blockNumber);
  entry.gasCostWei=String(receipt.gasUsed*receipt.effectiveGasPrice);save();
  return receipt;
}
const claimData=encodeFunctionData({abi:fanoutAbi,functionName:'claimMany',args:[ids,owner]});
const claimReceipt=await send('claim-2-4',fanout,claimData);
const paid=claimReceipt.logs.filter(log=>log.address.toLowerCase()===weth.toLowerCase()).flatMap(log=>{
  try{const event=decodeEventLog({abi:transfer,data:log.data,topics:log.topics});
    return event.eventName==='Transfer'&&event.args.from.toLowerCase()===fanout.toLowerCase()
      &&event.args.to.toLowerCase()===owner.toLowerCase()?[event.args.value]:[];}
  catch{return [];}
});
if(paid.length!==1||paid[0]===0n)throw new Error('Claim receipt lacks exactly one WETH transfer to owner.');
if(await client.readContract({address:weth,abi:wethAbi,functionName:'balanceOf',args:[owner]})<paid[0])
  throw new Error('Claimed WETH is not in the owner wallet.');
const withdrawData=encodeFunctionData({abi:wethAbi,functionName:'withdraw',args:[paid[0]]});
const withdrawReceipt=await send('unwrap-claimed',weth,withdrawData);
console.log(JSON.stringify({status:'claimed-and-unwrapped',ids:ids.map(String),claimedWeth:formatEther(paid[0]),
  claimTx:claimReceipt.transactionHash,unwrapTx:withdrawReceipt.transactionHash,
  totalGasCostEth:formatEther(BigInt(journal.steps['claim-2-4'].gasCostWei)+BigInt(journal.steps['unwrap-claimed'].gasCostWei)),
  nativeBalanceEth:formatEther(await client.getBalance({address:owner}))},null,2));
