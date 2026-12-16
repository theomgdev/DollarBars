import { useEffect, useState } from 'react';
import type { InputSpec, InputValue } from '../../script/types';

function prettify(key: string): string {
  const spaced = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function NumberInput({ id, spec, value, onCommit }: { id: string; spec: InputSpec; value: number; onCommit: (value: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const settle = (final: boolean) => {
    const n = Number(draft);
    if (draft.trim() === '' || !Number.isFinite(n)) {
      if (final) setDraft(String(value));
      return;
    }
    const clamped = Math.min(spec.max ?? Infinity, Math.max(spec.min ?? -Infinity, n));
    if (clamped !== n && !final) return;
    onCommit(clamped);
    if (final) setDraft(String(clamped));
  };
  return (
    <input
      id={id}
      type="number"
      inputMode="decimal"
      min={spec.min}
      max={spec.max}
      step={spec.step ?? 'any'}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => settle(true)}
      onKeyDown={(event) => { if (event.key === 'Enter') settle(true); }}
    />
  );
}

interface InputsFormProps {
  specs: Record<string, InputSpec>;
  values: Record<string, InputValue>;
  onChange: (next: Record<string, InputValue>) => void;
  idPrefix: string;
}

/** Settings a script declares in `inputs`, as a small form. */
export function InputsForm({ specs, values, onChange, idPrefix }: InputsFormProps) {
  const keys = Object.keys(specs);
  if (!keys.length) return <p className="bench-note">This script has no settings.</p>;
  const changed = keys.some((key) => values[key] !== undefined && values[key] !== specs[key].default);
  const set = (key: string, value: InputValue) => onChange({ ...values, [key]: value });
  return (
    <div className="inputs-form">
      {keys.map((key) => {
        const spec = specs[key];
        const value = values[key] ?? spec.default;
        const id = `${idPrefix}-${key}`;
        const label = spec.label ?? prettify(key);
        if (typeof spec.default === 'boolean') {
          return (
            <label key={key} className="input-row check" htmlFor={id}>
              <input id={id} type="checkbox" checked={Boolean(value)} onChange={(event) => set(key, event.target.checked)} />
              <span>{label}</span>
            </label>
          );
        }
        return (
          <div key={key} className="input-row">
            <label htmlFor={id}>{label}</label>
            {spec.options?.length ? (
              <select id={id} value={String(value)} onChange={(event) => set(key, event.target.value)}>
                {spec.options.map((option) => <option key={option} value={option}>{option}</option>)}
              </select>
            ) : typeof spec.default === 'number' ? (
              <NumberInput id={id} spec={spec} value={Number(value)} onCommit={(n) => set(key, n)} />
            ) : (
              <input id={id} type="text" value={String(value)} onChange={(event) => set(key, event.target.value)} />
            )}
          </div>
        );
      })}
      {changed && <button type="button" className="text-button" onClick={() => onChange({})}>Back to defaults</button>}
    </div>
  );
}
