import { createHash } from 'node:crypto';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * A content security policy for the built site. Market data, news and the user's own proxy can live
 * on any host, so connections stay open; code can only come from this site. That keeps a shared
 * script from loading code from elsewhere (dynamic import) inside the script worker, which inherits
 * this policy because it starts from a blob made by the page.
 */
function securityPolicy(): Plugin {
  return {
    name: 'dollarbars-csp',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const hashes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
          .map((match) => `'sha256-${createHash('sha256').update(match[1]).digest('base64')}'`);
        const policy = [
          "default-src 'self'",
          `script-src 'self' 'unsafe-eval' blob: ${hashes.join(' ')}`,
          "worker-src 'self' blob:",
          "connect-src 'self' https: wss: http: ws:",
          "img-src 'self' data: blob:",
          "style-src 'self' 'unsafe-inline'",
          "font-src 'self' data:",
          "manifest-src 'self'",
          "object-src 'none'",
          "base-uri 'self'",
          "form-action 'none'",
        ].join('; ');
        return html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`);
      },
    },
  };
}

export default defineConfig({
  plugins: [react(), securityPolicy()],
  base: process.env.GITHUB_ACTIONS ? '/DollarBars/' : '/',
});
