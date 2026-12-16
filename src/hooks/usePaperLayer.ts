import { useMemo } from 'react';
import type { Instrument } from '../domain/types';
import type { ChartMarker, ChartPriceLine } from '../components/chartTypes';
import type { ChartPalette } from '../components/theme';
import { quoteKey } from '../data/priceHub';
import { formatNotional } from '../domain/format';
import { paper, move } from '../state/paper';
import { useStore } from '../state/store';

const ACCENT = '#e8b931';

/** Paper position, resting orders and fills drawn on the chart of their market. */
export function usePaperLayer(instrument: Instrument, palette: ChartPalette, lastPrice: number | undefined) {
  const account = useStore(paper);
  const key = quoteKey(instrument);
  return useMemo(() => {
    const lines: ChartPriceLine[] = [];
    const position = account.positions[key];
    if (position) {
      const pnl = lastPrice ? (lastPrice - position.avg) * position.qty : 0;
      lines.push({
        id: `paper:pos:${key}`,
        price: position.avg,
        color: position.qty > 0 ? palette.up : palette.down,
        title: `${position.qty > 0 ? 'Long' : 'Short'} ${Math.abs(position.qty).toLocaleString('en-US', { maximumSignificantDigits: 4 })} ${pnl >= 0 ? '+' : '−'}${formatNotional(Math.abs(pnl))}`,
        style: 'solid',
        width: 1,
      });
    }
    for (const order of account.orders) {
      if (order.key !== key || order.price === undefined) continue;
      const exit = order.label === 'Take profit' ? palette.up : order.label === 'Stop loss' ? palette.down : ACCENT;
      lines.push({
        id: `paper:ord:${order.id}`,
        price: order.price,
        color: exit,
        title: order.label ?? `${order.side === 'buy' ? 'Buy' : 'Sell'} ${order.type} ${order.qty.toLocaleString('en-US', { maximumSignificantDigits: 4 })}`,
        style: 'dashed',
        draggable: true,
      });
    }
    const markers: ChartMarker[] = account.fills
      .filter((fill) => fill.key === key)
      .slice(-300)
      .map((fill) => ({
        id: `paper:fill:${fill.id}`,
        time: fill.time,
        position: fill.side === 'buy' ? 'belowBar' : 'aboveBar',
        shape: 'circle',
        color: fill.side === 'buy' ? palette.up : palette.down,
        text: fill.realized ? `${fill.realized >= 0 ? '+' : '−'}${formatNotional(Math.abs(fill.realized))}` : fill.side === 'buy' ? 'B' : 'S',
        size: 0.6,
      }));
    return { lines, markers };
  }, [account.positions, account.orders, account.fills, key, lastPrice, palette.up, palette.down]);
}

export function onPaperLineDrag(id: string, price: number): boolean {
  if (!id.startsWith('paper:ord:')) return false;
  move(id.slice('paper:ord:'.length), price);
  return true;
}
