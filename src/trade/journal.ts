/** Patterns in closed paper trades: the human side of trading, measured. */
import { MOODS, type Mood, type PaperTrade } from './paper';

export interface Group {
  label: string;
  count: number;
  winRate: number;
  avgPnl: number;
  total: number;
}

export interface Insight {
  id: string;
  /** One plain sentence. */
  text: string;
  tone: 'good' | 'bad' | 'plain';
}

function group(label: string, trades: PaperTrade[]): Group {
  const total = trades.reduce((sum, trade) => sum + trade.realized - trade.fees, 0);
  return {
    label,
    count: trades.length,
    winRate: trades.length ? (trades.filter((trade) => trade.realized - trade.fees > 0).length / trades.length) * 100 : 0,
    avgPnl: trades.length ? total / trades.length : 0,
    total,
  };
}

const net = (trade: PaperTrade) => trade.realized - trade.fees;
const held = (trade: PaperTrade) => (trade.closed ?? trade.opened) - trade.opened;
const median = (values: number[]) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

function minutes(ms: number): string {
  const m = ms / 60_000;
  if (m < 90) return `${Math.max(1, Math.round(m))} min`;
  const h = m / 60;
  if (h < 48) return `${h.toFixed(h < 10 ? 1 : 0)} h`;
  return `${(h / 24).toFixed(1)} days`;
}

export function byMood(trades: PaperTrade[]): Group[] {
  const closed = trades.filter((trade) => trade.closed !== undefined);
  const out = MOODS.map((mood) => group(mood.label, closed.filter((trade) => trade.mood === mood.id))).filter((item) => item.count > 0);
  const none = closed.filter((trade) => !trade.mood);
  if (none.length) out.push(group('No mood noted', none));
  return out;
}

/** Plain-language observations, only where there are enough trades to say something. */
export function insights(trades: PaperTrade[]): Insight[] {
  const closed = trades.filter((trade) => trade.closed !== undefined);
  const out: Insight[] = [];
  if (closed.length < 3) return out;

  const winners = closed.filter((trade) => net(trade) > 0);
  const losers = closed.filter((trade) => net(trade) <= 0);
  if (winners.length >= 2 && losers.length >= 2) {
    const w = median(winners.map(held));
    const l = median(losers.map(held));
    if (l > w * 1.5) out.push({ id: 'hold', tone: 'bad', text: `You hold losing trades about ${(l / Math.max(1, w)).toFixed(1)}× longer than winners (${minutes(l)} against ${minutes(w)}). Cutting losers sooner, or letting winners run, would change the picture.` });
    else if (w > l * 1.5) out.push({ id: 'hold', tone: 'good', text: `You let winners run (${minutes(w)}) and cut losers quickly (${minutes(l)}).` });
    const avgWin = winners.reduce((sum, trade) => sum + net(trade), 0) / winners.length;
    const avgLoss = -losers.reduce((sum, trade) => sum + net(trade), 0) / losers.length;
    if (avgLoss > 0) {
      const ratio = avgWin / avgLoss;
      const breakEven = 100 / (1 + ratio);
      out.push({ id: 'ratio', tone: ratio >= 1 ? 'good' : 'plain', text: `An average win is ${ratio.toFixed(2)}× an average loss, so you need to be right more than ${breakEven.toFixed(0)}% of the time. You are right ${((winners.length / closed.length) * 100).toFixed(0)}% of the time.` });
    }
  }

  const after = closed.filter((trade) => trade.afterLoss);
  const rest = closed.filter((trade) => !trade.afterLoss);
  if (after.length >= 2 && rest.length >= 2) {
    const a = group('', after);
    const r = group('', rest);
    if (a.avgPnl < r.avgPnl) out.push({ id: 'tilt', tone: 'bad', text: `Trades opened within 10 minutes of a loss average ${fmt(a.avgPnl)}, against ${fmt(r.avgPnl)} for the rest. A short pause after a loss may pay.` });
    else out.push({ id: 'tilt', tone: 'good', text: `Losses don't seem to rattle you: trades right after a loss average ${fmt(a.avgPnl)}, the rest ${fmt(r.avgPnl)}.` });
  }

  const moods = byMood(trades).filter((item) => item.count >= 2 && item.label !== 'No mood noted');
  if (moods.length >= 2) {
    const best = moods.reduce((a, b) => (b.avgPnl > a.avgPnl ? b : a));
    const worst = moods.reduce((a, b) => (b.avgPnl < a.avgPnl ? b : a));
    if (best !== worst) out.push({ id: 'mood', tone: 'plain', text: `Your best trades come when you feel "${best.label.toLowerCase()}" (${fmt(best.avgPnl)} on average), your worst when you feel "${worst.label.toLowerCase()}" (${fmt(worst.avgPnl)}).` });
  }

  const reasoned = closed.filter((trade) => trade.note.trim());
  const unreasoned = closed.filter((trade) => !trade.note.trim());
  if (reasoned.length >= 2 && unreasoned.length >= 2) {
    const a = group('', reasoned);
    const b = group('', unreasoned);
    out.push({ id: 'reason', tone: a.avgPnl >= b.avgPnl ? 'good' : 'plain', text: `Trades with a written reason average ${fmt(a.avgPnl)}; trades without one average ${fmt(b.avgPnl)}.` });
  }

  const rated = closed.filter((trade) => trade.followedPlan !== undefined);
  if (rated.length >= 3) {
    const kept = rated.filter((trade) => trade.followedPlan);
    const broke = rated.filter((trade) => !trade.followedPlan);
    if (kept.length && broke.length) out.push({ id: 'plan', tone: 'plain', text: `When you followed your plan: ${fmt(group('', kept).avgPnl)} a trade. When you didn't: ${fmt(group('', broke).avgPnl)}.` });
  }

  const longs = closed.filter((trade) => trade.side === 'long');
  const shorts = closed.filter((trade) => trade.side === 'short');
  if (longs.length >= 3 && shorts.length >= 3) {
    const a = group('', longs);
    const b = group('', shorts);
    out.push({ id: 'side', tone: 'plain', text: `Longs win ${a.winRate.toFixed(0)}% of the time and shorts ${b.winRate.toFixed(0)}%.` });
  }
  return out;
}

function fmt(value: number): string {
  return `${value >= 0 ? '+' : '−'}$${Math.abs(value).toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: Math.abs(value) < 100 ? 2 : 0 })}`;
}

export type { Mood };
