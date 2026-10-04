import {useCallback,useEffect,useRef,useState} from 'react';
import {ArrowUpRight,RefreshCw,Wallet} from 'lucide-react';
import {connectWallet} from './trading/client.js';
import {HistoricalNftClient,historicalAmount,readHistoricalNft,readHistoricalPayoutPage,
  type HistoricalNftState,type HistoricalPayoutAsset} from './trading/historical-nft-client.js';
import {nftDeployment as historicalNft} from '../strategy/nft-deployment-v6.js';
import {nftOpenSeaUrls} from '../strategy/nft-opensea.js';
import './nft-editions.css';

const amounts=(n:bigint,decimals:number)=>Number(historicalAmount(n,decimals)).toLocaleString('en',{maximumFractionDigits:6});
export function HistoricalNftRecovery(){
  const [edition,setEdition]=useState(0),[id,setId]=useState('1'),[wallet,setWallet]=useState<HistoricalNftClient>();
  const [state,setState]=useState<HistoricalNftState>(),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false),[hash,setHash]=useState('');
  const [payoutPage,setPayoutPage]=useState(0),[payoutAssets,setPayoutAssets]=useState<HistoricalPayoutAsset[]>([]);
  const refreshSequence=useRef(0);
  const collection=historicalNft!.collections[edition];
  const refresh=useCallback(async()=>{
    const sequence=++refreshSequence.current;
    if(!/^\d+$/.test(id)||Number(id)<1||Number(id)>10000){setState(undefined);throw new Error('Enter an NFT ID from 1 to 10,000.');}
    const result=await readHistoricalNft(edition,BigInt(id));
    if(sequence===refreshSequence.current)setState(result);
  },[edition,id]);
  useEffect(()=>{
    let active=true;
    const update=()=>void refresh().then(()=>{if(active)setError('');}).catch(e=>{if(active)setError(e instanceof Error?e.message:'Could not load the historical NFT.');});
    setState(undefined);update();const timer=setInterval(update,15000);
    return()=>{active=false;++refreshSequence.current;clearInterval(timer);};
  },[refresh]);
  useEffect(()=>{
    if(!wallet)return;
    const provider=wallet.provider as typeof wallet.provider&{on?:(event:string,fn:()=>void)=>void;removeListener?:(event:string,fn:()=>void)=>void};
    const changed=()=>{setWallet(undefined);setNotice('Wallet changed. Reconnect to recover this NFT.');};
    provider.on?.('accountsChanged',changed);provider.on?.('chainChanged',changed);
    return()=>{provider.removeListener?.('accountsChanged',changed);provider.removeListener?.('chainChanged',changed);};
  },[wallet]);
  async function run(work:()=>Promise<string>){
    if(busy)return;setBusy(true);setError('');
    try{setNotice(await work());await refresh();}
    catch(e){setError(e instanceof Error?e.message:'The action could not be confirmed.');}
    finally{setBusy(false);}
  }
  let pending:ReturnType<HistoricalNftClient['pending']>=null,journalError='';
  try{pending=wallet?.pending()??null;}catch{journalError='Saved transaction record is unreadable. Preserve it before taking another action.';}
  const mine=Boolean(wallet&&state&&wallet.address.toLowerCase()===state.owner.toLowerCase());
  const available=mine&&!busy&&!pending&&!journalError&&Boolean(state);
  const queuedRecoveryReady=Boolean(state?.batchState===1&&state.batchQueuedAt>0n
    &&BigInt(Math.floor(Date.now()/1000))>=state.batchQueuedAt+86400n);
  const batchCanDeliver=Boolean(state?.batchState===2||state?.batchState===1&&state.batchPendingAssets===0n);
  return <section className="nft-editions" aria-labelledby="historical-nft-title">
    <div className="nft-editions-heading"><div><span className="wl-kicker">HISTORICAL V6 · FOUR COLLECTIONS</span><h2 id="historical-nft-title">Recover your Money Doubler assets.</h2></div></div>
    <p>Enter an NFT ID from your collection page. The current NFT owner controls its tokenbound account. Pending USDG, delivered receipts, and old fee rewards remain tied to these v6 contracts.</p>
    <div className="nft-mint-inputs"><label>Edition<select value={edition} onChange={event=>{setEdition(Number(event.target.value));setPayoutPage(0);setPayoutAssets([]);}}>
      {historicalNft!.collections.map((item,index)=><option key={item.address} value={index}>${item.denomination} · v6</option>)}
    </select></label><label>NFT ID<input inputMode="numeric" pattern="[0-9]*" value={id} onChange={event=>{setId(event.target.value);setPayoutAssets([]);}} placeholder="e.g. 1"/></label></div>
    <p><a className="inline-link" href={nftOpenSeaUrls[collection.address.toLowerCase()]??`https://robin.etherscan.io/address/${collection.address}`} target="_blank" rel="noreferrer">View this v6 collection <ArrowUpRight size={14}/></a></p>
    {state?<div className="readiness-box"><strong>${collection.denomination} NFT #{id}</strong>
      <p>Owner {state.owner} · {String(state.totalMinted)} minted in this edition.</p>
      <p>NFT account <a className="inline-link" href={`https://robin.etherscan.io/address/${state.account}`} target="_blank" rel="noreferrer">{state.account}</a></p>
      <dl><div><dt>Contribution credit</dt><dd>{amounts(state.contribution,6)} USDG {state.batchState===0?'· withdrawable while collecting':state.batchState===1?'· queued':state.batchState===2?'· settled':''}</dd></div>
        {state.batchState===1?<div><dt>Queued recovery</dt><dd>{queuedRecoveryReady?'Available now':`Available ${new Date(Number(state.batchQueuedAt+86400n)*1000).toLocaleString()}`} · {amounts(state.batchPendingAssets,6)} USDG still pending in the vault</dd></div>:null}
        <div><dt>In NFT account</dt><dd>{amounts(state.accountUSDG,6)} USDG · {amounts(state.accountDN,18)} dlpDN</dd></div>
        {state.batchState===2?<div><dt>Batch delivery</dt><dd>USDG {state.cashClaimed?'delivered':'available'} · DN {state.dnClaimed?'delivered':'available'}</dd></div>:null}
        <div><dt>Old NFT fee rewards</dt><dd>{amounts(state.claimableWETH,18)} WETH · {amounts(state.claimableUSDG,6)} USDG</dd></div></dl>
      {state.batch!== '0x0000000000000000000000000000000000000000'?<p>Contribution batch <a className="inline-link" href={`https://robin.etherscan.io/address/${state.batch}`} target="_blank" rel="noreferrer">{state.batch}</a></p>:null}
    </div>:null}
    {!wallet?<button className="wl-button" disabled={busy} onClick={()=>void run(async()=>{const connected=await connectWallet();setWallet(new HistoricalNftClient(connected.provider,connected.address));return 'Wallet connected. Check NFT ownership and balances before a recovery action.';})}><Wallet size={17}/>Connect wallet</button>
      :<p role="status">Connected: {wallet.address} {state?(mine?'· current NFT owner':'· another wallet owns this NFT'):''}</p>}
    {mine&&state?<div className="funding-actions">
      <button className="secondary-button" disabled={!available||state.batchState!==0||state.contribution===0n} onClick={()=>void run(()=>wallet!.withdraw(edition,state.tokenId))}>Withdraw pending USDG to NFT account</button>
      <button className="secondary-button" disabled={!available||!batchCanDeliver||state.contribution===0n||state.batchState===2&&state.cashClaimed&&state.dnClaimed} onClick={()=>void run(()=>wallet!.claimBatch(edition,state.tokenId))}>Deliver settled batch payout</button>
      {state.batchState===1?<button className="secondary-button" disabled={!available||!queuedRecoveryReady} onClick={()=>void run(()=>wallet!.recoverBatch(edition,state.tokenId))}>Recover queued contribution</button>:null}
      <button className="secondary-button" disabled={!available||state.accountUSDG===0n} onClick={()=>void run(()=>wallet!.sendAccountAsset(edition,state.tokenId,'usdg'))}>Send account USDG to wallet</button>
      <button className="secondary-button" disabled={!available||state.accountDN===0n} onClick={()=>void run(()=>wallet!.sendAccountAsset(edition,state.tokenId,'dn'))}>Send account DN to wallet</button>
      <button className="secondary-button" disabled={!available||state.claimableWETH===0n} onClick={()=>void run(()=>wallet!.claimFees(edition,state.tokenId,'weth'))}>Claim old WETH fees</button>
      <button className="secondary-button" disabled={!available||state.claimableUSDG===0n} onClick={()=>void run(()=>wallet!.claimFees(edition,state.tokenId,'usdg'))}>Claim old USDG fees</button>
    </div>:null}
    {state&&state.payoutAssetCount>2?<div className="readiness-box"><strong>Recovered member assets</strong>
      <p>The batch holds {state.payoutAssetCount-2} member asset types. Deliver one page of up to 20 assets to the NFT account, then send any account balance to your wallet.</p>
      <label>Asset page <select value={payoutPage} onChange={event=>{setPayoutPage(Number(event.target.value));setPayoutAssets([]);}}>
        {Array.from({length:Math.ceil((state.payoutAssetCount-2)/20)},(_,index)=><option key={index} value={index*20}>{index+1}</option>)}
      </select></label>
      <div className="funding-actions"><button className="secondary-button" disabled={busy} onClick={()=>void run(async()=>{setPayoutAssets(await readHistoricalPayoutPage(edition,state.tokenId,payoutPage));return 'Member asset page loaded.';})}>View asset page</button>
        {mine?<button className="secondary-button" disabled={!available} onClick={()=>void run(async()=>{const result=await wallet!.claimInKind(edition,state.tokenId,payoutPage);setPayoutAssets(await readHistoricalPayoutPage(edition,state.tokenId,payoutPage));return result;})}>Deliver this page</button>:null}</div>
      {payoutAssets.map(asset=><div key={asset.token} className="nft-mint-recovery"><p>Asset {asset.index+1} · <a className="inline-link" href={`https://robin.etherscan.io/token/${asset.token}`} target="_blank" rel="noreferrer">{asset.token}</a> · {asset.claimed?'delivered':'not delivered'} · {asset.accountBalance.toString()} raw units in NFT account</p>
        {mine?<button disabled={!available||asset.accountBalance===0n} onClick={()=>void run(async()=>{const result=await wallet!.sendAccountInKind(edition,state.tokenId,asset.index);setPayoutAssets(await readHistoricalPayoutPage(edition,state.tokenId,payoutPage));return result;})}>Send to wallet</button>:null}</div>)}
    </div>:null}
    <p className="trade-notice">Withdrawing a collecting contribution moves USDG into the NFT account. Sending it to your wallet is a separate transaction. A queued batch must settle before its payout can be delivered. After one day, recovery settles the entire batch for all its NFT accounts and may deliver member assets in kind.</p>
    {pending?<div className="nft-mint-recovery"><p>{pending.label} needs confirmation. No transaction will be repeated automatically.</p><label>Transaction hash<input value={hash} onChange={event=>setHash(event.target.value)} placeholder={pending.hash??'0x…'}/></label><button disabled={busy} onClick={()=>void run(()=>wallet!.reconcile(hash))}>Check saved transaction</button></div>:null}
    {journalError?<p role="alert" className="wl-error">{journalError}</p>:null}
    <button className="inline-link" disabled={busy} onClick={()=>void run(async()=>{await refresh();return 'Historical balances refreshed.';})}>Refresh <RefreshCw size={13}/></button>
    {busy?<p role="status">Waiting for wallet or confirmation…</p>:null}
    {notice?<p role="status">{notice}</p>:null}{error?<p role="alert" className="wl-error">{error}</p>:null}
  </section>;
}
