/**
 * Host half of the RAPID DSH bundle.
 *
 * The DSH desktop page runs on the custom `dsh-app://` scheme and its direct
 * fetch to `http://127.0.0.1:8760` is blocked by Chromium.  This route proxies
 * `/rapid-api/*` (same-origin from the page) to the local rapid-agent service,
 * so both the desktop app and the Web GUI can reach the backend.
 */
export const inject = ['webServer'];

const DEFAULT_UPSTREAM = 'http://127.0.0.1:8760';

export function apply(ctx, config) {
  const configured = config && typeof config.baseUrl === 'string' ? config.baseUrl.trim() : '';
  const base = (configured || DEFAULT_UPSTREAM).replace(/\/+$/, '');

  ctx.effect(function () {
    return ctx.webServer.register({
      kind: 'prefix',
      path: '/rapid-api',
      auth: 'required',
      handler: async function (req, res) {
        try {
          const url = new URL(String(req.url || '/'), 'http://dsh.local');
          const sub = url.pathname.replace(/^\/rapid-api/, '') || '/';
          const target = base + sub + url.search;
          const headers = new Headers();
          const contentType = req.headers['content-type'];
          if (contentType) headers.set('content-type', String(contentType));
          const accept = req.headers['accept'];
          if (accept) headers.set('accept', String(accept));
          let body;
          if (req.method !== 'GET' && req.method !== 'HEAD') {
            const chunks = [];
            for await (const chunk of req) chunks.push(chunk);
            body = Buffer.concat(chunks);
          }
          const upstream = await fetch(target, {
            method: req.method,
            headers,
            body,
            redirect: 'manual',
          });
          const outType = upstream.headers.get('content-type') || 'application/json; charset=utf-8';
          res.writeHead(upstream.status, {
            'content-type': outType,
            'cache-control': 'no-store',
          });
          if (req.method === 'HEAD') {
            res.end();
            return;
          }
          res.end(Buffer.from(await upstream.arrayBuffer()));
        } catch (error) {
          const message = error && error.message ? error.message : String(error);
          const payload = JSON.stringify({
            ok: false,
            error: 'RAPID 服务未连接：' + message,
            detail: 'rapid-agent 未运行或 127.0.0.1:8760 不可达',
          });
          res.writeHead(502, {
            'content-type': 'application/json; charset=utf-8',
            'cache-control': 'no-store',
          });
          res.end(payload);
        }
      },
    });
  });
}
