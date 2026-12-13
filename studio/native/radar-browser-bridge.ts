import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import type { RadarFilters } from '../../shared/douyin-radar';
import manifest from '../radar-chrome/manifest.json';

const extensionId = createHash('sha256').update(Buffer.from(manifest.key, 'base64')).digest('hex').slice(0, 32)
  .replace(/./g, digit => String.fromCharCode(97 + Number.parseInt(digit, 16)));
const extensionOrigin = 'chrome-extension://' + extensionId;
const maxBody = 256000;
const landing = '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>创作家抖音雷达</title>'
  + '<h1>创作家抖音雷达</h1><p data-creator-radar-connect>正在等待创作家雷达扩展连接。如果此页没有跳转，请先在Chrome里加载扩展。</p></html>';

function send(response: ServerResponse, code: number, body = '', contentType = 'text/plain; charset=utf-8') {
  response.writeHead(code, { 'Content-Type': contentType, 'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'" });
  response.end(body);
}

async function readResult(request: IncomingMessage) {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > maxBody) throw new Error('结果超过大小限制。');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}

// One extension document waits for the next one-time link. No keyword or
// result can be read through the waiting address, which never enters history.
const waitingTabs = new Map<string, ReturnType<typeof tabLink>>();
function tabLink(profileId: string, close: () => void) {
  let pending: ServerResponse | undefined;
  let renewal: ReturnType<typeof setTimeout> | undefined;
  let queued = '';
  let closed = false;
  function stop() {
    if (closed) return;
    closed = true;
    clearTimeout(renewal);
    if (waitingTabs.get(profileId) === link) waitingTabs.delete(profileId);
    if (pending) send(pending, 410);
    close();
  }
  function deliver(url: string) {
    if (!pending) { queued = url; return; }
    send(pending, 200, url);
    pending = undefined;
    stop();
  }
  const link = {
    deliver, stop,
    wait(response: ServerResponse) {
      if (closed || pending) { send(response, 409); return; }
      clearTimeout(renewal);
      pending = response;
      response.once('close', () => {
        if (pending === response) { pending = undefined; stop(); }
      });
      if (queued) { deliver(queued); return; }
      // Renew before Chrome suspends an idle extension worker.
      renewal = setTimeout(() => {
        pending = undefined;
        send(response, 204);
        renewal = setTimeout(stop, 4000);
      }, 18000);
    },
    get connected() { return !closed && !!renewal; },
  };
  return link;
}

export function searchInBrowser(
  profileId: string, keyword: string, days: RadarFilters['days'], signal: AbortSignal,
  open: (url: string) => Promise<unknown>, onConnected: () => void,
) {
  signal.throwIfAborted();
  return new Promise<unknown>((resolve, reject) => {
    const endpoint = '/creator-radar/' + randomBytes(20).toString('hex');
    const next = '/creator-radar/' + randomBytes(20).toString('hex') + '/next';
    let claimed = false;
    let settled = false;
    let host = '';
    let timer: ReturnType<typeof setTimeout>;
    let fallback: ReturnType<typeof setTimeout> | undefined;
    const server = http.createServer((request, response) => {
      void handle(request, response).catch(() => {
        if (!response.writableEnded && !response.destroyed) send(response, 400);
      });
    });
    const link = tabLink(profileId, () => { if (settled) server.close(); });
    function finish(error: Error | undefined, data?: unknown) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(fallback);
      signal.removeEventListener('abort', cancel);
      if (link.connected) waitingTabs.set(profileId, link);
      else {
        server.close();
        if (error) server.closeAllConnections();
      }
      if (error) reject(error);
      else resolve(data);
    }
    const cancel = () => finish(new Error('已取消浏览器搜索。'));
    function expiration(ms: number) {
      clearTimeout(timer);
      timer = setTimeout(() => finish(new Error(claimed ? 'Chrome没有返回搜索结果，请检查抖音网页后重试。'
        : '当前Chrome账号的雷达扩展没有连上。请在所选账号里加载扩展，再重试。')), ms);
    }

    async function handle(request: IncomingMessage, response: ServerResponse) {
      const waiting = claimed && request.url === next;
      if (request.headers.host !== host || (settled && !waiting)) { send(response, 404); return; }
      if (request.method === 'GET' && request.url === endpoint) {
        send(response, 200, landing, 'text/html; charset=utf-8');
        return;
      }
      const job = request.url === endpoint + '/job';
      const result = request.url === endpoint + '/result';
      if ((!job && !result && !waiting) || request.headers.origin !== extensionOrigin) { send(response, 404); return; }
      response.setHeader('Access-Control-Allow-Origin', extensionOrigin);
      if (request.method === 'OPTIONS') {
        response.setHeader('Access-Control-Allow-Methods', 'POST');
        response.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Creator-Radar');
        response.setHeader('Access-Control-Allow-Private-Network', 'true');
        send(response, 204);
        return;
      }
      if (request.headers['x-creator-radar'] !== '1') { send(response, 403); return; }
      if (waiting && request.method === 'POST') {
        link.wait(response);
      } else if (job && request.method === 'POST' && !claimed) {
        claimed = true;
        clearTimeout(fallback);
        expiration(70000);
        onConnected();
        response.setHeader('X-Creator-Radar-Next', next);
        response.setHeader('Access-Control-Expose-Headers', 'X-Creator-Radar-Next');
        send(response, 200, JSON.stringify({ keyword, days }), 'application/json; charset=utf-8');
      } else if (result && claimed && request.method === 'POST' && request.headers['content-type'] === 'application/json') {
        const data = await readResult(request);
        if (settled) { send(response, 410); return; }
        send(response, 204);
        finish(undefined, data);
      } else {
        send(response, 404);
      }
    }

    signal.addEventListener('abort', cancel, { once: true });
    server.on('error', () => finish(new Error('无法启动雷达的本机连接。')));
    server.listen(0, '127.0.0.1', () => {
      if (settled) { server.close(); return; }
      const address = server.address();
      if (!address || typeof address === 'string') { finish(new Error('找不到雷达的本机连接。')); return; }
      host = '127.0.0.1:' + address.port;
      expiration(15000);
      const url = 'http://' + host + endpoint;
      const launch = () => {
        if (!claimed && !settled) void open(url).catch(() => finish(new Error('无法打开Chrome。')));
      };
      const previous = waitingTabs.get(profileId);
      waitingTabs.delete(profileId);
      if (previous) {
        previous.deliver(url);
        fallback = setTimeout(() => { previous.stop(); launch(); }, 1800);
      } else launch();
    });
  });
}
