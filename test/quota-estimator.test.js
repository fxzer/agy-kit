'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');

const { normalizeModelKey, resolveModelPrice, calculateRecordCost, loadPricingOverrides } = require('../src/pricing-catalog');
const { buildCycleWindows, modelMatchesPool, estimateQuotaPools } = require('../src/quota-estimator');
const { HistoryStore } = require('../src/history-store');
const { start } = require('../src/backend-service');

test('定价目录：归一化变体名称、Orchestrator 归基座模型、时效区间与长上下文阶梯价', t => {
  assert.equal(normalizeModelKey('Gemini 4 Hydrogen (High)'), 'gemini-4-hydrogen');
  assert.equal(normalizeModelKey('Gemini 4 Hydrogen (Orchestrator)'), 'gemini-4-hydrogen');
  assert.equal(normalizeModelKey('Orchestrator (Argon)'), 'gemini-4-argon');
  assert.equal(normalizeModelKey('gemini-3.8-flash-tiered'), 'gemini-3.8-flash');
  assert.equal(normalizeModelKey('Claude Opus 4.6 (Thinking)'), 'claude-opus-4-6');
  assert.equal(normalizeModelKey('Claude Sonnet 5.5 (Medium)'), 'claude-sonnet-5-5');

  const novTs = Math.floor(Date.parse('2026-11-20T12:00:00Z') / 1000);
  const decTs = Math.floor(Date.parse('2026-12-05T12:00:00Z') / 1000);
  assert.equal(resolveModelPrice('Orchestrator (Argon)', novTs).price.input, 2);
  assert.equal(resolveModelPrice('Orchestrator (Argon)', decTs).price.input, 4);

  const proStandard = calculateRecordCost({ model: 'Gemini 3.1 Pro (High)', at: decTs, input: 100000, output: 10000, cache: 50000, cacheCreate: 0 });
  assert.equal(proStandard.priced, true);
  assert.ok(Math.abs(proStandard.usd - (100000 * 2 + 10000 * 12 + 50000 * 0.2) / 1e6) < 1e-8);

  const proLong = calculateRecordCost({ model: 'Gemini 3.1 Pro (High)', at: decTs, input: 150000, output: 10000, cache: 100000, cacheCreate: 0 });
  assert.ok(Math.abs(proLong.usd - (150000 * 4 + 10000 * 18 + 100000 * 0.4) / 1e6) < 1e-8);

  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-price-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const stateDir = path.join(home, '.gemini/agy-kit');
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(path.join(stateDir, 'pricing-overrides.json'), JSON.stringify({
    prices: { 'custom-model': { input: 10, output: 30, cached: 1, cacheWrite: 2 } }
  }));
  const overrides = loadPricingOverrides(home, stateDir);
  const custom = calculateRecordCost({ model: 'Custom Model (High)', at: decTs, input: 1000000, output: 0, cache: 0, cacheCreate: 0 }, overrides);
  assert.equal(custom.priced, true);
  assert.equal(custom.usd, 10);
});

test('配额窗口对齐与分池估算：四级守卫、Orchestrator 归池与跨周期降额对比', t => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-est-'));
  t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));

  const nowMs = Date.parse('2026-12-06T12:00:00Z');
  const nowSec = Math.floor(nowMs / 1000);
  const reset5h = nowMs + 2 * 3600 * 1000;
  const resetWk = nowMs + 3 * 86400 * 1000;
  const resetExpired = nowMs - 60 * 1000;

  const groups = [
    {
      name: 'Gemini Models',
      buckets: [
        { window: '5h', percent: 75, percentRounded: 75, resetTimeMs: reset5h, resetCountdown: '2小时0分钟后重置' },
        { window: 'weekly', percent: 50, percentRounded: 50, resetTimeMs: resetWk, resetCountdown: '3天0小时后重置' }
      ]
    },
    {
      name: 'Claude and GPT models',
      buckets: [
        { window: '5h', percent: 97, percentRounded: 97, resetTimeMs: reset5h, resetCountdown: '2小时0分钟后重置' },
        { window: 'weekly', percent: 100, percentRounded: 100, resetTimeMs: resetWk, resetCountdown: '3天0小时后重置' }
      ]
    },
    {
      name: 'Gemini 4 Argon',
      buckets: [
        { window: 'weekly', percent: 90, percentRounded: 90, resetTimeMs: resetExpired, resetCountdown: '0小时0分钟后重置' }
      ]
    }
  ];

  // 先写入一条历史周基线（满额 $200）
  const prevEndSec = Math.round(resetWk / 1000) - 7 * 86400;
  fs.writeFileSync(path.join(stateDir, 'quota-history.json'), JSON.stringify([
    { id: `gemini:weekly:${prevEndSec}`, familyKey: 'gemini', window: 'weekly', endExclusiveSec: prevEndSec, windowRange: '11-25–12-02', usedPct: 80, spentUsd: 160, impliedFullUsd: 200, impliedFullTokens: 40000000, cacheRatePct: 80, updatedAt: nowMs - 86400000 }
  ]));

  const records = [
    // 在 Gemini 5h 窗口内（也是 weekly 窗口内）
    { at: nowSec - 1800, model: 'Gemini 4 Hydrogen (High)', input: 10000000, output: 1000000, cache: 20000000, cacheCreate: 0 },
    { at: nowSec - 1200, model: 'Gemini 4 Hydrogen (Orchestrator)', input: 1000000, output: 100000, cache: 0, cacheCreate: 0 },
    // 超过 5h 窗口但仍在 weekly 窗口内（3天前）
    { at: nowSec - 3 * 86400, model: 'Gemini 4 Neon (High)', input: 10000000, output: 1000000, cache: 0, cacheCreate: 0 },
    // Claude 5h 消耗（3% -> low_sample）
    { at: nowSec - 600, model: 'Claude Opus 4.6 (Thinking)', input: 100000, output: 10000, cache: 0, cacheCreate: 0 },
    // 8 天前（完全超出 weekly 窗口）
    { at: nowSec - 8 * 86400, model: 'Gemini 4 Hydrogen (High)', input: 99999999, output: 99999999, cache: 0, cacheCreate: 0 }
  ];

  const windows = buildCycleWindows(groups, nowMs);
  assert.equal(windows.length, 5);
  assert.equal(modelMatchesPool({ familyKey: 'gemini', memberKeys: [] }, 'Gemini 4 Hydrogen (Orchestrator)', ['argon']), true);
  assert.equal(modelMatchesPool({ familyKey: 'gemini', memberKeys: [] }, 'Orchestrator (Argon)', ['argon']), false);
  assert.equal(modelMatchesPool({ familyKey: 'argon', memberKeys: [] }, 'Orchestrator (Argon)', ['argon']), true);

  const res = estimateQuotaPools({ quotaGroups: groups, records, nowMs, stateDir });
  const g5h = res.estimates.find(e => e.id === 'gemini:5h');
  const gWk = res.estimates.find(e => e.id === 'gemini:weekly');
  const c5h = res.estimates.find(e => e.id === 'claude:5h');
  const cWk = res.estimates.find(e => e.id === 'claude:weekly');
  const aWk = res.estimates.find(e => e.id === 'argon:weekly');

  assert.equal(g5h.status, 'ready');
  // Hydrogen: (11M * 1.5 + 1.1M * 7.5 + 20M * 0.075) / 1e6 = 16.5 + 8.25 + 1.5 = $26.25; used 25% -> full $105
  assert.ok(Math.abs(g5h.spentUsd - 26.25) < 1e-4);
  assert.ok(Math.abs(g5h.impliedFullUsd - 105) < 0.05);
  assert.equal(g5h.requests, 2);

  assert.equal(gWk.status, 'ready');
  // Weekly: 26.25 + Neon (10M*3 + 1M*15)/1e6 = 26.25 + 45 = $71.25; used 50% -> full $142.5 (vs prev $200 -> -28.8%)
  assert.ok(Math.abs(gWk.spentUsd - 71.25) < 1e-4);
  assert.ok(Math.abs(gWk.impliedFullUsd - 142.5) < 0.05);
  assert.equal(gWk.baseline.prevFullUsd, 200);
  assert.equal(gWk.baseline.deltaVsPrevPct, -28.7);

  assert.equal(c5h.status, 'low_sample');
  assert.equal(cWk.status, 'idle');
  assert.equal(aWk.status, 'stale');

  // 确认 quota-history.json 已持久化更新当前周快照
  const savedHistory = JSON.parse(fs.readFileSync(path.join(stateDir, 'quota-history.json'), 'utf8'));
  assert.equal(savedHistory.length, 3);
});

test('/quota-estimate 服务端接口联调与高耗会话归因', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-srv-est-'));
  const service = await start({ home, publish: false });
  t.after(async () => { await service.close(); fs.rmSync(home, { recursive: true, force: true }); });

  const s1 = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const s2 = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  const nowSec = Math.floor(Date.now() / 1000);
  const store = new HistoryStore({ home });
  await store.record([
    { session: s1, step: 1, date: '2026-12-06', at: nowSec - 1200, model: 'Gemini 4 Hydrogen (High)', input: 1000000, output: 100000, cache: 0, cacheCreate: 0, project: 'agy-kit', title: '额度优化' },
    { session: s2, step: 1, date: '2026-12-06', at: nowSec - 600, model: 'Gemini 4 Neon (High)', input: 2000000, output: 200000, cache: 0, cacheCreate: 0 }
  ]);

  const post = (route, data = {}) => fetch(service.config.url + route, {
    method: 'POST',
    headers: { Origin: 'https://127.0.0.1:1234', Authorization: 'Bearer ' + service.config.token, 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });

  const estRes = await (await post('/quota-estimate', {
    sessionMeta: { [s2]: { title: '重度调试', project: 'demo' } },
    quotaGroups: [{
      name: 'Gemini Models',
      buckets: [{ window: '5h', percent: 80, percentRounded: 80, resetTimeMs: (nowSec + 3600) * 1000, resetCountdown: '1小时0分钟后重置' }]
    }]
  })).json();
  assert.equal(estRes.estimates.length, 1);
  assert.equal(estRes.estimates[0].status, 'ready');
  assert.equal(estRes.estimates[0].usedPct, 20);
  assert.equal(estRes.estimates[0].modelBreakdown.length, 2);
  assert.equal(estRes.estimates[0].topSessions[0].title, '重度调试');
  assert.equal(estRes.estimates[0].topSessions[0].project, 'demo');
  assert.equal(estRes.estimates[0].topSessions[1].title, '额度优化');
});

test('QuotaEstimatePanel 渲染卡片、明细展开、Live 速览与 ReportsPanel 切换联动', () => {
  const window = new EventTarget();
  window.__AGY_KIT_USAGE__ = require('../src/usage-summary');
  const document = new EventTarget();
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/quota-estimate-panel'), 'utf8'), {
    window, document, navigator: {}, setTimeout, clearTimeout
  });
  const Panel = window.__AGY_KIT_QUOTA_ESTIMATE_PANEL__;

  const sampleData = {
    estimates: [
      {
        id: 'gemini:5h', familyKey: 'gemini', familyTitle: 'Gemini', window: '5h', windowLabel: '5h 限额',
        status: 'ready', usedPct: 25, remainingPct: 75, spentUsd: 26.25, poolTokens: 32100000,
        impliedFullUsd: 105, impliedFullTokens: 128400000, impliedFullNetTokens: 48400000,
        usdPerPercent: 1.05, cacheRatePct: 65, isRough: false, isPartialPricing: false, isUnpriced: false,
        windowRange: '10:00–15:00', resetCountdown: '2小时0分钟后重置', isAvailable: true,
        startSec: 1000, endExclusiveSec: 19000, requests: 12,
        modelBreakdown: [{ model: 'Gemini 4 Hydrogen (High)', tokens: 32100000, requests: 12, spentUsd: 26.25, priced: true, sharePct: 100 }],
        topSessions: [{ id: 's1', title: '满额插件开发', project: 'agy-kit', tokens: 32100000, requests: 12, spentUsd: 26.25, priced: true, sharePct: 100 }],
        baseline: { prevFullUsd: 140, prevRange: '05:00–10:00', avgFullUsd: 140, sampleCount: 1, deltaVsPrevPct: -25, history: [{ windowRange: '05:00–10:00', usedPct: 90, impliedFullUsd: 140, impliedFullTokens: 150000000, cacheRatePct: 70 }] }
      },
      {
        id: 'claude:5h', familyKey: 'claude', familyTitle: 'Claude/GPT', window: '5h', windowLabel: '5h 限额',
        status: 'low_sample', usedPct: 3, remainingPct: 97, windowRange: '10:00–15:00', resetCountdown: '2小时0分钟后重置', isAvailable: true, startSec: 1000, endExclusiveSec: 19000
      }
    ]
  };

  const summaryHtml = Panel.renderLiveSummary(sampleData, { quota: { matchedGroup: 'Gemini Models' } });
  assert.match(summaryHtml, /满额/);
  assert.match(summaryHtml, /\$105/);
  assert.match(summaryHtml, /128\.4M/);
  assert.match(summaryHtml, /↓25%/);

  const host = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] };
  const panel = new Panel(host);
  panel.setData(sampleData);
  assert.match(host.innerHTML, /满额价值/);
  assert.match(host.innerHTML, /↓25%/);
  assert.match(host.innerHTML, /实耗 \$26\.3/);
  assert.doesNotMatch(host.innerHTML, /剩 75%/);
  assert.match(host.innerHTML, /本轮已用不足 5%/);

  panel.expanded.add('gemini:5h');
  panel.render();
  assert.doesNotMatch(host.innerHTML, /时段/);
  assert.match(host.innerHTML, /\$1\.05\/1%/);
  assert.match(host.innerHTML, /净 48\.4M/);
  assert.match(host.innerHTML, /本轮模型贡献 \(12 次\)/);
  assert.match(host.innerHTML, /高耗会话归因/);
  assert.match(host.innerHTML, /满额插件开发/);
  assert.match(host.innerHTML, /近期同池历史基线/);
  assert.match(host.innerHTML, /05:00–10:00/);

  const md = panel.buildMarkdown(sampleData.estimates);
  assert.match(md, /Gemini \| 5h \| 已用 25%/);
  assert.match(md, /-25%/);
});

test('精度优化与 P0 能力：1位小数余量反推、缓存节省折算、CallsPanel/HUD 实时费用与按模型/按思考档切换', async t => {
  const { splitModelEffort } = require('../src/pricing-catalog');
  const { analyze, create, createQuotaState } = require('../src/telemetry');
  const CallsPanel = require('../src/calls-panel');

  // 1. splitModelEffort 统一合并小写 ID 与显示名
  assert.deepEqual(splitModelEffort('gemini-4-hydrogen-high'), {
    baseName: 'Gemini 4 Hydrogen', effort: 'High', displayName: 'Gemini 4 Hydrogen (High)', key: 'gemini-4-hydrogen'
  });
  assert.deepEqual(splitModelEffort('Gemini 4 Hydrogen (XHigh)'), {
    baseName: 'Gemini 4 Hydrogen', effort: 'XHigh', displayName: 'Gemini 4 Hydrogen (XHigh)', key: 'gemini-4-hydrogen'
  });

  // 2. 小数比例精度（remaining 94.6% -> usedPct 5.4% 而非四舍五入的 5%）
  const nowMs = Date.parse('2026-12-06T12:00:00Z');
  const nowSec = Math.floor(nowMs / 1000);
  const fracRes = estimateQuotaPools({
    quotaGroups: [{
      name: 'Gemini Models',
      buckets: [{ window: '5h', percent: 94.6, percentRounded: 95, resetTimeMs: nowMs + 3600000, resetCountdown: '1小时0分钟后重置' }]
    }],
    records: [{ at: nowSec - 600, model: 'Gemini 4 Hydrogen (High)', input: 1000000, output: 100000, cache: 0, cacheCreate: 0 }],
    nowMs,
    recordSnapshots: false
  });
  assert.equal(fracRes.estimates[0].usedPct, 5.4);
  assert.ok(Math.abs(fracRes.estimates[0].impliedFullUsd - (2.25 / 0.054)) < 0.05);

  // 3. telemetry costStats & savedUsd 计算 + CallsPanel 展示
  const a = analyze({
    chatModel: { model: 'Gemini 4 Hydrogen (High)', usage: { inputTokens: 1000000, outputTokens: 100000, cacheReadTokens: 2000000 } }
  });
  assert.equal(a.costStats.priced, true);
  assert.ok(Math.abs(a.costStats.turnUsd - 2.4) < 1e-6);
  assert.ok(Math.abs(a.costStats.turnSavedUsd - 2.85) < 1e-6);

  const callsHost = { innerHTML: '', querySelectorAll: () => [] };
  const calls = new CallsPanel(callsHost);
  calls.update([
    { index: 0, model: 'Gemini 4 Hydrogen (High)', label: 'read_file', speedTps: 60, ttft: 1.0, durationSec: 2.0, input: 1000000, cacheRead: 2000000, cacheCreate: 0, output: 100000, promptTotal: 3000000, contextUsed: 3100000, totalTokens: 3100000, costUsd: 2.4, savedUsd: 2.85, isCompression: false }
  ], { turns: 1, avgSpeedTps: 60, avgTtft: 1.0 });
  assert.match(callsHost.innerHTML, /\$2\.40/);
  calls.expanded.add(0);
  calls.render();
  assert.match(callsHost.innerHTML, /费用:.*\$2\.40/);
  assert.match(callsHost.innerHTML, /缓存省:.*\$2\.85/);

  // 4. HistoryStore 聚合 usd + ReportsPanel 按模型/按思考档切换
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-gran-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const s1 = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee';
  const store = new HistoryStore({ home });
  await store.record([
    { session: s1, step: 1, date: '2026-12-06', at: nowSec - 100, model: 'Gemini 4 Hydrogen (High)', input: 1000000, output: 100000, cache: 0, cacheCreate: 0 },
    { session: s1, step: 2, date: '2026-12-06', at: nowSec - 50, model: 'gemini-4-hydrogen-high', input: 1000000, output: 100000, cache: 0, cacheCreate: 0 },
    { session: s1, step: 3, date: '2026-12-06', at: nowSec - 10, model: 'Gemini 4 Hydrogen (Medium)', input: 1000000, output: 100000, cache: 0, cacheCreate: 0 }
  ]);
  const scanned = await store.scan();
  assert.equal(scanned.models.length, 3);
  assert.ok(scanned.models.every(m => m.priced && m.usd > 2));

  const win = new EventTarget();
  win.__AGY_KIT_USAGE__ = require('../src/usage-summary');
  win.__AGY_KIT_PRICING__ = require('../src/pricing-catalog');
  const doc = new EventTarget();
  doc.createElement = () => ({ style: {}, setAttribute() {} });
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/reports-panel'), 'utf8'), {
    window: win, document: doc, innerWidth: 1024, innerHeight: 768, AbortController, URL, Date
  });
  const rp = new win.__AGY_KIT_REPORTS_PANEL__({});
  rp.data = scanned;
  rp.modelGranularity = 'base';
  const baseHtml = rp.renderModels(scanned.models);
  assert.match(baseHtml, /等效费用 ≈ .*\$6\.75/);
  assert.match(baseHtml, /按思考档/);
  assert.equal((baseHtml.match(/role="listitem"/g) || []).length, 1);

  rp.modelGranularity = 'effort';
  const effortHtml = rp.renderModels(scanned.models);
  assert.equal((effortHtml.match(/role="listitem"/g) || []).length, 2);
  assert.match(effortHtml, /Gemini 4 Hydrogen \(High\)/);
  assert.match(effortHtml, /Gemini 4 Hydrogen \(Medium\)/);
});

test('关闭 HUD 后重新打开仍定位到满额估算时，恢复渲染而不留白屏', () => {
  const source = fs.readFileSync(require.resolve('../src/payload'), 'utf8');
  const insightsApi = require('../src/session-insights');
  const quotaPanelApi = require('../src/quota-panel');
  const events = [];
  const makeNode = (dataset = {}) => {
    const attrs = {};
    return {
      dataset, style: {}, hidden: false, innerHTML: '',
      setAttribute(k, v) { attrs[k] = v; },
      getAttribute(k) { return attrs[k]; },
      querySelector: () => null,
      querySelectorAll: () => []
    };
  };
  const tabs = [makeNode({ agyHudTab: 'live' }), makeNode({ agyHudTab: 'usage' })];
  const panes = [makeNode({ agyHudPane: 'live' }), makeNode({ agyHudPane: 'usage' })];
  const hud = {
    style: {},
    querySelector(sel) {
      if (sel === '[data-agy-hud-shell]') return {};
      if (sel === '[data-agy-hud-status]') return makeNode();
      if (sel === '[data-agy-hud-pane="live"]') return panes[0];
      if (sel === '[data-agy-hud-pane="usage"]') return panes[1];
      return null;
    },
    querySelectorAll(sel) {
      if (sel === '[data-agy-hud-tab]') return tabs;
      if (sel === '[data-agy-hud-pane]') return panes;
      return [];
    }
  };
  class FakeReports {
    constructor() { this.root = { hidden: false }; this.suspended = false; }
    mount() {}
    setModules() {}
    show(tab, opts) { this.suspended = false; events.push(['show', tab, opts?.subTab || null]); }
    suspend() { this.suspended = true; events.push(['suspend']); }
  }
  const context = vm.createContext({
    paneSerial: 0, telemetryApi: require('../src/telemetry'), insightsApi, quotaPanelApi, Date,
    ns: { __AGY_KIT_REPORTS_PANEL__: FakeReports },
    store: { config: { modules: { history: true, contextDetailed: true, quotaPool: true } } },
    document: { hidden: false }
  });
  vm.runInContext(source.slice(source.indexOf('  class CapsuleModule'), source.indexOf('  class AgKitApp')) + '\nthis.CapsuleModule = CapsuleModule;', context);
  const c = new context.CapsuleModule(null);
  c.hud = hud;
  c.selectHUDTab('usage', { subTab: 'estimate' });
  assert.deepEqual(events.at(-1), ['show', 'usage', 'estimate']);
  // 已打开状态下渲染刷新不重复 reload
  c.selectHUDTab('usage', { fromRender: true });
  assert.equal(events.filter(e => e[0] === 'show').length, 1);
  // 关闭 HUD 再重新打开时，suspended=true 必须触发恢复渲染
  c.hideHUD();
  assert.equal(c.reports.suspended, true);
  c.selectHUDTab('usage', { fromRender: true });
  assert.equal(events.filter(e => e[0] === 'show').length, 2);
  assert.equal(c.reports.suspended, false);

  // 单一数据源一致性：percent 细微变化改变签名；ReportsPanel 更新同步回写 CapsuleModule
  c.telemetry.quotaReady = true;
  c.telemetry.sessionStats = { totalTokens: 1000 };
  c.telemetry.quota = { groups: [{ name: 'Gemini Models', buckets: [{ window: '5h', percent: 66.1, percentRounded: 66, resetTimeMs: 9999999 }] }] };
  const sig1 = c.estimateSignature();
  c.telemetry.quota.groups[0].buckets[0].percent = 65.7;
  const sig2 = c.estimateSignature();
  assert.notEqual(sig1, sig2);

  const sharedPayload = { estimates: [{ id: 'gemini:5h', status: 'ready', impliedFullUsd: 15.0, impliedFullTokens: 66290000 }] };
  c.reports.onEstimateData(sharedPayload);
  assert.strictEqual(c.estimateData, sharedPayload);
  assert.strictEqual(c.reports.estimateData, sharedPayload);
});
