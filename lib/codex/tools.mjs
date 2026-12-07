import { shopAccountsTool } from '../server/tools.mjs';
import { findAccount } from '../accounts.mjs';
import { maskSecrets } from '../text.mjs';
import { withDataWrite } from './runtime.mjs';
import { openSettings } from './settings.mjs';

const shop = shopAccountsTool();
const localOnly = new Set(['reset', 'autologin']);
const reads = new Set(['list', 'collections', 'collect-prompt', 'collect-plan', 'collect-query', 'collect-status', 'collect-jobs', 'catalog', 'rpa-dsls']);
const properties = Object.fromEntries(Object.entries(shop.parameters).map(([key, { required, ...schema }]) => [key, schema]));
properties.action = {
  ...properties.action,
  enum: properties.action.enum.filter((action) => !localOnly.has(action)),
  description: '店铺 list/open/check/close，采集配置 collections，采集计划、执行、读回及作业 collect-*，指标 catalog，配方 rpa-dsls。',
};

const tools = [
  {
    name: shop.name,
    title: '店铺与采集',
    description: '查询店铺和已采集的数据，打开店铺浏览器，检查登录状态，执行经营数据采集。先用 list 确认店铺 ID。',
    inputSchema: { type: 'object', properties, required: ['action'], additionalProperties: false },
  },
  {
    name: 'shop_accounts_settings',
    title: '打开店铺账号管理',
    description: '在本机浏览器打开账号管理，用于新增店铺、手动登录、保存密码及配置采集排期。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'shop_accounts_autologin',
    title: '使用本机保存的密码登录店铺',
    description: '用户明确要求代填登录时才调用。使用本机加密保存的密码，遇到验证时由用户在店铺浏览器完成。',
    inputSchema: {
      type: 'object',
      properties: { account: { type: 'string', description: '明确指定的店铺 ID' } },
      required: ['account'], additionalProperties: false,
    },
    annotations: { destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
];

export function listTools() { return tools; }

const busy = { ok: false, code: 'SHOP_ACCOUNTS_BUSY', error: '有店铺操作正在进行，请稍后重试' };
const privateKey = /^(?:cookies?|setcookie|password|loginname|authorization|.*(?:token|secret)|session(?:id|key)?|apikey|cdpurl|profiledir|egoprofile(?:name)?|profileid|egospace(?:id)?|space(?:id)?|port|headers?|(?:final|home|login)?urls?)$/i;

function matches(value, schema) {
  const actual = Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value;
  if (schema.type !== actual || (schema.enum && !schema.enum.includes(value))) return false;
  if (schema.type === 'number') return Number.isFinite(value);
  if (schema.type === 'array') return value.every((item) => matches(item, schema.items));
  return true;
}

export async function callTool(name, args = {}) {
  const schema = tools.find((tool) => tool.name === name)?.inputSchema;
  if (!schema || !matches(args, schema)) return { ok: false, error: '工具或参数无效' };
  if (schema.required?.some((key) => !Object.hasOwn(args, key)) ||
      Object.entries(args).some(([key, value]) => !Object.hasOwn(schema.properties, key) || !matches(value, schema.properties[key]))) {
    return { ok: false, error: '请按工具说明填写操作和参数' };
  }
  if (name === 'shop_accounts_settings') return openSettings();
  if (name === 'shop_accounts_autologin') {
    return withDataWrite(() => {
      if (!findAccount(args.account)) {
        return { ok: false, error: '请先查询店铺列表，再传入准确的店铺 ID' };
      }
      return shop.execute({ action: 'autologin', account: args.account });
    }, busy);
  }
  if (args.account && !findAccount(args.account)) {
    return { ok: false, error: '未找到该店铺，请先查询店铺列表并使用准确的 ID' };
  }
  const result = reads.has(args.action)
    ? await shop.execute(args)
    : await withDataWrite(() => shop.execute(args), busy);
  if (args.action === 'open' && result.ok) {
    result.hint = args.mode === 'login' ? '请在店铺浏览器完成登录，再回到账号管理点击「完成并保存」' : '店铺浏览器已打开';
  } else if (args.action === 'list' && result.ok && result.count === 0) {
    result.hint = '还没有店铺档案，请打开店铺账号管理新增店铺';
  }
  return result;
}

export function toolResult(name, result) {
  const text = JSON.stringify(result, (key, value) => {
    if (name !== 'shop_accounts_settings' && privateKey.test(key.replace(/[-_]/g, ''))) return undefined;
    return typeof value === 'string' ? maskSecrets(value) : value;
  });
  return { content: [{ type: 'text', text }], ...(result.ok === false && { isError: true }) };
}
