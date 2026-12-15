// 界面插件 Host 侧同源代理测试：不依赖 DSH，也不依赖真实 rapid-agent。
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Readable } from 'node:stream';
import { apply } from '../index.js';

async function startUpstream(handler) {
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString('utf8');
    handler(req, res, body);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    url: 'http://127.0.0.1:' + address.port,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function registerProxy(baseUrl) {
  let registration = null;
  let effectRan = false;
  apply({
    effect(fn) {
      effectRan = true;
      return fn();
    },
    webServer: {
      register(spec) {
        registration = spec;
        return function () {};
      },
    },
  }, { baseUrl });
  assert.equal(effectRan, true);
  assert.ok(registration, '未注册 /rapid-api 代理');
  return registration;
}

async function invoke(registration, options = {}) {
  const method = options.method || 'GET';
  const body = options.body === undefined ? null : Buffer.from(options.body);
  const req = Readable.from(body ? [body] : []);
  req.method = method;
  req.url = options.url || '/rapid-api/api/health';
  req.headers = options.headers || {};
  const out = { status: null, headers: null, body: '' };
  const res = {
    writeHead(status, headers) {
      out.status = status;
      out.headers = headers;
    },
    end(chunk) {
      out.body = chunk ? Buffer.from(chunk).toString('utf8') : '';
    },
  };
  await registration.handler(req, res);
  return out;
}

test('代理注册为需认证的 /rapid-api 前缀路由', () => {
  const reg = registerProxy('http://127.0.0.1:1/');
  assert.equal(reg.kind, 'prefix');
  assert.equal(reg.path, '/rapid-api');
  assert.equal(reg.auth, 'required');
  assert.equal(typeof reg.handler, 'function');
});

test('GET 透传路径、查询字符串与响应，并禁止缓存', async () => {
  const received = [];
  const upstream = await startUpstream((req, res, body) => {
    received.push({ method: req.method, url: req.url, accept: req.headers.accept, body });
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, echo: req.url }));
  });
  try {
    const reg = registerProxy(upstream.url + '/');
    const out = await invoke(reg, {
      url: '/rapid-api/api/dsh/peek?session_id=abc&x=1',
      headers: { accept: 'application/json' },
    });
    assert.equal(out.status, 200);
    assert.deepEqual(JSON.parse(out.body), { ok: true, echo: '/api/dsh/peek?session_id=abc&x=1' });
    assert.equal(out.headers['cache-control'], 'no-store');
    assert.deepEqual(received, [{
      method: 'GET',
      url: '/api/dsh/peek?session_id=abc&x=1',
      accept: 'application/json',
      body: '',
    }]);
  } finally {
    await upstream.close();
  }
});

test('POST 透传 JSON 请求体、方法并保留上游状态码', async () => {
  const received = [];
  const upstream = await startUpstream((req, res, body) => {
    received.push({
      method: req.method,
      url: req.url,
      contentType: req.headers['content-type'],
      body,
    });
    res.writeHead(409, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: '冲突' }));
  });
  try {
    const reg = registerProxy(upstream.url);
    const payload = JSON.stringify({ session_id: 's1', mode: 'real' });
    const out = await invoke(reg, {
      method: 'POST',
      url: '/rapid-api/api/dsh/mode',
      headers: { 'content-type': 'application/json' },
      body: payload,
    });
    assert.equal(out.status, 409);
    assert.deepEqual(JSON.parse(out.body), { ok: false, error: '冲突' });
    assert.deepEqual(received, [{
      method: 'POST',
      url: '/api/dsh/mode',
      contentType: 'application/json',
      body: payload,
    }]);
  } finally {
    await upstream.close();
  }
});

test('HEAD 透传状态码但不返回响应体', async () => {
  const upstream = await startUpstream((req, res) => {
    res.writeHead(204, { 'content-type': 'text/plain' });
    res.end('should-not-be-forwarded');
  });
  try {
    const reg = registerProxy(upstream.url);
    const out = await invoke(reg, { method: 'HEAD', url: '/rapid-api' });
    assert.equal(out.status, 204);
    assert.equal(out.body, '');
  } finally {
    await upstream.close();
  }
});

test('上游不可达时返回 502 JSON 错误', async () => {
  const upstream = await startUpstream(() => {});
  const deadUrl = upstream.url;
  await upstream.close();
  const reg = registerProxy(deadUrl);
  const out = await invoke(reg, { url: '/rapid-api/api/health' });
  assert.equal(out.status, 502);
  assert.match(out.headers['content-type'], /application\/json/);
  const json = JSON.parse(out.body);
  assert.equal(json.ok, false);
  assert.match(json.error, /RAPID 服务未连接/);
  assert.match(json.detail, /127\.0\.0\.1:8760/);
});
