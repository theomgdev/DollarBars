/**
 * DollarBars CORS proxy — a Cloudflare Worker.
 *
 * Yahoo's chart and search endpoints and most news feeds send no CORS headers, so a
 * web page can't read them directly, and some exchanges refuse browsers in some regions. This
 * worker forwards GET requests to the public market-data endpoints DollarBars
 * uses (nothing else) and adds the CORS headers. Deploy it on a free Cloudflare
 * account:
 *
 *   1. dash.cloudflare.com → Workers & Pages → Create → Worker → "Hello World".
 *   2. Replace the code with this file and press Deploy.
 *   3. In DollarBars → Settings → "CORS proxy", paste:
 *        https://<your-worker>.<you>.workers.dev/?url={url}
 *
 * Optional: set ALLOWED_ORIGIN (Settings → Variables) to your DollarBars address,
 * e.g. https://dollarbars.cahitkarahan.com, so other sites can't use your worker.
 */
// Public, read-only market data only. Each host is limited to the paths DollarBars calls.
const ALLOWED = {
  'query1.finance.yahoo.com': [/^\/v8\/finance\/chart\//, /^\/v1\/finance\/search$/],
  'query2.finance.yahoo.com': [/^\/v8\/finance\/chart\//, /^\/v1\/finance\/search$/],
  'api.binance.com': [/^\/api\/v3\/(klines|ticker\/24hr|exchangeInfo)$/],
  'data-api.binance.vision': [/^\/api\/v3\/(klines|ticker\/24hr|exchangeInfo)$/],
  'api.bybit.com': [/^\/v5\/market\/(kline|tickers)$/],
  'www.okx.com': [/^\/api\/v5\/market\/(candles|history-candles|tickers)$/],
  'api.exchange.coinbase.com': [/^\/products(\/[A-Za-z0-9-]+\/candles)?$/],
  // News feeds read by the News & flow panel.
  'www.coindesk.com': [/^\/arc\/outboundfeeds\/rss\/?$/],
  'cointelegraph.com': [/^\/rss\/?$/],
  'decrypt.co': [/^\/feed\/?$/],
  'feeds.finance.yahoo.com': [/^\/rss\/2\.0\/headline$/],
  'api.gdeltproject.org': [/^\/api\/v2\/doc\/doc$/],
};

// Extra RSS hosts you add in the News panel: set FEED_HOSTS (Settings → Variables) to a
// comma-separated list, e.g. "www.ft.com,feeds.bbci.co.uk". Any path on those hosts is allowed.
function feedHosts(env) {
  return String(env.FEED_HOSTS || '').split(',').map((host) => host.trim().toLowerCase()).filter(Boolean);
}

function cors(origin, env) {
  const allowed = env.ALLOWED_ORIGIN || '*';
  return {
    'Access-Control-Allow-Origin': allowed === '*' ? '*' : (origin === allowed ? origin : allowed),
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Accept',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

export default {
  async fetch(request, env = {}) {
    const origin = request.headers.get('Origin') || '';
    const headers = cors(origin, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (request.method !== 'GET') return new Response('Only GET is allowed', { status: 405, headers });
    if (env.ALLOWED_ORIGIN && origin && origin !== env.ALLOWED_ORIGIN) return new Response('Origin not allowed', { status: 403, headers });

    const raw = new URL(request.url).searchParams.get('url');
    let target;
    try {
      target = new URL(raw || '');
    } catch {
      return new Response('Pass the address to fetch as ?url=', { status: 400, headers });
    }
    const paths = ALLOWED[target.host];
    const extra = feedHosts(env).includes(target.host.toLowerCase());
    if (target.protocol !== 'https:' || (!extra && (!paths || !paths.some((path) => path.test(target.pathname))))) {
      return new Response('Only public market-data endpoints used by DollarBars are proxied', { status: 403, headers });
    }

    const upstream = await fetch(target.toString(), {
      // A redirect could lead off the allowed list, so it is passed back instead of followed.
      redirect: 'manual',
      headers: { 'User-Agent': 'Mozilla/5.0 (DollarBars proxy)', Accept: 'application/json, application/rss+xml, application/atom+xml, text/xml;q=0.9, */*;q=0.5' },
      // Headlines change slowly; prices don't.
      cf: { cacheTtl: extra || /rss|feed|gdelt/.test(target.host + target.pathname) ? 120 : 15, cacheEverything: true },
    });
    if (upstream.status >= 300 && upstream.status < 400) {
      return new Response('The source redirected elsewhere; only the listed endpoints are proxied', { status: 502, headers });
    }
    const response = new Response(upstream.body, upstream);
    for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
    response.headers.delete('set-cookie');
    return response;
  },
};
