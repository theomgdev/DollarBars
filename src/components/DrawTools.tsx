import { useEffect, useRef, useState } from 'react';
import type { Instrument } from '../domain/types';
import { DRAWING_COLORS, TOOLS, toolFor, type DrawingKind } from '../domain/drawings';
import { pairLabel } from '../domain/format';
import { chooseTool, drawings, drawUi, redoDrawing, removeAllFor, removeDrawing, settleDrag, undoDrawing, updateDrawing } from '../state/drawings';
import type { Drawing } from '../domain/drawings';
import { alerts, createAlert, removeAlert } from '../state/alerts';
import { useStore } from '../state/store';
import { Icon, type IconName } from './Icon';
import type { DrawingsLayer } from './drawingsLayer';

const ICONS: Record<DrawingKind, IconName> = {
  trend: 'trend', ray: 'ray', hline: 'hline', vline: 'vline', rect: 'rect', fib: 'fib', measure: 'measure', avwap: 'avwap', note: 'text',
};

function typing(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  return !!element && (element.tagName === 'INPUT' || element.tagName === 'TEXTAREA' || element.tagName === 'SELECT' || element.isContentEditable || !!element.closest('.cm-editor'));
}

interface DrawToolsProps {
  instrument: Instrument;
  instrumentKey: string;
  layer: DrawingsLayer;
}

/** The drawing rail on the active chart, the bar for the selected drawing, and their keys. */
export function DrawTools({ instrument, instrumentKey, layer }: DrawToolsProps) {
  const ui = useStore(drawUi);
  const items = useStore(drawings, (state) => state.items);
  const alertList = useStore(alerts, (state) => state.alerts);
  // On a phone the rail would cover the candles, so it starts folded there.
  const [open, setOpen] = useState(() => {
    const saved = localStorage.getItem('dollarbars:drawrail');
    return saved ? saved !== 'closed' : window.innerWidth > 720;
  });
  const selected = items.find((item) => item.id === ui.selected && item.key === instrumentKey);
  const mine = items.filter((item) => item.key === instrumentKey);
  const textRef = useRef<HTMLTextAreaElement | HTMLInputElement | null>(null);
  const beforeEdit = useRef<Drawing[] | undefined>(undefined);
  const startEdit = () => { beforeEdit.current = drawings.get().items; };
  const endEdit = () => {
    if (beforeEdit.current && beforeEdit.current !== drawings.get().items) settleDrag(beforeEdit.current);
    beforeEdit.current = undefined;
  };
  const lineAlert = selected ? alertList.find((item) => item.drawingId === selected.id && item.status === 'active') : undefined;

  useEffect(() => {
    localStorage.setItem('dollarbars:drawrail', open ? 'open' : 'closed');
  }, [open]);

  // A new note opens with the cursor in its text.
  useEffect(() => {
    if (selected?.kind === 'note' && !selected.text) textRef.current?.focus();
  }, [selected?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (typing(event.target)) return;
      if (event.key === 'Escape') {
        if (drawUi.get().tool) {
          layer.cancelDraft();
          chooseTool(null);
        } else if (drawUi.get().selected) drawUi.patch({ selected: undefined });
        return;
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && drawUi.get().selected) {
        event.preventDefault();
        removeDrawing(drawUi.get().selected!);
        return;
      }
      if ((event.metaKey || event.ctrlKey) && !event.altKey && (event.key === 'z' || event.key === 'Z' || event.key === 'y')) {
        event.preventDefault();
        if (event.key === 'y' || event.shiftKey) redoDrawing(); else undoDrawing();
        return;
      }
      if (event.altKey && !event.metaKey && !event.ctrlKey) {
        const tool = TOOLS.find((item) => event.code === `Key${item.key}`);
        if (tool) {
          event.preventDefault();
          chooseTool(drawUi.get().tool === tool.kind ? null : tool.kind);
          setOpen(true);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [layer]);

  const spec = ui.tool ? toolFor(ui.tool) : undefined;
  const canAlert = selected && (selected.kind === 'trend' || selected.kind === 'ray' || selected.kind === 'hline');

  return (
    <>
      <div className={`draw-rail${open ? '' : ' is-closed'}`} role="toolbar" aria-label="Drawing tools" aria-orientation="vertical">
        <button type="button" className="draw-btn" onClick={() => setOpen((value) => !value)} title={open ? 'Hide drawing tools' : 'Drawing tools'} aria-expanded={open}>
          <Icon name={open ? 'chevron' : 'pencil'} />
        </button>
        {open && (
          <>
            <button type="button" className={`draw-btn${ui.tool === null ? ' on' : ''}`} onClick={() => { layer.cancelDraft(); chooseTool(null); }} title="Pointer (Esc)" aria-pressed={ui.tool === null}>
              <Icon name="cursor" />
            </button>
            {TOOLS.map((tool) => (
              <button
                key={tool.kind}
                type="button"
                className={`draw-btn${ui.tool === tool.kind ? ' on' : ''}`}
                onClick={() => { layer.cancelDraft(); chooseTool(ui.tool === tool.kind ? null : tool.kind); }}
                title={`${tool.label} (Alt+${tool.key})`}
                aria-pressed={ui.tool === tool.kind}
              >
                <Icon name={ICONS[tool.kind]} />
              </button>
            ))}
            <span className="draw-sep" />
            <button type="button" className={`draw-btn${ui.magnet ? ' on' : ''}`} onClick={() => drawUi.patch({ magnet: !ui.magnet })} title={ui.magnet ? 'Magnet on: points snap to open, high, low, close. Hold Alt to place freely.' : 'Magnet off'} aria-pressed={ui.magnet}>
              <Icon name="magnet" />
            </button>
            <button type="button" className={`draw-btn${ui.stay ? ' on' : ''}`} onClick={() => drawUi.patch({ stay: !ui.stay })} title={ui.stay ? 'Keep drawing: on' : 'Keep drawing: the tool stays after each drawing'} aria-pressed={ui.stay}>
              <Icon name="pin" />
            </button>
            <button type="button" className="draw-btn" onClick={() => undoDrawing()} title="Undo (Ctrl+Z)">
              <Icon name="undo" />
            </button>
            <button
              type="button"
              className="draw-btn"
              disabled={!mine.length}
              onClick={() => {
                if (window.confirm(`Remove all ${mine.length} drawings on ${pairLabel(instrument)}? Undo brings them back.`)) removeAllFor(instrumentKey);
              }}
              title={mine.length ? `Remove all drawings on ${pairLabel(instrument)}` : 'No drawings on this market'}
            >
              <Icon name="trash" />
            </button>
          </>
        )}
      </div>

      {spec && (
        <div className="draw-hint" role="status">
          <b>{spec.label}</b> {spec.hint} <span>Esc to stop.</span>
        </div>
      )}

      {selected && !spec && (
        <div className="draw-bar" role="toolbar" aria-label={`${toolFor(selected.kind).label} options`}>
          <span className="draw-bar-name">{toolFor(selected.kind).label}</span>
          <div className="draw-swatches" role="radiogroup" aria-label="Colour">
            {DRAWING_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                role="radio"
                aria-checked={selected.color === color}
                className={`swatch${selected.color === color ? ' on' : ''}`}
                style={{ background: color }}
                onClick={() => { updateDrawing(selected.id, { color }); drawUi.patch({ color }); }}
                aria-label={`Colour ${color}`}
              />
            ))}
          </div>
          {selected.kind === 'note' ? (
            <textarea
              ref={(node) => { textRef.current = node; }}
              className="draw-text"
              rows={1}
              value={selected.text ?? ''}
              placeholder="Write a note"
              onChange={(event) => updateDrawing(selected.id, { text: event.target.value }, true)}
              onFocus={startEdit}
              onBlur={endEdit}
              onKeyDown={(event) => { if (event.key === 'Escape') (event.target as HTMLElement).blur(); }}
              aria-label="Note text"
            />
          ) : (
            <input
              ref={(node) => { textRef.current = node; }}
              className="draw-text"
              value={selected.text ?? ''}
              placeholder="Label"
              onChange={(event) => updateDrawing(selected.id, { text: event.target.value }, true)}
              onFocus={startEdit}
              onBlur={endEdit}
              onKeyDown={(event) => { if (event.key === 'Enter' || event.key === 'Escape') (event.target as HTMLElement).blur(); }}
              aria-label="Label"
            />
          )}
          {canAlert && (
            <button
              type="button"
              className={`draw-btn${lineAlert ? ' on' : ''}`}
              onClick={() => {
                if (lineAlert) removeAlert(lineAlert.id);
                else createAlert({ instrument, condition: 'line', drawingId: selected.id, repeat: 'every', note: '' });
              }}
              title={lineAlert ? 'Alert on: tap to remove it' : 'Alert me when the price crosses this line'}
              aria-pressed={!!lineAlert}
            >
              <Icon name="bell" />
            </button>
          )}
          <button type="button" className={`draw-btn${selected.locked ? ' on' : ''}`} onClick={() => updateDrawing(selected.id, { locked: !selected.locked })} title={selected.locked ? 'Locked: tap to let it move' : 'Lock in place'} aria-pressed={!!selected.locked}>
            <Icon name="lock" />
          </button>
          <button type="button" className="draw-btn" onClick={() => removeDrawing(selected.id)} title="Remove (Delete)">
            <Icon name="trash" />
          </button>
        </div>
      )}
    </>
  );
}
