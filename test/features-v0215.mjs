#!/usr/bin/env node
/**
 * features-v0215.mjs —— v0.21.5：ego 配置读不到时不再清空店铺绑定
 *
 * 缺陷现场（2026-12-03）：ego CLI 连不上 bootstrap，`list` 返回空列表，插件把
 * 「没列出来」当成「配置已被删除」，静默清空账号上的 egoProfile 并重新分配。
 * ego 里那些配置其实一直都在。
 *
 * 本套用例覆盖：
 *   A. judgeEgoProfileBinding：读不到 / 列表为空 / 同名多份 都不算「已删除」
 *   B. ensureEgoProfile：读失败保留绑定并报 EGO_PROFILES_UNAVAILABLE；确认删除才重分配且可追溯
 *   C. 绑定同时记配置名（egoProfileName），编号变了按名字认回来
 *   D. 失败结果用短缓存；界面弱证据标注；版本与文档
 *
 * 全离线：临时数据目录 + 注入的 ego 列表，不起浏览器。
 * 跑法：node test/features-v0215.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-accounts-v0215-'));
process.env.DSH_SHOP_ACCOUNTS_DIR = path.join(TMP, 'data');
const url = (rel) => pathToFileURL(path.join(ROOT, rel)).href;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

let pass = 0;
let fail = 0;
function ok(cond, name) {
  if (cond) { pass += 1; console.log('  ok  ' + name); } else { fail += 1; console.log('  FAIL ' + name); }
}

const L = await import(url('lib/ego-lifecycle.mjs'));
const A = await import(url('lib/accounts.mjs'));
const pkg = JSON.parse(read('package.json'));

const PROFILES = [
  { id: 'Profile 1', name: '您的 Chrome', isDefault: false },
  { id: 'Profile 2', name: '用户配置 1', isDefault: false },
  { id: 'Profile 3', name: '枝枝', isDefault: false },
  { id: 'Profile 5', name: 'pdd鱼越', isDefault: false },
  { id: 'Profile 4', name: 'pdd碧竹', isDefault: true },
];
const info = (profiles, extra = {}) => ({
  available: true, running: true, profiles, profilesOk: true, profilesSource: 'ego', profilesError: '',
  ...extra,
});
const unavailable = (extra = {}) => info([], {
  profilesOk: false, profilesSource: '', profilesError: 'ego 没有返回结果（退出码 5）：Failed to connect to ego_cli bootstrap',
  ...extra,
});

// ── A. 纯判定 ───────────────────────────────────────────────────────────────
console.log('\nA. judgeEgoProfileBinding：读不到 ≠ 已删除');

ok(typeof L.judgeEgoProfileBinding === 'function', 'A1 judgeEgoProfileBinding 已导出');
ok(L.judgeEgoProfileBinding({ id: 'Profile 5', profiles: PROFILES, profilesOk: true }).action === 'match', 'A2 id 命中 → match');
ok(L.judgeEgoProfileBinding({ id: 'Profile 9', name: 'pdd鱼越', profiles: PROFILES, profilesOk: true }).profile.id === 'Profile 5', 'A3 id 变了但名字唯一命中 → 认回那份配置');
ok(L.judgeEgoProfileBinding({ id: 'Profile 9', name: 'pdd鱼越', profiles: PROFILES, profilesOk: false, profilesSource: 'disk' }).action === 'keep', 'A4 列表不可信时按名字保留、不改 id');
ok(L.judgeEgoProfileBinding({ id: 'Profile 5', profiles: [], profilesOk: false }).action === 'unavailable', 'A5 空列表 + 读失败 → unavailable（不是 gone）');
ok(L.judgeEgoProfileBinding({ id: 'Profile 5', profiles: PROFILES.filter((p) => p.id !== 'Profile 5'), profilesOk: false, profilesSource: 'disk' }).action === 'unavailable', 'A6 磁盘兜底里没有也不算删除（只有 CLI 完整列表能判删除）');
ok(L.judgeEgoProfileBinding({ id: 'Profile 5', profiles: PROFILES.filter((p) => p.id !== 'Profile 5'), profilesOk: true }).action === 'gone', 'A7 CLI 成功 + 非空列表里确实没有 → gone');
ok(L.judgeEgoProfileBinding({ id: 'Profile 5', profiles: [], profilesOk: true }).action === 'unavailable', 'A8 CLI 成功但列表为空 → unavailable（保留绑定）');
ok(L.judgeEgoProfileBinding({ id: 'Profile 9', name: '重名', profiles: [{ id: 'Profile 7', name: '重名' }, { id: 'Profile 8', name: '重名' }], profilesOk: true }).action === 'unavailable', 'A9 同名多份 → unavailable（不猜）');
ok(L.judgeEgoProfileBinding({
  id: 'Profile 5', profiles: PROFILES.filter((p) => p.id !== 'Profile 5'), profilesOk: true, diskProfiles: PROFILES,
}).action === 'unavailable', 'A10 CLI 漏列但磁盘上还在 → unavailable（交叉校验，不清空）');
ok(L.judgeEgoProfileBinding({ id: '', name: '', profiles: [], profilesOk: false }).action === 'keep', 'A11 没有绑定 → keep');

// ── B. ensureEgoProfile 的行为 ──────────────────────────────────────────────
console.log('\nB. ensureEgoProfile：读失败保留绑定，确认删除才重分配');

const ACC = 'acc_pdd_mx2mpb96mu6s';
const seed = (patch = {}) => {
  A.saveAccounts([{
    id: ACC, platform: 'pdd', accountType: 'seller', name: '鱼越', loginName: 'yuyue',
    egoProfile: 'Profile 5', egoProfileName: 'pdd鱼越', egoSpaceId: 15, egoSharedProfile: false,
    createdAt: new Date().toISOString(), ...patch,
  }]);
};
const current = () => A.findAccount(ACC);
const catchErr = async (fn) => {
  try { await fn(); return null; } catch (err) { return err; }
};

seed();
const err1 = await catchErr(() => L.ensureEgoProfile(current(), { egoInfo: unavailable() }));
ok(err1 && err1.code === 'EGO_PROFILES_UNAVAILABLE', 'B1 读不到列表 → 抛 EGO_PROFILES_UNAVAILABLE');
ok(current().egoProfile === 'Profile 5', 'B2 读不到列表时绑定原样保留（Profile 5）');
ok(current().egoProfileName === 'pdd鱼越', 'B3 配置名也保留');
ok(/已保留/.test(String(err1 && err1.message)) && /Failed to connect/.test(String(err1 && err1.message)), 'B4 错误文案说明「已保留」并带上 CLI 原因');

seed();
const err1b = await catchErr(() => L.ensureEgoProfile(current(), { egoInfo: info(PROFILES.filter((p) => p.id !== 'Profile 5'), { profilesOk: false, profilesSource: 'disk' }) }));
ok(err1b && err1b.code === 'EGO_PROFILES_UNAVAILABLE' && current().egoProfile === 'Profile 5', 'B5 CLI 读失败但磁盘兜底里没有 → 保留绑定并报读失败（不当成删除）');

seed();
const err2 = await catchErr(() => L.ensureEgoProfile(current(), { egoInfo: info([]) }));
ok(err2 && err2.code === 'EGO_PROFILES_UNAVAILABLE' && current().egoProfile === 'Profile 5', 'B6 CLI 成功但列表为空 → 保留绑定');

seed();
const err2b = await catchErr(() => L.ensureEgoProfile(current(), { egoInfo: info(PROFILES.filter((p) => p.id !== 'Profile 5'), { diskProfiles: PROFILES }) }));
ok(err2b && err2b.code === 'EGO_PROFILES_UNAVAILABLE' && current().egoProfile === 'Profile 5', 'B6b CLI 漏列、磁盘上还在 → 保留绑定（交叉校验）');

seed();
const renamed = await L.ensureEgoProfile(current(), { egoInfo: info(PROFILES.map((p) => (p.id === 'Profile 5' ? { ...p, id: 'Profile 7' } : p))) });
ok(renamed === 'Profile 7' && current().egoProfile === 'Profile 7', 'B7 编号变了但名字还在 → 自动认回新编号');
ok(current().egoProfileName === 'pdd鱼越', 'B8 认回后配置名仍然记着');

seed();
const picked = await L.ensureEgoProfile(current(), { egoInfo: info(PROFILES.filter((p) => p.id !== 'Profile 5')) });
ok(picked && picked !== 'Profile 5', 'B9 确认删除后才重新分配：' + picked);
ok(current().egoProfile === picked, 'B10 新分配写回账号');
ok(current().egoSpaceId === 0, 'B11 profile 换了要清掉旧空间 id（否则窗口开回旧配置）');
ok(/Profile 5/.test(String(current().egoProfileNote || '')) && /不存在/.test(String(current().egoProfileNote || '')), 'B12 账号上留下「旧值 → 新值 → 原因」的说明');

const debugLog = (() => { try { return fs.readFileSync(path.join(process.env.DSH_SHOP_ACCOUNTS_DIR, 'debug.log'), 'utf8'); } catch { return ''; } })();
ok(debugLog.includes('ego-profile-gone') && debugLog.includes('ego-profile-assigned'), 'B13 调试日志记了 gone / assigned');
ok(debugLog.includes('ego-profile-unavailable'), 'B14 读失败也留了一条 unavailable 记录');

seed({ egoProfile: '', egoProfileName: '' });
const err3 = await catchErr(() => L.ensureEgoProfile(current(), { egoInfo: unavailable() }));
ok(err3 && err3.code === 'EGO_PROFILES_UNAVAILABLE', 'B15 未绑定店铺遇到读失败 → 报读失败，而不是「ego 里还没有任何配置」');
ok(!/还没有任何浏览器 profile/.test(String(err3 && err3.message)), 'B16 未绑定 + 读失败的文案不误导');

// ── C. 缓存与来源 ───────────────────────────────────────────────────────────
console.log('\nC. 失败结果短缓存、磁盘兜底');

ok(L.EGO_INFO_FAIL_TTL > 0 && L.EGO_INFO_FAIL_TTL < L.EGO_INFO_TTL, 'C1 失败 TTL 比成功 TTL 短');
L.egoInfoCache.at = Date.now() - (L.EGO_INFO_FAIL_TTL + 1000);
L.egoInfoCache.data = { profilesOk: false };
ok(L.egoInfoStale() === true, 'C2 失败结果过了短 TTL 就重新读');
L.egoInfoCache.at = Date.now() - (L.EGO_INFO_FAIL_TTL + 1000);
L.egoInfoCache.data = { profilesOk: true };
ok(L.egoInfoStale() === false, 'C3 成功结果仍按 30 秒缓存');

const lifeSrc = read('lib/ego-lifecycle.mjs');
ok(lifeSrc.includes('egoProfilesFromDiskSafe') && lifeSrc.includes("profilesSource = 'disk'"), 'C4 refreshEgoInfo 接了磁盘兜底并标 source');
ok(/export function egoProfileNameOf/.test(lifeSrc), 'C5 有 egoProfileNameOf');
const egoSrc = read('lib/ego.mjs');
ok(/profilesOk: !profilesError/.test(egoSrc) && /profilesError = String/.test(egoSrc), 'C6 ego list 动作报「配置列表读没读到」');
const routesSrc = read('lib/server/routes.mjs');
ok(routesSrc.includes('profilesSource'), 'C7 /ego-profiles 与 refreshEgoInfo 用同一个来源');
ok(routesSrc.includes('egoProfileName: safeEgoProfileName'), 'C8 新建店铺时把配置名一起存下');
ok(/patch\.egoProfileName = String\(\(judge\.choice/.test(routesSrc), 'C9 手动改配置时也更新配置名');
ok(/patch\.egoProfileNote = ''/.test(routesSrc), 'C10 手动改配置会清掉旧的自动分配说明');

// ── D. 界面、导入导出、版本 ─────────────────────────────────────────────────
console.log('\nD. 界面与文档');

const clientSrc = read('lib/client.js');
ok(clientSrc.includes('cookie-unreadable'), 'D1 读不到 cookie 时按未登录处理，不冒充已登录');
ok(clientSrc.includes('egoProfileNote'), 'D2 详情页展示自动重新分配的说明');
ok(clientSrc.includes('egoProfileName'), 'D3 详情页显示配置名');
const accSrc = read('lib/accounts.mjs');
ok(/egoProfileName: String\(a\.egoProfileName/.test(accSrc), 'D4 导出带配置名');
ok(/egoProfileName: capStr/.test(accSrc), 'D5 导入读配置名');
const stateSrc = read('lib/server/state.mjs');
ok(stateSrc.includes('egoProfileNote') && stateSrc.includes('egoProfileName'), 'D6 状态接口下发配置名与说明');

const versionAtLeast = (version, want) => {
  const a = String(version || '').split('.').map((n) => Number(n) || 0);
  const b = String(want || '').split('.').map((n) => Number(n) || 0);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    if ((a[i] || 0) > (b[i] || 0)) return true;
    if ((a[i] || 0) < (b[i] || 0)) return false;
  }
  return true;
};
ok(versionAtLeast(pkg.version, '0.21.5'), 'D7 版本已到 0.21.5：' + pkg.version);
const changelog = read('CHANGELOG.md');
ok(changelog.includes('v0.21.5') && /读不到/.test(changelog), 'D8 CHANGELOG 写清了这次修复');
ok(read('README.md').includes(pkg.version), 'D9 README 版本行与 package.json 一致');

try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ }
console.log('\n合计 ' + (pass + fail) + ' 项，' + (fail === 0 ? '全部通过' : fail + ' 项失败') + '（通过 ' + pass + ' 项）');
process.exit(fail === 0 ? 0 : 1);
