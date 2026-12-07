import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as P from '../lib/platforms.mjs';

const root = path.resolve(import.meta.dirname, '..');
const cli = fs.readFileSync(path.join(root, 'lib/client.js'), 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

let pass = 0;
let fail = 0;
function check(name, fn) {
  try {
    fn();
    pass += 1;
    console.log('  \u2713 ' + name);
  } catch (error) {
    fail += 1;
    console.log('  \u2717 ' + name + ' -> ' + (error && error.message));
  }
}

check('A1 读不到 cookie 一律按未登录', () => {
  for (const id of ['taobao', 'tmall', 'pdd', 'douyin', 'jd', 'ali1688']) {
    const p = P.platformOf(id);
    const r = P.judgeLogin([], p.homeUrl, p, { cookieReadOk: false });
    assert.equal(r.loggedIn, false, id + ' 读不到 cookie 仍被判已登录');
    assert.equal(r.evidence, 'cookie-unreadable', id + ' 证据类型应标成 cookie-unreadable');
    assert.ok(/读不到 cookie/.test(r.reason), id + ' 原因要说清读不到 cookie');
  }
});

check('A2 登录页与站外仍然判未登录', () => {
  const p = P.platformOf('taobao');
  assert.equal(P.judgeLogin([], p.loginUrl, p, { cookieReadOk: false }).loggedIn, false);
  assert.equal(P.judgeLogin([], 'https://example.com/', p, { cookieReadOk: false }).loggedIn, false);
});

check('A3 正常读到身份 cookie 仍判已登录', () => {
  const p = P.platformOf('taobao');
  // 淘宝要 2 个 cookie 命中、其中要有 unb / sgcookie 这类身份 cookie
  const cookies = [
    { name: '_tb_token_', value: 'abcdef', domain: '.taobao.com' },
    { name: 'cookie2', value: 'xyz12345', domain: '.taobao.com' },
    { name: 'unb', value: '12345678', domain: '.taobao.com' },
  ];
  const r = P.judgeLogin(cookies, p.homeUrl, p, { cookieReadOk: true });
  assert.equal(r.loggedIn, true);
  assert.equal(r.evidence, 'cookie');
});

check('B1 界面不再出现「疑似登录」', () => {
  assert.equal(cli.includes('疑似登录'), false, '中间态文案应已删除');
});

check('B2 界面把 cookie-unreadable 讲成失效/未登录', () => {
  assert.ok(cli.includes("check.evidence === 'cookie-unreadable'"), '状态里要单独识别 cookie-unreadable');
  assert.ok(cli.includes("'登录已失效'"), '以前登录过要显示登录已失效');
});

check('B3 版本不低于 0.21.7', () => {
  const v = String(pkg.version || '').split('.').map(Number);
  assert.ok(v[0] > 0 || v[1] > 21 || (v[1] === 21 && v[2] >= 7), '版本还是旧的：' + pkg.version);
});

console.log('\n' + (fail ? 'FAIL ' : 'PASS ') + pass + ' passed, ' + fail + ' failed');
console.log('通过（' + pass + ' 项）');
if (fail) process.exit(1);
