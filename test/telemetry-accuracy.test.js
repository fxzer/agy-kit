const { test } = require('node:test');
const assert = require('node:assert/strict');
const { analyze, create, createQuotaState } = require('../src/telemetry');

const session = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
function row(index = 1, usage = { inputTokens: '100', outputTokens: '20' }) {
  return { stepIndices: [index], chatModel: { model: 'known', usage,
    timeToFirstToken: '2s', streamingDuration: '1s',
    chatStartMetadata: { contextWindowMetadata: { maxContextTokens: 1000,
      tokenBreakdown: { groups: [{ type: 'TOKEN_TYPE_SYSTEM_PROMPT', numTokens: 100 }] } } } } };
}
function mockRuntime(t) {
  const original = { fetch: global.fetch, now: Date.now, bridge: global.__AGY_KIT_BRIDGE_CLIENT__ };
  let now = 1800000000000;
  Date.now = () => now;
  t.after(() => { global.fetch = original.fetch; Date.now = original.now;
    if (original.bridge === undefined) delete global.__AGY_KIT_BRIDGE_CLIENT__;
    else global.__AGY_KIT_BRIDGE_CLIENT__ = original.bridge; });
  return { advance(ms) { now += ms; } };
}
test('protobuf 省略零值：无缓存为 0%，全缓存输入为 100%，缺少用量仍未知', () => {
  const noCache = analyze(row());
  assert.equal(noCache.composition.cacheHitRatio, '0.0%');
  const allCached = analyze(row(1, { cacheReadTokens: '100', outputTokens: '20' }));
  assert.equal(allCached.composition.cacheHitRatio, '100.0%');
  assert.equal(allCached.tokensUsed, 120);
  assert.equal(allCached.source, '最近一轮实际用量');
  assert.equal(analyze(row(1, {})).composition.cacheHitRatio, '未上报');
  assert.equal(analyze(row(1, {})).tokensUsed, null);
});
test('回复流式速率保留显式零值，并在思考计数可用时扣除思考', () => {
  const usage = { inputTokens: '100', outputTokens: '100', responseOutputTokens: '0', thinkingOutputTokens: '100' };
  assert.equal(analyze(row(1, usage)).streamSpeedTps, 0);
  delete usage.responseOutputTokens;
  assert.equal(analyze(row(1, usage)).streamSpeedTps, 0);
  usage.thinkingOutputTokens = '30';
  assert.equal(analyze(row(1, usage)).streamSpeedTps, 70);
  delete usage.thinkingOutputTokens;
  assert.equal(analyze(row(1, usage)).streamSpeedTps, null);
});
test('生成遇到 429 后保留状态和错误，冷却到期自动恢复采集', async t => {
  const clock = mockRuntime(t);
  let limited = false, calls = 0;
  global.fetch = async url => {
    calls++;
    if (limited) return { ok: false, status: 429 };
    return { ok: true, json: async () => url.endsWith('/GetCascadeTrajectory')
      ? { numTotalSteps: 2, numTotalGeneratorMetadata: 1, trajectory: { generatorMetadata: [row()], steps: [{}, {}] } }
      : url.endsWith('/GetCascadeTrajectorySteps')
        ? { steps: [{}, { status: 'CORTEX_STEP_STATUS_RUNNING', metadata: { createdAt: new Date(Date.now() - 1000).toISOString() }, plannerResponse: { response: '回复' } }] }
        : { generatorMetadata: [row()] } };
  };
  const collector = create({ quotaState: createQuotaState() }), target = {};
  t.after(() => collector.stop());
  const modules = { quotaPool: false, history: false };
  await collector.poll(target, modules, session);
  assert.equal(target.running, true);
  limited = true;
  await collector.poll(target, modules, session);
  const error = target.error, before = calls;
  assert.match(error, /429/);
  await collector.poll(target, modules, session);
  assert.equal(calls, before);
  assert.equal(target.running, true);
  assert.equal(target.liveEstimate, true);
  assert.equal(target.error, error);
  assert.equal(target.retryAt, Date.now() + 600000);
  collector.reanalyze(target, modules, '另一个模型');
  assert.equal(target.running, true);
  assert.equal(target.error, error);
  clock.advance(600001); limited = false;
  await collector.poll(target, modules, session);
  assert.ok(calls > before);
  assert.equal(target.retryAt, 0);
  assert.equal(target.error, '');
});
test('连续归档失败后重读整批未确认记录，恢复后不漏步骤且只推进已落盘游标', async t => {
  const clock = mockRuntime(t), offsets = [], attempts = [];
  let phase = 0, failures = 2;
  const rows = [row(1), row(3), row(5)];
  const steps = Array.from({ length: 6 }, () => ({ metadata: { createdAt: new Date(Date.now()).toISOString() }, status: 'DONE' }));
  global.__AGY_KIT_BRIDGE_CLIENT__ = { async record(id, batch, archiveSteps, offset) {
    assert.equal(id, session);
    for (const r of batch) assert.ok(archiveSteps[r.stepIndices[0] - offset]);
    attempts.push(batch.map(r => r.stepIndices[0]));
    if (failures-- > 0) throw new Error('本地服务断开');
  } };
  global.fetch = async (url, opts) => {
    const body = JSON.parse(opts.body);
    let result;
    if (url.endsWith('/GetCascadeTrajectory')) result = { numTotalSteps: 2, numTotalGeneratorMetadata: 1, trajectory: { generatorMetadata: rows.slice(0, 1), steps: steps.slice(0, 2) } };
    else if (url.endsWith('/GetCascadeTrajectoryGeneratorMetadata')) {
      offsets.push(body.generatorMetadataOffset);
      result = { generatorMetadata: rows.slice(body.generatorMetadataOffset, phase + 1) };
    } else result = { steps: steps.slice(body.stepOffset, (phase + 1) * 2) };
    return { ok: true, json: async () => result };
  };
  const collector = create({ quotaState: createQuotaState() }), target = {}, modules = { quotaPool: false, history: true };
  t.after(() => collector.stop());
  await collector.poll(target, modules, session);
  assert.match(target.archiveError, /断开/);
  assert.equal(target.archiveRetryAt, Date.now() + 15000);
  // 冷却期内继续采集新用量，但不能把失败提示抹掉或提前确认落盘。
  phase = 1;
  await collector.poll(target, modules, session);
  assert.equal(attempts.length, 1);
  assert.match(target.archiveError, /断开/);
  clock.advance(15001);
  await collector.poll(target, modules, session);
  phase = 2; clock.advance(15001);
  await collector.poll(target, modules, session);
  assert.deepEqual(attempts, [[1], [1, 3], [1, 3, 5]]);
  assert.equal(target.archiveError, '');
  assert.equal(target.archiveRetryAt, 0);
  await collector.poll(target, modules, session);
  assert.equal(offsets.at(-1), 2);
});
test('归档尚在途时切换会话会安排重试，旧归档完成不污染新会话', async t => {
  mockRuntime(t);
  let finishRecord;
  global.__AGY_KIT_BRIDGE_CLIENT__ = { record: () => new Promise(resolve => { finishRecord = resolve; }) };
  global.fetch = async url => ({ ok: true, json: async () => url.endsWith('/GetCascadeTrajectory')
    ? { numTotalSteps: 2, numTotalGeneratorMetadata: 1, trajectory: { generatorMetadata: [row()], steps: [{}, {}] } }
    : { steps: [{}, { status: 'DONE' }] } });
  const collector = create({ quotaState: createQuotaState() }), target = {}, modules = { quotaPool: false, history: true };
  t.after(() => collector.stop());
  const old = collector.poll(target, modules, session);
  while (!finishRecord) await Promise.resolve();
  await collector.poll(target, modules, 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee');
  assert.equal(target.tokensUsed, null);
  assert.equal(target.retryAt, Date.now() + 250);
  finishRecord(); await old;
  assert.equal(target.tokensUsed, null);
  await collector.poll(target, { ...modules, history: false }, 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee');
  assert.equal(target.tokensUsed, 120);
  assert.equal(target.retryAt, 0);
});
test('turnStats 与 sessionStats 在增量轮询下按索引去重累加，不重复计算', async t => {
  mockRuntime(t);
  let phase = 0;
  const rows = [
    { stepIndices: [0], chatModel: { model: 'm1', usage: { inputTokens: 100, cacheReadTokens: 200, outputTokens: 50, thinkingOutputTokens: 20 } } },
    { stepIndices: [2], chatModel: { model: 'm1', usage: { inputTokens: 150, cacheReadTokens: 300, outputTokens: 80 } } }
  ];
  global.fetch = async (url, opts) => {
    const body = JSON.parse(opts.body);
    if (url.endsWith('/GetCascadeTrajectory')) {
      return { ok: true, json: async () => ({ numTotalSteps: 2, numTotalGeneratorMetadata: 1, trajectory: { generatorMetadata: rows.slice(0, 1), steps: [{}, { status: 'DONE' }] } }) };
    }
    if (url.endsWith('/GetCascadeTrajectoryGeneratorMetadata')) {
      return { ok: true, json: async () => ({ generatorMetadata: rows.slice(body.generatorMetadataOffset, phase + 1) }) };
    }
    return { ok: true, json: async () => ({ steps: [{}, { status: 'DONE' }] }) };
  };
  const collector = create({ quotaState: createQuotaState() }), target = {}, modules = { quotaPool: false, history: false };
  t.after(() => collector.stop());
  await collector.poll(target, modules, session);
  assert.deepEqual(target.turnStats, { outputTokens: 50, thinkingTokens: 20, cacheReadTokens: 200 });
  assert.deepEqual(target.sessionStats, { totalTokens: 350, turns: 1, avgSpeedTps: null, avgTtft: null });
  phase = 1;
  await collector.poll(target, modules, session);
  assert.deepEqual(target.turnStats, { outputTokens: 80, thinkingTokens: null, cacheReadTokens: 300 });
  assert.deepEqual(target.sessionStats, { totalTokens: 350 + 530, turns: 2, avgSpeedTps: null, avgTtft: null });
  await collector.poll(target, modules, session);
  assert.deepEqual(target.sessionStats, { totalTokens: 880, turns: 2, avgSpeedTps: null, avgTtft: null });
  assert.equal(target.recentTurns.length, 2);
});
test('recentTurns 计算会话均速、平均首字并识别压缩步；compositionDetailed 细分 MCP/Skill/Rules', async t => {
  mockRuntime(t);
  const rows = [
    { stepIndices: [0], chatModel: { model: 'm1', timeToFirstToken: '1.0s', streamingDuration: '1.0s', usage: { inputTokens: 20000, cacheReadTokens: 10000, outputTokens: 100 } } },
    { stepIndices: [1], chatModel: { model: 'm1', timeToFirstToken: '2.0s', streamingDuration: '2.0s', usage: { inputTokens: 4000, cacheReadTokens: 1000, outputTokens: 200 } } }
  ];
  global.fetch = async url => ({
    ok: true,
    json: async () => url.endsWith('/GetCascadeTrajectory')
      ? { numTotalSteps: 2, numTotalGeneratorMetadata: 2, trajectory: { generatorMetadata: rows, steps: [{}, { status: 'DONE' }] } }
      : { steps: [{}, { status: 'DONE' }] }
  });
  const collector = create({ quotaState: createQuotaState() }), target = {}, modules = { quotaPool: false, history: false, contextDetailed: true };
  t.after(() => collector.stop());
  await collector.poll(target, modules, session);
  assert.equal(target.sessionStats.avgSpeedTps, 50);
  assert.equal(target.sessionStats.avgTtft, 1.5);
  assert.equal(target.recentTurns[0].isCompression, false);
  assert.equal(target.recentTurns[1].isCompression, true);

  const { analyze } = require('../src/telemetry');
  const detailedRow = {
    chatModel: {
      model: 'm1',
      chatStartMetadata: {
        contextWindowMetadata: {
          maxContextTokens: 100000,
          tokenBreakdown: {
            groups: [
              { type: 'TOKEN_TYPE_SYSTEM_PROMPT', numTokens: 5000, children: [{ name: 'skills', numTokens: 2000 }, { name: 'user_rules', numTokens: 1200 }, { name: 'mcp_servers', numTokens: 800 }, { name: 'identity', numTokens: 1000 }] },
              { type: 'TOKEN_TYPE_TOOLS', numTokens: 3000, children: [{ name: 'mcp_github_search', numTokens: 1800 }, { name: 'read_file', numTokens: 1200 }] },
              { type: 'TOKEN_TYPE_CHAT_MESSAGES', numTokens: 6000, children: [{ name: '0: USER_INPUT', numTokens: 500 }, { name: '1: PLANNER_RESPONSE', numTokens: 2500 }, { name: '2: SYSTEM_MESSAGE', numTokens: 600 }, { name: '3: CHECKPOINT', numTokens: 900 }, { name: '4: GENERIC', numTokens: 1500 }] }
            ]
          }
        }
      }
    }
  };
  const analyzed = analyze(detailedRow, [], true);
  assert.deepEqual(analyzed.compositionDetailed.map(x => [x.label, x.tokens]), [
    ['思考+回复', 2500], ['Skill', 2000], ['MCP 工具', 1800], ['工具结果', 1500],
    ['用户规则', 1200], ['系统工具', 1200], ['系统提示词', 1000], ['压缩摘要', 900],
    ['MCP 定义', 800], ['子代理/通知', 600], ['用户消息', 500]
  ]);
  assert.equal(analyzed.composition.system, 5000 + 600);
  assert.equal(analyzed.composition.tools, 3000);
});
