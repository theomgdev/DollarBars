import { lazy, Suspense, useCallback, useEffect, useRef } from 'react';
import type { Instrument } from '../domain/types';
import type { TimeZoneMode } from '../domain/format';
import type { ProviderSettings } from '../data/providers/types';
import { useStore } from '../state/store';
import { runtimes, workspace, type DockTab } from '../state/workspace';
import { SidePanel } from './SidePanel';
import { Icon, type IconName } from './Icon';
import { Watchlist } from './dock/Watchlist';
import { ErrorBoundary } from './ErrorBoundary';

const TradePanel = lazy(() => import('./dock/TradePanel'));
const NewsPanel = lazy(() => import('./dock/NewsPanel'));
const AlertsPanel = lazy(() => import('./dock/AlertsPanel'));
const ScreenerPanel = lazy(() => import('./dock/ScreenerPanel'));
const CompassPanel = lazy(() => import('./dock/CompassPanel'));
const ObjectsPanel = lazy(() => import('./dock/ObjectsPanel'));

const DOCK_TABS: Array<{ id: DockTab; label: string; icon: IconName; key?: string }> = [
  { id: 'watchlist', label: 'Watchlist', icon: 'watchlist', key: 'W' },
  { id: 'compass', label: 'Growth Compass', icon: 'compass', key: 'G' },
  { id: 'trade', label: 'Paper trade', icon: 'trade', key: 'T' },
  { id: 'details', label: 'Candle details', icon: 'details' },
  { id: 'news', label: 'News & flow', icon: 'news', key: 'N' },
  { id: 'alerts', label: 'Alerts', icon: 'alerts', key: 'A' },
  { id: 'screener', label: 'Flow screener', icon: 'screener', key: 'S' },
  { id: 'objects', label: 'Drawings & studies', icon: 'objects' },
];

/** Tabs whose panels are finished; the rest stay off the rail until they are. */
const READY = new Set<DockTab>(['watchlist', 'compass', 'trade', 'details', 'news', 'alerts', 'screener', 'objects']);
const VISIBLE_TABS = DOCK_TABS.filter((item) => READY.has(item.id));

interface DockProps {
  open: boolean;
  tab: DockTab;
  timeZone: TimeZoneMode;
  settings: ProviderSettings;
  onOpenMarket: (instrument: Instrument) => void;
  onAddMarket: () => void;
  onOpenSettings: () => void;
}

function Details({ timeZone }: { timeZone: TimeZoneMode }) {
  const active = useStore(workspace, (ws) => ws.active);
  const runtime = useStore(runtimes, (all) => all[active]);
  if (!runtime) return <p className="dock-empty">The chart is still starting.</p>;
  return (
    <SidePanel
      ready={runtime.phase === 'ready'}
      bars={runtime.bars}
      hovered={runtime.hovered}
      candles={runtime.candles}
      threshold={runtime.threshold}
      unit={runtime.unit}
      multiplier={runtime.multiplier}
      instrument={runtime.instrument}
      provider={runtime.provider}
      decimals={runtime.decimals}
      timeZone={timeZone}
    />
  );
}

export function Dock({ open, tab, timeZone, settings, onOpenMarket, onAddMarket, onOpenSettings }: DockProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const picked = useRef(false);
  // On a phone the panel opens below the chart, off screen: bring it into view when the person picks one.
  useEffect(() => {
    if (!open || !picked.current) return;
    picked.current = false;
    if (window.matchMedia('(max-width: 860px)').matches) (panelRef.current?.parentElement ?? panelRef.current)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [open, tab]);
  const choose = useCallback((next: DockTab) => {
    picked.current = true;
    const ws = workspace.get();
    if (ws.dockOpen && ws.dockTab === next) workspace.patch({ dockOpen: false });
    else workspace.patch({ dockOpen: true, dockTab: next });
  }, []);

  // Drag the left edge to resize.
  const dragging = useRef(false);
  const onResizeStart = (event: React.PointerEvent) => {
    dragging.current = true;
    (event.target as HTMLElement).setPointerCapture(event.pointerId);
  };
  const onResizeMove = (event: React.PointerEvent) => {
    if (!dragging.current) return;
    const right = (event.currentTarget.parentElement?.getBoundingClientRect().right ?? window.innerWidth) - 44;
    workspace.patch({ dockWidth: Math.round(Math.min(560, Math.max(240, right - event.clientX))) });
  };
  const onResizeEnd = () => {
    dragging.current = false;
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable || target.closest('.cm-editor'))) return;
      if (document.querySelector('.overlay')) return;
      const hit = VISIBLE_TABS.find((item) => item.key && item.key.toLowerCase() === event.key.toLowerCase());
      if (hit && hit.id !== 'watchlist') choose(hit.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [choose]);

  const current = VISIBLE_TABS.find((item) => item.id === tab) ?? VISIBLE_TABS[0];

  return (
    <aside className={`dock${open ? ' is-open' : ''}`} aria-label="Side panels">
      {open && (
        <div className="dock-panel" ref={panelRef}>
          <div className="dock-resize" onPointerDown={onResizeStart} onPointerMove={onResizeMove} onPointerUp={onResizeEnd} onPointerCancel={onResizeEnd} role="separator" aria-orientation="vertical" aria-label="Resize side panel" />
          <header className="dock-head">
            <h2>{current.label}</h2>
            <button type="button" className="icon-button" onClick={() => workspace.patch({ dockOpen: false })} aria-label="Close side panel"><Icon name="close" /></button>
          </header>
          <div className="dock-body">
            <ErrorBoundary area={current.label} compact resetKey={current.id} onClose={() => workspace.patch({ dockOpen: false })}>
            <Suspense fallback={<p className="dock-empty">Loading…</p>}>
              {current.id === 'watchlist' && <Watchlist settings={settings} onOpenMarket={onOpenMarket} onAddMarket={onAddMarket} />}
              {current.id === 'details' && <Details timeZone={timeZone} />}
              {current.id === 'trade' && <TradePanel />}
              {current.id === 'news' && <NewsPanel settings={settings} timeZone={timeZone} onOpenSettings={onOpenSettings} />}
              {current.id === 'alerts' && <AlertsPanel />}
              {current.id === 'compass' && <CompassPanel settings={settings} onOpenMarket={onOpenMarket} />}
              {current.id === 'screener' && <ScreenerPanel settings={settings} onOpenMarket={onOpenMarket} />}
              {current.id === 'objects' && <ObjectsPanel />}
            </Suspense>
            </ErrorBoundary>
          </div>
        </div>
      )}
      <nav className="dock-rail" aria-label="Side panel tabs">
        {VISIBLE_TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`rail-tab${open && item.id === tab ? ' on' : ''}`}
            aria-pressed={open && item.id === tab}
            aria-label={item.label}
            title={item.key ? `${item.label} (${item.key})` : item.label}
            onClick={() => choose(item.id)}
          >
            <Icon name={item.icon} size={18} />
            <span className="rail-label">{item.label}</span>
          </button>
        ))}
      </nav>
    </aside>
  );
}
