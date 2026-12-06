/* HUD 调用明细面板：支持按步/按模型切换、异常诊断筛选、分阶段耗时拆解与压缩步标记。 */
(function (root) {
  'use strict';
  const ns = root[Symbol.for('agy.kit')] || root;
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const fmtTok = (n) => {
    if (!Number.isFinite(n)) return '--';
    if (n >= 1e6) return `${(n / 1e6).toFixed(2).replace(/\.?0+$/, '')}M`;
    if (n >= 1e3) return `${(n / 1e3).toFixed(1).replace(/\.0$/, '')}K`;
    return String(Math.round(n));
  };
  const fmtUsd = (v) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) return '--';
    if (n > 0 && n < 0.005) return '<$0.01';
    if (n < 10) return `$${n.toFixed(2)}`;
    if (n < 100) return `$${n.toFixed(1)}`;
    return `$${Math.round(n)}`;
  };
  const shortModel = (m) => String(m || '未知模型').replace(/^Gemini\s+/i, 'G').replace(/\s+\((High|Medium|Low)\)$/i, (_, t) => `·${t[0]}`);
  const STEP_ZH = {
    PLANNER_RESPONSE: '助手回复', USER_INPUT: '用户提问', SYSTEM_MESSAGE: '系统消息', CHECKPOINT: '检查点摘要',
    read_file: '读取', view_file: '查看', edit_file: '编辑', write_file: '写入', run_command: '终端命令', search_web: '网页搜索'
  };
  const formatLabel = (raw) => {
    const s = String(raw || '').trim();
    if (!s) return '模型生成';
    if (STEP_ZH[s]) return STEP_ZH[s];
    const parts = s.split(' · '), head = parts[0];
    if (STEP_ZH[head]) return parts[1] ? `${STEP_ZH[head]} · ${parts[1]}` : STEP_ZH[head];
    if (/^mcp_/i.test(head)) return `MCP · ${head.replace(/^mcp_[^_]+_/, '')}${parts[1] ? ` · ${parts[1]}` : ''}`;
    return s;
  };
  const THEME_PRIMARY = 'var(--primary, var(--cta, #007acc))';
  const THEME_LINK = 'var(--link, var(--primary, #3b82f6))';
  const THEME_SUCCESS = 'var(--success, #10b981)';
  const THEME_WARNING = 'var(--warning, #f59e0b)';
  const THEME_DANGER = 'var(--destructive, var(--error, #ef4444))';
  const speedColor = (spd) => !Number.isFinite(spd) || spd <= 0 ? 'var(--muted-foreground)' : spd >= 80 ? THEME_SUCCESS : spd >= 40 ? THEME_LINK : spd >= 15 ? THEME_WARNING : THEME_DANGER;
  const ttftColor = (sec) => !Number.isFinite(sec) ? 'var(--muted-foreground)' : sec >= 12 ? THEME_DANGER : sec >= 6 ? THEME_WARNING : 'var(--muted-foreground)';
  const cacheColor = (pct) => !Number.isFinite(pct) ? 'var(--muted-foreground)' : pct >= 80 ? THEME_SUCCESS : pct >= 40 ? THEME_WARNING : THEME_DANGER;
  const cacheRateOf = (t) => t.promptTotal > 0 && Number.isFinite(t.cacheRead) ? Math.round((t.cacheRead / t.promptTotal) * 100) : null;
  const FILTERS = {
    all: () => true,
    slowSpeed: t => Number.isFinite(t.speedTps) && t.speedTps > 0 && t.speedTps < 40,
    slowTtft: t => Number.isFinite(t.ttft) && t.ttft >= 6,
    lowCache: t => { const p = cacheRateOf(t); return p !== null && p < 80; },
    compressed: t => !!t.isCompression
  };

  class CallsPanel {
    constructor(host) {
      this.host = host;
      this.view = 'steps';
      this.filter = 'all';
      this.sort = 'latest';
      this.expanded = new Set();
      this.turns = [];
      this.stats = {};
    }

    update(turns = [], stats = {}) {
      this.turns = Array.isArray(turns) ? turns : [];
      this.stats = stats || {};
      this.render();
    }

    aggregateModels() {
      const map = new Map();
      for (const t of this.turns) {
        const key = String(t.model || '未知模型');
        const g = map.get(key) || { model: key, count: 0, spdSum: 0, spdCnt: 0, ttftSum: 0, ttftCnt: 0, outSum: 0, cacheSum: 0, promptSum: 0, costSum: 0, savedSum: 0, costCnt: 0 };
        g.count++;
        if (Number.isFinite(t.speedTps) && t.speedTps > 0) { g.spdSum += t.speedTps; g.spdCnt++; }
        if (Number.isFinite(t.ttft)) { g.ttftSum += t.ttft; g.ttftCnt++; }
        if (Number.isFinite(t.output)) g.outSum += t.output;
        if (t.promptTotal > 0 && Number.isFinite(t.cacheRead)) { g.cacheSum += t.cacheRead; g.promptSum += t.promptTotal; }
        if (Number.isFinite(t.costUsd)) { g.costSum += t.costUsd; g.savedSum += t.savedUsd || 0; g.costCnt++; }
        map.set(key, g);
      }
      return [...map.values()].map(g => ({
        model: g.model,
        count: g.count,
        avgSpeed: g.spdCnt ? Number((g.spdSum / g.spdCnt).toFixed(1)) : null,
        avgTtft: g.ttftCnt ? Number((g.ttftSum / g.ttftCnt).toFixed(2)) : null,
        output: g.outSum,
        cachePct: g.promptSum > 0 ? Math.round((g.cacheSum / g.promptSum) * 100) : null,
        costUsd: g.costCnt > 0 ? g.costSum : null,
        savedUsd: g.costCnt > 0 ? g.savedSum : null
      })).sort((a, b) => b.count - a.count || (b.avgSpeed || 0) - (a.avgSpeed || 0));
    }

    sortedTurns() {
      const pred = FILTERS[this.filter] || FILTERS.all;
      const list = this.turns.filter(pred);
      if (this.sort === 'slowest') return list.sort((a, b) => (b.durationSec ?? b.ttft ?? -1) - (a.durationSec ?? a.ttft ?? -1) || b.index - a.index);
      if (this.sort === 'tokens') return list.sort((a, b) => (b.totalTokens || 0) - (a.totalTokens || 0) || b.index - a.index);
      return list.sort((a, b) => b.index - a.index);
    }

    render() {
      if (!this.host) return;
      const avgSpdNum = this.stats.avgSpeedTps;
      const avgSpd = Number.isFinite(avgSpdNum) ? `${avgSpdNum} t/s` : '--';
      const avgTtft = Number.isFinite(this.stats.avgTtft) ? `${this.stats.avgTtft}s` : '--';
      const segBtn = (attr, k, label, active) => `<button type="button" ${attr}="${k}" aria-pressed="${active}" class="rounded-full px-2 py-0.5 text-xs cursor-pointer transition-colors" style="border:0;font-size:0.65rem;background:${active ? 'var(--background)' : 'transparent'};color:${active ? 'var(--foreground)' : 'var(--muted-foreground)'};box-shadow:${active ? 'var(--glass-shadow, 0 1px 2px rgba(0,0,0,.12))' : 'none'}">${label}</button>`;

      if (!this.turns.length) {
        this.host.innerHTML = `<div class="agy-kit-section-card" style="min-height:220px;justify-content:center;align-items:center;color:var(--muted-foreground);font-size:0.75rem">当前会话暂无模型调用记录</div>`;
        return;
      }

      const counts = {
        all: this.turns.length,
        slowSpeed: this.turns.filter(FILTERS.slowSpeed).length,
        slowTtft: this.turns.filter(FILTERS.slowTtft).length,
        lowCache: this.turns.filter(FILTERS.lowCache).length,
        compressed: this.turns.filter(FILTERS.compressed).length
      };
      const chip = (k, label) => {
        const active = this.filter === k;
        const cnt = counts[k];
        return `<button type="button" data-agy-call-filter="${k}" aria-pressed="${active}" class="rounded-full px-2 py-0.5 cursor-pointer transition-colors shrink-0" style="border:1px solid ${active ? `color-mix(in srgb, ${THEME_PRIMARY} 55%, transparent)` : 'var(--border, rgba(120,120,128,.22))'};font-size:0.625rem;background:${active ? `color-mix(in srgb, ${THEME_PRIMARY} 14%, transparent)` : 'transparent'};color:${active ? THEME_PRIMARY : 'var(--muted-foreground)'}">${label}${k === 'all' ? '' : ` ${cnt}`}</button>`;
      };

      const bodyHtml = this.view === 'models'
        ? `<div class="flex flex-col gap-1.5" data-agy-model-summary>
            ${this.aggregateModels().map(m => {
              const spd = Number.isFinite(m.avgSpeed) ? `${m.avgSpeed} t/s` : '--';
              const spdCol = speedColor(m.avgSpeed);
              const ttft = Number.isFinite(m.avgTtft) ? `${m.avgTtft}s` : '--';
              const cachePct = m.cachePct !== null ? `${m.cachePct}%` : '--';
              return `<div class="agy-kit-call-row" style="cursor:default;border-left:3px solid color-mix(in srgb, ${spdCol} 75%, transparent)">
                <div class="flex items-center justify-between gap-2">
                  <span class="flex items-center gap-1.5 min-w-0">
                    <span class="rounded px-1.5 py-0.5 font-mono font-medium shrink-0" style="font-size:0.625rem;background:color-mix(in srgb, ${THEME_PRIMARY} 14%, transparent);color:${THEME_PRIMARY}">${esc(shortModel(m.model))}</span>
                    <span class="text-foreground font-medium truncate" style="font-size:0.72rem" title="${esc(m.model)}">${esc(m.model)}</span>
                  </span>
                  <span class="font-mono font-semibold shrink-0" style="font-size:0.7rem;color:${spdCol}">${spd}</span>
                </div>
                <div class="flex items-center justify-between gap-2 font-mono text-muted-foreground" style="font-size:0.65rem">
                  <span>${m.count} 轮 · 首字 ${ttft} · 缓存 <span style="color:${cacheColor(m.cachePct)}">${cachePct}</span></span>
                  <span>输出 <strong class="text-foreground font-medium">${fmtTok(m.output)}</strong>${Number.isFinite(m.costUsd) ? ` · <strong class="text-foreground font-medium" title="缓存节省 ${fmtUsd(m.savedUsd)}">${fmtUsd(m.costUsd)}</strong>` : ''}</span>
                </div>
              </div>`;
            }).join('')}
          </div>`
        : (() => {
            const list = this.sortedTurns();
            if (!list.length) return `<div class="agy-kit-section-card" style="min-height:140px;justify-content:center;align-items:center;color:var(--muted-foreground);font-size:0.72rem">当前筛选条件暂无匹配调用</div>`;
            return `<div class="flex flex-col gap-1.5" data-agy-call-list>
              ${list.map((t) => {
                const open = this.expanded.has(t.index);
                const labelZh = formatLabel(t.label);
                const modelShort = shortModel(t.model);
                const spd = Number.isFinite(t.speedTps) && t.speedTps > 0 ? `${t.speedTps} t/s` : '--';
                const spdCol = speedColor(t.speedTps);
                const ttft = Number.isFinite(t.ttft) ? `${t.ttft}s` : '--';
                const ttftCol = ttftColor(t.ttft);
                const cachePctNum = cacheRateOf(t);
                const cachePct = cachePctNum !== null ? `${cachePctNum}%` : '--';
                const cacheCol = cacheColor(cachePctNum);
                const barAccent = t.isCompression ? THEME_WARNING : (Number.isFinite(t.speedTps) && t.speedTps > 0 ? spdCol : 'var(--border, rgba(120,120,128,.3))');
                const badgeColor = /^mcp_/i.test(String(t.label || '')) ? THEME_WARNING : THEME_PRIMARY;
                const badgeStyle = `background:color-mix(in srgb, ${badgeColor} 14%, transparent);color:${badgeColor}`;
                const totalSec = Number.isFinite(t.durationSec) && t.durationSec > 0 ? t.durationSec : ((t.ttft || 0) + (t.streamSec || 0));
                const streamSec = Number.isFinite(t.streamSec) ? t.streamSec : (totalSec > 0 && Number.isFinite(t.ttft) ? Math.max(0, Number((totalSec - t.ttft).toFixed(2))) : null);
                const waitRatio = totalSec > 0 && Number.isFinite(t.ttft) ? Math.min(100, Math.round((t.ttft / totalSec) * 100)) : 0;
                const streamRatio = totalSec > 0 && Number.isFinite(streamSec) ? Math.max(0, 100 - waitRatio) : 0;
                return `
                  <div data-agy-call-row="${t.index}" class="agy-kit-call-row ${t.isCompression ? 'agy-kit-call-compressed' : ''}" style="border-left:3px solid color-mix(in srgb, ${barAccent} 78%, transparent)" role="button" tabindex="0" aria-expanded="${open}">
                    <div class="flex items-center justify-between gap-2">
                      <span class="flex items-center gap-1.5 min-w-0">
                        <span class="font-mono text-muted-foreground shrink-0" style="font-size:0.65rem">#${t.index + 1}</span>
                        <span class="rounded px-1.5 py-0.5 font-mono font-medium shrink-0" style="font-size:0.625rem;line-height:1.15;${badgeStyle}">${esc(modelShort)}</span>
                        <span class="text-foreground font-medium truncate" style="font-size:0.72rem" title="${esc(t.label ? `${t.model} · ${t.label}` : t.model)}">${esc(labelZh)}</span>
                        ${t.isCompression ? `<span class="rounded-full px-1.5 shrink-0 font-medium" style="font-size:0.58rem;background:color-mix(in srgb, ${THEME_WARNING} 16%, transparent);color:${THEME_WARNING}">压缩</span>` : ''}
                      </span>
                      <span class="flex items-center gap-2 font-mono tabular-nums shrink-0" style="font-size:0.7rem">
                        <span class="font-semibold" style="color:${spdCol}">${spd}</span>
                        <span style="color:${ttftCol}">${ttft}</span>
                      </span>
                    </div>
                    <div class="flex items-center justify-between gap-2 font-mono text-muted-foreground" style="font-size:0.65rem">
                      <span>上下文 <span class="text-foreground/85">${fmtTok(t.contextUsed || t.promptTotal)}</span> · 缓存 <span class="font-medium" style="color:${cacheCol}">${cachePct}</span></span>
                      <span>输出 <span class="text-foreground/85 font-medium">${fmtTok(t.output)}</span>${Number.isFinite(t.costUsd) ? ` · <span class="text-foreground/85 font-medium" title="缓存节省 ${fmtUsd(t.savedUsd)}">${fmtUsd(t.costUsd)}</span>` : ''}</span>
                    </div>
                    ${open ? `
                    <div class="flex flex-col gap-1.5 pt-1.5 mt-1 border-t border-border/35 font-mono text-muted-foreground" style="font-size:0.625rem">
                      ${totalSec > 0 ? `
                      <div class="flex flex-col gap-1" data-agy-phase-bar>
                        <div class="flex justify-between">
                          <span>首字等待 <strong style="color:${THEME_WARNING}">${Number.isFinite(t.ttft) ? `${t.ttft}s` : '--'}</strong> (${waitRatio}%)</span>
                          <span>流式输出 <strong style="color:${THEME_PRIMARY}">${Number.isFinite(streamSec) ? `${streamSec}s` : '--'}</strong> (${streamRatio}%)</span>
                        </div>
                        <div class="flex rounded-full overflow-hidden" style="height:4px;gap:1px;background:var(--secondary,rgba(120,120,128,.2))">
                          ${waitRatio > 0 ? `<span style="width:${waitRatio}%;background:${THEME_WARNING}"></span>` : ''}
                          ${streamRatio > 0 ? `<span style="width:${streamRatio}%;background:${THEME_PRIMARY}"></span>` : ''}
                        </div>
                      </div>` : ''}
                      <div class="grid grid-cols-3 gap-x-2 gap-y-1">
                        <span>新输入: <strong class="text-foreground font-normal">${fmtTok(t.input)}</strong></span>
                        <span>缓存读: <strong style="color:${THEME_SUCCESS}">${fmtTok(t.cacheRead)}</strong></span>
                        <span>缓存写: <strong class="text-foreground font-normal">${fmtTok(t.cacheCreate)}</strong></span>
                        <span>思考: <strong style="color:${THEME_PRIMARY}">${fmtTok(t.thinking)}</strong></span>
                        <span>总耗时: <strong style="color:${ttftCol}">${Number.isFinite(t.durationSec) ? `${t.durationSec}s` : '--'}</strong></span>
                        <span>合计: <strong class="text-foreground font-medium">${fmtTok(t.totalTokens)}</strong></span>
                        ${Number.isFinite(t.costUsd) ? `<span>费用: <strong class="text-foreground font-medium">${fmtUsd(t.costUsd)}</strong></span><span>缓存省: <strong style="color:${THEME_SUCCESS}">${fmtUsd(t.savedUsd)}</strong></span>` : ''}
                      </div>
                    </div>` : ''}
                  </div>`;
              }).join('')}
            </div>`;
          })();

      const totalCost = this.turns.reduce((s, t) => s + (Number.isFinite(t.costUsd) ? t.costUsd : 0), 0);
      const totalSaved = this.turns.reduce((s, t) => s + (Number.isFinite(t.savedUsd) ? t.savedUsd : 0), 0);
      const hasCost = this.turns.some(t => Number.isFinite(t.costUsd));
      this.host.innerHTML = `
        <div class="agy-kit-section-card" style="gap:7px">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-mono text-muted-foreground truncate" title="${hasCost ? `累计等效费用 ${fmtUsd(totalCost)} · 缓存节省 ${fmtUsd(totalSaved)}` : ''}">共 ${this.stats.turns || this.turns.length} 轮 · 均速 <strong class="font-medium" style="color:${speedColor(avgSpdNum)}">${avgSpd}</strong> · 首字 <strong class="text-foreground font-medium">${avgTtft}</strong>${hasCost ? ` · <strong class="text-foreground font-medium">${fmtUsd(totalCost)}</strong>` : ''}</span>
            <div role="group" aria-label="调用明细视图" class="flex rounded-full p-0.5 bg-secondary shrink-0">
              ${segBtn('data-agy-call-view', 'steps', '按步', this.view === 'steps')}
              ${segBtn('data-agy-call-view', 'models', '按模型', this.view === 'models')}
            </div>
          </div>
          ${this.view === 'steps' ? `
          <div class="flex items-center justify-between gap-2 pt-0.5">
            <div class="flex items-center gap-1 overflow-x-auto" style="scrollbar-width:none">
              ${chip('all', '全部')}
              ${chip('slowSpeed', '慢速')}
              ${chip('slowTtft', '慢首字')}
              ${chip('lowCache', '低缓存')}
              ${chip('compressed', '压缩')}
            </div>
            <div role="group" aria-label="调用明细排序" class="flex rounded-full p-0.5 bg-secondary shrink-0">
              ${segBtn('data-agy-call-sort', 'latest', '最新', this.sort === 'latest')}
              ${segBtn('data-agy-call-sort', 'slowest', '最慢', this.sort === 'slowest')}
              ${segBtn('data-agy-call-sort', 'tokens', '高耗', this.sort === 'tokens')}
            </div>
          </div>` : ''}
        </div>
        ${bodyHtml}`;

      for (const btn of this.host.querySelectorAll('[data-agy-call-view]')) {
        btn.onclick = (e) => { e.stopPropagation(); this.view = btn.dataset.agyCallView; this.render(); };
      }
      for (const btn of this.host.querySelectorAll('[data-agy-call-filter]')) {
        btn.onclick = (e) => { e.stopPropagation(); this.filter = btn.dataset.agyCallFilter; this.render(); };
      }
      for (const btn of this.host.querySelectorAll('[data-agy-call-sort]')) {
        btn.onclick = (e) => { e.stopPropagation(); this.sort = btn.dataset.agyCallSort; this.render(); };
      }
      for (const row of this.host.querySelectorAll('[data-agy-call-row]')) {
        const toggle = (e) => {
          e.stopPropagation();
          const idx = Number(row.dataset.agyCallRow);
          if (this.expanded.has(idx)) this.expanded.delete(idx);
          else this.expanded.add(idx);
          this.render();
        };
        row.onclick = toggle;
        row.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(e); } };
      }
    }

    destroy() {
      this.expanded.clear();
      if (this.host) this.host.innerHTML = '';
    }
  }

  if (typeof module === 'object' && module.exports) module.exports = CallsPanel;
  else ns.__AGY_KIT_CALLS_PANEL__ = CallsPanel;
})(typeof window === 'object' ? window : globalThis);
