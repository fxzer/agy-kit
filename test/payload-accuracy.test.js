const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const telemetryApi = require('../src/telemetry');

function capsule(quotaDisplay) {
  const source = fs.readFileSync(require.resolve('../src/payload'), 'utf8');
  const insightsApi = require('../src/session-insights');
  const quotaPanelApi = require('../src/quota-panel');
  const config = { modules: { history: true, contextDetailed: true, quotaPool: true } };
  if (quotaDisplay !== undefined) config.quotaDisplay = quotaDisplay;
  const context = vm.createContext({ paneSerial: 0, telemetryApi, insightsApi, quotaPanelApi, Date,
    store: { config },
    document: { hidden: false } });
  vm.runInContext(source.slice(source.indexOf('  class CapsuleModule'), source.indexOf('  class AgKitApp')) + '\nthis.CapsuleModule = CapsuleModule;', context);
  const instance = new context.CapsuleModule(null);
  instance.hud = { style: {}, querySelector: () => null, querySelectorAll: () => [] };
  return instance;
}
test('估算分类数值、预算百分比与条宽一致，实际用量单独标注', () => {
  const c = capsule();
  Object.assign(c.telemetry, { tokensUsed: 10000, tokenBudget: 100000, source: '最近一轮实际用量', compositionReady: true });
  Object.assign(c.telemetry.composition, { system: 10000, tools: 10000 });
  c.renderHUDContent();
  assert.match(c.hud.innerHTML, /上下文构成 · 估算/);
  assert.match(c.hud.innerHTML, /20\.0K \/ 100K/);
  assert.match(c.hud.innerHTML, /\(20%\)/);
  assert.match(c.hud.innerHTML, /width:10\.0%;[^>]+title="系统规则: 10000 \(10\.0%\)"/);
});
test('零回复速率可见，预算缺失不编造百分比', () => {
  const c = capsule();
  c.telemetry.streamSpeedTps = 0;
  c.telemetry.tokensUsed = 10000;
  c.telemetry.source = '最近一轮实际用量';
  c.renderHUDContent();
  assert.match(c.hud.innerHTML, /回复流式速率约 0 tok\/s（不含思考）/);
  assert.match(c.hud.innerHTML, /预算未上报/);
  assert.match(c.hud.innerHTML, /最近一轮实际用量（含输出）：10\.0K/);
});
test('冷却期间保留生成跟踪并安排到期重试，已结束会话也重试归档', async () => {
  const c = capsule(), delays = [];
  c.mounted = true; c.wasRunning = true;
  c.pollTelemetry = async () => {};
  c.updateView = () => {};
  c.schedulePoll = delay => delays.push(delay);
  Object.assign(c.telemetry, { running: true, retryAt: Date.now() + 600000 });
  await c.tick();
  assert.ok(delays.at(-1) > 590000);
  assert.equal(c.wasRunning, true);
  Object.assign(c.telemetry, { running: false, retryAt: 0, archiveRetryAt: Date.now() + 15000 });
  await c.tick();
  assert.ok(delays.at(-1) > 14000);
  // 页面在冷却结束后重新可见，也会恢复采集。
  c.telemetry.archiveRetryAt = Date.now() - 1000;
  c.onVisibility();
  assert.equal(delays.at(-1), 250);
});
test('默认双环模式下配额显示为 0% 时不渲染 SVG 进度弧，消除 round linecap 红点残留', () => {
  const c = capsule();
  c.telemetry.quotaReady = true;
  c.telemetry.quota.matchedGroup = 'Claude and GPT models';
  c.telemetry.quota.groups = [
    {
      name: 'Gemini Models',
      buckets: [
        { window: '5h', label: '5h 限额', percent: 91, percentRounded: 91, resetCountdown: '1小时12分钟后重置' },
        { window: 'weekly', label: '周限额', percent: 0.4, percentRounded: 0, resetCountdown: '4天20小时后重置' }
      ]
    },
    {
      name: 'Claude and GPT models',
      buckets: [
        { window: '5h', label: '5h 限额', percent: 0, percentRounded: 0, resetCountdown: '1小时39分钟后重置' },
        { window: 'weekly', label: '周限额', percent: 0, percentRounded: 0, resetCountdown: '6天3小时后重置' }
      ]
    }
  ];
  c.telemetry.modelName = 'Gemini 4 Hydrogen (High)';
  c.renderHUDContent();
  assert.match(c.hud.innerHTML, /data-agy-active-model[^>]*>[\s\S]*?Gemini 4 Hydrogen \(High\)/);
  // 0% 弧段（包括 percent=0.4 但 percentRounded=0 的情况）不应生成 stroke-linecap="round" 的进度圆环
  const progressCircles = [...c.hud.innerHTML.matchAll(/<circle[^>]*stroke-linecap="round"[^>]*>/g)];
  assert.equal(progressCircles.length, 1);
  assert.match(progressCircles[0][0], /r="17"/);
  assert.match(progressCircles[0][0], /stroke="#017ACC"/);
});
test('进度条模式按 5 小时限额与每周限额分组聚合各模型，0% 不渲染填充条并按余量着色', () => {
  const c = capsule('bar');
  c.telemetry.quotaReady = true;
  c.telemetry.quota.matchedGroup = 'Gemini Models';
  c.telemetry.quota.groups = [
    {
      name: 'Gemini Models',
      buckets: [
        { window: '5h', label: '5h 限额', percent: 97, percentRounded: 97, resetCountdown: '5小时0分钟后重置' },
        { window: 'weekly', label: '周限额', percent: 45, percentRounded: 45, resetCountdown: '4天22小时后重置' }
      ]
    },
    {
      name: 'Claude and GPT models',
      buckets: [
        { window: '5h', label: '5h 限额', percent: 18, percentRounded: 18, resetCountdown: '2小时10分钟后重置' },
        { window: 'weekly', label: '周限额', percent: 0.4, percentRounded: 0, resetCountdown: '6天3小时后重置' }
      ]
    }
  ];
  c.renderHUDContent();
  const html = c.hud.innerHTML;
  assert.doesNotMatch(html, /<circle/);
  const idx5hTitle = html.indexOf('data-agy-quota-group="5h"');
  const idxWkTitle = html.indexOf('data-agy-quota-group="weekly"');
  assert.ok(idx5hTitle >= 0 && idxWkTitle > idx5hTitle);
  const group5hHtml = html.slice(idx5hTitle, idxWkTitle);
  assert.match(group5hHtml, /5 小时限额/);
  assert.match(group5hHtml, /5h \(Gemini\)/);
  assert.match(group5hHtml, /5h \(Claude\/GPT\)/);
  assert.match(group5hHtml, /5小时0分钟后重置[\s\S]*?剩余 97%/);
  assert.match(group5hHtml, /2小时10分钟后重置[\s\S]*?剩余 18%/);
  assert.match(group5hHtml, /width:97%;height:100%;background:#017ACC/);
  assert.match(group5hHtml, /width:18%;height:100%;background:#e5484d/);
  const groupWkHtml = html.slice(idxWkTitle);
  assert.match(groupWkHtml, /每周限额/);
  assert.match(groupWkHtml, /width:45%;height:100%;background:#d97706/);
  assert.equal((groupWkHtml.match(/data-agy-quota-fill="true"/g) || []).length, 1);
});
test('仅有每周限额的模型组在进度条模式下省略空 5 小时分组', () => {
  const c = capsule('bar');
  c.telemetry.quotaReady = true;
  c.telemetry.quota.matchedGroup = 'Gemini 4 Argon';
  c.telemetry.quota.groups = [
    {
      name: 'Gemini 4 Argon',
      buckets: [{ window: 'weekly', label: '周限额', percent: 69, percentRounded: 69, resetCountdown: '6天21小时后重置' }]
    }
  ];
  c.renderHUDContent();
  assert.doesNotMatch(c.hud.innerHTML, /data-agy-quota-group="5h"/);
  assert.match(c.hud.innerHTML, /data-agy-quota-group="weekly"/);
  assert.match(c.hud.innerHTML, /周限 \(Argon\)/);
  assert.match(c.hud.innerHTML, /6天21小时后重置[\s\S]*?剩余 69%/);
});
test('无上下文分类快照时展示空进度条且隐藏下方六项细分指标', () => {
  const c = capsule();
  c.telemetry.compositionReady = false;
  c.renderHUDContent();
  assert.doesNotMatch(c.hud.innerHTML, /尚无上下文分类快照/);
  assert.match(c.hud.innerHTML, /上下文构成 · 估算/);
  assert.match(c.hud.innerHTML, /height:7px;display:flex;gap:2px;background:var\(--secondary/);
  assert.doesNotMatch(c.hud.innerHTML, />系统规则</);
  assert.doesNotMatch(c.hud.innerHTML, />思考\+回复</);
});
test('配额池开启时配额耗尽不重复渲染冗余文字，保留圆环纯粹性', () => {
  const c = capsule();
  c.telemetry.error = '配额耗尽';
  c.renderHUDContent();
  assert.doesNotMatch(c.hud.innerHTML, /配额耗尽/);

  c.telemetry.error = '上下文超限';
  c.renderHUDContent();
  assert.match(c.hud.innerHTML, /上下文超限/);
  assert.match(c.hud.innerHTML, /class="text-rose-500 pt-2 pb-1 text-xs font-medium"/);
});
test('Treemap 狭窄方块自适应降级保留百分比与标题，消除纯色空白块', () => {
  const c = capsule();
  c.telemetry.sources = [
    { name: '助手回复', tokens: 3000, category: 'response', count: 1 },
    { name: '读取代码', tokens: 1000, category: 'results', count: 1 },
    { name: '系统规则', tokens: 800, category: 'system', count: 1 },
    { name: '用户消息', tokens: 600, category: 'user', count: 1 },
    { name: '终端输出', tokens: 400, category: 'results', count: 1 }
  ];
  c.telemetry.sourcesOther = { name: '其余 10 项', tokens: 4200, category: 'other', count: 10 };
  c.renderHUDContent();
  // 所有小块必须都包含百分比标记 %
  const pctCount = (c.hud.innerHTML.match(/%\s*<\/span>/g) || []).length;
  assert.equal(pctCount, 6);
  // 小块即使放不下完整 Token 标注，也至少保留纯百分比
  assert.match(c.hud.innerHTML, /class="truncate font-mono tabular-nums text-muted-foreground"[^>]*>\d+\.\d+%<\/span>/);
});
test('HUD 弹窗支持 实时监控 / 用量统计 / 偏好设置 标签切换，整合模块开关与配额样式禁用态且移除胶囊位置设置', () => {
  const source = fs.readFileSync(require.resolve('../src/payload'), 'utf8');
  const insightsApi = require('../src/session-insights');
  const quotaPanelApi = require('../src/quota-panel');
  const calls = { quota: [], mod: [], reports: [] };
  const makeNode = (dataset = {}) => {
    const attrs = {};
    return {
      dataset, style: {}, hidden: false, innerHTML: '', textContent: '', title: '',
      setAttribute(k, v) { attrs[k] = v; },
      getAttribute(k) { return attrs[k]; },
      addEventListener() {},
      querySelector: () => null,
      querySelectorAll: () => []
    };
  };
  const tabs = [makeNode({ agyHudTab: 'live' }), makeNode({ agyHudTab: 'usage' }), makeNode({ agyHudTab: 'settings' })];
  const panes = [makeNode({ agyHudPane: 'live' }), makeNode({ agyHudPane: 'usage' }), makeNode({ agyHudPane: 'settings' })];
  const settingsPane = panes[2];
  const statusEl = makeNode();
  const refreshBtn = makeNode();
  const quickQuotaBtn = { dataset: { agyQuickQuota: 'bar' }, disabled: false, onclick: null };
  const quickModBtn = { dataset: { agyQuickMod: 'inlineUndo' }, onclick: null };
  settingsPane.querySelectorAll = (sel) => {
    if (sel === '[data-agy-quick-quota]') return [quickQuotaBtn];
    if (sel === '[data-agy-quick-mod]') return [quickModBtn];
    return [];
  };
  const hud = {
    style: {},
    querySelector(sel) {
      if (sel === '[data-agy-hud-shell]') return {};
      if (sel === '[data-agy-hud-status]') return statusEl;
      if (sel === '[data-agy-hud-refresh]') return refreshBtn;
      if (sel === '[data-agy-hud-pane="live"]') return panes[0];
      if (sel === '[data-agy-hud-pane="usage"]') return panes[1];
      if (sel === '[data-agy-hud-pane="settings"]') return settingsPane;
      return null;
    },
    querySelectorAll(sel) {
      if (sel === '[data-agy-hud-tab]') return tabs;
      if (sel === '[data-agy-hud-pane]') return panes;
      return [];
    }
  };
  const config = { modules: { history: true, contextDetailed: true, quotaPool: true, inlineUndo: false }, quotaDisplay: 'ring' };
  const context = vm.createContext({
    paneSerial: 0, telemetryApi, insightsApi, quotaPanelApi, Date,
    ns: { __AGY_KIT_REPORTS_PANEL__: class { mount() { calls.reports.push('mount'); } setModules() {} show(t) { calls.reports.push(`show:${t}`); } suspend() { calls.reports.push('suspend'); } destroy() {} } },
    store: {
      config,
      setQuotaDisplay(v) { calls.quota.push(v); config.quotaDisplay = v; },
      setModule(k, v) { calls.mod.push([k, v]); config.modules[k] = v; }
    },
    document: { hidden: false }
  });
  vm.runInContext(source.slice(source.indexOf('  class CapsuleModule'), source.indexOf('  class AgKitApp')) + '\nthis.CapsuleModule = CapsuleModule;', context);
  const c = new context.CapsuleModule(null);
  c.hud = hud;
  c.renderHUDContent();
  assert.match(statusEl.innerHTML, /监控中/);
  c.telemetry.running = true;
  c.updateHudStatus();
  assert.match(statusEl.innerHTML, /生成中/);
  c.telemetry.running = false;
  c.telemetry.retryAt = Date.now() + 60000;
  c.updateHudStatus();
  assert.match(statusEl.innerHTML, /冷却中/);
  assert.equal(tabs[0].getAttribute('aria-selected'), 'true');
  assert.equal(panes[0].hidden, false);
  assert.equal(panes[1].hidden, true);
  c.selectHUDTab('usage');
  assert.equal(tabs[1].getAttribute('aria-selected'), 'true');
  assert.equal(panes[1].hidden, false);
  assert.deepEqual(calls.reports.slice(-2), ['mount', 'show:usage']);
  c.selectHUDTab('settings');
  assert.equal(tabs[2].getAttribute('aria-selected'), 'true');
  assert.equal(panes[2].hidden, false);
  assert.doesNotMatch(settingsPane.innerHTML, /胶囊位置/);
  assert.match(settingsPane.innerHTML, /配额展示样式/);
  assert.match(settingsPane.innerHTML, /功能模块/);
  assert.match(settingsPane.innerHTML, /data-agy-quota-style-row[^>]*style="opacity:1"/);
  quickQuotaBtn.onclick({ stopPropagation() {} });
  quickModBtn.onclick({ stopPropagation() {} });
  assert.deepEqual(calls.quota, ['bar']);
  assert.deepEqual(calls.mod, [['inlineUndo', true]]);
  // 关闭模型配额后，配额样式切换按钮进入禁用态并降低透明度
  config.modules.quotaPool = false;
  c.renderHUDSettings();
  assert.match(settingsPane.innerHTML, /data-agy-quota-style-row[^>]*style="opacity:0\.48"/);
  assert.match(settingsPane.innerHTML, /data-agy-quick-quota="ring"[^>]*disabled/);
});
test('CallsPanel 支持按最新/最慢/高耗排序与单行展开明细；ReportsPanel 生成 Markdown 汇总', () => {
  const CallsPanel = require('../src/calls-panel');
  const host = { innerHTML: '', querySelectorAll: () => [] };
  const panel = new CallsPanel(host);
  panel.update([
    { index: 0, model: 'Gemini 4 (High)', label: 'read_file', speedTps: 60, ttft: 1.2, durationSec: 2.4, input: 1000, cacheRead: 2000, cacheCreate: 0, output: 100, thinking: 20, promptTotal: 3000, contextUsed: 3100, totalTokens: 3100, isCompression: false },
    { index: 1, model: 'Gemini 4 (High)', label: 'edit_file', speedTps: 30, ttft: 4.5, durationSec: 9.0, input: 2000, cacheRead: 8000, cacheCreate: 0, output: 400, thinking: 80, promptTotal: 10000, contextUsed: 10400, totalTokens: 10400, isCompression: true }
  ], { turns: 2, avgSpeedTps: 45, avgTtft: 2.85 });
  assert.match(host.innerHTML, /共 2 轮 · 均速 .*45 t\/s.* · 首字 .*2\.85s/);
  assert.match(host.innerHTML, /压缩/);
  panel.expanded.add(1);
  panel.render();
  assert.match(host.innerHTML, /新输入:.*2K/);
  assert.match(host.innerHTML, /总耗时:.*9s/);
  assert.match(host.innerHTML, /data-agy-phase-bar/);
  assert.match(host.innerHTML, /首字等待.*4\.5s.*\(50%\)/);
  assert.match(host.innerHTML, /流式输出.*4\.5s.*\(50%\)/);

  panel.filter = 'slowSpeed';
  panel.render();
  assert.doesNotMatch(host.innerHTML, /#1<\/span>/);
  assert.match(host.innerHTML, /#2<\/span>/);

  panel.view = 'models';
  panel.render();
  assert.match(host.innerHTML, /data-agy-model-summary/);
  assert.match(host.innerHTML, /2 轮 · 首字 2\.85s/);

  const win = new EventTarget();
  win.__AGY_KIT_USAGE__ = require('../src/usage-summary');
  const ctx = vm.createContext({ window: win, document: new EventTarget(), AbortController, URL, Date });
  vm.runInContext(fs.readFileSync(require.resolve('../src/reports-panel'), 'utf8'), ctx);
  const rp = new win.__AGY_KIT_REPORTS_PANEL__({ dataset: { agyHudPane: 'usage' } });
  const { dateKey } = win.__AGY_KIT_USAGE__;
  const now = new Date();
  const todayStr = dateKey(now);
  const oldDate = new Date(now);
  oldDate.setDate(oldDate.getDate() - 12);
  const oldStr = dateKey(oldDate);
  rp.data = {
    daily: [
      { date: oldStr, input: 5000, output: 0, cache: 0, cacheCreate: 0, requests: 2 },
      { date: todayStr, input: 1000, output: 500, cache: 8500, cacheCreate: 0, requests: 3 }
    ],
    dailyDetails: {
      [oldStr]: { models: { OldModel: 5000 }, projects: { legacy: { tokens: 5000, requests: 2, sessions: ['s0'] } }, sessions: { s0: { id: 's0', title: '旧任务', project: 'legacy', tokens: 5000, requests: 2 } } },
      [todayStr]: {
        models: { 'Gemini 4': 10000 },
        projects: { 'agy-kit': { tokens: 8000, requests: 2, sessions: ['s1'] }, p2: { tokens: 100, requests: 1, sessions: ['s2'] }, p3: { tokens: 90, requests: 1, sessions: ['s3'] }, p4: { tokens: 80, requests: 1, sessions: ['s4'] }, p5: { tokens: 70, requests: 1, sessions: ['s5'] }, p6: { tokens: 60, requests: 1, sessions: ['s6'] } },
        sessions: { s1: { id: 's1', title: 'UI 优化', project: 'agy-kit', tokens: 8000, requests: 2 } }
      }
    },
    models: [{ name: 'Gemini 4', tokens: 10000 }, { name: 'OldModel', tokens: 5000 }],
    projects: [{ name: 'agy-kit', tokens: 8000, requests: 2, sessions: 1 }],
    sessions: [{ id: 's1', title: 'UI 优化', project: 'agy-kit', tokens: 8000, requests: 2 }]
  };
  rp.range = 'today';
  const filteredToday = rp.getFilteredData();
  assert.equal(filteredToday.models.length, 1);
  assert.equal(filteredToday.models[0].name, 'Gemini 4');
  const md = rp.buildMarkdownReport({ total: 10000, peak: 10000, activeDays: 1, current: 1, longest: 1 });
  assert.match(md, /## Antigravity 用量统计汇总（今日）/);
  assert.match(md, new RegExp(`${todayStr} \\| 10K \\| 3`));
  assert.match(md, /Gemini 4 \| 10K \| 100\.0%/);
  assert.match(md, /agy-kit \| 8K \| 1/);
  // 紧凑模式模型圆环保持横向不折行
  const modelHtml = rp.renderModels(filteredToday.models);
  assert.match(modelHtml, /width:112px;height:112px;flex:0 0 112px/);
  assert.match(modelHtml, /flex-wrap:nowrap/);
  // 超过 5 个项目时默认只展示 Top 5 并显示展开按钮
  rp.rankMode = 'projects';
  const rankHtml = rp.renderRankingsSection(filteredToday);
  assert.match(rankHtml, /agy-kit/);
  assert.doesNotMatch(rankHtml, /\bp6\b/);
  assert.match(rankHtml, /展开全部 \(6\)/);
  rp.rankMode = 'sessions';
  assert.match(rp.renderRankingsSection(filteredToday), /UI 优化/);
  // 切到全部时间后包含 12 天前的项目数据
  rp.range = 'all';
  assert.equal(rp.getFilteredData().models.length, 2);
});
test('AgKitApp 仅在顶部标题栏挂载胶囊且无 Settings 入口，弹出层末标签为偏好设置', () => {
  const source = require('../src/renderer-source')();
  const makeEl = (tag = 'div') => {
    const attrs = {};
    const children = [];
    return {
      tagName: tag.toUpperCase(), style: {}, dataset: {}, className: '', innerHTML: '', textContent: '',
      firstChild: null, firstElementChild: null, lastElementChild: null, isConnected: true, children,
      setAttribute(k, v) { attrs[k] = v; },
      getAttribute(k) { return attrs[k]; },
      addEventListener() {},
      removeEventListener() {},
      insertBefore(node) { children.unshift(node); this.firstChild = children[0]; return node; },
      appendChild(node) { children.push(node); return node; },
      remove() {},
      querySelector: () => null,
      querySelectorAll: () => [],
      getBoundingClientRect: () => ({ top: 0, bottom: 28, left: 800, right: 1000, width: 200, height: 28 })
    };
  };
  const topTarget = makeEl();
  const footerTarget = makeEl();
  const noop = () => {};
  const doc = {
    hidden: true,
    head: { appendChild: noop },
    body: { appendChild: noop },
    createElement: (tag) => makeEl(tag),
    querySelector: (sel) => (sel.includes('titlebar') ? topTarget : null),
    querySelectorAll: (sel) => (sel.includes('composer-footer') ? [footerTarget] : []),
    addEventListener: noop,
    removeEventListener: noop
  };
  const win = {
    __AGY_KIT_BRIDGE_CONFIG__: { url: 'http://127.0.0.1:1', token: 't', settings: { modules: { capsule: false } } },
    addEventListener: noop, removeEventListener: noop, innerWidth: 1200, innerHeight: 800
  };
  const ctx = vm.createContext({
    window: win, document: doc, localStorage: { getItem: () => null, setItem: noop },
    location: { pathname: '/', href: 'https://127.0.0.1:1/?settingsOpen=true' },
    MutationObserver: class { observe() {} disconnect() {} }, AbortController, URL, Date, console, setTimeout, clearTimeout,
    fetch: async () => ({ ok: true, json: async () => ({}) })
  });
  vm.runInContext(source, ctx);
  const ns = win[Symbol.for('agy.kit')];
  assert.equal(ns.instance.panes.size, 1);
  assert.ok(ns.instance.panes.has(topTarget));
  assert.equal(ns.instance.panes.has(footerTarget), false);
  assert.equal(footerTarget.children.length, 0);
  assert.equal(topTarget.children.length, 1);
  assert.equal(ns.__AGY_KIT_SETTINGS_PANEL__, undefined);
  const payloadSrc = fs.readFileSync(require.resolve('../src/payload'), 'utf8');
  assert.match(payloadSrc, /data-agy-hud-tab="live"[\s\S]*data-agy-hud-tab="calls"[\s\S]*data-agy-hud-tab="usage"[\s\S]*data-agy-hud-tab="settings"[^>]*>偏好设置</);
  ns.instance.destroy();
});
test('refreshHUD 触发强制遥测刷新与用量统计重载并防止并发重入', async () => {
  const c = capsule();
  const calls = [];
  const btn = { disabled: false, querySelector: () => ({ classList: { add() {}, remove() {} } }) };
  c.hud.querySelector = (sel) => (sel === '[data-agy-hud-refresh]' ? btn : null);
  c.mounted = true;
  c.hudOpen = true;
  c.activeTab = 'usage';
  let releasePoll;
  c.pollTelemetry = (opts) => new Promise(r => { calls.push(['poll', opts.forceQuota, opts.refreshQuota]); releasePoll = r; });
  c.reports = { loadHistory: async () => { calls.push(['history']); } };
  c.updateView = () => { calls.push(['view']); };
  c.renderHUDContent = () => { calls.push(['hud']); };

  const p1 = c.refreshHUD();
  assert.equal(btn.disabled, true);
  // 并发二次点击应直接跳过
  await c.refreshHUD();
  assert.equal(calls.filter(([k]) => k === 'poll').length, 1);
  releasePoll();
  await p1;
  assert.equal(btn.disabled, false);
  assert.deepEqual(calls, [
    ['poll', true, true],
    ['history'],
    ['view'],
    ['hud']
  ]);
});
test('resolveSessionMeta 与 collectAllSessionMeta 从侧边栏 store.trajectorySummaries 精确解析标题与项目', () => {
  const vm = require('vm');
  const sid1 = '11111111-1111-1111-1111-111111111111';
  const sid2 = '22222222-2222-2222-2222-222222222222';
  const bindings = {
    projectLabels: new Map([['proj-a', 'agy-kit'], ['proj-b', 'macflow']]),
    groupsById: new Map([['proj-b', [sid2]]]),
    store: {
      getState: () => ({
        trajectorySummaries: {
          summaries: {
            [sid1]: { annotations: { title: '修复统计标题' }, trajectoryMetadata: { projectId: 'proj-a' } },
            [sid2]: { summary: '桌面悬浮条', trajectoryMetadata: {} }
          }
        }
      })
    }
  };
  const win = {
    [Symbol.for('agy.kit')]: { __AGY_KIT_SIDEBAR_API__: { findSidebarBindings: () => bindings } }
  };
  const ctx = vm.createContext({ window: win, document: { title: 'Other - Antigravity', querySelector: () => null }, Symbol, Map, Object, Array, String });
  vm.runInContext(fs.readFileSync(require.resolve('../src/session-insights'), 'utf8'), ctx);
  const insights = win[Symbol.for('agy.kit')].__AGY_KIT_INSIGHTS__;
  assert.deepEqual(JSON.parse(JSON.stringify(insights.resolveSessionMeta(sid1))), { project: 'agy-kit', title: '修复统计标题' });
  assert.deepEqual(JSON.parse(JSON.stringify(insights.collectAllSessionMeta())), {
    [sid1]: { project: 'agy-kit', title: '修复统计标题' },
    [sid2]: { project: 'macflow', title: '桌面悬浮条' }
  });
});
