import { useEffect, useRef, useState } from 'react';
import { LAYOUTS, setLayout, workspace, type LayoutId } from '../state/workspace';
import { Icon } from './Icon';

function Glyph({ id }: { id: LayoutId }) {
  const cells: Record<LayoutId, Array<[number, number, number, number]>> = {
    1: [[0, 0, 20, 14]],
    '2h': [[0, 0, 9.5, 14], [10.5, 0, 9.5, 14]],
    '2v': [[0, 0, 20, 6.5], [0, 7.5, 20, 6.5]],
    3: [[0, 0, 12, 14], [13, 0, 7, 6.5], [13, 7.5, 7, 6.5]],
    4: [[0, 0, 9.5, 6.5], [10.5, 0, 9.5, 6.5], [0, 7.5, 9.5, 6.5], [10.5, 7.5, 9.5, 6.5]],
  } as Record<LayoutId, Array<[number, number, number, number]>>;
  return (
    <svg width="22" height="16" viewBox="-1 -1 22 16" aria-hidden="true">
      {cells[id].map(([x, y, w, h], index) => <rect key={index} x={x} y={y} width={w} height={h} fill="none" stroke="currentColor" strokeWidth="1.2" />)}
    </svg>
  );
}

export function LayoutMenu({ layout, syncSymbol, syncCrosshair }: { layout: LayoutId; syncSymbol: boolean; syncCrosshair: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setOpen(false);
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="menu-wrap" ref={ref}>
      <button type="button" className="tool with-icon" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((value) => !value)} title="Chart layout">
        <Glyph id={layout} /> <Icon name="chevron" size={12} />
      </button>
      {open && (
        <div className="menu" role="menu">
          <p className="menu-caption">Charts on screen</p>
          <div className="layout-grid">
            {LAYOUTS.map((item) => (
              <button key={item.id} type="button" role="menuitemradio" aria-checked={item.id === layout} className={item.id === layout ? 'on' : ''} title={item.label} onClick={() => { setLayout(item.id); setOpen(false); }}>
                <Glyph id={item.id} />
              </button>
            ))}
          </div>
          <label className="menu-check">
            <input type="checkbox" checked={syncSymbol} onChange={(event) => workspace.patch({ syncSymbol: event.target.checked })} />
            <span>Same market in every chart<small>Compare candle sizes or history side by side</small></span>
          </label>
          <label className="menu-check">
            <input type="checkbox" checked={syncCrosshair} onChange={(event) => workspace.patch({ syncCrosshair: event.target.checked })} />
            <span>Link crosshairs by time<small>Point at a moment and every chart shows it</small></span>
          </label>
        </div>
      )}
    </div>
  );
}
