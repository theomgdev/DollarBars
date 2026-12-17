import { useEffect } from 'react';
import type { DollarBar } from '../domain/types';
import { formatDateTime, formatDuration, formatPercent, formatPrice, type TimeZoneMode } from '../domain/format';
import { useStore } from '../state/store';
import { canPractice, patchReplay, practiceEnter, practiceExit, practiceResult, REPLAY_SPEEDS, replays, stepReplay, stopReplay } from '../state/replay';
import { Icon } from './Icon';
import { drawUi } from '../state/drawings';

interface ReplayBarProps {
  paneId: string;
  active: boolean;
  /** Closed candles available; the replay can step up to this many. */
  total: number;
  /** The last candle on screen. */
  bar?: DollarBar;
  decimals: number;
  timeZone: TimeZoneMode;
}

/**
 * Plays a chart's past one dollar candle at a time, with the future hidden, and lets the person
 * practise calls against it. Practice trades are kept apart from the paper account.
 */
export function ReplayBar({ paneId, active, total, bar, decimals, timeZone }: ReplayBarProps) {
  const replay = useStore(replays, (state) => state[paneId]);
  const playing = replay?.playing ?? false;
  const speed = replay?.speed ?? 2;
  const count = replay?.count ?? 0;
  const atEnd = count >= total;

  // One candle per tick; faster speeds mean shorter ticks, not skipped candles.
  useEffect(() => {
    if (!playing) return undefined;
    const timer = setInterval(() => stepReplay(paneId, 1, total), 1000 / speed);
    return () => clearInterval(timer);
  }, [playing, speed, paneId, total]);

  useEffect(() => {
    if (!active) return undefined;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable || target.closest('.cm-editor, [role="dialog"], [role="radiogroup"], [role="tablist"], [role="slider"], [role="menu"]'))) return;
      // Space on a focused button presses that button; it shouldn't also start or stop the replay.
      if (event.key === ' ' && target && (target.tagName === 'BUTTON' || target.tagName === 'A')) return;
      if (event.key === ' ') {
        event.preventDefault();
        patchReplay(paneId, { playing: !replays.get()[paneId]?.playing && (replays.get()[paneId]?.count ?? 0) < total });
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        stepReplay(paneId, event.shiftKey ? 10 : 1, total);
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        stepReplay(paneId, event.shiftKey ? -10 : -1, total);
      } else if (event.key === 'Escape' && !drawUi.get().tool && !drawUi.get().selected) {
        stopReplay(paneId);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, paneId, total]);

  if (!replay) return null;
  const price = bar?.close;
  const time = bar ? bar.endTime + 60_000 : 0;
  const open = replay.position;
  const openPnl = open && price !== undefined ? open.side * (price / open.entry - 1) * 100 : undefined;
  const result = practiceResult(replay.trades);
  const hidden = total - count;
  const live = canPractice(replay);
  const lockedHint = 'Step forward to the newest candle you reached to trade again, so a peek ahead can\'t be used.';

  return (
    <div className="replay" role="group" aria-label="Replay">
      <div className="replay-row">
        <span className="replay-badge">Replay</span>
        <div className="replay-transport">
          <button type="button" className="replay-icon" onClick={() => stepReplay(paneId, -1, total)} disabled={count <= 1} title="One candle back (←, Shift for 10)" aria-label="One candle back">
            <Icon name="stepBack" />
          </button>
          <button
            type="button"
            className="replay-icon replay-play"
            onClick={() => patchReplay(paneId, { playing: !playing })}
            disabled={atEnd}
            title={playing ? 'Pause (Space)' : 'Play (Space)'}
            aria-label={playing ? 'Pause' : 'Play'}
          >
            <Icon name={playing ? 'pause' : 'play'} />
          </button>
          <button type="button" className="replay-icon" onClick={() => stepReplay(paneId, 1, total)} disabled={atEnd} title="Next candle (→, Shift for 10)" aria-label="Next candle">
            <Icon name="stepForward" />
          </button>
        </div>
        <div className="segmented mini replay-speed" role="group" aria-label="Candles per second">
          {REPLAY_SPEEDS.map((value) => (
            <button key={value} type="button" className={value === speed ? 'on' : ''} aria-pressed={value === speed} onClick={() => patchReplay(paneId, { speed: value })} title={`${value} candle${value > 1 ? 's' : ''} a second`}>
              {value}×
            </button>
          ))}
        </div>
        <input
          className="replay-scrub"
          type="range"
          min={1}
          max={Math.max(1, total)}
          value={count}
          onChange={(event) => patchReplay(paneId, { count: Number(event.target.value), playing: false })}
          aria-label="Replay position"
        />
        <span className="replay-time" title={bar ? `This candle took ${formatDuration(bar.durationMs)}` : undefined}>
          {bar ? formatDateTime(time, timeZone) : '—'}
          <i>{atEnd ? 'Caught up with the present' : `${hidden.toLocaleString('en-US')} candle${hidden === 1 ? '' : 's'} ahead`}</i>
        </span>
        <button type="button" className="replay-exit" onClick={() => stopReplay(paneId)} title="Back to the live chart (Esc)">
          Back to live
        </button>
      </div>

      <div className="replay-row replay-practice">
        <span className="replay-label">Practise</span>
        {open ? (
          <>
            <span className={`replay-position ${open.side > 0 ? 'up' : 'down'}`}>
              {open.side > 0 ? 'Long' : 'Short'} from {formatPrice(open.entry, decimals)}
            </span>
            <b className={openPnl !== undefined && openPnl >= 0 ? 'up' : 'down'}>{formatPercent(openPnl)}</b>
            <button type="button" className="button ghost mini" disabled={!live} title={live ? undefined : lockedHint} onClick={() => price !== undefined && practiceExit(paneId, price, time)}>Close</button>
            <button
              type="button"
              className="button ghost mini"
              disabled={!live}
              title={live ? undefined : lockedHint}
              onClick={() => price !== undefined && practiceEnter(paneId, open.side > 0 ? -1 : 1, price, time)}
            >
              Flip to {open.side > 0 ? 'short' : 'long'}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="button mini replay-buy" disabled={price === undefined || !live} title={live ? undefined : lockedHint} onClick={() => price !== undefined && practiceEnter(paneId, 1, price, time)}>Buy</button>
            <button type="button" className="button mini replay-sell" disabled={price === undefined || !live} title={live ? undefined : lockedHint} onClick={() => price !== undefined && practiceEnter(paneId, -1, price, time)}>Sell</button>
            <span className="replay-hint">{live ? 'at this candle\'s close, then step on to see how it plays out' : 'Looking back: step forward to the newest candle to trade again'}</span>
          </>
        )}
        {replay.trades.length > 0 && (
          <span className="replay-score">
            {replay.trades.length} call{replay.trades.length === 1 ? '' : 's'} · {result.wins} right ·{' '}
            <b className={result.total >= 0 ? 'up' : 'down'}>{formatPercent(result.total)}</b>
          </span>
        )}
      </div>
    </div>
  );
}
