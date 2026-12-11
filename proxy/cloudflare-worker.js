/**
 * DollarBars CORS proxy for Yahoo Finance — a Cloudflare Worker.
 *
 * Yahoo's chart and search endpoints send no CORS headers, so a web page can't
 * read them directly. This worker forwards GET requests to Yahoo only (nothing
 * else), and adds the CORS headers. Deploy it on a free Cloudflare account:
 *
 *   1. dash.cloudflare.com → Workers & Pages → Create → Worker → "Hello World".
 *   2. Replace the code with this file and press Deploy.
 *   3. In DollarBars → Settings → "CORS proxy", paste:
 *        https://<your-worker>.<you>.workers.dev/?url={url}
 *
 * Optional: set ALLOWED_ORIGIN (Settings → Variables) to your DollarBars address,
 * e.g. https://theomgdev.github.io, so other sites can't use your worker.
 */
const ALLOWED_HOSTS = new Set(['query1.finance.yahoo.com', 'query2.finance.yahoo.com']);
const ALLOWED_PATHS = [/^\/v8\/finance\/chart\//, /^\/v1\/finance\/search$/];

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
      return new Response('Pass the Yahoo address as ?url=', { status: 400, headers });
    }
    if (target.protocol !== 'https:' || !ALLOWED_HOSTS.has(target.host) || !ALLOWED_PATHS.some((path) => path.test(target.pathname))) {
      return new Response('Only Yahoo Finance chart and search are proxied', { status: 403, headers });
    }

    const upstream = await fetch(target.toString(), {
      headers: { 'User-Agent': 'Mozilla/5.0 (DollarBars proxy)', Accept: 'application/json' },
      cf: { cacheTtl: 15, cacheEverything: true },
    });
    const response = new Response(upstream.body, upstream);
    for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
    response.headers.delete('set-cookie');
    return response;
  },
};
