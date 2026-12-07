import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const home = await mkdtemp(path.join(os.tmpdir(), 'codex-shop-accounts-test-'));
process.env.CODEX_SHOP_ACCOUNTS_RUNTIME = '1';
process.env.CODEX_SHOP_ACCOUNTS_HOME = home;
process.env.DSH_SHOP_ACCOUNTS_DIR = path.join(home, 'unused-dsh');
// 模拟没有系统密钥服务的机器，验收不写入系统钥匙串。
process.env.DSH_SA_PLATFORM = 'unsupported';
const { settingsServer, closeSettings } = await import('../lib/codex/settings.mjs');
const { withDataWrite } = await import('../lib/codex/runtime.mjs');
const { toolResult } = await import('../lib/codex/tools.mjs');
const { once } = await import('node:events');
const child = spawn(process.execPath, [fileURLToPath(new URL('../lib/codex/main.mjs', import.meta.url))], {
  cwd: home, env: process.env, stdio: ['pipe', 'pipe', 'inherit'],
});
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
let nextId = 0;
let passed = 0;

async function ask(method, params) {
  const id = ++nextId;
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  const response = JSON.parse((await lines.next()).value);
  assert.equal(response.id, id);
  assert.equal(response.error, undefined);
  return response.result;
}

async function call(name, args) {
  const result = await ask('tools/call', { name, arguments: args });
  return { ...result, value: JSON.parse(result.content[0].text) };
}

try {
  const init = await ask('initialize', { protocolVersion: '2025-11-25' });
  assert.equal(init.protocolVersion, '2025-11-25');
  assert.equal(init.serverInfo.name, 'shop-accounts');
  child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  const { tools } = await ask('tools/list');
  assert.deepEqual(tools.map(({ name }) => name), ['shop_accounts', 'shop_accounts_settings', 'shop_accounts_autologin']);
  assert.ok(!tools[0].inputSchema.properties.action.enum.includes('reset'));
  passed++;

  const { url } = await settingsServer();
  const page = await fetch(url);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.match(await page.text(), /店铺账号管理/);
  const session = JSON.parse((await (await fetch(new URL('assets/session.js', url))).text()).split(' = ')[1].slice(0, -1));
  const headers = { 'Content-Type': 'application/json', 'X-DSH-Shop-Accounts': '1', 'X-Shop-Accounts-Session': session };
  const api = (endpoint, options = {}) => fetch(new URL(`shop-accounts/${endpoint}`, url), { headers, ...options });
  const makeStore = () => api('accounts', { method: 'POST', body: JSON.stringify({ platform: 'taobao', name: '测试店铺', loginName: 'fixture-shop', loginMode: 'qrcode' }) });
  for (const file of ['base.css', 'react.js', 'react-dom.js', 'host.js', 'client.js']) {
    assert.equal((await fetch(new URL(`assets/${file}`, url))).status, 200);
  }
  passed++;

  assert.equal((await api('state', { headers: { 'X-DSH-Shop-Accounts': '1' } })).status, 403);
  assert.equal((await api('state', { headers: { ...headers, Origin: 'https://example.invalid' } })).status, 403);
  const badHost = await new Promise((resolve, reject) => {
    http.get(new URL('shop-accounts/state', url), { headers: { ...headers, Host: 'example.invalid' } }, (response) => {
      response.resume();
      resolve(response.statusCode);
    }).on('error', reject);
  });
  assert.equal(badHost, 403);
  assert.equal((await api('update')).status, 404);
  passed++;

  assert.equal((await call('shop_accounts', { action: 'list' })).value.count, 0);
  const created = await makeStore();
  assert.equal(created.status, 200);
  const { account } = await created.json();
  const result = await call('shop_accounts', { action: 'list', platform: 'taobao' });
  assert.deepEqual(result.value.accounts.map(({ id, name }) => [id, name]), [[account.id, '测试店铺']]);
  assert.equal(Object.hasOwn(result.value.accounts[0], 'cdpUrl'), false);
  assert.equal(Object.hasOwn(result.value.accounts[0], 'profileDir'), false);
  passed++;

  for (const args of [{ action: 'reset' }, { action: 'list', password: 'sample' }, { action: 'list', platform: 42 }]) {
    assert.equal((await call('shop_accounts', args)).isError, true);
  }
  assert.equal((await call('shop_accounts_autologin', { account: '测试店铺' })).isError, true);
  const sanitized = JSON.parse(toolResult('shop_accounts', { outputs: { authorization: 'private', cookies: ['private'], sales: 99 } }).content[0].text);
  assert.deepEqual(sanitized, { outputs: { sales: 99 } });
  passed++;

  assert.ok((await call('shop_accounts', { action: 'catalog', platform: 'taobao' })).value.totalMetrics > 0);
  assert.ok((await call('shop_accounts', { action: 'rpa-dsls', platform: 'taobao' })).value.count > 0);
  const missing = await call('shop_accounts', { action: 'collect-run', account: account.id, dsl: 'not-registered' });
  assert.equal(missing.value.code, 'DSL_NOT_FOUND');
  const sales = await call('shop_accounts', {
    account: account.id, action: 'collect-query', domain: '经营总览', start: '2026-01-01', end: '2026-01-02',
  });
  assert.equal(sales.isError, undefined);
  passed++;

  const locked = await withDataWrite(async () => {
    assert.equal((await makeStore()).status, 409);
    return call('shop_accounts', { action: 'check', account: account.id });
  });
  assert.equal(locked.value.code, 'SHOP_ACCOUNTS_BUSY');
  const checked = await call('shop_accounts', { action: 'check', account: account.id });
  assert.equal(checked.value.stale, true);
  assert.equal(checked.value.running, false);
  passed++;
} finally {
  closeSettings();
  const exited = once(child, 'exit');
  child.stdin.end();
  await exited;
  await rm(home, { recursive: true, force: true });
}
console.log(`通过：${passed} 项`);
