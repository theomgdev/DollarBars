import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyProxy, fetchJson, MarketError } from './http';

function respond(status: number, body: unknown = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

afterEach(() => vi.unstubAllGlobals());

describe('applyProxy', () => {
  it('fills the {url} placeholder or appends the encoded target', () => {
    expect(applyProxy('https://a.b/c?d=1', 'https://p.dev/?url={url}')).toBe('https://p.dev/?url=https%3A%2F%2Fa.b%2Fc%3Fd%3D1');
    expect(applyProxy('https://a.b/', 'https://p.dev/raw?')).toBe('https://p.dev/raw?https%3A%2F%2Fa.b%2F');
  });
});

describe('fetchJson', () => {
  const kinds: Array<[number, string]> = [[451, 'region'], [403, 'region'], [400, 'symbol'], [404, 'symbol'], [401, 'config']];
  for (const [status, kind] of kinds) {
    it(`maps HTTP ${status} to ${kind}`, async () => {
      vi.stubGlobal('fetch', vi.fn(async () => respond(status, { msg: 'no' })));
      await expect(fetchJson('https://x.test/', { label: 'X', retries: 0 })).rejects.toMatchObject({ kind });
    });
  }

  it('reports network and CORS failures as unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    const error: unknown = await fetchJson('https://x.test/', { label: 'X' }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(MarketError);
    expect((error as MarketError).kind).toBe('unreachable');
  });

  it('retries server errors, then succeeds', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValueOnce(respond(503)).mockResolvedValueOnce(respond(200, { ok: 1 }));
    vi.stubGlobal('fetch', fetchMock);
    const pending = fetchJson<{ ok: number }>('https://x.test/', { label: 'X', retries: 2 });
    await vi.runAllTimersAsync();
    await expect(pending).resolves.toEqual({ ok: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });
});
