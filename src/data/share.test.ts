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
});
