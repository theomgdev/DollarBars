export type MarketErrorKind =
  | 'unreachable' // network down, blocked by CORS, ad-blocker, DNS …
  | 'region' // 451 / 403 geo-block
  | 'rate' // 429 / 418
  | 'symbol' // provider does not know the symbol
  | 'config' // needs a proxy or an API key
  | 'server' // 5xx or malformed payload
  | 'novolume' // instrument reports no traded volume
  | 'empty'; // no candles in the window

export class MarketError extends Error {
  constructor(readonly kind: MarketErrorKind, message: string, readonly detail?: string) {
    super(message);
    this.name = 'MarketError';
  }
}

export function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

export function abortError(): DOMException {
  return new DOMException('Cancelled.', 'AbortError');
}

export interface FetchOptions {
  signal?: AbortSignal;
  /** Route the request through the user's CORS proxy. */
  proxied?: boolean;
  proxyTemplate?: string;
  /** Attempts on 429/5xx before giving up. */
  retries?: number;
  label: string;
}

export function applyProxy(url: string, template: string): string {
  const trimmed = template.trim();
  if (trimmed.includes('{url}')) return trimmed.replace('{url}', encodeURIComponent(url));
  return `${trimmed}${encodeURIComponent(url)}`;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(abortError());
    }, { once: true });
  });
}

/**
 * fetch + JSON with the failure modes a market-data UI must explain to a person:
 * a CORS/network block, a regional block, rate limits, unknown symbols.
 */
export async function fetchJson<T = unknown>(url: string, options: FetchOptions): Promise<T> {
  const { signal, label } = options;
  const target = options.proxied && options.proxyTemplate ? applyProxy(url, options.proxyTemplate) : url;
  const attempts = (options.retries ?? 2) + 1;
  let lastError: MarketError | undefined;

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (signal?.aborted) throw abortError();
    let response: Response;
    try {
      response = await fetch(target, { signal, headers: { Accept: 'application/json' } });
    } catch (error) {
      if (isAbort(error) || signal?.aborted) throw abortError();
      throw new MarketError('unreachable', `Couldn't reach ${label}.`, error instanceof Error ? error.message : String(error));
    }

    if (response.ok) {
      try {
        return await response.json() as T;
      } catch {
        throw new MarketError('server', `${label} sent a response DollarBars couldn't read.`);
      }
    }

    const body = await response.text().catch(() => '');
    const status = response.status;
    if (status === 451 || (status === 403 && !options.proxied)) {
      throw new MarketError('region', `${label} refuses requests from your region.`, `HTTP ${status} ${body.slice(0, 160)}`);
    }
    if (status === 400 || status === 404) {
      throw new MarketError('symbol', `${label} rejected the request.`, `HTTP ${status} ${body.slice(0, 160)}`);
    }
    if (status === 401) {
      throw new MarketError('config', `${label} rejected the API key.`, `HTTP ${status} ${body.slice(0, 160)}`);
    }
    lastError = status === 429 || status === 418
      ? new MarketError('rate', `${label} is limiting how fast DollarBars can ask for data.`, `HTTP ${status}`)
      : new MarketError('server', `${label} had a server problem (HTTP ${status}).`, body.slice(0, 160));
    if (attempt < attempts - 1) {
      const retryAfter = Number(response.headers.get('retry-after'));
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 30) * 1000 : 800 * (2 ** attempt), signal);
    }
  }
  throw lastError ?? new MarketError('server', `${label} failed.`);
}

/** Hosts that refused a direct read in this visit: later reads go straight to the proxy. */
const noDirect = new Set<string>();

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** Plain-text fetch (RSS, Atom, HTML) with the same honest errors; tries direct first, then the proxy. */
export async function fetchText(url: string, options: FetchOptions): Promise<string> {
  const { signal, label } = options;
  const host = hostOf(url);
  const proxy = options.proxyTemplate?.trim();
  const needsProxyError = () => new MarketError('config', `${label} doesn't let web pages read it directly. A CORS proxy in Settings fixes that.`);
  const routes: Array<'direct' | 'proxy'> = [];
  if (!options.proxied && !noDirect.has(host)) routes.push('direct');
  if (proxy) routes.push('proxy');
  if (!routes.length) throw needsProxyError();
  let lastError: MarketError | undefined;
  for (const route of routes) {
    if (signal?.aborted) throw abortError();
    const target = route === 'proxy' && proxy ? applyProxy(url, proxy) : url;
    let response: Response;
    try {
      response = await fetch(target, { signal });
    } catch (error) {
      if (isAbort(error) || signal?.aborted) throw abortError();
      if (route === 'direct') {
        noDirect.add(host);
        lastError = proxy ? undefined : needsProxyError();
      } else {
        lastError = new MarketError('unreachable', `Couldn't reach ${label} through your proxy.`, error instanceof Error ? error.message : String(error));
      }
      continue;
    }
    if (response.ok) return response.text();
    if (route === 'proxy' && response.status === 403) {
      lastError = new MarketError('config', `Your proxy refused ${label}. If it is the DollarBars worker, redeploy it from proxy/cloudflare-worker.js, or add ${host} to its FEED_HOSTS.`);
    } else {
      lastError = new MarketError(response.status === 429 ? 'rate' : 'server', `${label} answered HTTP ${response.status}.`);
    }
  }
  throw lastError ?? new MarketError('server', `${label} failed.`);
}
