/**
 * Everything DollarBars keeps lives in this browser. A backup is one JSON file with every
 * saved store, so moving to another browser or recovering from a cleared cache is one click.
 */

const PREFIX = 'dollarbars:';
/** The data from before the last restore. Outside the prefix, so it never ends up in a backup. */
export const BEFORE_RESTORE = 'dollarbars-before-restore';

/** The copy kept by the last restore, if any. */
export function previousData(storage: Pick<Storage, 'getItem'> = localStorage): BackupFile | undefined {
  try {
    const raw = storage.getItem(BEFORE_RESTORE);
    return raw ? readBackup(raw) : undefined;
  } catch {
    return undefined;
  }
}
/** Keys that only make sense on this device (the history cache index, UI scratch state). */
const LOCAL_ONLY = new Set(['dollarbars:history-index:v1', 'dollarbars:drawrail']);
/** Secrets stay out of the file; it is easy to pass a backup around. */
const SECRET_FIELDS: Record<string, string[]> = { 'dollarbars:settings:v1': ['twelveDataKey'] };

export interface BackupFile {
  app: 'DollarBars';
  version: 1;
  created: string;
  data: Record<string, unknown>;
}

type KeyValueStore = Pick<Storage, 'getItem' | 'setItem' | 'key' | 'length'>;

function keysOf(storage: KeyValueStore): string[] {
  const keys: string[] = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key && key.startsWith(PREFIX) && !LOCAL_ONLY.has(key)) keys.push(key);
  }
  return keys.sort();
}

export function makeBackup(storage: KeyValueStore = localStorage, now = new Date()): BackupFile {
  const data: Record<string, unknown> = {};
  for (const key of keysOf(storage)) {
    const raw = storage.getItem(key);
    if (raw === null) continue;
    try {
      const value = JSON.parse(raw) as unknown;
      const secrets = SECRET_FIELDS[key];
      if (secrets && value && typeof value === 'object' && !Array.isArray(value)) {
        const copy = { ...(value as Record<string, unknown>) };
        for (const field of secrets) delete copy[field];
        data[key] = copy;
      } else data[key] = value;
    } catch {
      // A value that isn't JSON wasn't written by a DollarBars store; leave it out.
    }
  }
  return { app: 'DollarBars', version: 1, created: now.toISOString(), data };
}

/** What a backup holds, in words, for the confirm step. */
export function describeBackup(file: BackupFile): string[] {
  const lines: string[] = [];
  const count = (key: string, field: string) => {
    const value = (file.data[key] as Record<string, unknown> | undefined)?.[field];
    return Array.isArray(value) ? value.length : 0;
  };
  const scripts = count('dollarbars:scripts:v1', 'mine');
  const drawings = count('dollarbars:drawings:v1', 'items');
  const alerts = count('dollarbars:alerts:v1', 'alerts');
  const lists = count('dollarbars:watchlists:v1', 'lists');
  if (scripts) lines.push(`${scripts} script${scripts === 1 ? '' : 's'}`);
  if (drawings) lines.push(`${drawings} drawing${drawings === 1 ? '' : 's'}`);
  if (alerts) lines.push(`${alerts} alert${alerts === 1 ? '' : 's'}`);
  if (lists) lines.push(`${lists} watchlist${lists === 1 ? '' : 's'}`);
  if (file.data['dollarbars:paper:v1']) lines.push('paper trading account and journal');
  if (file.data['dollarbars:workspace:v1']) lines.push('chart layout');
  if (file.data['dollarbars:settings:v1']) lines.push('settings');
  return lines;
}

export class BackupError extends Error {}

export function readBackup(text: string): BackupFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new BackupError('That file is not a DollarBars backup (it is not JSON).');
  }
  const file = parsed as Partial<BackupFile> | null;
  if (!file || typeof file !== 'object' || file.app !== 'DollarBars' || !file.data || typeof file.data !== 'object') {
    throw new BackupError('That file is not a DollarBars backup.');
  }
  if (file.version !== 1) throw new BackupError('This backup comes from a newer DollarBars. Update the page and try again.');
  const data: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(file.data)) {
    // Every saved store is an object or a list; anything else would break the store that reads it.
    if (key.startsWith(PREFIX) && !LOCAL_ONLY.has(key) && value !== null && typeof value === 'object') data[key] = value;
  }
  if (!Object.keys(data).length) throw new BackupError('That backup is empty.');
  return { app: 'DollarBars', version: 1, created: String(file.created ?? ''), data };
}

/**
 * Writes a backup over what is saved now. Settings keep this device's secrets the backup left
 * out. The caller reloads the page so every store starts from the restored values.
 */
export function applyBackup(file: BackupFile, storage: KeyValueStore = localStorage): void {
  // What was here before is kept aside, so a wrong file can be undone.
  try {
    storage.setItem(BEFORE_RESTORE, JSON.stringify(makeBackup(storage)));
  } catch {
    // Not enough room for the copy: restore anyway, as asked.
  }
  for (const [key, value] of Object.entries(file.data)) {
    const current = storage.getItem(key);
    if (current !== null) {
      try {
        // A list where an object is saved (or the reverse) comes from a different version of a store: skip it.
        if (Array.isArray(JSON.parse(current)) !== Array.isArray(value)) continue;
      } catch {
        // a broken saved value is simply replaced
      }
    }
    let next = value;
    const secrets = SECRET_FIELDS[key];
    if (secrets && value && typeof value === 'object') {
      try {
        const current = JSON.parse(storage.getItem(key) ?? '{}') as Record<string, unknown>;
        const merged = { ...(value as Record<string, unknown>) };
        for (const field of secrets) if (current[field] !== undefined) merged[field] = current[field];
        next = merged;
      } catch {
        // keep the backup's value
      }
    }
    storage.setItem(key, JSON.stringify(next));
  }
}

export function backupFileName(now = new Date()): string {
  return `dollarbars-backup-${now.toISOString().slice(0, 10)}.json`;
}
