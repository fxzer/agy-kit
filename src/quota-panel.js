/* HUD 模型配额池渲染：按时间窗口聚合进度条。 */
(function (root) {
  'use strict';
  const WINDOWS = [
    { key: '5h', title: '5 小时限额' },
    { key: 'weekly', title: '每周限额' }
  ];
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const clampPercent = v => Math.min(100, Math.max(0, Number(v) || 0));
  const shortName = n => /argon/i.test(n) ? 'Argon' : /claude|gpt/i.test(n) ? 'Claude/GPT' : /gemini/i.test(n) ? 'Gemini' : n;
  const statusColor = (percent, fallback) => (percent <= 20 ? '#e5484d' : (percent <= 50 ? '#d97706' : fallback));

  function renderBarRow({ name, fullName, isCurrent, percent, percentRounded, resetCountdown, windowTitle }) {
    const p = clampPercent(percent);
    const r = clampPercent(percentRounded);
    const color = statusColor(p, '#017ACC');
    const rawCountdown = resetCountdown || '未上报重置时间';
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

  function render(telemetry) {
    const quota = telemetry?.quota || {};
    if (quota.groups?.length) {
      return renderBars(quota);
    }
    if (telemetry?.quotaReady) {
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
        <span class="font-mono text-sky-500 font-medium">等待宿主数据</span>
      </div>`;
  }

  const api = { render, renderBars };
  const ns = root[Symbol.for('agy.kit')] || root;
  if (typeof module === 'object' && module.exports) module.exports = api;
  else ns.__AGY_KIT_QUOTA_PANEL__ = api;
})(typeof window === 'object' ? window : globalThis);
