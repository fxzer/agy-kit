/* 同构模型定价与思考档归一化引擎：Node 后端与浏览器 HUD 共用单一事实源。 */
(function (root) {
  'use strict';

  const PRICING_VERSION = '2026-12-20';

  const MODEL_DISPLAY_NAMES = Object.freeze({
    'gemini-4-helium': 'Gemini 4 Helium',
    'gemini-4-hydrogen': 'Gemini 4 Hydrogen',
    'gemini-4-neon': 'Gemini 4 Neon',
    'gemini-4-argon': 'Gemini 4 Argon',
    'gemini-4-carbon': 'Gemini 4 Carbon',
    'gemini-3.8-flash': 'Gemini 3.8 Flash',
    'gemini-3.8-pro': 'Gemini 3.8 Pro',
    'gemini-3.1-pro': 'Gemini 3.1 Pro',
    'gemini-2.5-pro': 'Gemini 2.5 Pro',
    'gemini-2.5-flash': 'Gemini 2.5 Flash',
    'gemini-3.5-flash-lite': 'Gemini 3.5 Flash Lite',
    'gemini-2.5-flash-lite': 'Gemini 2.5 Flash Lite',
    'claude-opus-5-5': 'Claude Opus 5.5',
    'claude-sonnet-5-5': 'Claude Sonnet 5.5',
    'claude-opus-4-6': 'Claude Opus 4.6',
    'claude-sonnet-4-6': 'Claude Sonnet 4.6',
    'claude-3-7-sonnet': 'Claude 3.7 Sonnet',
    'claude-3-5-sonnet': 'Claude 3.5 Sonnet',
    'claude-3-5-haiku': 'Claude 3.5 Haiku',
    'gpt-4o': 'GPT-4o',
    'gpt-4o-mini': 'GPT-4o mini'
  });

  // 每 1M Tokens 美元单价（与 2026-12 官方公开目录对齐，支持时效区间与长上下文阶梯）
  const MODEL_PRICES = Object.freeze({
    // Gemini Helium 为 Hydrogen 继任型号（公开 API 单价 $1.50 / $7.50 / 缓存 $0.075，可用 pricing-overrides.json 覆写）
    'gemini-4-helium': [
      { validFrom: null, validUntil: '2027-01-11T23:59:59Z', input: 1.5, output: 7.5, cached: 0.075, cacheWrite: 0 },
      { validFrom: '2027-01-12T00:00:00Z', validUntil: null, input: 1.5, output: 7.5, cached: 0.075, cacheWrite: 1.875 }
    ],
    'gemini-4-hydrogen': [
      { validFrom: null, validUntil: '2027-01-11T23:59:59Z', input: 1.5, output: 7.5, cached: 0.075, cacheWrite: 0 },
      { validFrom: '2027-01-12T00:00:00Z', validUntil: null, input: 1.5, output: 7.5, cached: 0.075, cacheWrite: 1.875 }
    ],
    'gemini-4-neon': [
      { validFrom: null, validUntil: '2027-01-11T23:59:59Z', input: 3, output: 15, cached: 0.15, cacheWrite: 0 },
      { validFrom: '2027-01-12T00:00:00Z', validUntil: null, input: 3, output: 15, cached: 0.15, cacheWrite: 3.75 }
    ],
    'gemini-4-argon': [
      { validFrom: null, validUntil: '2026-11-30T23:59:59Z', input: 2, output: 10, cached: 0.1, cacheWrite: 0 },
      { validFrom: '2026-12-01T00:00:00Z', validUntil: null, input: 4, output: 20, cached: 0.2, cacheWrite: 0 }
    ],
    'gemini-4-carbon': [
      { validFrom: null, validUntil: '2026-11-30T23:59:59Z', input: 2, output: 10, cached: 0.1, cacheWrite: 0 },
      { validFrom: '2026-12-01T00:00:00Z', validUntil: null, input: 4, output: 20, cached: 0.2, cacheWrite: 0 }
    ],
    'gemini-3.8-flash': [
      { validFrom: null, validUntil: '2026-12-31T23:59:59Z', input: 0.75, output: 3.75, cached: 0.075, cacheWrite: 0 },
      { validFrom: '2027-01-01T00:00:00Z', validUntil: null, input: 1.5, output: 7.5, cached: 0.15, cacheWrite: 0 }
    ],
    'gemini-3.8-pro': { input: 4, output: 18, cached: 0.4, cacheWrite: 0 },
    'gemini-3.1-pro': {
      input: 2, output: 12, cached: 0.2, cacheWrite: 0,
      contextTiers: [{ thresholdTokens: 200000, input: 4, output: 18, cached: 0.4 }]
    },
    'gemini-2.5-pro': {
      input: 1.25, output: 10, cached: 0.125, cacheWrite: 0,
      contextTiers: [{ thresholdTokens: 200000, input: 2.5, output: 15, cached: 0.25 }]
    },
    'gemini-2.5-flash': { input: 0.3, output: 2.5, cached: 0.03, cacheWrite: 0 },
    'gemini-3.5-flash-lite': { input: 0.3, output: 2.5, cached: 0.03, cacheWrite: 0 },
    'gemini-2.5-flash-lite': { input: 0.1, output: 0.4, cached: 0.01, cacheWrite: 0 },
    'claude-opus-5-5': [
      { validFrom: null, validUntil: '2026-10-31T23:59:59Z', input: 5, output: 25, cached: 0.5, cacheWrite: 6.25 },
      { validFrom: '2026-11-01T00:00:00Z', validUntil: null, input: 4, output: 20, cached: 0.2, cacheWrite: 5 }
    ],
    'claude-sonnet-5-5': [
      { validFrom: null, validUntil: '2026-10-31T23:59:59Z', input: 3, output: 15, cached: 0.3, cacheWrite: 3.75 },
      { validFrom: '2026-11-01T00:00:00Z', validUntil: null, input: 2, output: 10, cached: 0.1, cacheWrite: 2.5 }
    ],
    'claude-opus-4-6': { input: 5, output: 25, cached: 0.5, cacheWrite: 6.25 },
    'claude-sonnet-4-6': { input: 3, output: 15, cached: 0.3, cacheWrite: 3.75 },
    'claude-3-7-sonnet': { input: 3, output: 15, cached: 0.3, cacheWrite: 3.75 },
    'claude-3-5-sonnet': { input: 3, output: 15, cached: 0.3, cacheWrite: 3.75 },
    'claude-3-5-haiku': { input: 1, output: 5, cached: 0.1, cacheWrite: 1.25 },
    'gpt-4o': { input: 2.5, output: 10, cached: 1.25, cacheWrite: 0 },
    'gpt-4o-mini': { input: 0.15, output: 0.6, cached: 0.075, cacheWrite: 0 }
  });

  const MODEL_ALIASES = Object.freeze({
    'gemini-helium': 'gemini-4-helium',
    'gemini-neon': 'gemini-4-neon',
    'gemini-argon': 'gemini-4-argon',
    'gemini-carbon': 'gemini-4-carbon',
    'gemini-hydrogen': 'gemini-4-hydrogen',
    'orchestrator-helium': 'gemini-4-helium',
    'gemini-pro-orchestrator-helium': 'gemini-4-helium',
    'orchestrator-argon': 'gemini-4-argon',
    'gemini-pro-orchestrator-argon': 'gemini-4-argon',
    'orchestrator-carbon': 'gemini-4-carbon',
    'gemini-pro-orchestrator-carbon': 'gemini-4-carbon',
    'orchestrator-neon': 'gemini-4-neon',
    'gemini-pro-orchestrator-neon': 'gemini-4-neon',
    'orchestrator-hydrogen': 'gemini-4-hydrogen',
    'gemini-pro-orchestrator-hydrogen': 'gemini-4-hydrogen',
    'gemini-flash-worker': 'gemini-3.8-flash',
    'gemini-flash-worker-agy': 'gemini-3.8-flash',
    'gemini-flash': 'gemini-3.8-flash',
    'model-placeholder-m667': 'gemini-4-carbon',
    'model-placeholder-m668': 'gemini-4-argon',
    'model-placeholder-m669': 'gemini-3.8-flash',
    'model-placeholder-m681': 'gemini-4-argon'
  });

  const EFFORT_CANONICAL = Object.freeze({
    minimal: 'Minimal',
    extra_low: 'Extra Low',
    extralow: 'Extra Low',
    xlow: 'Extra Low',
    low: 'Low',
    medium: 'Medium',
    high: 'High',
    xhigh: 'XHigh',
    extra_high: 'XHigh',
    extrahigh: 'XHigh',
    extra: 'XHigh',
    max: 'Max',
    thinking: 'Thinking'
  });

  const EFFORT_RE = /(?:[-_\s]+|\s*[（(]\s*)(extra[\s_-]*high|extra[\s_-]*low|x[\s_-]*high|x[\s_-]*low|extra|high|medium|low|minimal|max|thinking)\s*[）)]?\s*$/i;
  const SUFFIX_RE = /(?:[-_\s]+(?:tiered|orchestrator|extra[\s_-]*high|extra[\s_-]*low|xhigh|xlow|high|medium|low|minimal|max|thinking|latest|preview|trial|exp|n))+$/i;
  const SORTED_KEYS = Object.keys(MODEL_PRICES).sort((a, b) => b.length - a.length);

  function normalizeModelKey(rawModel) {
    let text = String(rawModel || '').trim().toLowerCase();
    if (!text || text.includes('未知模型') || text === 'unknown') return '';
    text = text.replace(/^[a-z0-9_-]+\//, '');
    text = text.replace(/^orchestrator\s*[（(]\s*([^）)]+)\s*[）)]$/i, 'orchestrator-$1');
    for (let i = 0; i < 4; i++) {
      const stripped = text.replace(/\s*[（(]\s*(?:extra[\s_-]*high|extra[\s_-]*low|x[\s_-]*high|x[\s_-]*low|high|medium|low|minimal|max|thinking|orchestrator|tiered|latest|preview|trial)\s*[）)]\s*$/i, '').trim();
      if (stripped === text) break;
      text = stripped;
    }
    text = text.replace(/[\s_]+/g, '-');
    if (text.includes('claude')) text = text.replace(/(\d)\.(\d)/g, '$1-$2');
    text = text.replace(/-+/g, '-').replace(/^-+|-+$/g, '');
    if (MODEL_ALIASES[text]) return MODEL_ALIASES[text];
    let clean = text;
    for (let i = 0; i < 3; i++) {
      const next = clean.replace(SUFFIX_RE, '');
      if (next === clean) break;
      clean = next;
    }
    if (MODEL_ALIASES[clean]) return MODEL_ALIASES[clean];
    for (const key of SORTED_KEYS) {
      if (clean === key || clean.startsWith(key + '-')) return key;
    }
    if (clean.includes('claude')) {
      if (clean.includes('opus') && clean.includes('5-5')) return 'claude-opus-5-5';
      if (clean.includes('sonnet') && clean.includes('5-5')) return 'claude-sonnet-5-5';
      if (clean.includes('opus') && clean.includes('4-6')) return 'claude-opus-4-6';
      if (clean.includes('sonnet') && clean.includes('4-6')) return 'claude-sonnet-4-6';
    }
    return clean;
  }

  function splitModelEffort(rawModel) {
    const raw = String(rawModel || '').trim();
    if (!raw) return { baseName: '模型未记录', effort: null, displayName: '模型未记录' };
    let effort = null;
    let cur = raw.replace(/\s*[（(]\s*orchestrator\s*[）)]\s*$/i, '').trim();
    const orchWrap = raw.match(/^orchestrator\s*[（(]\s*([^）)]+)\s*[）)]$/i);
    if (orchWrap?.[1]) cur = orchWrap[1].trim();
    for (let i = 0; i < 3; i++) {
      const m = cur.match(EFFORT_RE);
      if (!m?.[1] || cur.length <= m[0].length) break;
      const eKey = m[1].toLowerCase().replace(/[\s-]+/g, '_');
      if (!effort && EFFORT_CANONICAL[eKey]) effort = EFFORT_CANONICAL[eKey];
      cur = cur.slice(0, cur.length - m[0].length).trim();
    }
    const normKey = normalizeModelKey(raw);
    const baseName = MODEL_DISPLAY_NAMES[normKey] || cur.replace(/[-_]+tiered$/i, '').trim() || raw;
    const displayName = effort ? `${baseName} (${effort})` : baseName;
    return { baseName, effort, displayName, key: normKey };
  }

  function isValidRate(v) {
    return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 500;
  }

  function loadPricingOverrides(home, stateDir) {
    if (typeof require !== 'function') return {};
    try {
      const fs = require('fs'), path = require('path'), os = require('os');
      const dir = stateDir || path.join(home || os.homedir(), '.gemini/agy-kit');
      const raw = JSON.parse(fs.readFileSync(path.join(dir, 'pricing-overrides.json'), 'utf8'));
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
      const table = raw.prices && typeof raw.prices === 'object' ? raw.prices : raw;
      const out = Object.create(null);
      for (const [k, v] of Object.entries(table)) {
        if (['__proto__', 'constructor', 'prototype'].includes(k)) continue;
        if (v && typeof v === 'object' && !Array.isArray(v) && isValidRate(v.input) && isValidRate(v.output) && isValidRate(v.cached)) {
          out[normalizeModelKey(k) || k.toLowerCase()] = {
            input: v.input, output: v.output, cached: v.cached,
            cacheWrite: isValidRate(v.cacheWrite) ? v.cacheWrite : 0
          };
        }
      }
      return out;
    } catch {
      return {};
    }
  }

  function resolveInterval(entry, tsSeconds) {
    if (!entry) return null;
    if (!Array.isArray(entry)) return entry;
    const ms = Number.isFinite(tsSeconds) && tsSeconds > 0 ? tsSeconds * 1000 : Date.now();
    for (const iv of entry) {
      const from = iv.validFrom ? Date.parse(iv.validFrom) : -Infinity;
      const until = iv.validUntil ? Date.parse(iv.validUntil) : Infinity;
      if (ms >= from && ms < until) return iv;
    }
    return entry[entry.length - 1] || null;
  }

  function resolveContextTier(rate, promptTokens) {
    if (!rate?.contextTiers?.length || !Number.isFinite(promptTokens)) return rate;
    let matched = null;
    for (const tier of rate.contextTiers) {
      if (promptTokens > tier.thresholdTokens && (!matched || tier.thresholdTokens >= matched.thresholdTokens)) {
        matched = tier;
      }
    }
    if (!matched) return rate;
    return { ...rate, input: matched.input, output: matched.output, cached: matched.cached, cacheWrite: matched.cacheWrite ?? rate.cacheWrite ?? 0 };
  }

  function resolveModelPrice(rawModel, tsSeconds = 0, overrides = null) {
    const key = normalizeModelKey(rawModel);
    if (!key) return null;
    const entry = (overrides && overrides[key]) || MODEL_PRICES[key];
    if (!entry) return null;
    return { key, price: resolveInterval(entry, tsSeconds) };
  }

  function calculateRecordCost(record, overrides = null) {
    const resolved = resolveModelPrice(record?.model, record?.at || 0, overrides);
    if (!resolved || !resolved.price) return { priced: false, key: '', usd: 0, savedUsd: 0 };
    const input = Math.max(0, Number(record?.input) || 0);
    const output = Math.max(0, Number(record?.output) || 0);
    const cache = Math.max(0, Number(record?.cache) || 0);
    const cacheCreate = Math.max(0, Number(record?.cacheCreate) || 0);
    const rate = resolveContextTier(resolved.price, input + cache + cacheCreate);
    const usd = (input * rate.input + output * rate.output + cache * rate.cached + cacheCreate * (rate.cacheWrite || 0)) / 1e6;
    const savedUsd = (cache * Math.max(0, rate.input - rate.cached)) / 1e6;
    return { priced: true, key: resolved.key, usd, savedUsd };
  }

  const api = {
    PRICING_VERSION,
    MODEL_DISPLAY_NAMES,
    MODEL_PRICES,
    normalizeModelKey,
    splitModelEffort,
    resolveModelPrice,
    calculateRecordCost,
    loadPricingOverrides
  };
  const ns = root[Symbol.for('agy.kit')] || root;
  if (typeof module === 'object' && module.exports) module.exports = api;
  else ns.__AGY_KIT_PRICING__ = api;
})(typeof window === 'object' ? window : globalThis);
