import {readFileSync,writeFileSync,existsSync,mkdirSync,renameSync,chmodSync} from 'node:fs';
import {createWalletClient,defineChain,http,keccak256,encodeFunctionData,encodeAbiParameters,toHex,formatEther} from 'viem';
import {client,rpc,loadSigner,stringify} from './preflight.mjs';

// Deploys empty member ERC-20s and custody contracts, then freezes vault membership.
// Does not enable entries, approve collateral, fund accounts, or submit trading orders.
const version=process.argv.find(s=>s.startsWith('--version='))?.slice(10);
if(!version||!/^v[1-9][0-9]*$/.test(version))throw new Error('An explicit --version=vN is required.');
const broadcast=process.argv.includes('--broadcast');
const reconcileDisplaced=process.argv.includes('--reconcile-displaced');
const pipeline=Number(process.argv.find(s=>s.startsWith('--pipeline='))?.slice(11)??1);
if(!Number.isInteger(pipeline)||pipeline!==1&&(pipeline<3||pipeline>5))throw new Error('Use --pipeline=3, 4, or 5.');
if(pipeline>1&&!broadcast)throw new Error('A pipelined registry requires --broadcast.');
if(reconcileDisplaced&&!broadcast)throw new Error('--reconcile-displaced requires --broadcast.');
const manifest=JSON.parse(readFileSync(new URL(`../deployments/4663-tokenized-${version}.json`,import.meta.url),'utf8'));
const controllerName=manifest.controllerName??'MemberController';
// Fireball v7 permits an isolated EOA to deploy the empty stack, but the
// controller's owner (not that deployer) must register members and configure
// the vault. Historical manifests use one signer for both roles.
const registryOwner=controllerName==='SplitFeeMemberControllerFireball'?manifest.owner:manifest.authority;
if(!registryOwner||controllerName==='SplitFeeMemberControllerFireball'
  && (Number(version.slice(1))<7||registryOwner.toLowerCase()!=='0x26e8134ecc3af5cce32f34b03e7bd2f318b25158'))
  throw new Error('Registry owner identity mismatch.');
const controller=manifest.steps[controllerName].address,vault=manifest.steps.NeutralVault.address;
const path=new URL(`../deployments/4663-neutral-${version}-registry.json`,import.meta.url);
const privateDir=new URL(`../../artifacts/neutral-registry-${version}/`,import.meta.url);
const signer=loadSigner();
const record=existsSync(path)?JSON.parse(readFileSync(path,'utf8')):{chainId:4663,controller,vault,symbol:'ETH',tiers:50,calls:{},members:[]};
if(record.controller!==controller||record.vault!==vault||registryOwner.toLowerCase()!==signer.address.toLowerCase()||await client.getChainId()!==4663)throw new Error('Registry identity mismatch.');
const chain=defineChain({id:4663,name:'Robinhood Chain',nativeCurrency:{name:'ETH',symbol:'ETH',decimals:18},rpcUrls:{default:{http:[rpc]}}});
const wallet=createWalletClient({account:signer,chain,transport:http(rpc)});
const artifacts=Object.fromEntries(['MemberController','NeutralVault'].map(name=>{const artifactName=name==='MemberController'?controllerName:name;return [name,JSON.parse(readFileSync(new URL(`../out/${artifactName}.sol/${artifactName}.json`,import.meta.url),'utf8'))];}));
for(const name of ['MemberController','NeutralVault']){
  const entry=manifest.steps[name==='MemberController'?controllerName:name],code=await client.getCode({address:entry.address});
  if(!code||keccak256(code)!==entry.runtimeCodeHash)throw new Error(`${name} runtime mismatch.`);
}
const read=(name,functionName,args=[])=>client.readContract({address:name==='MemberController'?controller:vault,abi:artifacts[name].abi,functionName,args});
if((await read('MemberController','owner')).toLowerCase()!==signer.address.toLowerCase())throw new Error('Not the registry owner.');
const response=await fetch('https://api.rh.lighter.xyz/api/v1/orderBookDetails?market_id=0',{signal:AbortSignal.timeout(10000)});
const body=await response.json(),market=body.order_book_details?.find(m=>m.market_id===0&&m.symbol==='ETH');
if(!response.ok||body.code!==200||!market||market.status!=='active'||market.market_config.force_reduce_only||Math.floor(10000/market.min_initial_margin_fraction)!==50||market.supported_size_decimals!==4||market.supported_price_decimals!==2)throw new Error('Venue family configuration changed.');
const group=keccak256(toHex('ETH'));
function save(){const tmp=new URL(`${path.pathname}.tmp`,'file:');writeFileSync(tmp,stringify(record)+'\n');renameSync(tmp,path);}
function spent(){return Object.values(record.calls).reduce((n,c)=>n+BigInt(c.gasCost??0),0n);}
// Reserve the remainder of the user's 0.006 ETH Delta launch cap for the
// separately journaled paused NFT bundle and the final cutover operations.
const registryGasCap=5_000_000_000_000_000n;
async function send(key,name,functionName,args){
  const to=name==='MemberController'?controller:vault;
  const data=encodeFunctionData({abi:artifacts[name].abi,functionName,args});
  let item=record.calls[key];
  if(item&&item.dataHash!==keccak256(data))throw new Error('Registry call changed after preparation.');
  if(item?.status==='success')return;
  if(!item){
    const gas=(await client.estimateGas({account:signer.address,to,data}))*120n/100n;
    const gasPrice=(await client.getGasPrice())*125n/100n;
    if(spent()+gas*gasPrice>registryGasCap)throw new Error('Registry would exceed its 0.005 ETH gas cap.');
    if(await client.getBalance({address:signer.address})<gas*gasPrice)throw new Error('Insufficient deployment gas.');
    if(!broadcast){console.log(stringify({mode:'simulation',key,maximumGasETH:formatEther(gas*gasPrice)}));return;}
    const [latest,nonce]=await Promise.all([
      client.getTransactionCount({address:signer.address,blockTag:'latest'}),
      client.getTransactionCount({address:signer.address,blockTag:'pending'}),
    ]);
    if(latest!==nonce)throw new Error('Owner has an unresolved pending transaction; wait before signing a registry call.');
    const raw=await wallet.signTransaction({to,data,gas,gasPrice,nonce,type:'legacy'});
    mkdirSync(privateDir,{recursive:true,mode:0o700});chmodSync(privateDir,0o700);
    writeFileSync(new URL(`${key}.signed`,privateDir),raw,{mode:0o600});
    item={status:'prepared',hash:keccak256(raw),nonce,dataHash:keccak256(data)};record.calls[key]=item;save();
  }
  let receipt=await client.getTransactionReceipt({hash:item.hash}).catch(e=>{if(e.name==='TransactionReceiptNotFoundError')return null;throw e;});
  if(!receipt){
    const known=await client.getTransaction({hash:item.hash}).catch(e=>{if(e.name==='TransactionNotFoundError')return null;throw e;});
    if(!known){
      if(await client.getTransactionCount({address:signer.address,blockTag:'pending'})!==item.nonce){
        // A separately operated owner wallet may consume this nonce after the
        // signed record is saved but before our send. Recovery must be an
        // explicit operator action after the conflicting nonce is final.
        if(!reconcileDisplaced)throw new Error(`Owner nonce moved past ${key}; inspect the saved hash and retry with --reconcile-displaced only after it is final.`);
        const tip=await client.getBlockNumber(),finalized=tip>32n?tip-32n:tip;
        const [finalNonce,receiptAgain,knownAgain]=await Promise.all([
          client.getTransactionCount({address:signer.address,blockNumber:finalized}),
          client.getTransactionReceipt({hash:item.hash}).catch(e=>{if(e.name==='TransactionReceiptNotFoundError')return null;throw e;}),
          client.getTransaction({hash:item.hash}).catch(e=>{if(e.name==='TransactionNotFoundError')return null;throw e;}),
        ]);
        if(finalNonce<=item.nonce||receiptAgain||knownAgain)throw new Error(`Cannot prove ${key} nonce was displaced at a confirmed block.`);
        const alreadyApplied=key==='configure'?await read('NeutralVault','configured'):
          (await read('MemberController','registeredSeries',[keccak256(encodeAbiParameters(
            [{type:'bytes32'},{type:'uint8'},{type:'bool'}],
            [group,Number(key.split('-')[1]),key.endsWith('-S')]))]))!==0n;
        if(alreadyApplied)throw new Error(`${key} changed on chain; inspect owner activity before retrying.`);
        record.displacedCalls??=[];record.displacedCalls.push({...item,key,status:'displaced-unbroadcast',confirmedThrough:String(finalized)});
        delete record.calls[key];save();
        return send(key,name,functionName,args);
      }
      const raw=readFileSync(new URL(`${key}.signed`,privateDir),'utf8');if(keccak256(raw)!==item.hash)throw new Error('Signed registry journal mismatch.');
      await client.sendRawTransaction({serializedTransaction:raw});
    }
    receipt=await client.waitForTransactionReceipt({hash:item.hash,confirmations:2,pollingInterval:1000,timeout:60000});
  }
  if(receipt.status!=='success')throw new Error(`Registry ${key} reverted.`);
  item.status='success';item.block=String(receipt.blockNumber);item.gasCost=String(receipt.gasUsed*receipt.effectiveGasPrice);save();
}
const members=Array.from({length:50},(_,i)=>i+1).flatMap(tier=>[false,true].map(short=>({tier,short,
  key:`ETH-${tier}-${short?'S':'L'}`,
  series:keccak256(encodeAbiParameters([{type:'bytes32'},{type:'uint8'},{type:'bool'}],[group,tier,short])),
  args:[group,0,tier,short,4,2,`deltaLP ETH ${tier}x ${short?'Short':'Long'}`,`dlpETH${tier}${short?'S':'L'}`]})));
async function recordMember({tier,short,key},id){
  if(id===0n)throw new Error(`Missing registration: ${key}`);
  const member=await read('MemberController','memberState',[id]);
  if(member.group!==group||member.market!==0||member.leverage!==tier||member.short!==short)throw new Error('Member identity mismatch.');
  if(!record.members.some(m=>m.id===String(id))){
    const [tokenCode,custodyCode]=await Promise.all([client.getCode({address:member.token}),client.getCode({address:member.custody})]);
    if(!tokenCode||!custodyCode)throw new Error('Missing child bytecode.');
    record.members.push({id:String(id),tier,short,token:member.token,custody:member.custody,tokenCodeHash:keccak256(tokenCode),custodyCodeHash:keccak256(custodyCode)});save();
  }
  if(!short&&tier%10===0)console.log(`Registered through ETH ${tier}x; ${record.members.length}/100 members.`);
}
async function registerOne(spec){
  let id=await read('MemberController','registeredSeries',[spec.series]);
  if(id===0n){
    await send(spec.key,'MemberController','createMember',spec.args);
    if(!broadcast){console.log('Simulation complete; no registry changes sent.');process.exit(0);}
    id=await read('MemberController','registeredSeries',[spec.series]);
  }
  await recordMember(spec,id);
}
async function knownTransaction(hash){
  return client.getTransaction({hash}).catch(e=>{if(e.name==='TransactionNotFoundError')return null;throw e;});
}
async function waitAccepted(hash,nonce){
  for(let attempt=0;attempt<30;attempt++){
    const [tx,pending]=await Promise.all([knownTransaction(hash),client.getTransactionCount({address:signer.address,blockTag:'pending'})]);
    if(pending>nonce+1)throw new Error(`Foreign owner nonce appeared after registry tx ${hash}.`);
    if(tx&&pending===nonce+1)return;
    await new Promise(resolve=>setTimeout(resolve,500));
  }
  throw new Error(`Registry tx ${hash} was not accepted at nonce ${nonce}; reconcile the journal.`);
}
async function registerBatch(batch){
  const [latest,pending]=await Promise.all([
    client.getTransactionCount({address:signer.address,blockTag:'latest'}),
    client.getTransactionCount({address:signer.address,blockTag:'pending'}),
  ]);
  if(latest!==pending)throw new Error('Owner has a pending transaction before the registry pipeline.');
  let expected=pending,reserved=0n;
  const submitted=[];
  mkdirSync(privateDir,{recursive:true,mode:0o700});chmodSync(privateDir,0o700);
  for(const spec of batch){
    if(record.calls[spec.key]||await read('MemberController','registeredSeries',[spec.series])!==0n)
      throw new Error(`Pipeline registration changed: ${spec.key}`);
    const observed=await client.getTransactionCount({address:signer.address,blockTag:'pending'});
    if(observed!==expected)throw new Error(`Foreign owner nonce before ${spec.key}; stop without signing.`);
    const data=encodeFunctionData({abi:artifacts.MemberController.abi,functionName:'createMember',args:spec.args});
    const gas=await client.estimateGas({account:signer.address,to:controller,data})*130n/100n;
    const gasPrice=await client.getGasPrice()*125n/100n,maximum=gas*gasPrice;
    if(spent()+reserved+maximum>registryGasCap)throw new Error('Pipelined registry would exceed its 0.005 ETH gas cap.');
    if(await client.getBalance({address:signer.address})<reserved+maximum)throw new Error('Insufficient owner gas for registry pipeline.');
    const raw=await wallet.signTransaction({to:controller,data,gas,gasPrice,nonce:expected,type:'legacy'});
    const hash=keccak256(raw);
    writeFileSync(new URL(`${spec.key}.signed`,privateDir),raw,{mode:0o600});
    record.calls[spec.key]={status:'prepared',hash,nonce:expected,dataHash:keccak256(data),maxGasCost:String(maximum)};save();
    if(await client.getTransactionCount({address:signer.address,blockTag:'pending'})!==expected)
      throw new Error(`Owner nonce moved before ${spec.key} broadcast; reconcile saved signature.`);
    try{
      const returned=await client.sendRawTransaction({serializedTransaction:raw});
      if(returned.toLowerCase()!==hash.toLowerCase())throw new Error('Broadcast returned another registry hash.');
    }catch(error){
      if(!await knownTransaction(hash))throw error;
    }
    await waitAccepted(hash,expected);
    submitted.push({spec,hash});reserved+=maximum;expected++;
  }
  const receipts=await Promise.all(submitted.map(({hash})=>client.waitForTransactionReceipt({hash,confirmations:2,pollingInterval:1000,timeout:120000})));
  for(let i=0;i<submitted.length;i++){
    const {spec}=submitted[i],receipt=receipts[i],item=record.calls[spec.key];
    item.status=receipt.status;item.block=String(receipt.blockNumber);item.gasCost=String(receipt.gasUsed*receipt.effectiveGasPrice);save();
    if(receipt.status!=='success')throw new Error(`Registry ${spec.key} reverted; stop pipeline.`);
    const id=await read('MemberController','registeredSeries',[spec.series]);
    await recordMember(spec,id);
  }
  const [afterLatest,afterPending]=await Promise.all([
    client.getTransactionCount({address:signer.address,blockTag:'latest'}),
    client.getTransactionCount({address:signer.address,blockTag:'pending'}),
  ]);
  if(afterLatest!==expected||afterPending!==expected)throw new Error('Foreign owner transaction appeared during the registry pipeline.');
  console.log(`Pipelined ${submitted.length} registrations; ${record.members.length}/100 confirmed.`);
}
if(pipeline===1){for(const spec of members)await registerOne(spec);}
else{
  for(let index=0;index<members.length;){
    const spec=members[index];
    // Resume any previously journaled transaction with the serial reconciler.
    // A batch only starts from a completely clear nonce and fresh call set.
    if(record.calls[spec.key]||await read('MemberController','registeredSeries',[spec.series])!==0n){
      await registerOne(spec);index++;continue;
    }
    const batch=members.slice(index,index+pipeline);
    await registerBatch(batch);index+=batch.length;
  }
}
if((await read('MemberController','family',[group])).length!==100)throw new Error('Incomplete ETH family.');
if(!await read('NeutralVault','configured'))await send('configure','NeutralVault','configure',[]);
record.configured=await read('NeutralVault','configured');record.entriesOpen=await read('NeutralVault','entriesOpen');record.gasCostETH=formatEther(spent());save();
console.log(stringify({members:record.members.length,configured:record.configured,entriesOpen:record.entriesOpen,gasCostETH:record.gasCostETH}));
