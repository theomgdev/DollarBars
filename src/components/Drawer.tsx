import { lazy, Suspense, useRef } from 'react';
import { useStore } from '../state/store';
import { workspace, type DrawerTab } from '../state/workspace';
import { Icon, type IconName } from './Icon';
import '../styles/bench.css';

const ScriptEditor = lazy(() => import('./bench/ScriptEditor'));
const StrategyReport = lazy(() => import('./bench/StrategyReport'));
const Orders = lazy(() => import('./bench/Orders'));
const Journal = lazy(() => import('./bench/Journal'));

const TABS: Array<{ id: DrawerTab; label: string; icon: IconName }> = [
  { id: 'editor', label: 'Script editor', icon: 'editor' },
  { id: 'tester', label: 'Strategy report', icon: 'tester' },
  { id: 'orders', label: 'Orders & positions', icon: 'orders' },
  { id: 'journal', label: 'Journal', icon: 'journal' },
];

export default function Drawer() {
  const tab = useStore(workspace, (ws) => ws.drawerTab);
  const height = useStore(workspace, (ws) => ws.drawerHeight);
  const dragging = useRef<{ y: number; h: number } | undefined>(undefined);

  return (
    <section className="bench" style={{ height }} aria-label="Workbench">
      <div
        className="bench-resize"
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize workbench"
        onPointerDown={(event) => { dragging.current = { y: event.clientY, h: height }; (event.target as HTMLElement).setPointerCapture(event.pointerId); }}
        onPointerMove={(event) => {
          if (!dragging.current) return;
          const next = dragging.current.h + (dragging.current.y - event.clientY);
          workspace.patch({ drawerHeight: Math.round(Math.min(window.innerHeight * 0.8, Math.max(160, next))) });
        }}
        onPointerUp={() => { dragging.current = undefined; }}
        onPointerCancel={() => { dragging.current = undefined; }}
      />
      <header className="bench-tabs" role="tablist">
        {TABS.map((item) => (
          <button key={item.id} type="button" role="tab" aria-selected={item.id === tab} className={item.id === tab ? 'on' : ''} onClick={() => workspace.patch({ drawerTab: item.id })}>
            <Icon name={item.icon} /> {item.label}
          </button>
        ))}
        <button type="button" className="icon-button bench-close" onClick={() => workspace.patch({ drawerOpen: false })} aria-label="Close workbench"><Icon name="close" /></button>
      </header>
      <div className="bench-body">
        <Suspense fallback={<p className="dock-empty">Loading…</p>}>
          {tab === 'editor' && <ScriptEditor />}
          {tab === 'tester' && <StrategyReport />}
          {tab === 'orders' && <Orders />}
          {tab === 'journal' && <Journal />}
        </Suspense>
      </div>
    </section>
  );
}
