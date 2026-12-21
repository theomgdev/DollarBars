import { useEffect, useRef, useState } from 'react';
import type { Settings } from '../hooks/usePersistentState';
import { clearHistoryCache } from '../data/history';
import { applyBackup, BackupError, BEFORE_RESTORE, backupFileName, describeBackup, makeBackup, previousData, readBackup, type BackupFile } from '../data/backup';
import { suspendPersistence } from '../state/store';
import { isAbort, MarketError } from '../data/http';
import { twelveData, yahoo } from '../data/providers/stocks';
import { ProviderContext, floorMinute, MINUTE, type Provider } from '../data/providers/types';

interface SettingsPanelProps {
  settings: Settings;
  onChange: (patch: Partial<Settings>) => void;
  onReset: () => void;
  onClose: () => void;
}

type TestState = { status: 'idle' | 'running' | 'ok' | 'fail'; message?: string };

function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<[T, string]>; onChange: (value: T) => void }) {
  return (
    <div className="setting">
      <span className="setting-label">{label}</span>
      <div className="segmented" role="radiogroup" aria-label={label}>
        {options.map(([option, text]) => (
          <button key={option} type="button" role="radio" aria-checked={value === option} className={value === option ? 'on' : ''} onClick={() => onChange(option)}>{text}</button>
        ))}
      </div>
    </div>
  );
}

async function testSource(provider: Provider, draft: Pick<Settings, 'proxyTemplate' | 'twelveDataKey'>): Promise<string> {
  const ctx = new ProviderContext(draft, provider);
  const to = floorMinute(Date.now());
  // A week back covers weekends and holidays when markets are shut.
  const candles = await provider.fetchRange(ctx, provider.featured[0], to - (7 * 24 * 60 * MINUTE), to);
  return candles.length
    ? `Works. ${provider.featured[0].name}: ${candles.length.toLocaleString('en-US')} minutes received.`
    : 'Reached the source, but it returned no minutes for the test symbol.';
}

export function SettingsPanel({ settings, onChange, onReset, onClose }: SettingsPanelProps) {
  const [proxy, setProxy] = useState(settings.proxyTemplate);
  const [key, setKey] = useState(settings.twelveDataKey);
  const [proxyTest, setProxyTest] = useState<TestState>({ status: 'idle' });
  const [keyTest, setKeyTest] = useState<TestState>({ status: 'idle' });
  const [cleared, setCleared] = useState(false);
  const [restore, setRestore] = useState<{ file?: BackupFile; error?: string }>({});
  const fileInput = useRef<HTMLInputElement>(null);

  const download = () => {
    const blob = new Blob([JSON.stringify(makeBackup(), null, 1)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = backupFileName();
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const pick = async (file: File | undefined) => {
    if (!file) return;
    try {
      setRestore({ file: readBackup(await file.text()) });
    } catch (error) {
      setRestore({ error: error instanceof BackupError ? error.message : 'That file could not be read.' });
    }
  };

  const confirmRestore = () => {
    if (!restore.file) return;
    suspendPersistence();
    applyBackup(restore.file);
    window.location.reload();
  };
  const [previous] = useState(() => previousData());
  const undoRestore = () => {
    if (!previous) return;
    suspendPersistence();
    applyBackup(previous);
    // The undo itself shouldn't be undone into a loop.
    localStorage.removeItem(BEFORE_RESTORE);
    window.location.reload();
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const run = async (provider: Provider, set: (state: TestState) => void) => {
    set({ status: 'running' });
    try {
      set({ status: 'ok', message: await testSource(provider, { proxyTemplate: proxy, twelveDataKey: key }) });
    } catch (error) {
      if (isAbort(error)) return;
      set({ status: 'fail', message: error instanceof MarketError ? `${error.message}${error.detail ? ` (${error.detail})` : ''}` : 'Test failed.' });
    }
  };

  const proxyDirty = proxy.trim() !== settings.proxyTemplate;
  const keyDirty = key.trim() !== settings.twelveDataKey;

  return (
    <div className="overlay" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <aside className="drawer" role="dialog" aria-modal="true" aria-labelledby="settings-title">
        <header className="drawer-head">
          <h2 id="settings-title">Settings</h2>
          <button type="button" className="icon-text" onClick={onClose} aria-label="Close settings">Close <kbd>Esc</kbd></button>
        </header>

        <section className="drawer-section">
          <h3>Display</h3>
          <Segmented label="Theme" value={settings.theme} options={[['system', 'System'], ['ink', 'Ink'], ['paper', 'Paper']]} onChange={(theme) => onChange({ theme })} />
          <Segmented label="Candles" value={settings.candleStyle} options={[['classic', 'Green / red'], ['mono', 'Monochrome']]} onChange={(candleStyle) => onChange({ candleStyle })} />
          <Segmented label="Times shown in" value={settings.timeZone} options={[['local', 'Local time'], ['utc', 'UTC']]} onChange={(timeZone) => onChange({ timeZone })} />
          <label className="setting checkbox">
            <input type="checkbox" checked={settings.showDuration} onChange={(event) => onChange({ showDuration: event.target.checked })} />
            <span>
              <span className="setting-label">Time-per-bar strip</span>
              <small>Under the chart: how long each bar took to fill. Short and amber means a rush of trading.</small>
            </span>
          </label>
          <label className="setting checkbox">
            <input type="checkbox" checked={settings.hoverValues} onChange={(event) => onChange({ hoverValues: event.target.checked })} />
            <span>
              <span className="setting-label">Values under the pointer</span>
              <small>While you hover a candle, the price axis also shows its close and each line’s value there, not only the latest.</small>
            </span>
          </label>
        </section>

        <section className="drawer-section">
          <h3>Stocks and indices</h3>
          <div className="setting stacked">
            <label className="setting-label" htmlFor="proxy">CORS proxy for Yahoo Finance and news</label>
            <small>
              Yahoo doesn't answer web pages directly. Deploy <code>proxy/cloudflare-worker.js</code> from the repo (free Cloudflare
              account, two minutes), then paste its address with <code>{'{url}'}</code> where the target goes.
              News feeds and other sources also go through it when they don't let web pages read them directly.
            </small>
            <input id="proxy" value={proxy} onChange={(event) => { setProxy(event.target.value); setProxyTest({ status: 'idle' }); }} placeholder="https://dollarbars-proxy.you.workers.dev/?url={url}" spellCheck={false} autoComplete="off" />
            <div className="setting-actions">
              <button type="button" className="button" disabled={!proxyDirty} onClick={() => onChange({ proxyTemplate: proxy.trim() })}>Save</button>
              <button type="button" className="button ghost" disabled={!proxy.trim() || proxyTest.status === 'running'} onClick={() => run(yahoo, setProxyTest)}>Test with S&amp;P 500</button>
            </div>
            {proxyTest.status !== 'idle' && <p className={`test ${proxyTest.status}`} role="status">{proxyTest.status === 'running' ? 'Testing…' : proxyTest.message}</p>}
          </div>

          <div className="setting stacked">
            <label className="setting-label" htmlFor="twelve">Twelve Data API key</label>
            <small>Free at twelvedata.com: 800 requests a day, 8 a minute. Kept only in this browser and sent only to Twelve Data.</small>
            <input id="twelve" value={key} onChange={(event) => { setKey(event.target.value); setKeyTest({ status: 'idle' }); }} placeholder="Paste your key" spellCheck={false} autoComplete="off" type="password" />
            <div className="setting-actions">
              <button type="button" className="button" disabled={!keyDirty} onClick={() => onChange({ twelveDataKey: key.trim() })}>Save</button>
              <button type="button" className="button ghost" disabled={!key.trim() || keyTest.status === 'running'} onClick={() => run(twelveData, setKeyTest)}>Test with Apple</button>
            </div>
            {keyTest.status !== 'idle' && <p className={`test ${keyTest.status}`} role="status">{keyTest.status === 'running' ? 'Testing…' : keyTest.message}</p>}
          </div>
        </section>

        <section className="drawer-section">
          <h3>Data</h3>
          <div className="setting-actions">
            <button type="button" className="button ghost" onClick={() => { clearHistoryCache(); setCleared(true); }}>{cleared ? 'Downloaded history cleared' : 'Clear downloaded history'}</button>
            <button type="button" className="button ghost" onClick={() => { onReset(); setProxy(''); setKey(''); }}>Reset all settings</button>
          </div>
          <small className="drawer-foot">Up to 92 days of 1-minute history per market stays on this device (the 14 markets you opened last), so reopening a chart is instant and only new minutes are downloaded.</small>
        </section>

        <section className="drawer-section">
          <h3>Backup</h3>
          <small className="drawer-foot">Your scripts, drawings, alerts, watchlists, paper account and layout live only in this browser. Keep a copy, or move them to another browser. Your Twelve Data key stays out of the file.</small>
          <div className="setting-actions">
            <button type="button" className="button ghost" onClick={download}>Download a backup</button>
            <button type="button" className="button ghost" onClick={() => fileInput.current?.click()}>Restore from a file…</button>
            <input ref={fileInput} type="file" accept="application/json,.json" hidden onChange={(event) => { void pick(event.target.files?.[0]); event.target.value = ''; }} />
            {previous && !restore.file && (
              <button type="button" className="button ghost" onClick={undoRestore} title="Put back what was saved here before the last restore">Undo the last restore</button>
            )}
          </div>
          {restore.error && <p className="test fail" role="alert">{restore.error}</p>}
          {restore.file && (
            <div className="restore-confirm" role="alertdialog" aria-label="Restore backup">
              <p>
                This backup{restore.file.created ? ` from ${new Date(restore.file.created).toLocaleString()}` : ''} holds {describeBackup(restore.file).join(', ') || 'saved settings'}.
                Restoring replaces what is saved here now, then reloads the page.
              </p>
              <div className="setting-actions">
                <button type="button" className="button" onClick={confirmRestore}>Restore and reload</button>
                <button type="button" className="button ghost" onClick={() => setRestore({})}>Cancel</button>
              </div>
            </div>
          )}
        </section>
      </aside>
    </div>
  );
}
