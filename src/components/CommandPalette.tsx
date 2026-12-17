import { useEffect, useMemo, useRef, useState } from 'react';
import type { Instrument } from '../domain/types';
import { formatPercent, pairLabel } from '../domain/format';
import { PROVIDERS, providerById } from '../data/providers';
import { ProviderContext, type ProviderSettings } from '../data/providers/types';
import { readRecents } from '../hooks/usePersistentState';
import { watchlists } from '../state/watchlist';

export interface Command {
  id: string;
  group: string;
  label: string;
  hint?: string;
  run: () => void;
}

interface PaletteProps {
  commands: Command[];
  settings: ProviderSettings;
  onOpenMarket: (instrument: Instrument) => void;
  onClose: () => void;
}

type Row =
  | { kind: 'command'; key: string; command: Command; score: number }
  | { kind: 'market'; key: string; instrument: Instrument; score: number };

let binanceList: Promise<Instrument[]> | undefined;

function fuzzy(text: string, query: string): number {
  const t = text.toLowerCase();
  const q = query.toLowerCase();
  if (!q) return 1;
  if (t.startsWith(q)) return 0;
  const at = t.indexOf(q);
  if (at >= 0) return at > 0 && /\s/.test(t[at - 1]) ? 0.5 : 1;
  // Letters in order, like "fitall" → "Fit all candles". Short queries match too much this way.
  if (q.length < 4) return Infinity;
  let i = 0;
  for (const char of t) if (char === q[i]) i += 1;
  return i === q.length ? 3 : Infinity;
}

const same = (a: Instrument, b: Instrument) => a.provider === b.provider && a.symbol === b.symbol;

export function CommandPalette({ commands, settings, onOpenMarket, onClose }: PaletteProps) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [listed, setListed] = useState<Instrument[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => inputRef.current?.focus(), []);

  useEffect(() => {
    const binance = providerById('binance');
    if (!binance?.listInstruments) return;
    binanceList ??= binance.listInstruments(new ProviderContext(settings, binance)).catch(() => {
      binanceList = undefined;
      return [];
    });
    let alive = true;
    void binanceList.then((items) => alive && setListed(items));
    return () => { alive = false; };
  }, [settings]);

  const known = useMemo(() => {
    const pool: Instrument[] = [];
    const add = (item: Instrument) => { if (!pool.some((other) => same(other, item))) pool.push(item); };
    readRecents().forEach(add);
    watchlists.get().lists.forEach((list) => list.items.forEach(add));
    PROVIDERS.forEach((provider) => provider.featured.forEach(add));
    return pool;
  }, []);

  const rows: Row[] = useMemo(() => {
    const q = query.trim();
    const out: Row[] = [];
    for (const command of commands) {
      const score = Math.min(fuzzy(command.label, q), fuzzy(`${command.group} ${command.label}`, q) + 0.5);
      if (score < Infinity) out.push({ kind: 'command', key: `c:${command.id}`, command, score: score + (q ? 0.2 : 0) });
    }
    if (q) {
      const seen = new Set<string>();
      const markets = [...known, ...listed];
      for (const instrument of markets) {
        const key = `${instrument.provider}:${instrument.symbol}`;
        if (seen.has(key)) continue;
        const score = Math.min(fuzzy(instrument.base, q), fuzzy(instrument.symbol, q), fuzzy(instrument.name, q) + 1);
        if (score === Infinity || score > 1.5) continue;
        seen.add(key);
        // Liquid markets first among equals.
        const liquidity = instrument.volume24h ? Math.max(0, 9 - Math.log10(instrument.volume24h)) / 20 : 0.6;
        out.push({ kind: 'market', key, instrument, score: score + liquidity - (known.includes(instrument) ? 0.3 : 0) });
      }
    }
    out.sort((a, b) => a.score - b.score);
    // Loose letter-order matches are a fallback: drop them when the words themselves matched something.
    const close = out.filter((row) => row.score < 2.5);
    return (close.length ? close : out).slice(0, 40);
  }, [query, commands, known, listed]);

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const choose = (row: Row | undefined) => {
    if (!row) return;
    onClose();
    if (row.kind === 'command') row.command.run(); else onOpenMarket(row.instrument);
  };

  return (
    <div className="overlay" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Search commands and markets">
        <input
          ref={inputRef}
          className="palette-input"
          value={query}
          placeholder="Type a command or a market, like ‘eth’ or ‘fit’"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') { event.preventDefault(); setActive((value) => Math.min(rows.length - 1, value + 1)); }
            if (event.key === 'ArrowUp') { event.preventDefault(); setActive((value) => Math.max(0, value - 1)); }
            if (event.key === 'Enter') { event.preventDefault(); choose(rows[active]); }
            if (event.key === 'Escape') onClose();
          }}
          aria-activedescendant={rows[active] ? `pal-${active}` : undefined}
          aria-controls="palette-list"
        />
        <div className="palette-list" id="palette-list" ref={listRef} role="listbox">
          {rows.length === 0 && <p className="palette-empty">Nothing matches “{query}”. Try a symbol like BTC, or open the market list with <kbd>/</kbd>.</p>}
          {rows.map((row, index) => (
            <button
              key={row.key}
              id={`pal-${index}`}
              type="button"
              role="option"
              aria-selected={index === active}
              data-index={index}
              className={`palette-row${index === active ? ' on' : ''}`}
              onMouseMove={() => setActive(index)}
              onClick={() => choose(row)}
            >
              {row.kind === 'command' ? (
                <>
                  <span className="palette-group">{row.command.group}</span>
                  <span className="palette-label">{row.command.label}</span>
                  {row.command.hint && <kbd>{row.command.hint}</kbd>}
                </>
              ) : (
                <>
                  <span className="palette-group">Market</span>
                  <span className="palette-label"><b>{pairLabel(row.instrument)}</b> <span className="muted">{row.instrument.name !== row.instrument.base ? row.instrument.name : ''} · {providerById(row.instrument.provider)?.label}</span></span>
                  {row.instrument.change24h !== undefined && <span className={row.instrument.change24h >= 0 ? 'up' : 'down'}>{formatPercent(row.instrument.change24h)}</span>}
                </>
              )}
            </button>
          ))}
        </div>
        <footer className="palette-foot"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>Enter</kbd> run</span><span><kbd>Esc</kbd> close</span></footer>
      </div>
    </div>
  );
}
