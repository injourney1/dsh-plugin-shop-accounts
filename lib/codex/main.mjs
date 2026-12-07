import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { callTool, listTools, toolResult } from './tools.mjs';
import { openSettings, closeSettings } from './settings.mjs';
import { startSchedule } from './runtime.mjs';

process.env.CODEX_SHOP_ACCOUNTS_RUNTIME = '1';

const { name, version } = JSON.parse(readFileSync(new URL('../../plugin.json', import.meta.url), 'utf8'));
const protocols = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

const instructions = '管理本机电商店铺。先用 list 查店铺，再用店铺 ID 操作。新增店铺、输入密码、完成扫码、重置档案及排期配置由用户在账号管理页面完成。仅在用户明确要求时调用代填登录。';

function serveStdio() {
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const pending = new Map();
  let initialized = false;
  const send = (body) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...body }) + '\n');
  const fail = (id, code, message) => send({ id, error: { code, message } });

  input.on('line', async (line) => {
    let request;
    try { request = JSON.parse(line); } catch { return fail(null, -32700, 'Parse error'); }
    if (request?.jsonrpc !== '2.0' || typeof request.method !== 'string') return fail(request?.id ?? null, -32600, 'Invalid Request');
    const { id, method, params } = request;
    if (id === undefined) {
      if (method === 'notifications/initialized') initialized = true;
      if (method === 'notifications/cancelled') pending.delete(params?.requestId);
      return;
    }
    if (method === 'initialize') {
      const requested = params?.protocolVersion;
      if (typeof requested !== 'string') return fail(id, -32602, 'Invalid protocolVersion');
      startSchedule();
      return send({ id, result: {
        protocolVersion: protocols.includes(requested) ? requested : protocols[0],
        capabilities: { tools: {} }, serverInfo: { name, version }, instructions,
      } });
    }
    if (method === 'ping') return send({ id, result: {} });
    if (!initialized) return fail(id, -32000, 'Server not initialized');
    if (method === 'tools/list') return send({ id, result: { tools: listTools() } });
    if (method !== 'tools/call') return fail(id, -32601, 'Method not found');
    if (!listTools().some((tool) => tool.name === params?.name)) return fail(id, -32602, 'Unknown tool');
    const call = Symbol();
    pending.set(id, call);
    let result;
    try {
      result = toolResult(params.name, await callTool(params.name, params.arguments));
    } catch {
      result = toolResult(params.name, { ok: false, code: 'SHOP_ACCOUNTS_FAILED', error: '暂时无法完成操作。请先检查店铺状态，再决定是否重试。' });
    }
    if (pending.get(id) === call) {
      pending.delete(id);
      send({ id, result });
    }
  });
  input.on('close', () => { pending.clear(); closeSettings(); });
  process.stdout.on('error', (error) => {
    if (error.code === 'EPIPE') input.close();
    else throw error;
  });
}

if (process.argv[2] === '--settings') {
  const result = await openSettings();
  process.stderr.write(`${result.message || result.error} ${result.url}\n`);
} else {
  serveStdio();
}
