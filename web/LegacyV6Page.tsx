import {Suspense,lazy} from 'react';
import {ArrowLeft,ArrowUpRight} from 'lucide-react';
import {HistoricalNftRecovery} from './HistoricalNftRecovery.js';

const NeutralPanel=lazy(()=>import('./trading/NeutralPanel.js').then(module=>({default:module.NeutralPanel})));

/** Historical contracts stay pinned even when the current site bindings advance to v7. */
export function LegacyV6Page(){
  return <div className="wl-shell strategy-shell"><header className="wl-header wrap"><a className="wl-brand" href="/" aria-label="deltaLP home"><span className="wl-mark">△</span>delta<span>LP</span></a><nav aria-label="Main navigation"><a href="/"><ArrowLeft size={15}/> Current launch</a><a href="https://staccpad.fun" target="_blank" rel="noreferrer">staccpad.fun <ArrowUpRight size={15}/></a></nav></header>
    <main className="wrap strategy-main"><div className="strategy-intro"><div><span className="wl-kicker">ROBINHOOD CHAIN · HISTORICAL V6</span><h1>Recover an earlier position.</h1><p>The original v6 vault, NFT editions, and fee distributor remain attached to their original contracts. Recovery here reads those addresses directly.</p></div></div>
      <section className="neutral-panel" aria-label="Historical v6 neutral vault"><Suspense fallback={<p role="status">Loading v6 vault recovery…</p>}><NeutralPanel historicalV6/></Suspense></section>
      <HistoricalNftRecovery/>
    </main><footer className="wl-footer wrap"><p>Independent project. Not affiliated with Robinhood or Lighter.</p><a href="/">Current launch</a></footer></div>;
}
