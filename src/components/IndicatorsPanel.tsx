import { useEffect, useRef, useState } from 'react';
import {
  DEFAULT_INDICATORS,
  INDICATORS,
  INDICATOR_GROUPS,
  createIndicator,
  indicatorDef,
  indicatorLabel,
  normalizeParams,
  outputShown,
  type IndicatorDef,
  type IndicatorInstance,
  type ParamDef,
} from '../domain/indicators';

interface IndicatorsPanelProps {
  indicators: IndicatorInstance[];
  /** Open with this one expanded, e.g. after a click on its chart legend. */
  focusUid?: string;
  onChange: (next: IndicatorInstance[]) => void;
  onClose: () => void;
}

/** Number field that lets people type freely and only settles on a valid value. */
function ParamField({ param, value, onCommit }: { param: ParamDef; value: number; onCommit: (value: number) => void }) {
  if (param.choices) return <ChoiceField param={param} value={value} onCommit={onCommit} />;
  return <NumberField param={param} value={value} onCommit={onCommit} />;
}

function ChoiceField({ param, value, onCommit }: { param: ParamDef; value: number; onCommit: (value: number) => void }) {
  return (
    <div className="param param-choice">
      <span className="param-label">{param.label}</span>
      <div className="segmented" role="radiogroup" aria-label={param.label}>
        {param.choices!.map((label, index) => (
          <button key={label} type="button" role="radio" aria-checked={value === index} className={value === index ? 'on' : ''} onClick={() => onCommit(index)}>
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

function NumberField({ param, value, onCommit }: { param: ParamDef; value: number; onCommit: (value: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const id = useRef(`param-${Math.random().toString(36).slice(2, 8)}`).current;

  const settle = (text: string, final: boolean) => {
    const n = Number(text);
    if (text.trim() === '' || !Number.isFinite(n)) {
      if (final) setDraft(String(value));
      return;
    }
    if (n >= param.min && n <= param.max) onCommit(n);
    else if (final) onCommit(Math.min(param.max, Math.max(param.min, n)));
  };

  // Long ranges get a slider over the useful part only; the box still takes any value.
  const sliderMax = Math.min(param.max, param.step < 1 ? param.max : Math.max(param.default * 5, 50));
  return (
    <div className="param">
      <label htmlFor={id}>{param.label}</label>
      <input
        type="range"
        min={param.min}
        max={sliderMax}
        step={param.step}
        value={Math.min(value, sliderMax)}
        onChange={(event) => onCommit(Number(event.target.value))}
        aria-label={`${param.label} slider`}
      />
      <input
        id={id}
        type="number"
        inputMode="decimal"
        min={param.min}
        max={param.max}
        step={param.step}
        value={draft}
        onChange={(event) => {
          setDraft(event.target.value);
          settle(event.target.value, false);
        }}
        onBlur={(event) => settle(event.target.value, true)}
        onKeyDown={(event) => event.key === 'Enter' && settle((event.target as HTMLInputElement).value, true)}
      />
    </div>
  );
}

function Switch({ on, label, onToggle }: { on: boolean; label: string; onToggle: () => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} className={`switch${on ? ' on' : ''}`} onClick={onToggle}>
      <i />
    </button>
  );
}

function IndicatorRow({ item, def, open, onToggleOpen, onPatch, onRemove }: {
  item: IndicatorInstance;
  def: IndicatorDef;
  open: boolean;
  onToggleOpen: () => void;
  onPatch: (patch: Partial<IndicatorInstance>) => void;
  onRemove: () => void;
}) {
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (open) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [open]);
  const label = indicatorLabel(def, item.params);
  const defaults = normalizeParams(def);
  const changed = def.params.some((param) => item.params[param.key] !== defaults[param.key]);
  const swatches = def.outputs.filter((output) => output.style !== 'histogram');

  return (
    <li ref={ref} className={`ind-row${item.visible ? '' : ' is-off'}${open ? ' is-open' : ''}`}>
      <div className="ind-head">
        <Switch on={item.visible} label={`Show ${label}`} onToggle={() => onPatch({ visible: !item.visible })} />
        <button type="button" className="ind-title" onClick={onToggleOpen} aria-expanded={open}>
          <span className="ind-swatches" aria-hidden="true">
            {swatches.filter((output) => outputShown(def, item, output.key)).map((output) => <i key={output.key} style={{ background: item.colors[output.key] ?? output.color }} />)}
          </span>
          <span className="ind-label">{label}</span>
          <span className="ind-where">{def.placement === 'price' ? 'on price' : 'own pane'}</span>
          <span className="ind-chevron" aria-hidden="true">{open ? '−' : '+'}</span>
        </button>
        <button type="button" className="ind-remove" onClick={onRemove} aria-label={`Remove ${label}`} title="Remove">×</button>
      </div>

      {open && (
        <div className="ind-body">
          <p className="ind-blurb"><b>{def.name}.</b> {def.blurb}</p>
          {def.howTo && (
            <div className="ind-howto">
              <span className="ind-howto-title">How to read it</span>
              <ul>{def.howTo.map((line) => <li key={line}>{line}</li>)}</ul>
            </div>
          )}
          {def.note && <p className="ind-note">{def.note}</p>}
          {def.params.length > 0 && (
            <div className="params">
              {def.params.map((param) => (
                <ParamField
                  key={param.key}
                  param={param}
                  value={item.params[param.key] ?? param.default}
                  onCommit={(value) => onPatch({ params: normalizeParams(def, { ...item.params, [param.key]: value }) })}
                />
              ))}
            </div>
          )}
          <div className="ind-colors">
            {swatches.map((output) => {
              const on = outputShown(def, item, output.key);
              return (
                <div key={output.key} className={`ind-output${on ? '' : ' is-off'}`}>
                  <label className="color-pick" title={output.hint}>
                    <input
                      type="color"
                      value={item.colors[output.key] ?? output.color}
                      onChange={(event) => onPatch({ colors: { ...item.colors, [output.key]: event.target.value } })}
                    />
                    <span>{output.label}</span>
                  </label>
                  {output.extra && (
                    <label className="ind-extra">
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={() => {
                          const next = { ...(item.shown ?? {}) };
                          if (on) delete next[output.key];
                          else next[output.key] = true;
                          onPatch({ shown: next });
                        }}
                      />
                      Show
                    </label>
                  )}
                  {output.hint && <span className="ind-hint">{output.hint}</span>}
                </div>
              );
            })}
            {changed && <button type="button" className="text-button ind-defaults" onClick={() => onPatch({ params: defaults })}>Default settings</button>}
          </div>
        </div>
      )}
    </li>
  );
}

export function IndicatorsPanel({ indicators, focusUid, onChange, onClose }: IndicatorsPanelProps) {
  const [open, setOpen] = useState<string | undefined>(focusUid);
  const [query, setQuery] = useState('');

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const patch = (uid: string, change: Partial<IndicatorInstance>) =>
    onChange(indicators.map((item) => (item.uid === uid ? { ...item, ...change } : item)));
  const add = (type: string) => {
    const created = createIndicator(type, indicators);
    onChange([...indicators, created]);
    setOpen(created.uid);
  };

  const visiblePanes = indicators.filter((item) => item.visible && indicatorDef(item.type)?.placement === 'pane').length;
  const needle = query.trim().toLowerCase();
  const matches = (def: IndicatorDef) => !needle || `${def.short} ${def.name} ${def.blurb}`.toLowerCase().includes(needle);

  return (
    <div className="overlay" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <aside className="drawer indicators-drawer" role="dialog" aria-modal="true" aria-labelledby="indicators-title">
        <header className="drawer-head">
          <h2 id="indicators-title">Indicators</h2>
          <button type="button" className="icon-text" onClick={onClose} aria-label="Close indicators">Close <kbd>Esc</kbd></button>
        </header>

        <p className="drawer-intro">
          Worked out on the dollar candles. A length of 14 means the last 14 equal slices of money traded, not 14
          minutes: a quiet night shrinks to a few candles and a busy hour fills many.
        </p>

        <section className="drawer-section">
          <h3>On the chart</h3>
          {indicators.length ? (
            <ul className="ind-list">
              {indicators.map((item) => {
                const def = indicatorDef(item.type);
                return def ? (
                  <IndicatorRow
                    key={item.uid}
                    item={item}
                    def={def}
                    open={open === item.uid}
                    onToggleOpen={() => setOpen((current) => (current === item.uid ? undefined : item.uid))}
                    onPatch={(change) => patch(item.uid, change)}
                    onRemove={() => onChange(indicators.filter((entry) => entry.uid !== item.uid))}
                  />
                ) : null;
              })}
            </ul>
          ) : <p className="panel-quiet">Nothing yet. Add one below.</p>}
          {visiblePanes > 3 && <small>{visiblePanes} lower panes leave the price little room. Hide the ones you aren't reading, or drag the pane edges.</small>}
        </section>

        <section className="drawer-section">
          <div className="add-head">
            <h3>Add</h3>
            <input className="add-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find RSI, bands, trend…" aria-label="Find an indicator" />
          </div>
          {INDICATOR_GROUPS.map((group) => {
            const defs = INDICATORS.filter((def) => def.group === group && matches(def));
            if (!defs.length) return null;
            return (
              <div key={group} className="add-group">
                <h4>{group}</h4>
                <div className="add-grid">
                  {defs.map((def) => (
                    <button key={def.id} type="button" className="add-item" onClick={() => add(def.id)} title={def.needsFlow ? `${def.blurb} Needs Binance.` : def.blurb}>
                      <b>{def.short}</b>
                      <span>{def.name}{def.needsFlow && <i className="add-tag">Binance</i>}</span>
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
          {needle && !INDICATORS.some(matches) && <p className="panel-quiet">No indicator matches “{query}”.</p>}
          <div className="setting-actions">
            <button type="button" className="button ghost" onClick={() => { onChange(DEFAULT_INDICATORS); setOpen(undefined); }}>Back to EMA 21 and RSI 14</button>
            {indicators.length > 0 && <button type="button" className="button ghost" onClick={() => onChange([])}>Remove all</button>}
          </div>
        </section>
      </aside>
    </div>
  );
}
