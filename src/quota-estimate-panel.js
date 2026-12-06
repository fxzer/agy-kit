/* 满额估算面板：分池 5h/周限额 API 价值与 Token 反推、模型下钻、跨周期降额基线对比。 */
(function (root) {
  'use strict';
  const ns = root[Symbol.for('agy.kit')] || root;
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const compactTok = v => (ns.__AGY_KIT_USAGE__ || root.__AGY_KIT_USAGE__)?.compact?.(v) ?? String(Math.round(Number(v) || 0));
  function compactTokShort(v) {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) return '0';
    for (const [unit, scale] of [['T', 1e12], ['B', 1e9], ['M', 1e6], ['K', 1e3]]) {
      if (n < scale) continue;
      let r = Number((n / scale).toFixed(1));
      if (n / scale < 1000 && r >= 1000) r = 999.9;
      return `${r}${unit}`;
    }
    return n.toLocaleString();
  }

  function fmtUsd(value, allowCompact = true) {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) return '--';
    if (allowCompact && n >= 1000) return `$${(n / 1000).toFixed(2).replace(/\.?0+$/, '')}K`;
    if (n >= 100) return `$${n.toFixed(1).replace(/\.0$/, '')}`;
    if (n >= 10) return `$${n.toFixed(1)}`;
    return `$${n.toFixed(2)}`;
  }

  function fmtExactUsd(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) return '--';
    return '$' + n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function fmtUnitUsd(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) return '--';
    if (n >= 1) return `$${n.toFixed(2)}/1%`;
    if (n >= 0.01) return `$${n.toFixed(3).replace(/0$/, '')}/1%`;
    return `$${n.toFixed(4)}/1%`;
  }

  function shortCountdown(s) {
    if (!s || s === '未上报重置时间') return '--';
    return String(s).replace(/后重置$/, '').replace('天', 'd').replace('小时', 'h').replace(/分钟|分/, 'm').trim();
  }

  function statusMeta(est) {
    if (est.status === 'ready') {
      if (est.isUnpriced) return { badge: '暂无定价', tone: 'warn', rule: 'formula' };
      if (est.isPartialPricing) return { badge: '部分计价', tone: 'warn', rule: 'formula' };
      if (est.isRough) return { badge: '粗略估算', tone: 'warn', rule: 'tiers' };
      return null;
    }
    const map = {
      low_sample: { badge: '样本不足', tone: 'neutral', rule: 'tiers', title: '本轮已用不足 5%', hint: '用到 5% 后自动开始估算' },
      idle: { badge: '未启动', tone: 'neutral', rule: 'tiers', title: '本轮尚未开始计时', hint: '发起首次对话后自动统计' },
      stale: { badge: '快照过期', tone: 'warn', rule: 'tiers', title: '配额快照已过期', hint: '请点击右上角刷新按钮更新' },
      no_ledger: { badge: '暂无记录', tone: 'neutral', rule: 'formula', title: '本轮暂无用量记录', hint: '暂未采集到该时间窗内调用' },
      unavailable: { badge: '不可用', tone: 'neutral', rule: 'formula', title: '暂无可用配额窗口', hint: '等待宿主上报配额重置时间' }
    };
    return map[est.status] || map.unavailable;
  }

  function renderDeltaPill(baseline) {
    if (!baseline || baseline.deltaVsPrevPct === null) return '';
    const d = baseline.deltaVsPrevPct;
    const abs = Math.abs(d);
    const arrow = d < 0 ? '↓' : (d > 0 ? '↑' : '≈');
    const color = d <= -10
      ? 'var(--destructive, #ef4444)'
      : (d < -3 ? 'var(--warning, #f59e0b)' : (d >= 10 ? 'var(--success, #10b981)' : 'var(--muted-foreground)'));
    const tip = `较上轮 (${baseline.prevRange}): ${fmtExactUsd(baseline.prevFullUsd)} (${d > 0 ? '+' : ''}${d}%) · 近 ${baseline.sampleCount} 轮均值 ${fmtExactUsd(baseline.avgFullUsd)}`;
    return `<span class="agy-kit-est-delta tabular-nums" title="${esc(tip)}" style="color:${color};background:color-mix(in srgb,${color} 13%,transparent);border:1px solid color-mix(in srgb,${color} 30%,transparent)">${arrow}${abs < 1 ? '0' : abs.toFixed(0)}%</span>`;
  }

  function renderLiveSummary(data, telemetry) {
    const list = data?.estimates || [];
    if (!list.length) return '';
    const matchedKey = (() => {
      const g = String(telemetry?.quota?.matchedGroup || '').toLowerCase();
      if (/argon/.test(g)) return 'argon';
      if (/carbon/.test(g)) return 'carbon';
      if (/claude|gpt/.test(g)) return 'claude';
      if (/gemini/.test(g)) return 'gemini';
      return list[0].familyKey;
    })();
    const poolItems = list.filter(e => e.familyKey === matchedKey);
    const targets = poolItems.length ? poolItems : list.slice(0, 2);
    const chips = targets.map(est => {
      const winTag = est.window === 'weekly' ? '周' : '5h';
      if (est.status === 'ready') {
        const val = est.isUnpriced ? compactTokShort(est.impliedFullTokens) : `${est.isPartialPricing ? '≥' : '≈'}${fmtUsd(est.impliedFullUsd)}`;
        const tok = est.isUnpriced ? '' : ` · ${compactTokShort(est.impliedFullTokens)}`;
        const delta = est.baseline?.deltaVsPrevPct !== null && est.baseline?.deltaVsPrevPct !== undefined
          ? ` <span style="color:${est.baseline.deltaVsPrevPct <= -10 ? 'var(--destructive,#ef4444)' : (est.baseline.deltaVsPrevPct >= 10 ? 'var(--success,#10b981)' : 'var(--muted-foreground)')}">${est.baseline.deltaVsPrevPct < 0 ? '↓' : '↑'}${Math.abs(est.baseline.deltaVsPrevPct).toFixed(0)}%</span>`
          : '';
        return `<span class="font-mono tabular-nums">${winTag} <strong class="text-foreground font-medium">${val}</strong>${tok}${delta}</span>`;
      }
      if (est.status === 'low_sample') return `<span class="font-mono text-muted-foreground">${winTag} 已用${est.usedPct}%(&lt;5%)</span>`;
      if (est.status === 'idle') return `<span class="font-mono text-muted-foreground">${winTag} 未启动</span>`;
      return `<span class="font-mono text-muted-foreground">${winTag} --</span>`;
    });

    return `
      <div data-agy-quota-preview style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding-top:7px;margin-top:2px;border-top:1px solid color-mix(in srgb,var(--border,rgba(120,120,128,.22)) 48%,transparent);font-size:0.6875rem">
        <span class="flex items-center gap-2 min-w-0 truncate text-muted-foreground" title="当前匹配配额池 100% 满额等效估值（点击右侧查看全池对比与模型明细）">
          <span class="shrink-0" style="color:var(--primary,var(--cta,#007acc));font-size:0.65rem">满额</span>
          <span class="flex items-center gap-2 truncate">${chips.join('<span class="opacity-40">·</span>')}</span>
        </span>
        <button type="button" data-agy-open-estimate class="shrink-0 cursor-pointer transition-colors" style="border:0;background:transparent;padding:0;font-size:0.6875rem;color:var(--primary,var(--cta,#007acc));font-weight:500">对比 ›</button>
      </div>`;
  }

  class QuotaEstimatePanel {
    constructor(host, callbacks = {}) {
      this.host = host;
      this.callbacks = callbacks;
      this.data = null;
      this.error = '';
      this.loading = false;
      this.expanded = new Set();
      this.rulesOpen = false;
      this.rulesFocus = null;
      this.alive = true;
    }

    setData(data, error = '') {
      this.data = data;
      this.error = error;
      this.loading = false;
      this.render();
    }

    setLoading(loading) {
      this.loading = loading;
      if (loading && !this.data) this.render();
    }

    buildMarkdown(estimates) {
      const lines = ['## Antigravity 配额满额等效估算', ''];
      lines.push('| 配额池 | 周期 | 进度 | 满额 API 价值 | 满额 Token | 单步成本 | 缓存命中 | 较上轮 |');
      lines.push('| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: |');
      for (const e of estimates) {
        const win = e.window === 'weekly' ? '周限' : '5h';
        const prog = e.usedPct !== null ? `已用 ${e.usedPct}%` : '--';
        const usd = e.status === 'ready' && !e.isUnpriced ? `${e.isPartialPricing ? '≥' : '≈'}${fmtExactUsd(e.impliedFullUsd)}` : (statusMeta(e)?.badge || '--');
        const tok = e.status === 'ready' ? `≈${compactTok(e.impliedFullTokens)}` : '--';
        const unit = e.status === 'ready' && e.usdPerPercent !== null ? fmtUnitUsd(e.usdPerPercent) : '--';
        const cache = e.cacheRatePct !== null ? `${e.cacheRatePct}%` : '--';
        const delta = e.baseline?.deltaVsPrevPct !== null && e.baseline?.deltaVsPrevPct !== undefined
          ? `${e.baseline.deltaVsPrevPct > 0 ? '+' : ''}${e.baseline.deltaVsPrevPct}%`
          : '--';
        lines.push(`| ${e.familyTitle} | ${win} | ${prog} | ${usd} | ${tok} | ${unit} | ${cache} | ${delta} |`);
      }
      return lines.join('\n');
    }

    renderCard(est) {
      const meta = statusMeta(est);
      const isReady = est.status === 'ready';
      const isWarn = isReady ? (est.isRough || est.isPartialPricing || est.isUnpriced) : est.status === 'stale';
      const open = this.expanded.has(est.id);
      const winColor = est.window === 'weekly' ? '#019E86' : 'var(--primary, var(--cta, #017ACC))';
      const fillColor = isWarn ? 'var(--warning, #d97706)' : (isReady ? winColor : 'var(--muted-foreground, #71717a)');
      const badgeTone = meta?.tone === 'warn'
        ? 'color:var(--warning,#d97706);background:color-mix(in srgb,var(--warning,#f59e0b) 14%,transparent);border-color:color-mix(in srgb,var(--warning,#f59e0b) 35%,transparent)'
        : 'color:var(--muted-foreground);background:color-mix(in srgb,var(--secondary,rgba(120,120,128,.16)) 70%,transparent);border-color:color-mix(in srgb,var(--border,rgba(120,120,128,.22)) 70%,transparent)';

      const headerRight = meta
        ? `<button type="button" data-est-rule="${meta.rule}" class="agy-kit-est-badge" style="${badgeTone}" title="点击查看估算说明">${meta.badge}</button>`
        : (est.windowRange ? `<span class="font-mono text-muted-foreground tabular-nums" style="font-size:0.625rem">${esc(est.windowRange)}</span>` : '');

      let bodyHtml = '';
      if (isReady) {
        if (est.isUnpriced) {
          bodyHtml = `
            <div class="agy-kit-est-kpi">
              <div>
                <div class="font-mono font-semibold text-foreground tabular-nums" style="font-size:1.22rem;line-height:1.15"><span class="text-muted-foreground font-normal" style="font-size:0.85rem">≈</span>${compactTokShort(est.impliedFullTokens)}</div>
                <div class="text-muted-foreground" style="font-size:0.625rem;margin-top:2px">满额 Token</div>
              </div>
              <div style="text-align:right">
                <div class="text-muted-foreground font-medium" style="font-size:0.75rem;line-height:1.4">暂缺定价</div>
                <div class="text-muted-foreground" style="font-size:0.625rem;margin-top:2px">API 价值</div>
              </div>
            </div>`;
        } else {
          const exactTip = `${est.isPartialPricing ? '≥ ' : '≈ '}${fmtExactUsd(est.impliedFullUsd)} · 单步 ${fmtUnitUsd(est.usdPerPercent)} · 净新 ${compactTok(est.impliedFullNetTokens)} (${est.requests} 次请求)`;
          bodyHtml = `
            <div class="agy-kit-est-kpi">
              <div class="min-w-0">
                <div class="flex items-baseline gap-1.5 min-w-0" title="${esc(exactTip)}">
                  <span class="font-mono font-semibold text-foreground tabular-nums truncate" style="font-size:1.22rem;line-height:1.15"><span class="text-muted-foreground font-normal" style="font-size:0.85rem">${est.isPartialPricing ? '≥' : '≈'}</span>${fmtUsd(est.impliedFullUsd)}</span>
                  ${renderDeltaPill(est.baseline)}
                </div>
                <div class="text-muted-foreground" style="font-size:0.625rem;margin-top:2px">满额价值</div>
              </div>
              <div style="text-align:right" class="min-w-0" title="精确满额约 ${compactTok(est.impliedFullTokens)} · 剔除缓存净新 Token 约 ${compactTok(est.impliedFullNetTokens)}">
                <div class="font-mono font-semibold text-foreground tabular-nums" style="font-size:1.02rem;line-height:1.25"><span class="text-muted-foreground font-normal" style="font-size:0.75rem">≈</span>${compactTokShort(est.impliedFullTokens)}</div>
                <div class="text-muted-foreground" style="font-size:0.625rem;margin-top:2px">满额 Token</div>
              </div>
            </div>`;
        }
      } else {
        bodyHtml = `
          <div class="agy-kit-est-guard">
            <div class="text-foreground font-medium" style="font-size:0.72rem;line-height:1.3">${esc(meta?.title || '暂不可用')}</div>
            <div class="text-muted-foreground" style="font-size:0.625rem;line-height:1.35">${esc(meta?.hint || '')}</div>
          </div>`;
      }

      const progressHtml = est.usedPct !== null ? `
        <div class="flex flex-col gap-1">
          <div style="height:3.5px;border-radius:9999px;background:var(--secondary,rgba(120,120,128,.22));overflow:hidden">
            ${est.usedPct > 0 ? `<div style="width:${est.usedPct}%;height:100%;border-radius:9999px;background:${fillColor};transition:width 0.2s ease"></div>` : ''}
          </div>
          <div class="flex items-center justify-between gap-1 font-mono tabular-nums text-muted-foreground" style="font-size:0.625rem">
            <span>已用 ${est.usedPct}%</span>
            <span>${isReady && est.cacheRatePct !== null ? `缓存 ${est.cacheRatePct}%` : esc(shortCountdown(est.resetCountdown))}</span>
          </div>
        </div>` : '';

      const formulaTip = isReady ? (est.isUnpriced ? `${compactTok(est.poolTokens)} ÷ ${est.usedPct}%` : `${fmtUsd(est.spentUsd, false)} ÷ ${est.usedPct}%`) : '';
      const formulaText = isReady
        ? (est.isUnpriced ? `实耗 ${compactTokShort(est.poolTokens)}` : `实耗 ${est.isPartialPricing ? '≥' : ''}${fmtUsd(est.spentUsd, false)}`)
        : (est.status === 'idle' ? '尚未计时' : (est.status === 'stale' ? '需要刷新配额' : shortCountdown(est.resetCountdown)));

      const canExpand = (isReady && (est.modelBreakdown?.length > 0 || est.topSessions?.length > 0 || est.usdPerPercent !== null)) || (est.baseline?.history?.length > 0);

      const drilldownHtml = open ? `
        <div class="agy-kit-est-drawer">
          ${isReady ? `
          <div class="flex items-center justify-between gap-2 font-mono tabular-nums text-muted-foreground" style="font-size:0.6rem">
            <span>${esc(formulaTip)}</span>
            <span>${est.usdPerPercent !== null ? `${fmtUnitUsd(est.usdPerPercent)} · ` : ''}净 ${compactTok(est.impliedFullNetTokens)}</span>
          </div>` : ''}
          ${est.modelBreakdown?.length ? `
          <div class="flex flex-col gap-1 ${isReady ? 'pt-1 border-t border-border/35' : ''}">
            <div class="flex items-center justify-between text-muted-foreground" style="font-size:0.6rem">
              <span>本轮模型贡献 (${est.requests} 次)</span>
              <span>重置：${esc(shortCountdown(est.resetCountdown))}</span>
            </div>
            ${est.modelBreakdown.slice(0, 4).map(m => `
              <div class="flex items-center justify-between gap-2 font-mono tabular-nums" style="font-size:0.625rem">
                <span class="truncate text-foreground/90 font-sans" title="${esc(m.model)}">${esc(m.model)}</span>
                <span class="shrink-0 text-muted-foreground">${compactTok(m.tokens)} · ${m.priced ? fmtUsd(m.spentUsd, false) : '未定价'} <span class="text-foreground/80">(${m.sharePct}%)</span></span>
              </div>`).join('')}
          </div>` : ''}
          ${est.topSessions?.length ? `
          <div class="flex flex-col gap-1 pt-1.5 mt-1 border-t border-border/35">
            <div class="text-muted-foreground" style="font-size:0.6rem">高耗会话归因</div>
            ${est.topSessions.slice(0, 2).map(s => `
              <div class="flex items-center justify-between gap-2 font-mono tabular-nums" style="font-size:0.625rem" title="${esc(s.project ? `${s.project} · ${s.title}` : s.title)}">
                <span class="truncate text-foreground/90 font-sans">${esc(s.title)}${s.project ? ` <span class="text-muted-foreground">(${esc(s.project)})</span>` : ''}</span>
                <span class="shrink-0 text-muted-foreground">${s.priced ? fmtUsd(s.spentUsd, false) : compactTok(s.tokens)} <span class="text-foreground/80">(${s.sharePct}%)</span></span>
              </div>`).join('')}
          </div>` : ''}
          ${est.baseline?.history?.length ? `
          <div class="flex flex-col gap-1 ${(est.modelBreakdown?.length || est.topSessions?.length) ? 'pt-1.5 mt-1 border-t border-border/35' : ''}">
            <div class="text-muted-foreground" style="font-size:0.6rem">近期同池历史基线</div>
            ${est.baseline.history.map(h => `
              <div class="flex items-center justify-between gap-2 font-mono tabular-nums text-muted-foreground" style="font-size:0.6rem">
                <span>${esc(h.windowRange)} · 用${h.usedPct}%</span>
                <span><strong class="text-foreground/85 font-medium">${fmtUsd(h.impliedFullUsd)}</strong> · ${compactTok(h.impliedFullTokens)}${h.cacheRatePct !== null ? ` · 缓${h.cacheRatePct}%` : ''}</span>
              </div>`).join('')}
          </div>` : ''}
        </div>` : '';

      return `
        <div data-est-card="${esc(est.id)}" class="agy-kit-est-card ${isReady ? 'is-ready' : 'is-muted'}">
          <div class="flex items-center justify-between gap-1.5 min-w-0">
            <span class="flex items-center gap-1.5 min-w-0">
              <span class="font-medium text-foreground truncate" style="font-size:0.75rem">${esc(est.familyTitle)}</span>
              <span class="rounded px-1.5 py-0.5 font-mono shrink-0" style="font-size:0.58rem;line-height:1.1;background:color-mix(in srgb,${winColor} 14%,transparent);color:${winColor}">${est.window === 'weekly' ? '周限' : '5h'}</span>
            </span>
            <span class="shrink-0">${headerRight}</span>
          </div>
          ${bodyHtml}
          ${progressHtml}
          <div class="agy-kit-est-foot">
            <span class="font-mono text-muted-foreground truncate tabular-nums" style="font-size:0.625rem" title="${esc(formulaTip || formulaText)}">${esc(formulaText)}</span>
            <span class="flex items-center gap-2 shrink-0">
              ${canExpand ? `<button type="button" data-est-expand="${esc(est.id)}" class="agy-kit-est-link">${open ? '收起 ▴' : '明细 ▾'}</button>` : ''}
            </span>
          </div>
          ${drilldownHtml}
        </div>`;
    }

    render() {
      if (!this.host) return;
      if (this.loading && !this.data) {
        this.host.innerHTML = `<div class="agy-kit-section-card" style="min-height:220px;justify-content:center;align-items:center;color:var(--muted-foreground);font-size:0.75rem">正在汇总各配额池满额估值…</div>`;
        return;
      }
      if (this.error) {
        this.host.innerHTML = `<div class="agy-kit-section-card" style="min-height:180px;justify-content:center;align-items:center;gap:8px"><span class="text-xs text-rose-500">${esc(this.error)}</span></div>`;
        return;
      }
      const estimates = this.data?.estimates || [];
      if (!estimates.length) {
        this.host.innerHTML = `<div class="agy-kit-section-card" style="min-height:200px;justify-content:center;align-items:center;text-align:center;color:var(--muted-foreground);font-size:0.75rem">暂无可估算的配额池，请确认已开启「模型配额」并等待宿主返回配额数据</div>`;
        return;
      }

      const rulesHtml = this.rulesOpen ? `
        <div data-est-rules-box class="agy-kit-section-card" style="gap:6px;border-color:color-mix(in srgb,var(--primary,var(--cta,#007acc)) 38%,transparent);background:color-mix(in srgb,var(--primary,var(--cta,#007acc)) 6%,var(--background))">
          <div class="flex items-center justify-between">
            <span class="text-xs font-medium text-foreground">估算说明</span>
            <button type="button" data-est-rules-close aria-label="关闭" title="关闭" class="inline-flex items-center justify-center rounded-full text-muted-foreground hover:text-foreground cursor-pointer transition-colors" style="width:20px;height:20px;border:0;background:transparent;font-size:0.75rem;line-height:1">✕</button>
          </div>
          <div class="${this.rulesFocus === 'formula' ? 'text-foreground' : 'text-muted-foreground'}" style="font-size:0.6875rem;line-height:1.45">
            <strong>1. 算法：</strong><code>已花金额 ÷ 已用比例</code>（如花 $5 用掉 34%，满额约 $15），仅统计本机记录。
          </div>
          <div class="${this.rulesFocus === 'tiers' ? 'text-foreground' : 'text-muted-foreground'}" style="font-size:0.6875rem;line-height:1.45">
            <strong>2. 准不准：</strong><code>0%</code> 未开始 · <code>1%~4%</code> 暂不算 · <code>5%~14%</code> 粗略参考 · <code>≥15%</code> 稳定并留存对比。
          </div>
          <div class="text-muted-foreground" style="font-size:0.6875rem;line-height:1.45">
            <strong>3. 看降额：</strong>重点盯<strong>满额价值（$）</strong>；缓存高时总 Token 虚大，看「明细」里的<strong>净 Token</strong> 更准。
          </div>
        </div>` : '';

      this.host.innerHTML = `
        <div style="display:flex;flex-direction:column;gap:8px">
          <div class="flex items-center justify-between gap-2 px-0.5">
            <span class="text-muted-foreground truncate" style="font-size:0.6875rem">本机记录推算</span>
            <div class="flex items-center gap-1.5 shrink-0">
              <button type="button" data-est-rules-toggle class="rounded-full px-2 py-0.5 text-xs cursor-pointer transition-colors" style="border:1px solid var(--border);background:${this.rulesOpen ? 'var(--secondary)' : 'var(--background)'};color:var(--foreground);font-size:0.65rem">口径说明</button>
              <button type="button" data-est-copy class="rounded-full px-2 py-0.5 text-xs cursor-pointer transition-colors" style="border:1px solid var(--border);background:var(--background);color:var(--foreground);font-size:0.65rem">复制估值</button>
            </div>
          </div>
          ${rulesHtml}
          <div class="agy-kit-est-grid">
            ${estimates.map(e => this.renderCard(e)).join('')}
          </div>
        </div>`;

      this.host.querySelector('[data-est-rules-toggle]')?.addEventListener('click', e => {
        e.stopPropagation();
        this.rulesOpen = !this.rulesOpen;
        this.rulesFocus = null;
        this.render();
      });
      this.host.querySelector('[data-est-rules-close]')?.addEventListener('click', e => {
        e.stopPropagation();
        this.rulesOpen = false;
        this.render();
      });
      for (const b of this.host.querySelectorAll('[data-est-rule]')) {
        b.addEventListener('click', e => {
          e.stopPropagation();
          this.rulesOpen = true;
          this.rulesFocus = b.dataset.estRule || null;
          this.render();
        });
      }
      for (const b of this.host.querySelectorAll('[data-est-expand]')) {
        b.addEventListener('click', e => {
          e.stopPropagation();
          const id = b.dataset.estExpand;
          if (this.expanded.has(id)) this.expanded.delete(id);
          else this.expanded.add(id);
          this.render();
        });
      }
      const copyBtn = this.host.querySelector('[data-est-copy]');
      if (copyBtn) {
        copyBtn.addEventListener('click', async e => {
          e.stopPropagation();
          const md = this.buildMarkdown(estimates);
          try { if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) await navigator.clipboard.writeText(md); } catch {}
          copyBtn.textContent = '✓ 已复制';
          setTimeout(() => { if (this.alive && copyBtn.isConnected) copyBtn.textContent = '复制估值'; }, 1800);
        });
      }
    }

    destroy() {
      this.alive = false;
      this.expanded.clear();
      if (this.host) this.host.innerHTML = '';
    }
  }

  QuotaEstimatePanel.renderLiveSummary = renderLiveSummary;
  if (typeof module === 'object' && module.exports) module.exports = QuotaEstimatePanel;
  else ns.__AGY_KIT_QUOTA_ESTIMATE_PANEL__ = QuotaEstimatePanel;
})(typeof window === 'object' ? window : globalThis);
