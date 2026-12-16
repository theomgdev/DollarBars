import { useMemo, useState } from 'react';
import type { Instrument } from '../../domain/types';
import { formatNotional, formatPercent, formatPrice, pairLabel } from '../../domain/format';
import type { ProviderSettings } from '../../data/providers/types';
import { providerById } from '../../data/providers';
import { quoteKey, useQuotes } from '../../data/priceHub';
import { useStore } from '../../state/store';
import { activePaneView, workspace } from '../../state/workspace';
import {
  activeList, createList, deleteList, moveInWatchlist, removeFromWatchlist, renameList, selectList, watchlists,
} from '../../state/watchlist';
import { Icon } from '../Icon';

interface WatchlistProps {
  settings: ProviderSettings;
  onOpenMarket: (instrument: Instrument) => void;
  onAddMarket: () => void;
}

type SortKey = 'manual' | 'change' | 'volume';

export function Watchlist({ onOpenMarket, onAddMarket }: WatchlistProps) {
  const state = useStore(watchlists);
  const list = activeList(state);
  const current = useStore(workspace, (ws) => activePaneView(ws).instrument);
  const quotes = useQuotes(list.items);
  const [sort, setSort] = useState<SortKey>('manual');
  const [dragFrom, setDragFrom] = useState<number>();
  const [renaming, setRenaming] = useState(false);

  const rows = useMemo(() => {
    const indexed = list.items.map((item, index) => ({ item, index, quote: quotes[quoteKey(item)] }));
    if (sort === 'change') indexed.sort((a, b) => (b.quote?.change24h ?? -Infinity) - (a.quote?.change24h ?? -Infinity));
    if (sort === 'volume') indexed.sort((a, b) => (b.quote?.volume24h ?? -Infinity) - (a.quote?.volume24h ?? -Infinity));
    return indexed;
  }, [list.items, quotes, sort]);

  return (
    <div className="watchlist">
      <div className="watch-bar">
        {renaming ? (
          <input
            className="watch-rename"
            defaultValue={list.name}
            autoFocus
            aria-label="List name"
            onBlur={(event) => { renameList(list.id, event.target.value); setRenaming(false); }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
              if (event.key === 'Escape') setRenaming(false);
            }}
          />
        ) : (
          <select className="watch-select" value={list.id} aria-label="Watchlist" onChange={(event) => {
            if (event.target.value === '__new') createList(`List ${state.lists.length + 1}`);
            else selectList(event.target.value);
          }}>
            {state.lists.map((item) => <option key={item.id} value={item.id}>{item.name} ({item.items.length})</option>)}
            <option value="__new">New list…</option>
          </select>
        )}
        <button type="button" className="icon-button" onClick={() => setRenaming(true)} title="Rename list"><span className="text-icon">Aa</span></button>
        {state.lists.length > 1 && (
          <button type="button" className="icon-button" onClick={() => { if (window.confirm(`Delete the list "${list.name}"?`)) deleteList(list.id); }} title="Delete list"><Icon name="trash" /></button>
        )}
        <button type="button" className="icon-button accent" onClick={onAddMarket} title="Add a market"><Icon name="plus" /></button>
      </div>

      <div className="watch-head" role="row">
        <button type="button" className={sort === 'manual' ? 'on' : ''} onClick={() => setSort('manual')}>Market</button>
        <span>Last</span>
        <button type="button" className={sort === 'change' ? 'on' : ''} onClick={() => setSort(sort === 'change' ? 'manual' : 'change')} title="Sort by 24 h change">24h</button>
        <button type="button" className={sort === 'volume' ? 'on' : ''} onClick={() => setSort(sort === 'volume' ? 'manual' : 'volume')} title="Sort by 24 h turnover">Flow</button>
      </div>

      {rows.length === 0 && <p className="dock-empty">This list is empty. Add a market with the + button, or press the star next to a chart's price.</p>}

      <ol className="watch-rows">
        {rows.map(({ item, index, quote }) => {
          const on = item.provider === current.provider && item.symbol === current.symbol;
          const source = providerById(item.provider);
          return (
            <li
              key={quoteKey(item)}
              className={`watch-row${on ? ' on' : ''}${dragFrom === index ? ' dragging' : ''}`}
              draggable={sort === 'manual'}
              onDragStart={(event) => { setDragFrom(index); event.dataTransfer.effectAllowed = 'move'; }}
              onDragOver={(event) => { if (dragFrom !== undefined) event.preventDefault(); }}
              onDrop={(event) => { event.preventDefault(); if (dragFrom !== undefined) moveInWatchlist(dragFrom, index); setDragFrom(undefined); }}
              onDragEnd={() => setDragFrom(undefined)}
            >
              <button type="button" className="watch-open" onClick={() => onOpenMarket(item)} title={`Open ${pairLabel(item)} on ${source?.label ?? item.provider}`}>
                <span className="watch-symbol"><b>{item.base || item.symbol}</b><i>{item.quote}</i></span>
                <span className="watch-source">{source?.label ?? item.provider}</span>
              </button>
              <span className="watch-num">{quote ? formatPrice(quote.price) : '—'}</span>
              <span className={`watch-num ${quote?.change24h === undefined ? '' : quote.change24h >= 0 ? 'up' : 'down'}`}>{quote?.change24h === undefined ? '' : formatPercent(quote.change24h)}</span>
              <span className="watch-num muted">{quote?.volume24h ? formatNotional(quote.volume24h, '').trim() : ''}</span>
              <button type="button" className="watch-remove" onClick={() => removeFromWatchlist(item)} aria-label={`Remove ${pairLabel(item)}`}><Icon name="close" size={12} /></button>
            </li>
          );
        })}
      </ol>
      <p className="dock-foot">Prices update live from each market's source. Drag rows to reorder.</p>
    </div>
  );
}
