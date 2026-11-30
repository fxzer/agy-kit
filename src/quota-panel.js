/* HUD 模型配额池渲染：默认同心双圆环，可选按时间窗口聚合进度条。 */
(function (root) {
  'use strict';
  const WINDOWS = [
    { key: '5h', title: '5 小时限额' },
    { key: 'weekly', title: '每周限额' }
  ];
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const clampPercent = v => Math.min(100, Math.max(0, Number(v) || 0));
  const shortName = n => /argon/i.test(n) ? 'Argon' : /claude|gpt/i.test(n) ? 'Claude/GPT' : /gemini/i.test(n) ? 'Gemini' : n;
  const shortTime = s => !s || s === '未上报重置时间' ? '--' : String(s).replace(/后重置$/, '').replace('天', 'd').replace('小时', 'h').replace(/分钟|分/, 'm').trim();
  const statusColor = (percent, fallback) => (percent <= 20 ? '#e5484d' : (percent <= 50 ? '#d97706' : fallback));

  function renderBarRow({ name, fullName, isCurrent, percent, percentRounded, resetCountdown, windowTitle }) {
    const p = clampPercent(percent);
    const r = clampPercent(percentRounded);
    const color = statusColor(p, '#017ACC');
    const rawCountdown = resetCountdown || '未上报重置时间';
    const shortCountdown = shortTime(rawCountdown);
    const tip = `${fullName} · ${windowTitle}: 剩余 ${p}% · ${rawCountdown}`;
    const dotColor = isCurrent ? '#017ACC' : 'transparent';
    const labelPrefix = windowTitle.includes('5') ? '5h' : '周限';
    return `
      <div data-agy-quota-bar="true" data-window="${esc(windowTitle)}" class="flex flex-col gap-1.5" title="${esc(tip)}">
        <div class="flex items-center justify-between gap-2 leading-tight">
          <span class="flex items-center gap-1.5 min-w-0">
            <span style="width:6px;height:6px;border-radius:9999px;background:${dotColor};flex:none" aria-hidden="true"></span>
            <span class="truncate ${isCurrent ? 'font-medium text-foreground' : 'text-foreground/85'}" style="font-size:0.75rem">${labelPrefix} (${esc(name)})</span>
          </span>
          <span class="flex items-center gap-1 font-mono tabular-nums shrink-0 text-muted-foreground" style="font-size:0.6875rem">
            <span>${esc(rawCountdown)}</span>
            <span aria-hidden="true" class="opacity-50">·</span>
            <span class="text-foreground/90 font-medium">剩余 ${r}%</span>
          </span>
        </div>
        <div class="w-full rounded-full overflow-hidden" style="height:6px;background:rgba(120,120,128,.22)">
          ${r > 0 ? `<div data-agy-quota-fill="true" class="rounded-full transition-all" style="width:${r}%;height:100%;background:${color}"></div>` : ''}
        </div>
      </div>`;
  }

  function renderBars(quota) {
    const sections = WINDOWS.map(({ key, title }) => {
      const items = quota.groups
        .map(g => ({ group: g, bucket: g.buckets?.find(b => b.window === key) }))
        .filter(entry => entry.bucket);
      if (!items.length) return '';
      return `
        <div data-agy-quota-group="${key}" class="flex flex-col gap-1.5">
          <div class="font-medium text-foreground/85" style="font-size:0.6875rem;line-height:1.2">${title}</div>
          <div class="flex flex-col gap-1.5">
            ${items.map(({ group, bucket }) => renderBarRow({
              name: shortName(group.name),
              fullName: group.name,
              isCurrent: group.name === quota.matchedGroup,
              percent: bucket.percent,
              percentRounded: bucket.percentRounded,
              resetCountdown: bucket.resetCountdown,
              windowTitle: title
            })).join('')}
          </div>
        </div>`;
    }).filter(Boolean);
    return `<div class="flex flex-col gap-2.5">${sections.join('')}</div>`;
  }

  function renderRings(quota) {
    return `<div style="display:grid;grid-template-columns:repeat(${Math.min(3, quota.groups.length)},minmax(0,1fr));gap:6px">
      ${quota.groups.map(g => {
        const isCurrent = g.name === quota.matchedGroup;
        const b5h = g.buckets.find(b => b.window === '5h');
        const bWk = g.buckets.find(b => b.window === 'weekly');
        const p5h = b5h ? clampPercent(b5h.percent) : null;
        const pWk = bWk ? clampPercent(bWk.percent) : null;
        const r5h = b5h ? clampPercent(b5h.percentRounded) : null;
        const rWk = bWk ? clampPercent(bWk.percentRounded) : null;
        // 内环 (5h): 主色调 #017ACC；外环 (1w): 同调冷青绿 #019E86（亮度权重与主色对齐）；警戒红/琥珀橙
        const colWk = pWk !== null ? statusColor(pWk, '#019E86') : '#71717a';
        const col5h = p5h !== null ? statusColor(p5h, '#017ACC') : '#71717a';
        // 放大至 60px：外环 r=24.5 (周长 153.94)，内环 r=17 (周长 106.81，内净径 31.2px)
        const cOut = 153.94, cIn = 106.81;
        const dashOut = rWk > 0 ? `${((rWk / 100) * cOut).toFixed(1)} ${cOut}` : '0 153.94';
        const dashIn = r5h > 0 ? `${((r5h / 100) * cIn).toFixed(1)} ${cIn}` : '0 106.81';
        const centerVal = b5h ? b5h.percentRounded : (bWk ? bWk.percentRounded : 0);
        const centerLabel = b5h ? '5h' : '1w';
        const cardStyle = isCurrent
          ? 'border:1px solid rgba(1,122,204,.58);background:rgba(1,122,204,.09);'
          : 'border:1px solid rgba(120,120,128,.22);background:rgba(120,120,128,.05);';
        const tooltip = [
          g.name,
          b5h ? `内环 (5h): ${b5h.percent}% · ${shortTime(b5h.resetCountdown)}` : '内环 (5h): 无',
          bWk ? `外环 (1w): ${bWk.percent}% · ${shortTime(bWk.resetCountdown)}` : '外环 (1w): 无'
        ].filter(Boolean).join('\n');
        return `
          <div class="rounded-xl px-1.5 pt-1.5 pb-2 flex flex-col items-center gap-1" style="${cardStyle}" title="${esc(tooltip)}">
            <!-- 居中标题行 -->
            <div class="flex items-center justify-center gap-1 w-full font-medium text-foreground/90 truncate leading-tight" style="font-size:0.625rem">
              ${isCurrent ? '<span style="width:6px;height:6px;border-radius:9999px;background:#017ACC;flex:none"></span>' : ''}
              <span class="truncate">${esc(shortName(g.name))}</span>
            </div>

            <!-- 放大版同心双圆环 (60×60px，间距缩减、内径 31.2px) -->
            <div style="position:relative;width:60px;height:60px;margin:1px 0">
              <svg viewBox="0 0 60 60" width="60" height="60" aria-hidden="true">
                <!-- 外环底轨与周额度 (1w) -->
                <circle cx="30" cy="30" r="24.5" fill="none" stroke="${bWk ? 'rgba(120,120,128,.18)' : 'rgba(120,120,128,.08)'}" stroke-width="2.8" ${bWk ? '' : 'stroke-dasharray="2 2"'} />
                ${rWk > 0 ? `<circle cx="30" cy="30" r="24.5" fill="none" stroke="${colWk}" stroke-width="2.8" stroke-linecap="round" stroke-dasharray="${dashOut}" transform="rotate(-90 30 30)" />` : ''}
                <!-- 内环底轨与 5h 额度 (Argon 无 5h 则显示浅虚线) -->
                <circle cx="30" cy="30" r="17" fill="none" stroke="${b5h ? 'rgba(120,120,128,.18)' : 'rgba(120,120,128,.08)'}" stroke-width="3" ${b5h ? '' : 'stroke-dasharray="2 2"'} />
                ${r5h > 0 ? `<circle cx="30" cy="30" r="17" fill="none" stroke="${col5h}" stroke-width="3" stroke-linecap="round" stroke-dasharray="${dashIn}" transform="rotate(-90 30 30)" />` : ''}
              </svg>
              <!-- 双环圆心主读数 -->
              <div style="position:absolute;inset:0;padding-top:2px;display:flex;flex-direction:column;align-items:center;justify-content:center;line-height:1;pointer-events:none">
                <span class="font-mono font-bold text-foreground tabular-nums" style="font-size:9.5px;line-height:1;letter-spacing:-0.3px">${centerVal}%</span>
                <span class="text-muted-foreground/75 font-mono" style="font-size:7.5px;line-height:1;margin-top:1.5px">${centerLabel}</span>
              </div>
            </div>

            <!-- 统一对齐数据行 (方案 A: 内环/外环对齐) -->
            <div class="flex flex-col gap-0.5 w-full font-mono tabular-nums pt-0.5" style="font-size:0.5625rem">
              ${b5h ? `
                <div class="flex items-center justify-between gap-0.5" title="内环 (5h): ${b5h.percent}% · ${shortTime(b5h.resetCountdown)}">
                  <span class="flex items-center gap-1 min-w-0">
                    <span style="width:4.5px;height:4.5px;border-radius:9999px;background:${col5h};flex:none"></span>
                    <span class="text-muted-foreground truncate">内环(5h)</span>
                  </span>
                  <span class="font-medium text-foreground/90 shrink-0">${b5h.percentRounded}% · ${shortTime(b5h.resetCountdown)}</span>
                </div>
              ` : `
                <div class="flex items-center justify-between gap-0.5 opacity-0 select-none pointer-events-none" aria-hidden="true">
                  <span class="flex items-center gap-1"><span style="width:4.5px;height:4.5px"></span><span>占位</span></span>
                  <span>--</span>
                </div>
              `}
              <div class="flex items-center justify-between gap-0.5" title="${bWk ? `外环 (1w): ${bWk.percent}% · ${shortTime(bWk.resetCountdown)}` : '外环 (1w): 无'}">
                <span class="flex items-center gap-1 min-w-0">
                  <span style="width:4.5px;height:4.5px;border-radius:9999px;background:${colWk};flex:none"></span>
                  <span class="text-muted-foreground truncate">外环(1w)</span>
                </span>
                <span class="font-medium text-foreground/90 shrink-0">${bWk ? `${bWk.percentRounded}% · ${shortTime(bWk.resetCountdown)}` : '--'}</span>
              </div>
            </div>
          </div>`;
      }).join('')}
    </div>`;
  }

  function render(telemetry, quotaDisplay = 'ring') {
    const quota = telemetry?.quota || {};
    if (quota.groups?.length) {
      return quotaDisplay === 'bar' ? renderBars(quota) : renderRings(quota);
    }
    if (quotaDisplay === 'bar' && telemetry?.quotaReady) {
      const label = quota.windowLabel || '5h 限额';
      return `<div class="flex flex-col gap-1.5">
        <div class="font-medium text-foreground/85" style="font-size:0.6875rem;line-height:1.2">${esc(label)}</div>
        ${renderBarRow({
          name: telemetry.modelName || '当前模型',
          fullName: telemetry.modelName || '当前模型',
          isCurrent: true,
          percent: quota.percent,
          percentRounded: quota.percentRounded ?? Math.round(Number(quota.percent) || 0),
          resetCountdown: quota.resetCountdown,
          windowTitle: label
        })}
      </div>`;
    }
    return `
      <div class="flex items-center justify-between text-xs">
        <span class="text-muted-foreground">当前模型 · ${esc(quota.windowLabel || '5h 限额')}</span>
        <span class="font-mono text-sky-500 font-medium">${telemetry?.quotaReady ? `${quota.percent}% · ${esc(quota.resetCountdown)}` : '等待宿主数据'}</span>
      </div>`;
  }

  const api = { render, renderBars, renderRings };
  const ns = root[Symbol.for('agy.kit')] || root;
  if (typeof module === 'object' && module.exports) module.exports = api;
  else ns.__AGY_KIT_QUOTA_PANEL__ = api;
})(typeof window === 'object' ? window : globalThis);
