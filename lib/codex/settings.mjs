import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { promisify } from 'node:util';
import { sendJson } from '../http-json.mjs';
import { BASE } from '../plugin-consts.mjs';
import { handleRequest } from '../server/routes.mjs';
import { startSchedule, withDataWrite } from './runtime.mjs';

const runFile = promisify(execFile);
const assets = new Map([
  ['/', ['web/index.html', 'text/html']],
  ['/assets/base.css', ['web/base.css', 'text/css']],
  ['/assets/host.js', ['web/host.js', 'text/javascript']],
  ['/assets/client.js', ['../client.js', 'text/javascript']],
  ['/assets/react.js', ['web/vendor/react.js', 'text/javascript']],
  ['/assets/react-dom.js', ['web/vendor/react-dom.js', 'text/javascript']],
]);
let settings;

async function createSettings() {
  const session = randomBytes(32).toString('hex');
  let host;
  const server = http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== `http://${host}`) ||
        ![undefined, 'same-origin', 'none'].includes(req.headers['sec-fetch-site'])) {
      return sendJson(res, 403, { ok: false, error: '请从 Codex 打开本机账号管理页面' });
    }
    try {
      const pathname = new URL(req.url, `http://${host}`).pathname;
      if (req.method === 'GET' && pathname === '/assets/session.js') {
        res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
        return res.end(`window.__shopAccountsSession = ${JSON.stringify(session)};`);
      }
      const asset = req.method === 'GET' && assets.get(pathname);
      if (asset) {
        const [file, contentType] = asset;
        res.setHeader('Content-Type', `${contentType}; charset=utf-8`);
        return res.end(await readFile(new URL(file, import.meta.url)));
      }
      if (!pathname.startsWith(BASE + '/') || /^\/shop-accounts\/update\/*$/.test(pathname)) {
        return sendJson(res, 404, { ok: false, error: '找不到这个页面或操作' });
      }
      if (req.headers['x-shop-accounts-session'] !== session) {
        return sendJson(res, 403, { ok: false, error: '页面已失效，请从 Codex 重新打开' });
      }
      if (req.method === 'GET' || req.method === 'HEAD') return await handleRequest(req, res);
      const busy = Symbol('busy');
      const result = await withDataWrite(() => handleRequest(req, res), busy);
      if (result === busy) sendJson(res, 409, { ok: false, error: '有店铺操作正在进行，请稍后重试' });
    } catch {
      if (!res.headersSent) return sendJson(res, 500, { ok: false, error: '暂时无法完成操作，请重试' });
      res.end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  host = `127.0.0.1:${server.address().port}`;
  return { server, url: `http://${host}/` };
}

export function settingsServer() {
  settings ??= createSettings().catch((error) => {
    settings = null;
    throw error;
  });
  return settings;
}

export function closeSettings() {
  settings?.then(({ server }) => server.close()).catch(() => {});
}

export async function openSettings() {
  const { url } = await settingsServer();
  startSchedule();
  try {
    if (process.platform === 'darwin') await runFile('/usr/bin/open', [url]);
    else if (process.platform === 'win32') await runFile('rundll32.exe', ['url.dll,FileProtocolHandler', url]);
    else await runFile('xdg-open', [url]);
    return { ok: true, url, message: '已请求默认浏览器打开店铺账号管理' };
  } catch {
    return { ok: false, url, error: '无法自动打开浏览器，请打开给出的本机地址' };
  }
}
