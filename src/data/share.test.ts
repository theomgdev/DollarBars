import { describe, expect, it } from 'vitest';
import { decodeScript, encodeScript, sharedScriptPayload } from './share';

describe('script links', () => {
  it('round-trips a script through the link', async () => {
    const source = "indicator({ name: 'Tempo ünicode ✓', onBar({ bar }) { return bar.close; } });\n".repeat(20);
    const payload = await encodeScript(source);
    expect(payload).toMatch(/^[zp][A-Za-z0-9_-]+$/);
    expect(await decodeScript(payload)).toBe(source);
    expect(sharedScriptPayload(`#script=${payload}`)).toBe(payload);
  });

  it('rejects damaged links', async () => {
    await expect(decodeScript('xAAAA')).rejects.toThrow('damaged');
    expect(sharedScriptPayload('#other=1')).toBeUndefined();
  });

  it('stops unpacking a link that inflates past the limit', async () => {
    // 2 MB of one letter compresses to a few kB: a small link, a huge script.
    const payload = await encodeScript('a'.repeat(2_000_000));
    expect(payload.length).toBeLessThan(20_000);
    await expect(decodeScript(payload)).rejects.toThrow('too long');
  });
});
