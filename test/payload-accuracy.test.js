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
  assert.match(c.hud.innerHTML, /width: 10\.0%;[^>]+title="系统规则: 10000 \(10\.0%\)"/);
  assert.match(c.hud.innerHTML, /最近一轮实际用量（含输出）：10\.0K/);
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
  c.renderHUDContent();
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
  assert.match(group5hHtml, /Gemini/);
  assert.match(group5hHtml, /Claude\/GPT/);
  assert.match(group5hHtml, /5h0m<\/span>[\s\S]*?<strong[^>]*>97%<\/strong>/);
  assert.match(group5hHtml, /2h10m<\/span>[\s\S]*?<strong[^>]*>18%<\/strong>/);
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
  assert.match(c.hud.innerHTML, /Argon/);
  assert.match(c.hud.innerHTML, /6d21h<\/span>[\s\S]*?<strong[^>]*>69%<\/strong>/);
});
test('无上下文分类快照时展示空进度条且隐藏下方六项细分指标', () => {
  const c = capsule();
  c.telemetry.compositionReady = false;
  c.renderHUDContent();
  assert.doesNotMatch(c.hud.innerHTML, /尚无上下文分类快照/);
  assert.match(c.hud.innerHTML, /上下文构成 · 估算/);
  assert.match(c.hud.innerHTML, /height:9px;display:flex;background:var\(--secondary/);
  assert.doesNotMatch(c.hud.innerHTML, /缓存命中:/);
  assert.doesNotMatch(c.hud.innerHTML, /思考\+回复:/);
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
