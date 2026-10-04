import {createPublicClient,createWalletClient,custom,encodeFunctionData,formatUnits,http,keccak256,parseAbi,zeroAddress,
  type Address,type EIP1193Provider,type Hash,type Hex} from 'viem';
import {z} from 'zod';
import {chain,USDG} from './client.js';
import {nftDeployment as historicalNft} from '../../strategy/nft-deployment-v6.js';
import {nftPins as historicalPins} from '../../strategy/nft-pins-v6.js';
import historicalMembers from '../../strategy/member-deployment-v6.js';

const rpc=createPublicClient({chain,transport:http(undefined,{timeout:10_000,retryCount:0})});
const collectionAbi=parseAbi(['function ownerOf(uint256) view returns(address)','function accountOf(uint256) view returns(address)',
  'function totalMinted() view returns(uint256)']);
const adapterAbi=parseAbi(['function batchOf(address) view returns(address)']);
const batchAbi=parseAbi(['function adapter() view returns(address)','function vault() view returns(address)',
  'function asset() view returns(address)','function state() view returns(uint8)','function queuedAt() view returns(uint256)',
  'function contributions(address) view returns(uint256)',
  'function claimedAsset(address,address) view returns(bool)','function payoutAssetCount() view returns(uint256)',
  'function payoutAsset(uint256) view returns(address)','function withdraw()','function recover()','function claim(address)',
  'function claimInKind(address,uint256,uint256)']);
const vaultAbi=parseAbi(['function deposits(address) view returns(uint256 assets,uint256 minimumShares,address receiver,bool listed)']);
const accountAbi=parseAbi(['function execute(address to,uint256 value,bytes data,uint8 operation) payable returns(bytes)']);
const tokenAbi=parseAbi(['function balanceOf(address) view returns(uint256)','function transfer(address,uint256) returns(bool)']);
const feeAbi=parseAbi(['function claimable(address token,uint8 collectionIndex,uint256 id) view returns(uint256)',
  'function claim(address token,uint8[] collectionIndices,uint256[] ids)']);
const WETH='0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73' as const;
const feeDistributor=historicalMembers.contracts.WeightedNftFeeFanout.address;
const savedSchema=z.object({to:z.string().regex(/^0x[0-9a-f]{40}$/i),data:z.string().regex(/^0x[0-9a-f]*$/i),
  nonce:z.number().int().nonnegative(),label:z.string(),hash:z.string().regex(/^0x[0-9a-f]{64}$/i).optional()});
type Saved=z.infer<typeof savedSchema>;

export type HistoricalNftState={collection:Address;tokenId:bigint;totalMinted:bigint;owner:Address;account:Address;
  batch:Address;batchState:number|null;batchQueuedAt:bigint;batchPendingAssets:bigint;
  contribution:bigint;cashClaimed:boolean;dnClaimed:boolean;
  payoutAssetCount:number;
  accountUSDG:bigint;accountDN:bigint;
  claimableWETH:bigint;claimableUSDG:bigint};
export type HistoricalPayoutAsset={index:number;token:Address;claimed:boolean;accountBalance:bigint};

function collectionAt(index:number):Address{
  const address=historicalNft?.collections[index]?.address;
  if(!address)throw new Error('Unknown historical edition.');
  return address;
}
async function pinned(address:Address){
  const expected=historicalPins.find(item=>item.address.toLowerCase()===address.toLowerCase());
  const code=await rpc.getCode({address});
  if(!expected||!code||keccak256(code)!==expected.runtimeCodeHash)throw new Error('Historical contract identity check failed.');
}
export async function readHistoricalNft(index:number,tokenId:bigint):Promise<HistoricalNftState>{
  if(tokenId<1n||tokenId>10000n)throw new Error('Enter an NFT ID from 1 to 10,000.');
  const collection=collectionAt(index),adapter=historicalNft!.adapter,receipt=historicalNft!.receipt;
  if(await rpc.getChainId()!==4663)throw new Error('Wrong network.');
  await Promise.all([pinned(collection),pinned(adapter),pinned(receipt),pinned(feeDistributor)]);
  const totalMinted=await rpc.readContract({address:collection,abi:collectionAbi,functionName:'totalMinted'});
  if(tokenId>totalMinted)throw new Error('That NFT has not been minted in this edition.');
  const [owner,account]=await Promise.all([
    rpc.readContract({address:collection,abi:collectionAbi,functionName:'ownerOf',args:[tokenId]}),
    rpc.readContract({address:collection,abi:collectionAbi,functionName:'accountOf',args:[tokenId]}),
  ]);
  const [batch,accountUSDG,accountDN,claimableWETH,claimableUSDG]=await Promise.all([
    rpc.readContract({address:adapter,abi:adapterAbi,functionName:'batchOf',args:[account]}),
    rpc.readContract({address:USDG,abi:tokenAbi,functionName:'balanceOf',args:[account]}),
    rpc.readContract({address:receipt,abi:tokenAbi,functionName:'balanceOf',args:[account]}),
    rpc.readContract({address:feeDistributor,abi:feeAbi,functionName:'claimable',args:[WETH,index,tokenId]}),
    rpc.readContract({address:feeDistributor,abi:feeAbi,functionName:'claimable',args:[USDG,index,tokenId]}),
  ]);
  let batchState:number|null=null,batchQueuedAt=0n,batchPendingAssets=0n;
  let contribution=0n,cashClaimed=false,dnClaimed=false,payoutAssetCount=0;
  if(batch!==zeroAddress){
    const [source,vault,asset,state,queuedAt,amount,paidCash,paidDN,assetCount]=await Promise.all([
      rpc.readContract({address:batch,abi:batchAbi,functionName:'adapter'}),
      rpc.readContract({address:batch,abi:batchAbi,functionName:'vault'}),
      rpc.readContract({address:batch,abi:batchAbi,functionName:'asset'}),
      rpc.readContract({address:batch,abi:batchAbi,functionName:'state'}),
      rpc.readContract({address:batch,abi:batchAbi,functionName:'queuedAt'}),
      rpc.readContract({address:batch,abi:batchAbi,functionName:'contributions',args:[account]}),
      rpc.readContract({address:batch,abi:batchAbi,functionName:'claimedAsset',args:[account,USDG]}),
      rpc.readContract({address:batch,abi:batchAbi,functionName:'claimedAsset',args:[account,receipt]}),
      rpc.readContract({address:batch,abi:batchAbi,functionName:'payoutAssetCount'}),
    ]);
    if(source.toLowerCase()!==adapter.toLowerCase()||vault.toLowerCase()!==receipt.toLowerCase()
      ||asset.toLowerCase()!==USDG.toLowerCase())throw new Error('Historical batch identity check failed.');
    batchState=Number(state);batchQueuedAt=queuedAt;contribution=amount;cashClaimed=paidCash;dnClaimed=paidDN;
    payoutAssetCount=Number(assetCount);
    if(batchState===1){
      const deposit=await rpc.readContract({address:vault,abi:vaultAbi,functionName:'deposits',args:[batch]});
      batchPendingAssets=deposit[0];
    }
  }
  return {collection,tokenId,totalMinted,owner,account,batch,batchState,batchQueuedAt,batchPendingAssets,
    contribution,cashClaimed,dnClaimed,payoutAssetCount,accountUSDG,accountDN,
    claimableWETH,claimableUSDG};
}

export async function readHistoricalPayoutPage(index:number,id:bigint,start:number):Promise<HistoricalPayoutAsset[]>{
  if(!Number.isSafeInteger(start)||start<0||start%20!==0)throw new Error('Choose a 20-asset page.');
  const state=await readHistoricalNft(index,id);
  const count=Math.max(0,Math.min(20,state.payoutAssetCount-2-start));
  if(state.batchState!==2||count===0)return [];
  return Promise.all(Array.from({length:count},async(_,offset)=>{
    const assetIndex=start+offset;
    const token=await rpc.readContract({address:state.batch,abi:batchAbi,functionName:'payoutAsset',args:[BigInt(assetIndex+2)]});
    const [claimed,accountBalance]=await Promise.all([
      rpc.readContract({address:state.batch,abi:batchAbi,functionName:'claimedAsset',args:[state.account,token]}),
      rpc.readContract({address:token,abi:tokenAbi,functionName:'balanceOf',args:[state.account]}),
    ]);
    return {index:assetIndex,token,claimed,accountBalance};
  }));
}

function rejected(error:unknown){
  for(let i=0;error&&typeof error==='object'&&i<8;i++,error=(error as {cause?:unknown}).cause)
    if((error as {code?:number}).code===4001)return true;
  return false;
}
export const historicalAmount=(amount:bigint,decimals:number)=>formatUnits(amount,decimals);

/** Wallet actions only; each destination is derived from pinned v6 contracts. */
export class HistoricalNftClient{
  constructor(readonly provider:EIP1193Provider,readonly address:Address){}
  private get key(){return `dlp.nft.v6.recovery.${this.address.toLowerCase()}`;}
  pending(){const raw=localStorage.getItem(this.key);return raw?savedSchema.parse(JSON.parse(raw)):null;}
  private async identity(){
    const [accounts,chainId]=await Promise.all([this.provider.request({method:'eth_accounts'}),this.provider.request({method:'eth_chainId'})]);
    if(accounts[0]?.toLowerCase()!==this.address.toLowerCase()||Number(chainId)!==4663)
      throw new Error('Wallet changed. Reconnect on Robinhood Chain.');
  }
  private async owned(index:number,id:bigint){
    const state=await readHistoricalNft(index,id);
    if(state.owner.toLowerCase()!==this.address.toLowerCase())throw new Error('This wallet does not own that NFT.');
    return state;
  }
  private async send(to:Address,data:Hex,label:string){
    if(!navigator.locks)throw new Error('Use a browser with Web Locks to avoid duplicate transactions.');
    return navigator.locks.request(this.key,{mode:'exclusive'},async()=>{
      await this.identity();if(this.pending())throw new Error('Reconcile the saved transaction before another action.');
      await rpc.call({account:this.address,to,data,value:0n});
      const nonce=await rpc.getTransactionCount({address:this.address,blockTag:'pending'});
      await this.identity();
      const saved:Saved={to,data,nonce,label};localStorage.setItem(this.key,JSON.stringify(saved));
      try{
        const wallet=createWalletClient({account:this.address,chain,transport:custom(this.provider,{retryCount:0})});
        saved.hash=await wallet.sendTransaction({to,data,nonce,value:0n});
        localStorage.setItem(this.key,JSON.stringify(saved));
      }catch(error){
        if(rejected(error)){localStorage.removeItem(this.key);throw new Error('Canceled in your wallet.');}
        throw new Error('Submission is unconfirmed. Reconcile the saved transaction before another action.');
      }
      const receipt=await rpc.waitForTransactionReceipt({hash:saved.hash as Hash,confirmations:1,timeout:60000});
      localStorage.removeItem(this.key);
      if(receipt.status!=='success')throw new Error(`${label} reverted.`);
      return `${label} confirmed: ${receipt.transactionHash}`;
    });
  }
  async withdraw(index:number,id:bigint){
    const state=await this.owned(index,id);
    if(state.batch===zeroAddress||state.batchState!==0||state.contribution===0n)
      throw new Error('No collecting USDG contribution is available to withdraw.');
    return this.send(state.account,encodeFunctionData({abi:accountAbi,functionName:'execute',args:[state.batch,0n,
      encodeFunctionData({abi:batchAbi,functionName:'withdraw'}),0]}),'Pending USDG withdrawal to the NFT account');
  }
  async claimBatch(index:number,id:bigint){
    const state=await this.owned(index,id);
    if(state.batch===zeroAddress||state.batchState!==2&&!(state.batchState===1&&state.batchPendingAssets===0n)
      ||state.contribution===0n||
      state.cashClaimed&&state.dnClaimed)
      throw new Error('This batch has no settled payout to deliver yet.');
    return this.send(state.batch,encodeFunctionData({abi:batchAbi,functionName:'claim',args:[state.account]}),
      'Batch payout to the NFT account');
  }
  async recoverBatch(index:number,id:bigint){
    const state=await this.owned(index,id);
    if(state.batch===zeroAddress||state.batchState!==1||state.contribution===0n||
      state.batchQueuedAt===0n||BigInt(Math.floor(Date.now()/1000))<state.batchQueuedAt+86400n)
      throw new Error('This queued batch is not yet eligible for recovery.');
    return this.send(state.batch,encodeFunctionData({abi:batchAbi,functionName:'recover'}),
      'Queued contribution recovery');
  }
  async claimInKind(index:number,id:bigint,start:number){
    const state=await this.owned(index,id);
    if(!Number.isSafeInteger(start)||start<0||start%20!==0||state.batchState!==2||
      start>=state.payoutAssetCount-2)throw new Error('No in-kind member asset page is available.');
    const count=Math.min(20,state.payoutAssetCount-2-start);
    const page=await readHistoricalPayoutPage(index,id,start);
    if(!page.some(asset=>!asset.claimed))throw new Error('This member asset page has already been delivered.');
    return this.send(state.batch,encodeFunctionData({abi:batchAbi,functionName:'claimInKind',
      args:[state.account,BigInt(start),BigInt(count)]}),'Member assets delivered to NFT account');
  }
  async sendAccountInKind(index:number,id:bigint,assetIndex:number){
    const state=await this.owned(index,id);
    if(!Number.isSafeInteger(assetIndex)||assetIndex<0||assetIndex>=state.payoutAssetCount-2||state.batchState!==2)
      throw new Error('Unknown member payout asset.');
    const token=await rpc.readContract({address:state.batch,abi:batchAbi,functionName:'payoutAsset',args:[BigInt(assetIndex+2)]});
    const amount=await rpc.readContract({address:token,abi:tokenAbi,functionName:'balanceOf',args:[state.account]});
    if(amount===0n)throw new Error('The NFT account holds no member asset to send.');
    return this.send(state.account,encodeFunctionData({abi:accountAbi,functionName:'execute',args:[token,0n,
      encodeFunctionData({abi:tokenAbi,functionName:'transfer',args:[this.address,amount]}),0]}),
      'Member asset transfer from NFT account');
  }
  async sendAccountAsset(index:number,id:bigint,asset:'usdg'|'dn'){
    const state=await this.owned(index,id);
    const token=asset==='usdg'?USDG:historicalNft!.receipt;
    const amount=asset==='usdg'?state.accountUSDG:state.accountDN;
    if(amount===0n)throw new Error('The NFT account holds no asset to send.');
    return this.send(state.account,encodeFunctionData({abi:accountAbi,functionName:'execute',args:[token,0n,
      encodeFunctionData({abi:tokenAbi,functionName:'transfer',args:[this.address,amount]}),0]}),
      `${asset==='usdg'?'USDG':'DN'} transfer from the NFT account`);
  }
  async claimFees(index:number,id:bigint,asset:'weth'|'usdg'){
    const state=await this.owned(index,id);
    const token=asset==='weth'?WETH:USDG;
    if((asset==='weth'?state.claimableWETH:state.claimableUSDG)===0n)throw new Error('No fee reward is claimable.');
    return this.send(feeDistributor,encodeFunctionData({abi:feeAbi,functionName:'claim',args:[token,[index],[id]]}),
      `${asset==='weth'?'WETH':'USDG'} fee claim`);
  }
  async reconcile(hash?:string){
    if(!navigator.locks)throw new Error('Use a browser with Web Locks.');
    return navigator.locks.request(this.key,{mode:'exclusive'},async()=>{
      await this.identity();const saved=this.pending();if(!saved)return 'No saved transaction.';
      const candidate=hash?.trim()||saved.hash;
      if(!candidate||!/^0x[0-9a-f]{64}$/i.test(candidate))throw new Error('Paste the transaction hash from your wallet. Nothing will be resent.');
      const tx=await rpc.getTransaction({hash:candidate as Hash});
      if(tx.from.toLowerCase()!==this.address.toLowerCase()||tx.to?.toLowerCase()!==saved.to.toLowerCase()
        ||tx.input!==saved.data||tx.nonce!==saved.nonce||tx.value!==0n)
        throw new Error('That transaction does not match the saved action.');
      let receipt;
      try{receipt=await rpc.getTransactionReceipt({hash:candidate as Hash});}
      catch(error){if((error as {name?:string}).name!=='TransactionReceiptNotFoundError')throw error;}
      if(!receipt)return 'Transaction is still pending. Nothing was resent.';
      localStorage.removeItem(this.key);
      return receipt.status==='success'?`${saved.label} confirmed.`:`${saved.label} reverted.`;
    });
  }
}
