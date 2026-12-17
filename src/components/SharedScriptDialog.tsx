import { useEffect, useState } from 'react';
import { clearSharedScript, decodeScript, sharedScriptPayload } from '../data/share';
import { scriptName } from '../script/examples';
import { createScript } from '../state/scripts';
import { workspace } from '../state/workspace';

/**
 * Opens a script that arrived inside a link. Nothing runs until the person adds it, and even
 * then it only lands in their editor, where they can read it first.
 */
export function SharedScriptDialog() {
  const [state, setState] = useState<{ source?: string; error?: string }>({});

  useEffect(() => {
    const payload = sharedScriptPayload();
    if (!payload) return;
    let live = true;
    decodeScript(payload)
      .then((source) => live && setState({ source }))
      .catch((error: unknown) => live && setState({ error: error instanceof Error ? error.message : 'That script link is damaged.' }));
    return () => { live = false; };
  }, []);

  const close = () => {
    clearSharedScript();
    setState({});
  };

  useEffect(() => {
    if (!state.source && !state.error) return;
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [state.source, state.error]);

  if (!state.source && !state.error) return null;
  const kind = state.source && /\bstrategy\s*\(/.test(state.source) ? 'strategy' : 'indicator';
  const add = () => {
    if (!state.source) return;
    createScript(kind, state.source);
    workspace.patch({ drawerOpen: true, drawerTab: 'editor' });
    close();
  };

  return (
    <div className="overlay" onMouseDown={(event) => event.target === event.currentTarget && close()}>
      <article className="help shared-script" role="dialog" aria-modal="true" aria-labelledby="shared-title">
        <header className="drawer-head">
          <h2 id="shared-title">{state.source ? `Shared ${kind}: ${scriptName(state.source)}` : 'Shared script'}</h2>
          <button type="button" className="icon-text" onClick={close}>Close <kbd>Esc</kbd></button>
        </header>
        {state.error && <p className="test fail" role="alert">{state.error}</p>}
        {state.source && (
          <>
            <p>
              Someone sent you this script inside a link. Read it before you use it. Adding it puts it in your script
              editor, where it is checked in a locked-down sandbox with no network access; it runs on your charts only
              when you add it to one or test it.
            </p>
            <pre className="shared-code">{state.source}</pre>
            <div className="setting-actions">
              <button type="button" className="button" onClick={add}>Add to my scripts</button>
              <button type="button" className="button ghost" onClick={close}>Not now</button>
            </div>
          </>
        )}
      </article>
    </div>
  );
}
