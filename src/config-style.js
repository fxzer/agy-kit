(function () {
'use strict';
  const ns = window[Symbol.for('agy.kit')] || window;
  const DEFAULT_CONFIG = {
    modules: {
      capsule: true,          // 顶部标题栏状态胶囊（统一 HUD 入口）
      contextDetailed: true,  // 五色堆叠详细上下文面板
      quotaPool: true,        // 5 小时配额恢复监控
      history: true,
      inlineUndo: false,      // 按需开启原地撤回编辑
      folderStatus: true,     // 折叠项目文件夹状态汇总提示
      recentSection: true     // 侧边栏顶部最近任务（5/10 条）
    }
  };

  class ConfigStore {
    constructor() {
      this.config = this.load();
      this.listeners = new Set();
      this.persist();
    }

    load() {
      const sanitize = (source) => {
        const modules = Object.assign({}, DEFAULT_CONFIG.modules);
        const rawModules = source?.modules && typeof source.modules === 'object' ? source.modules : source;
        if (rawModules && typeof rawModules === 'object') {
          for (const key of Object.keys(DEFAULT_CONFIG.modules)) {
            if (Object.prototype.hasOwnProperty.call(rawModules, key)) modules[key] = rawModules[key];
          }
        }
        return { modules };
      };
      try {
        const disk = (ns.bridgeConfig || window.__AGY_KIT_BRIDGE_CONFIG__)?.settings;
        if (disk?.modules) return sanitize(disk);
        const saved = localStorage.getItem('agy_kit_config');
        if (!saved) return JSON.parse(JSON.stringify(DEFAULT_CONFIG));
        const parsed = JSON.parse(saved);
        return sanitize(parsed);
      } catch (e) {
        return JSON.parse(JSON.stringify(DEFAULT_CONFIG));
      }
    }

    save(next) {
      this.config = Object.assign({}, this.config, next);
      try {
        localStorage.setItem('agy_kit_config', JSON.stringify(this.config));
      } catch (e) {}
      this.persist();
      this.notify();
    }

    persist() {
      if(!(ns.bridgeConfig || window.__AGY_KIT_BRIDGE_CONFIG__))return;
      const client = ns.__AGY_KIT_BRIDGE_CLIENT__ || window.__AGY_KIT_BRIDGE_CLIENT__;
      if(!client)return;
      const snapshot={modules:{...this.config.modules}};
      this.persisting=(this.persisting||Promise.resolve()).catch(()=>{}).then(()=>client.call('/settings',snapshot,10000)).catch(error=>console.warn('[agy-kit] 设置未写入本地：',error.message));
    }

    setModule(key, enabled) {
      const nextModules = Object.assign({}, this.config.modules, { [key]: enabled });
      this.save({ modules: nextModules });
    }

    subscribe(fn) {
      this.listeners.add(fn);
      return () => this.listeners.delete(fn);
    }

    notify() {
      for (const fn of this.listeners) {
        try { fn(this.config); } catch (e) {}
      }
    }
  }

  const store = new ConfigStore();

  // =========================================================================
  // 2. 原生微动效与毛玻璃 HUD 样式
  // =========================================================================
  const STYLES = `
    [id^="agy-kit-capsule-root"]:focus-visible,
    [data-agy-hud-pane="settings"] button:focus-visible { outline:2px solid var(--primary, var(--cta, #007acc)); outline-offset:2px; }
    [data-trend-day],[data-trend-day]:focus,[data-trend-day]:focus-visible,[data-trend-day]:active { outline:none !important; box-shadow:none !important; }

    .agy-kit-capsule {
      font-feature-settings: "tnum" 1;
      border-radius: 9999px !important;
      min-height: 1.75rem;
      background-color: transparent;
      transition: background-color 0.15s ease, opacity 0.15s ease, border-color 0.15s ease;
    }
    .agy-kit-capsule:hover {
      background-color: var(--secondary);
    }
    .agy-kit-capsule-top {
      -webkit-app-region: no-drag;
      min-height: 26px;
      height: 26px;
      padding: 0 11px;
      border: 0;
      background: color-mix(in srgb, var(--secondary, rgba(120,120,128,.14)) 72%, transparent);
    }
    .agy-kit-capsule-top:hover {
      background: var(--secondary, rgba(120,120,128,.24));
    }
    .agy-kit-top-sep {
      width: 1px;
      height: 12px;
      background: color-mix(in srgb, var(--foreground, currentColor) 14%, transparent);
      flex-shrink: 0;
    }
    .agy-kit-kpi-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 6px;
    }
    .agy-kit-kpi-card {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
      gap: 3px;
      padding: 8px 4px;
      border-radius: 10px;
      background: color-mix(in srgb, var(--secondary, rgba(120,120,128,.12)) 58%, transparent);
      border: 1px solid color-mix(in srgb, var(--border, rgba(120,120,128,.22)) 75%, transparent);
      min-width: 0;
    }
    .agy-kit-section-card {
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding: 11px 12px;
      border-radius: 12px;
      background: color-mix(in srgb, var(--secondary, rgba(120,120,128,.12)) 50%, transparent);
      border: 1px solid color-mix(in srgb, var(--border, rgba(120,120,128,.22)) 75%, transparent);
    }
    .agy-kit-hud-tabs {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 3px;
      padding: 3px;
      border-radius: 9999px;
      background: color-mix(in srgb, var(--secondary, rgba(120,120,128,.14)) 70%, transparent);
      border: 1px solid color-mix(in srgb, var(--border, rgba(120,120,128,.2)) 65%, transparent);
    }
    .agy-kit-call-row {
      display: flex;
      flex-direction: column;
      gap: 3px;
      padding: 8px 10px;
      border-radius: 10px;
      cursor: pointer;
      background: color-mix(in srgb, var(--secondary, rgba(120,120,128,.12)) 52%, transparent);
      border: 1px solid color-mix(in srgb, var(--border, rgba(120,120,128,.22)) 75%, transparent);
      transition: background-color 0.15s ease;
    }
    .agy-kit-call-row:hover {
      background: color-mix(in srgb, var(--secondary, rgba(120,120,128,.2)) 80%, transparent);
    }
    .agy-kit-call-compressed {
      border-color: rgba(245, 158, 11, 0.55);
      background: color-mix(in srgb, rgba(245, 158, 11, 0.08) 65%, var(--secondary, rgba(120,120,128,.12)));
    }
    .agy-kit-hud-tab {
      border: 0;
      border-radius: 9999px;
      padding: 4px 8px;
      font-size: 0.72rem;
      font-weight: 500;
      cursor: pointer;
      background: transparent;
      color: var(--muted-foreground);
      transition: background-color 0.15s ease, color 0.15s ease, box-shadow 0.15s ease;
    }
    .agy-kit-hud-tab[aria-selected="true"] {
      background: var(--background);
      color: var(--foreground);
      box-shadow: var(--glass-shadow, 0 1px 3px rgba(0,0,0,.16));
    }
    .agy-kit-hud-reports { min-height: 360px; }
    .agy-kit-hud-reports [data-heatmap] { overflow-x: auto; }
    .agy-kit-hud-reports #agy-kit-reports [data-agy-report-kpis] { gap: 6px !important; }
    .agy-kit-hud-reports #agy-kit-reports [data-agy-report-kpis] .agy-kit-kpi-card { padding: 8px 4px; }
    .agy-kit-hud-popover {
      box-sizing: border-box;
      backdrop-filter: blur(20px) saturate(180%);
      -webkit-backdrop-filter: blur(20px) saturate(180%);
      border-radius: 16px;
      box-shadow: var(--glass-shadow, 0 16px 40px -8px rgba(0, 0, 0, 0.18)), 0 0 0 1px var(--border);
      animation: agyKitFadeIn 0.15s cubic-bezier(0.16, 1, 0.3, 1) forwards;
      transform-origin: bottom center;
    }
    .agy-kit-hud-popover[data-placement="bottom"] {
      transform-origin: top center;
      animation-name: agyKitFadeInDown;
    }
    @keyframes agyKitFadeIn {
      from { opacity: 0; transform: translateY(5px) scale(0.98); }
      to { opacity: 1; transform: translateY(0) scale(1); }
    }
    @keyframes agyKitFadeInDown {
      from { opacity: 0; transform: translateY(-5px) scale(0.98); }
      to { opacity: 1; transform: translateY(0) scale(1); }
    }
    .agy-kit-pulse-dot {
      animation: agyKitBreathe 1.8s infinite ease-in-out;
    }
    .agy-kit-status-pill {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      height: 22px;
      padding: 0 8px;
      border-radius: 9999px;
      font-size: 0.6875rem;
      font-weight: 500;
      line-height: 1;
      border: 1px solid color-mix(in srgb, var(--border, rgba(120,120,128,.22)) 70%, transparent);
      background: color-mix(in srgb, var(--secondary, rgba(120,120,128,.14)) 65%, transparent);
      color: var(--muted-foreground);
      user-select: none;
    }
    .agy-kit-icon-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 22px;
      height: 22px;
      padding: 0;
      border: 1px solid color-mix(in srgb, var(--border, rgba(120,120,128,.22)) 65%, transparent);
      border-radius: 9999px;
      background: color-mix(in srgb, var(--secondary, rgba(120,120,128,.12)) 55%, transparent);
      color: var(--muted-foreground);
      cursor: pointer;
      transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
    }
    .agy-kit-icon-btn:hover:not(:disabled) {
      background: var(--secondary, rgba(120,120,128,.24));
      color: var(--foreground);
    }
    .agy-kit-icon-btn:disabled {
      opacity: 0.6;
      cursor: wait;
    }
    .agy-kit-icon-btn:focus-visible {
      outline: 2px solid var(--primary, var(--cta, #007acc));
      outline-offset: 2px;
    }
    .agy-kit-spin {
      animation: agyKitSpin 0.8s linear infinite;
    }
    @keyframes agyKitSpin {
      from { transform: rotate(0deg); }
      to { transform: rotate(360deg); }
    }
    @keyframes agyKitBreathe {
      0%, 100% { opacity: 0.35; transform: scale(0.9); }
      50% { opacity: 1; transform: scale(1.15); }
    }
    .agy-kit-est-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
    }
    .agy-kit-est-card {
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      gap: 9px;
      min-width: 0;
      padding: 11px 12px 9px;
      border-radius: 12px;
      border: 1px solid color-mix(in srgb, var(--border, rgba(120,120,128,.22)) 78%, transparent);
      background: color-mix(in srgb, var(--secondary, rgba(120,120,128,.12)) 52%, transparent);
      transition: border-color 0.15s ease, background-color 0.15s ease;
    }
    .agy-kit-est-card.is-ready {
      background: color-mix(in srgb, var(--background, transparent) 55%, color-mix(in srgb, var(--secondary, rgba(120,120,128,.14)) 45%, transparent));
    }
    .agy-kit-est-card.is-muted {
      opacity: 0.92;
    }
    .agy-kit-est-badge {
      display: inline-flex;
      align-items: center;
      height: 17px;
      padding: 0 6px;
      border-radius: 9999px;
      border: 1px solid transparent;
      font-size: 0.58rem;
      font-weight: 500;
      line-height: 1;
      cursor: pointer;
    }
    .agy-kit-est-kpi {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 10px;
      align-items: end;
      min-height: 36px;
      padding: 2px 0;
    }
    .agy-kit-est-guard {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
      gap: 2px;
      min-height: 36px;
      padding: 2px 4px;
    }
    .agy-kit-est-delta {
      display: inline-flex;
      align-items: center;
      height: 14px;
      padding: 0 4px;
      border-radius: 9999px;
      font-size: 0.5625rem;
      font-weight: 600;
      line-height: 1;
    }
    .agy-kit-est-foot {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      padding-top: 6px;
      border-top: 1px solid color-mix(in srgb, var(--border, rgba(120,120,128,.22)) 48%, transparent);
    }
    .agy-kit-est-link {
      border: 0;
      background: transparent;
      padding: 0;
      font-size: 0.625rem;
      color: var(--muted-foreground);
      cursor: pointer;
      transition: color 0.12s ease;
    }
    .agy-kit-est-link:hover {
      color: var(--foreground);
    }
    .agy-kit-est-drawer {
      display: flex;
      flex-direction: column;
      gap: 4px;
      padding-top: 6px;
      border-top: 1px dashed color-mix(in srgb, var(--border, rgba(120,120,128,.22)) 55%, transparent);
    }
  `;

  let styleTag = document.querySelector('#agy-kit-styles');
  if (!styleTag) {
    styleTag = document.createElement('style');
    styleTag.id = 'agy-kit-styles';
    document.head.appendChild(styleTag);
  }
  styleTag.textContent = STYLES;

ns.__AGY_KIT_STORE__ = store;
})();
