import { useMemo } from 'react';
import { toolFor } from '../../domain/drawings';
import { formatDateTime, formatPrice, pairLabel } from '../../domain/format';
import { quoteKey } from '../../data/priceHub';
import { drawings, drawUi, removeAllFor, removeDrawing, updateDrawing } from '../../state/drawings';
import { findScript, removeStudy, scripts, updateStudy } from '../../state/scripts';
import { useStore } from '../../state/store';
import { activePaneView, runtimes, workspace } from '../../state/workspace';
import { Icon } from '../Icon';

/** What sits on the active chart: drawings on this market and the scripts running on it. */
export default function ObjectsPanel() {
  const ws = useStore(workspace);
  const view = activePaneView(ws);
  const runtime = useStore(runtimes, (all) => all[view.id]);
  const instrument = runtime?.instrument ?? view.instrument;
  const key = quoteKey(instrument);
  const all = useStore(drawings, (state) => state.items);
  const items = useMemo(() => all.filter((item) => item.key === key), [all, key]);
  const selected = useStore(drawUi, (state) => state.selected);
  const studies = useStore(scripts, (state) => state.studies);

  return (
    <div className="objects">
      <section className="alert-list">
        <h3>
          Drawings on {pairLabel(instrument)} <span>{items.length}</span>
          {items.length > 0 && <button type="button" className="link" onClick={() => { if (window.confirm(`Remove all ${items.length} drawings on ${pairLabel(instrument)}? Undo (Ctrl+Z) brings them back.`)) removeAllFor(key); }}>Remove all</button>}
        </h3>
        {items.length ? (
          <ul>
            {[...items].reverse().map((item) => (
              <li key={item.id} className={`object-row${item.id === selected ? ' on' : ''}${item.hidden ? ' is-hidden' : ''}`}>
                <span className="object-dot" style={{ background: item.color }} />
                <button type="button" className="object-name" onClick={() => drawUi.patch({ selected: item.id, tool: null })}>
                  {toolFor(item.kind).label}
                  <small>{item.text ? `“${item.text}” · ` : ''}{formatPrice(item.points[0].price)} · {formatDateTime(item.points[0].time, 'local')}</small>
                </button>
                <button type="button" className={`draw-btn${item.hidden ? '' : ' on'}`} onClick={() => updateDrawing(item.id, { hidden: !item.hidden })} title={item.hidden ? 'Show' : 'Hide'} aria-pressed={!item.hidden}><Icon name="eye" /></button>
                <button type="button" className={`draw-btn${item.locked ? ' on' : ''}`} onClick={() => updateDrawing(item.id, { locked: !item.locked })} title={item.locked ? 'Unlock' : 'Lock'} aria-pressed={!!item.locked}><Icon name="lock" /></button>
                <button type="button" className="draw-btn" onClick={() => removeDrawing(item.id)} title="Remove"><Icon name="trash" /></button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="alert-empty">Nothing drawn yet. Pick a tool on the left edge of the chart, or press Alt+T for a trend line. Drawings belong to the market, so they show at every candle size and on every chart of it.</p>
        )}
      </section>

      <section className="alert-list">
        <h3>Your scripts on charts <span>{studies.length}</span></h3>
        {studies.length ? (
          <ul>
            {studies.map((study) => {
              const script = findScript(study.scriptId);
              return (
                <li key={study.uid} className={`object-row${study.visible ? '' : ' is-hidden'}`}>
                  <span className="object-dot" />
                  <button type="button" className="object-name" onClick={() => { scripts.patch({ openId: study.scriptId }); workspace.patch({ drawerOpen: true, drawerTab: 'editor' }); }}>
                    {script?.name ?? 'Missing script'}
                    <small>Runs on every chart · tap to edit</small>
                  </button>
                  <button type="button" className={`draw-btn${study.visible ? ' on' : ''}`} onClick={() => updateStudy(study.uid, { visible: !study.visible })} title={study.visible ? 'Hide' : 'Show'} aria-pressed={study.visible}><Icon name="eye" /></button>
                  <button type="button" className="draw-btn" onClick={() => removeStudy(study.uid)} title="Remove from charts"><Icon name="trash" /></button>
                </li>
              );
            })}
          </ul>
        ) : <p className="alert-empty">No scripts on charts. Open the script editor (E) and tap Add to chart.</p>}
        <p className="alert-empty">Built-in indicators are in the Indicators panel (I).</p>
      </section>
    </div>
  );
}
