'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { calculateRecordCost, normalizeModelKey, loadPricingOverrides } = require('./pricing-catalog');

const FIVE_HOUR_SEC = 5 * 3600;
const WEEKLY_SEC = 7 * 86400;
const MAX_HISTORY_ENTRIES = 240;

const pad2 = n => String(n).padStart(2, '0');
const fmtTime = sec => { const d = new Date(sec * 1000); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
const fmtDate = sec => { const d = new Date(sec * 1000); return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
const clampPct = v => {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.min(100, Math.max(0, Number(n.toFixed(1))));
};

function extractMemberKeys(description) {
  const m = String(description || '').match(/models?\s+(?:within|in)\s+this\s+group\s*:\s*([^\n\r]+)/i);
  if (!m?.[1]) return [];
  return m[1]
    .replace(/\.\s+.*$/, '')
    .replace(/\.+$/, '')
    .split(/[,，、]/)
    .map(s => normalizeModelKey(s) || s.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''))
    .filter(Boolean);
}

function classifyPool(group) {
  const rawName = String(group?.name || group?.groupId || '').trim();
  const low = rawName.toLowerCase();
  if (/argon/i.test(low)) return { familyKey: 'argon', familyTitle: 'Argon', isCore: false };
  if (/carbon/i.test(low)) return { familyKey: 'carbon', familyTitle: 'Carbon', isCore: false };
  if (/claude|gpt/i.test(low)) return { familyKey: 'claude', familyTitle: 'Claude/GPT', isCore: true };
  if (/gemini/i.test(low) && !/argon|carbon/i.test(low)) return { familyKey: 'gemini', familyTitle: 'Gemini', isCore: true };
  const slug = low.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'other';
  return { familyKey: slug, familyTitle: rawName || '其他模型', isCore: false };
}

function wordMatch(token, hay) {
  if (!token) return false;
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i').test(hay);
}

function modelMatchesPool(pool, rawModel, standaloneKeys = []) {
  const raw = String(rawModel || '').trim();
  if (!raw) return false;
  const hay = raw.toLowerCase();
  const norm = normalizeModelKey(raw);
  // 仅当完全无法归属任何模型或池的纯编排器占位符才跳过；含明确模型/池名（如 Orchestrator (Argon)）保留计入。
  if (/^(?:orchestrator|coordinator)$/i.test(raw)) return false;

  if (pool.memberKeys?.length) {
    if (norm && pool.memberKeys.includes(norm)) return true;
    for (const mk of pool.memberKeys) {
      if (wordMatch(mk.replace(/-/g, ' '), hay) || wordMatch(mk, hay)) return true;
    }
  }

  const fk = pool.familyKey;
  if (fk === 'gemini') {
    for (const sk of standaloneKeys) {
      if (sk !== 'gemini' && sk !== 'claude' && wordMatch(sk, hay)) return false;
    }
    return hay.includes('gemini') && !/argon|carbon|claude|gpt|openai/i.test(hay);
  }
  if (fk === 'claude') {
    return /claude|sonnet|opus|haiku|gpt|openai/i.test(hay) || /(?:^|[^a-z0-9])o[134](?:$|[^a-z0-9])/i.test(hay);
  }
  if (norm && (norm === fk || norm.endsWith(`-${fk}`))) return true;
  return wordMatch(fk, hay) || wordMatch(fk.replace(/-/g, ' '), hay);
}

function buildCycleWindows(quotaGroups, nowMs = Date.now()) {
  const list = Array.isArray(quotaGroups) ? quotaGroups : [];
  const pools = list.map(g => {
    const info = classifyPool(g);
    return { ...info, group: g, memberKeys: extractMemberKeys(g.description) };
  });
  const standaloneKeys = [...new Set(pools.filter(p => !p.isCore).map(p => p.familyKey))];
  const seen = new Set();
  const windows = [];

  for (const pool of pools) {
    for (const bucket of pool.group?.buckets || []) {
      const win = bucket.window === 'weekly' ? 'weekly' : '5h';
      const dedup = `${pool.familyKey}:${win}`;
      if (seen.has(dedup)) continue;
      seen.add(dedup);

      const durationSec = win === 'weekly' ? WEEKLY_SEC : FIVE_HOUR_SEC;
      const resetMs = Number.isFinite(bucket.resetTimeMs) ? bucket.resetTimeMs : null;
      const endExclusiveSec = resetMs !== null ? Math.round(resetMs / 1000) : null;
      const startSec = endExclusiveSec !== null ? endExclusiveSec - durationSec : null;
      const remainingPct = bucket.percent !== undefined && bucket.percent !== null
        ? clampPct(bucket.percent)
        : null;
      const usedPct = remainingPct !== null ? Math.max(0, Math.min(100, Number((100 - remainingPct).toFixed(1)))) : null;
      const nowSec = Math.floor(nowMs / 1000);
      const isExpired = resetMs !== null && resetMs <= nowMs;
      const isIdle = remainingPct !== null && remainingPct >= 100;
      const isAvailable = !isExpired && resetMs !== null && startSec !== null && startSec <= nowSec + 180;
      const windowRange = startSec !== null && endExclusiveSec !== null
        ? (win === '5h' ? `${fmtTime(startSec)}–${fmtTime(endExclusiveSec)}` : `${fmtDate(startSec)}–${fmtDate(endExclusiveSec)}`)
        : '';

      windows.push({
        id: `${pool.familyKey}:${win}`,
        familyKey: pool.familyKey,
        familyTitle: pool.familyTitle,
        window: win,
        windowLabel: win === 'weekly' ? '周限额' : '5h 限额',
        memberKeys: pool.memberKeys,
        standaloneKeys,
        remainingPct,
        usedPct,
        resetTimeMs: resetMs,
        resetCountdown: bucket.resetCountdown || '未上报重置时间',
        startSec,
        endExclusiveSec,
        windowRange,
        isExpired,
        isIdle,
        isAvailable
      });
    }
  }
  // 排序：5h 在前，同窗口按 Gemini -> Claude/GPT -> 其他
  const order = { gemini: 0, claude: 1, argon: 2, carbon: 3 };
  return windows.sort((a, b) => {
    if (a.window !== b.window) return a.window === '5h' ? -1 : 1;
    const oa = order[a.familyKey] ?? 9, ob = order[b.familyKey] ?? 9;
    return oa !== ob ? oa - ob : a.familyTitle.localeCompare(b.familyTitle);
  });
}

function readSnapshotHistory(file) {
  if (!file) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeSnapshotHistory(file, entries) {
  if (!file) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const trimmed = entries.slice(-MAX_HISTORY_ENTRIES);
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(trimmed), { mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch {}
}

function attachBaselineAndRecord(results, { historyFile, nowMs, recordSnapshots }) {
  const snapshots = readSnapshotHistory(historyFile);
  let dirty = false;

  for (const est of results) {
    if (est.status === 'ready' && est.usedPct >= 15 && !est.isUnpriced && est.endExclusiveSec) {
      const snapId = `${est.familyKey}:${est.window}:${est.endExclusiveSec}`;
      const payload = {
        id: snapId,
        familyKey: est.familyKey,
        window: est.window,
        endExclusiveSec: est.endExclusiveSec,
        windowRange: est.windowRange,
        usedPct: est.usedPct,
        spentUsd: Number(est.spentUsd.toFixed(4)),
        impliedFullUsd: Number(est.impliedFullUsd.toFixed(2)),
        impliedFullTokens: est.impliedFullTokens,
        cacheRatePct: est.cacheRatePct,
        updatedAt: nowMs
      };
      if (recordSnapshots) {
        const idx = snapshots.findIndex(s => s.id === snapId);
        if (idx >= 0) {
          const prev = snapshots[idx];
          if (prev.usedPct !== payload.usedPct || Math.abs(prev.impliedFullUsd - payload.impliedFullUsd) > 0.01) {
            snapshots[idx] = payload;
            dirty = true;
          }
        } else {
          snapshots.push(payload);
          dirty = true;
        }
      }
    }

    const past = snapshots
      .filter(s => s.familyKey === est.familyKey && s.window === est.window && (!est.endExclusiveSec || s.endExclusiveSec < est.endExclusiveSec) && Number.isFinite(s.impliedFullUsd) && s.impliedFullUsd > 0)
      .sort((a, b) => b.endExclusiveSec - a.endExclusiveSec);

    if (past.length > 0 && est.status === 'ready' && !est.isUnpriced && est.impliedFullUsd > 0) {
      const prev = past[0];
      const recent = past.slice(0, 5);
      const avgFullUsd = recent.reduce((sum, s) => sum + s.impliedFullUsd, 0) / recent.length;
      const deltaVsPrevPct = Number((((est.impliedFullUsd - prev.impliedFullUsd) / prev.impliedFullUsd) * 100).toFixed(1));
      const deltaVsAvgPct = Number((((est.impliedFullUsd - avgFullUsd) / avgFullUsd) * 100).toFixed(1));
      est.baseline = {
        prevFullUsd: prev.impliedFullUsd,
        prevFullTokens: prev.impliedFullTokens,
        prevUsedPct: prev.usedPct,
        prevRange: prev.windowRange || fmtDate(prev.endExclusiveSec),
        avgFullUsd: Number(avgFullUsd.toFixed(2)),
        sampleCount: recent.length,
        deltaVsPrevPct,
        deltaVsAvgPct,
        history: recent.slice(0, 4).map(s => ({
          windowRange: s.windowRange || fmtDate(s.endExclusiveSec),
          impliedFullUsd: s.impliedFullUsd,
          impliedFullTokens: s.impliedFullTokens,
          usedPct: s.usedPct,
          cacheRatePct: s.cacheRatePct
        }))
      };
    } else {
      est.baseline = past.length > 0 ? {
        prevFullUsd: past[0].impliedFullUsd,
        prevFullTokens: past[0].impliedFullTokens,
        prevUsedPct: past[0].usedPct,
        prevRange: past[0].windowRange || fmtDate(past[0].endExclusiveSec),
        avgFullUsd: Number((past.slice(0, 5).reduce((sum, s) => sum + s.impliedFullUsd, 0) / Math.min(5, past.length)).toFixed(2)),
        sampleCount: Math.min(5, past.length),
        deltaVsPrevPct: null,
        deltaVsAvgPct: null,
        history: past.slice(0, 4).map(s => ({
          windowRange: s.windowRange || fmtDate(s.endExclusiveSec),
          impliedFullUsd: s.impliedFullUsd,
          impliedFullTokens: s.impliedFullTokens,
          usedPct: s.usedPct,
          cacheRatePct: s.cacheRatePct
        }))
      } : null;
    }
  }

  if (dirty && recordSnapshots) {
    snapshots.sort((a, b) => (a.endExclusiveSec || 0) - (b.endExclusiveSec || 0));
    writeSnapshotHistory(historyFile, snapshots);
  }
}

function evaluateWindow(win, records, overrides) {
  const empty = status => ({
    ...win,
    status,
    spentUsd: 0,
    poolTokens: 0,
    netNewTokens: 0,
    cacheRatePct: null,
    impliedFullUsd: null,
    impliedFullTokens: null,
    impliedFullNetTokens: null,
    usdPerPercent: null,
    isRough: false,
    isPartialPricing: false,
    isUnpriced: false,
    requests: 0,
    modelBreakdown: [],
    topSessions: [],
    baseline: null
  });

  if (win.isExpired) return empty('stale');
  if (win.isIdle) return { ...empty('idle'), remainingPct: 100, usedPct: 0 };
  if (!win.isAvailable || win.usedPct === null) return empty('unavailable');
  if (win.usedPct < 5) return empty('low_sample');

  let poolTokens = 0, poolInput = 0, poolOutput = 0, poolCache = 0, poolCacheWrite = 0;
  let spentUsd = 0, pricedTokens = 0, unpricedTokens = 0, requests = 0;
  const byModel = new Map(), bySession = new Map();

  for (const r of records) {
    const at = Number(r?.at);
    if (!Number.isFinite(at) || at < win.startSec || at >= win.endExclusiveSec) continue;
    if (!modelMatchesPool(win, r.model, win.standaloneKeys)) continue;

    const input = Math.max(0, Number(r.input) || 0);
    const output = Math.max(0, Number(r.output) || 0);
    const cache = Math.max(0, Number(r.cache) || 0);
    const cacheCreate = Math.max(0, Number(r.cacheCreate) || 0);
    const tok = input + output + cache + cacheCreate;
    if (tok <= 0) continue;

    const cost = calculateRecordCost(r, overrides);
    requests += 1;
    poolTokens += tok;
    poolInput += input;
    poolOutput += output;
    poolCache += cache;
    poolCacheWrite += cacheCreate;
    if (cost.priced) {
      spentUsd += cost.usd;
      pricedTokens += tok;
    } else {
      unpricedTokens += tok;
    }

    const label = String(r.model || '未知模型').trim();
    const m = byModel.get(label) || { model: label, tokens: 0, input: 0, output: 0, cache: 0, cacheCreate: 0, spentUsd: 0, priced: cost.priced, requests: 0 };
    m.tokens += tok; m.input += input; m.output += output; m.cache += cache; m.cacheCreate += cacheCreate;
    m.spentUsd += cost.usd; m.requests += 1; m.priced = m.priced || cost.priced;
    byModel.set(label, m);
    if (r.session) {
      const s = bySession.get(r.session) || { id: r.session, title: r.title || '', project: r.project || '', tokens: 0, spentUsd: 0, priced: false, requests: 0 };
      if (!s.title && r.title) s.title = r.title;
      if (!s.project && r.project) s.project = r.project;
      s.tokens += tok; s.spentUsd += cost.usd; s.priced = s.priced || cost.priced; s.requests += 1;
      bySession.set(r.session, s);
    }
  }

  if (poolTokens <= 0) return empty('no_ledger');

  const cacheDenom = poolInput + poolCache + poolCacheWrite;
  const cacheRatePct = cacheDenom > 0 ? Math.min(100, Math.max(0, Math.round((poolCache / cacheDenom) * 100))) : null;
  const netNewTokens = poolInput + poolOutput + poolCacheWrite;
  const isUnpriced = pricedTokens === 0;
  const isPartialPricing = !isUnpriced && unpricedTokens > 0;
  const ratio = win.usedPct / 100;
  const impliedFullUsd = isUnpriced ? null : spentUsd / ratio;
  const impliedFullTokens = Math.round(poolTokens / ratio);
  const impliedFullNetTokens = Math.round(netNewTokens / ratio);
  const usdPerPercent = isUnpriced ? null : spentUsd / win.usedPct;
  const isRough = win.usedPct < 15;

  const modelBreakdown = [...byModel.values()]
    .map(m => {
      const mDenom = m.input + m.cache + m.cacheCreate;
      return {
        model: m.model,
        tokens: m.tokens,
        requests: m.requests,
        spentUsd: Number(m.spentUsd.toFixed(4)),
        priced: m.priced,
        cacheRatePct: mDenom > 0 ? Math.round((m.cache / mDenom) * 100) : null,
        sharePct: Number(((spentUsd > 0 ? m.spentUsd / spentUsd : m.tokens / poolTokens) * 100).toFixed(1))
      };
    })
    .sort((a, b) => b.spentUsd - a.spentUsd || b.tokens - a.tokens)
    .slice(0, 8);

  const topSessions = [...bySession.values()]
    .map(s => ({
      id: s.id,
      title: s.title || `会话 ${String(s.id).slice(0, 8)}`,
      project: s.project || '',
      tokens: s.tokens,
      requests: s.requests,
      spentUsd: Number(s.spentUsd.toFixed(4)),
      priced: s.priced,
      sharePct: Number(((spentUsd > 0 ? s.spentUsd / spentUsd : s.tokens / poolTokens) * 100).toFixed(1))
    }))
    .sort((a, b) => b.spentUsd - a.spentUsd || b.tokens - a.tokens)
    .slice(0, 3);

  return {
    ...win,
    status: 'ready',
    spentUsd: Number(spentUsd.toFixed(4)),
    poolTokens,
    netNewTokens,
    cacheRatePct,
    impliedFullUsd: impliedFullUsd === null ? null : Number(impliedFullUsd.toFixed(2)),
    impliedFullTokens,
    impliedFullNetTokens,
    usdPerPercent: usdPerPercent === null ? null : Number(usdPerPercent.toFixed(3)),
    isRough,
    isPartialPricing,
    isUnpriced,
    requests,
    modelBreakdown,
    topSessions,
    baseline: null
  };
}

function estimateQuotaPools({ quotaGroups = [], records = [], nowMs = Date.now(), stateDir = null, pricingOverrides = null, recordSnapshots = true } = {}) {
  const overrides = pricingOverrides ?? (stateDir ? loadPricingOverrides(undefined, stateDir) : {});
  const windows = buildCycleWindows(quotaGroups, nowMs);
  const estimates = windows.map(w => evaluateWindow(w, records, overrides));
  const historyFile = stateDir ? path.join(stateDir, 'quota-history.json') : null;
  attachBaselineAndRecord(estimates, { historyFile, nowMs, recordSnapshots });
  return {
    estimates,
    evaluatedAt: nowMs,
    scope: '仅统计本机客户端可读取的用量记录'
  };
}

module.exports = {
  FIVE_HOUR_SEC,
  WEEKLY_SEC,
  buildCycleWindows,
  modelMatchesPool,
  estimateQuotaPools
};
