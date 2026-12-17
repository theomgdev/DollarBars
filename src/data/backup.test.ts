import { describe, expect, it } from 'vitest';
import { applyBackup, BackupError, describeBackup, makeBackup, previousData, readBackup } from './backup';

function memory(entries: Record<string, string>) {
  const map = new Map(Object.entries(entries));
  return {
    get length() { return map.size; },
    key: (index: number) => [...map.keys()][index] ?? null,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value); },
    map,
  };
}

describe('backup', () => {
  it('keeps DollarBars stores, drops device-only keys and secrets', () => {
    const storage = memory({
      'dollarbars:scripts:v1': JSON.stringify({ mine: [{ id: 'a', source: 'x' }] }),
      'dollarbars:settings:v1': JSON.stringify({ theme: 'paper', twelveDataKey: 'secret' }),
      'dollarbars:history-index:v1': '{}',
      'other-app': '1',
    });
    const file = makeBackup(storage);
    expect(Object.keys(file.data).sort()).toEqual(['dollarbars:scripts:v1', 'dollarbars:settings:v1']);
    expect(file.data['dollarbars:settings:v1']).toEqual({ theme: 'paper' });
    expect(describeBackup(file)).toEqual(['1 script', 'settings']);
  });

  it('round-trips and keeps this device\'s key on restore', () => {
    const source = memory({ 'dollarbars:alerts:v1': JSON.stringify({ alerts: [{ id: 1 }, { id: 2 }] }), 'dollarbars:settings:v1': JSON.stringify({ theme: 'ink' }) });
    const text = JSON.stringify(makeBackup(source));
    const target = memory({ 'dollarbars:settings:v1': JSON.stringify({ theme: 'paper', twelveDataKey: 'mine' }) });
    const file = readBackup(text);
    expect(describeBackup(file)).toContain('2 alerts');
    applyBackup(file, target);
    expect(JSON.parse(target.map.get('dollarbars:settings:v1')!)).toEqual({ theme: 'ink', twelveDataKey: 'mine' });
    expect(target.map.has('dollarbars:alerts:v1')).toBe(true);
  });

  it('refuses files that are not backups', () => {
    expect(() => readBackup('nope')).toThrow(BackupError);
    expect(() => readBackup(JSON.stringify({ app: 'Other', data: {} }))).toThrow(BackupError);
    expect(() => readBackup(JSON.stringify({ app: 'DollarBars', version: 1, data: { 'evil:key': 1 } }))).toThrow('empty');
  });

  it('skips values of the wrong shape and keeps the old data for an undo', () => {
    const target = memory({ 'dollarbars:paper:v1': JSON.stringify({ cash: 5 }), 'dollarbars:recent:v1': JSON.stringify(['a']) });
    const file = readBackup(JSON.stringify({ app: 'DollarBars', version: 1, data: { 'dollarbars:paper:v1': [1, 2], 'dollarbars:recent:v1': ['b'], 'dollarbars:theme': 'ink' } }));
    expect(Object.keys(file.data).sort()).toEqual(['dollarbars:paper:v1', 'dollarbars:recent:v1']);
    applyBackup(file, target);
    expect(JSON.parse(target.map.get('dollarbars:paper:v1')!)).toEqual({ cash: 5 });
    expect(JSON.parse(target.map.get('dollarbars:recent:v1')!)).toEqual(['b']);
    expect(previousData(target)?.data['dollarbars:recent:v1']).toEqual(['a']);
  });
});
