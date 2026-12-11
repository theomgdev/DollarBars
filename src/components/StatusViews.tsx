import type { HistoryProgress, Instrument } from '../domain/types';
import { formatCount, relativeAge } from '../domain/format';
import type { MarketError } from '../data/http';
import type { Provider } from '../data/providers';
import type { LiveStatus, LoadPhase } from '../hooks/useMarketData';
import { pairLabel } from '../domain/format';
import { useNow } from '../hooks/useNow';


export function LoadingOverlay({ instrument, provider, progress, rateWait, onCancel }: {
  instrument: Instrument;
  provider: Provider;
  progress: HistoryProgress;
  rateWait?: number;
  onCancel: () => void;
}) {
  const now = useNow(500);
  const { donePages, totalPages, loadedCandles, startedAt } = progress;
  const fraction = totalPages ? donePages / totalPages : 0;
  const elapsed = Math.max(0, now - startedAt);
  const remaining = fraction > 0.04 && fraction < 1 ? Math.round(((elapsed / fraction) - elapsed) / 1000) : undefined;

  return (
    <div className="stage-overlay" role="status" aria-live="polite">
      <div className="overlay-card">
        <p className="overlay-kicker">Loading · {provider.label}</p>
        <h2>{pairLabel(instrument)}</h2>
        <div className={`meter${totalPages ? '' : ' indeterminate'}`} aria-hidden="true"><i style={{ width: `${Math.max(3, fraction * 100)}%` }} /></div>
        <p className="overlay-line">
          {totalPages === 0
            ? 'Checking what is already downloaded…'
            : <>{formatCount(loadedCandles)} one-minute candles · {donePages} of {totalPages} requests done</>}
        </p>
        <p className="overlay-sub">
          {rateWait
            ? `${provider.label} asked DollarBars to slow down. Continuing in ${rateWait} s.`
            : remaining !== undefined ? `About ${remaining < 60 ? `${Math.max(1, remaining)} s` : `${Math.round(remaining / 60)} min`} left` : ' '}
        </p>
        <button type="button" className="button ghost" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

const TITLES: Record<MarketError['kind'], (p: Provider, i: Instrument) => string> = {
  unreachable: (p) => `Couldn't reach ${p.label}`,
  region: (p) => `${p.label} is blocked where you are`,
  rate: (p) => `${p.label} is limiting requests`,
  symbol: (p, i) => `${i.symbol} isn't available on ${p.label}`,
  config: (p) => `${p.label} needs a quick setup`,
  server: (p) => `${p.label} had a problem`,
  novolume: () => 'No traded volume to build bars from',
  empty: () => 'Loading cancelled',
};

function hint(error: MarketError, provider: Provider): string {
  switch (error.kind) {
    case 'unreachable':
      return `You may be offline, or an ad-blocker or network filter is blocking ${provider.label}. Some venues also refuse requests from web pages; a CORS proxy in Settings gets around that.`;
    case 'region':
      return 'Pick another source, such as OKX or Coinbase, or route requests through your proxy in Settings.';
    case 'rate':
      return 'Wait a few seconds and try again, or choose a shorter history window.';
    case 'symbol':
      return 'Check the ticker or open the market list to pick one this source has.';
    case 'config':
      return error.message;
    case 'novolume':
      return 'Currency pairs and some indices publish prices without trades. Try an ETF or futures contract that tracks the same thing.';
    case 'empty':
      return 'Nothing was loaded.';
    default:
      return 'This is usually temporary. Try again in a moment.';
  }
}

export function ErrorOverlay({ error, provider, instrument, onRetry, onPick, onSettings }: {
  error: MarketError;
  provider: Provider;
  instrument: Instrument;
  onRetry: () => void;
  onPick: () => void;
  onSettings: () => void;
}) {
  return (
    <div className="stage-overlay" role="alert">
      <div className="overlay-card error">
        <p className="overlay-kicker">{pairLabel(instrument)} · {provider.label}</p>
        <h2>{TITLES[error.kind](provider, instrument)}</h2>
        <p className="overlay-text">{hint(error, provider)}</p>
        {error.detail && error.kind !== 'empty' && <details><summary>Technical detail</summary><code>{error.detail}</code></details>}
        <div className="overlay-actions">
          {error.kind === 'config' ? <button type="button" className="button" onClick={onSettings}>Open settings</button> : <button type="button" className="button" onClick={onRetry}>{error.kind === 'empty' ? 'Load again' : 'Try again'}</button>}
          <button type="button" className="button ghost" onClick={onPick}>Choose another market</button>
          {(error.kind === 'unreachable' || error.kind === 'region') && <button type="button" className="button ghost" onClick={onSettings}>Proxy settings</button>}
        </div>
      </div>
    </div>
  );
}

export function EmptyOverlay({ windowLabel, canExtend, onExtend }: { windowLabel: string; canExtend: boolean; onExtend: () => void }) {
  return (
    <div className="stage-overlay">
      <div className="overlay-card">
        <h2>No trades in the last {windowLabel}</h2>
        <p className="overlay-text">The market may have been closed, or the instrument may be new. Live updates will add candles as trading starts.</p>
        {canExtend && <div className="overlay-actions"><button type="button" className="button" onClick={onExtend}>Load a longer window</button></div>}
      </div>
    </div>
  );
}

export function LivePill({ phase, status, provider, lastUpdate, liveError }: {
  phase: LoadPhase;
  status: LiveStatus;
  provider: Provider;
  lastUpdate?: number;
  liveError?: string;
}) {
  const now = useNow(1000);
  const age = lastUpdate ? now - lastUpdate : undefined;
  const staleAfter = Math.max(90_000, provider.pollMs * 4);

  let tone: 'live' | 'wait' | 'warn' | 'off' = 'wait';
  let text = 'Connecting…';
  if (phase === 'loading') text = 'Loading history';
  else if (phase === 'error') { tone = 'off'; text = 'Not loaded'; }
  else if (status === 'offline') { tone = 'warn'; text = 'Offline'; }
  else if (status === 'paused') { tone = 'off'; text = 'Paused while tab is hidden'; }
  else if (status === 'failing') { tone = 'warn'; text = 'Live updates failing, retrying'; }
  else if (status === 'reconnecting') { tone = 'warn'; text = 'Reconnecting…'; }
  else if (age !== undefined && age > staleAfter) { tone = 'warn'; text = `No update for ${relativeAge(age).replace(' ago', '')}`; }
  else if (status === 'streaming') { tone = 'live'; text = age !== undefined ? `Live · ${relativeAge(age)}` : 'Live'; }
  else if (status === 'polling') { tone = 'live'; text = `Live · every ${Math.round(provider.pollMs / 1000)} s`; }

  return (
    <span className={`live-pill ${tone}`} title={liveError ?? provider.delayNote ?? undefined} role="status">
      <i aria-hidden="true" />{text}
    </span>
  );
}
