/**
 * agy-kit: Next-Gen UI & Telemetry Suite for Google Antigravity 2.x
 * (c) 2026 fxze - MIT License
 * 
 * 100% 像素级对齐 Google Antigravity 原生设计规范：
 * - 药丸全圆角 (rounded-full, 9999px)
 * - 原生 28px (h-7) 高度与 hover:bg-secondary 交互
 * - DSH 六色堆叠上下文洞察 (对标 dsh-context)
 * - 点击展开上下文面板，和原生底栏保持一致
 * - 物理级模块独立开关，关掉即 0% 性能占用
 */
(function () {
  'use strict';

  const ns = window[Symbol.for('agy.kit')] || window;
  const store = ns.__AGY_KIT_STORE__ || window.__AGY_KIT_STORE__;
  const telemetryApi = ns.__AGY_KIT_TELEMETRY__ || window.__AGY_KIT_TELEMETRY__;
  const insightsApi = ns.__AGY_KIT_INSIGHTS__ || window.__AGY_KIT_INSIGHTS__;
  const quotaPanelApi = ns.__AGY_KIT_QUOTA_PANEL__ || window.__AGY_KIT_QUOTA_PANEL__;
  const quotaEstimatePanelApi = ns.__AGY_KIT_QUOTA_ESTIMATE_PANEL__ || window.__AGY_KIT_QUOTA_ESTIMATE_PANEL__;
  const inlineUndoCtor = ns.__AGY_KIT_INLINE_UNDO__ || window.__AGY_KIT_INLINE_UNDO__;
  const folderStatusCtor = ns.__AGY_KIT_FOLDER_STATUS__ || window.__AGY_KIT_FOLDER_STATUS__;
  const recentSectionCtor = ns.__AGY_KIT_RECENT_SECTION__ || window.__AGY_KIT_RECENT_SECTION__;
  const terminalFontApi = ns.__AGY_KIT_TERMINAL_FONT__ || window.__AGY_KIT_TERMINAL_FONT__;
  const bridgeClient = () => ns.__AGY_KIT_BRIDGE_CLIENT__ || window.__AGY_KIT_BRIDGE_CLIENT__;

  // 卸载旧版 agy-kit 实例，避免重复挂载
  const prevInstance = ns.instance || ns.__AGY_KIT_INSTANCE__ || window.__AGY_KIT_INSTANCE__;
  if (prevInstance && typeof prevInstance.destroy === 'function') {
    try { prevInstance.destroy(); } catch (e) {}
  }

  // =========================================================================
  // 3. 同源 RPC 遥测状态
  // =========================================================================
  let paneSerial = 0;

  // =========================================================================
  // 4. 模块 A：Google 原生药丸双轨跑道胶囊 (100% 原生设计语言)
  // =========================================================================
  function findTopTitlebarTarget() {
    const direct = document.querySelector('[class*="@container/titlebar"] > .agy-layout-vars.justify-end');
    if (direct) return direct;
    const bars = [...document.querySelectorAll('header, div')].filter((el) => {
      const r = el.getBoundingClientRect?.();
      return r && r.top >= 0 && r.top <= 10 && r.height >= 28 && r.height <= 56 && r.width > window.innerWidth * 0.5 && el.children.length >= 2;
    });
    const bar = bars.at(-1);
    return bar ? bar.lastElementChild : null;
  }

  class CapsuleModule {
    constructor(footer) {
      this.footer = footer;
      this.telemetry = telemetryApi.empty();
      this.serial = ++paneSerial;
      this.pollTimer = null;
      this.composerObserver = null;
      this.composerDebounce = null;
      this.activeUntil = 0;
      this.wasRunning = false;
      this.lastHudPollAt = 0;
      this.quotaTimer = null;
      this.hudOpen = false;
      this.activeTab = 'live';
      this.reports = null;
      this.callsPanel = null;
      this.estimateData = null;
      this.estimateSig = '';
      this.estimateFetchedAt = 0;
      this.estimateInFlight = false;
      this.mounted = false;
      this.lastModel = null;
      this.onOutside = e => {
        if (!this.root?.contains(e.target) && !this.hud?.contains(e.target) && !e.target?.closest?.('[data-agy-term-dropdown]')) this.hideHUD();
      };
      this.onEscape = e => {
        if (e.key === 'Escape' && this.hudOpen) {
          e.stopPropagation();
          this.hideHUD();
          this.root?.focus();
        }
      };
      this.onVisibility = () => {
        if (!this.mounted) return;
        if (document.hidden) {
          this.clearPollTimer();
          this.clearQuotaTimer();
          return;
        }
        this.refreshQuotaNow(false);
        if (this.schedulePendingRetry()) {
          return;
        } else if (this.telemetry.running || Date.now() < this.activeUntil) {
          this.schedulePoll(800 + Math.random() * 600);
        }
      };
      this.onUserSubmit = e => {
        if (!this.mounted) return;
        const box = e.target?.closest?.('[data-testid="agent-input-box"]');
        if (!box || !box.contains(e.target)) return;
        if (e.type === 'click') {
          if (e.target.closest?.('button[aria-label="Send message"]')) this.wakeUp(12000);
        } else if (e.type === 'keydown' && e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
          this.wakeUp(12000);
        }
      };
    }

    resolveScopeEl() {
      return document.querySelector('[data-testid="agent-input-box"]') || document.body;
    }

    clearPollTimer() {
      if (this.pollTimer) {
        clearTimeout(this.pollTimer);
        this.pollTimer = null;
      }
    }

    schedulePoll(delayMs) {
      this.clearPollTimer();
      if (!this.mounted || document.hidden) return;
      this.pollTimer = setTimeout(() => {
        this.pollTimer = null;
        this.tick();
      }, delayMs);
    }

    clearQuotaTimer() {
      if (this.quotaTimer) {
        clearTimeout(this.quotaTimer);
        this.quotaTimer = null;
      }
    }

    // 额度低频自动刷新：可见时约每 60 到 75 秒一次，与任务轮询解耦；隐藏时暂停。
    scheduleQuotaRefresh(delayMs = 60000 + Math.random() * 15000) {
      this.clearQuotaTimer();
      if (!this.mounted || document.hidden) return;
      this.quotaTimer = setTimeout(() => {
        this.quotaTimer = null;
        this.refreshQuotaNow(false);
      }, delayMs);
    }

    async refreshQuotaNow(force = false) {
      if (!this.mounted || document.hidden || !this.collector) return;
      try {
        if (!store.config.modules.quotaPool) return;
        const model = insightsApi.resolveModel(this.resolveScopeEl());
        const changed = await this.collector.refreshQuotaOnly(this.telemetry, store.config.modules, model, force);
        if (changed && this.mounted) this.updateView();
      } catch {
        // 配额失败由 telemetry 内部冷却处理，这里只保证定时器继续运行。
      } finally {
        if (this.mounted) this.scheduleQuotaRefresh();
      }
    }

    schedulePendingRetry() {
      const retryAt = this.telemetry.retryAt || (!this.telemetry.running && store.config.modules.history !== false ? this.telemetry.archiveRetryAt : 0);
      if (!retryAt) return false;
      this.schedulePoll(Math.max(250, retryAt - Date.now()));
      return true;
    }

    wakeUp(windowMs = 12000) {
      if (!this.mounted) return;
      this.activeUntil = Math.max(this.activeUntil, Date.now() + windowMs);
      if (!this.pollTimer && !document.hidden) {
        this.schedulePoll(900 + Math.random() * 400);
      }
    }

    async tick() {
      if (!this.mounted || document.hidden) return;
      await this.pollTelemetry({ forceQuota: false, refreshQuota: false });
      if (!this.mounted) return;
      this.updateView();
      if (this.schedulePendingRetry()) return;
      if (this.telemetry.running) {
        this.wasRunning = true;
        this.schedulePoll(2000 + Math.random() * 1500);
      } else if (this.wasRunning) {
        this.wasRunning = false;
        this.activeUntil = 0;
        if (store.config.modules.quotaPool) {
          await this.pollTelemetry({ forceQuota: true, refreshQuota: true });
          if (this.mounted) this.updateView();
        }
        if (this.mounted) this.schedulePendingRetry();
      } else if (Date.now() < this.activeUntil) {
        this.schedulePoll(1800 + Math.random() * 1000);
      }
    }

    onDomSync() {
      if (!this.mounted) return;
      if (this.route !== location.pathname) {
        this.route = location.pathname;
        this.hideHUD();
        this.wasRunning = false;
        this.activeUntil = 0;
        this.clearPollTimer();
        this.pollTelemetry({ forceQuota: false, refreshQuota: false }).then(() => {
          if (!this.mounted) return;
          this.updateView();
          if (this.schedulePendingRetry()) return;
          if (this.telemetry.running) {
            this.wasRunning = true;
            this.schedulePoll(2000 + Math.random() * 1500);
          }
        });
      }
      const scopeEl = this.resolveScopeEl();
      const currentModel = insightsApi.resolveModel(scopeEl);
      if (currentModel !== this.lastModel) {
        this.lastModel = currentModel;
        this.collector?.reanalyze(this.telemetry, store.config.modules, currentModel);
        this.updateView();
      }
      if ((!this.root || !this.root.isConnected) && this.footer) this.render();
    }

    pollTelemetry({ forceQuota = false, refreshQuota = true } = {}) {
      const scopeEl = this.resolveScopeEl();
      const currentModel = insightsApi.resolveModel(scopeEl);
      this.lastModel = currentModel;
      return this.collector.poll(
        this.telemetry,
        store.config.modules,
        insightsApi.resolveSession(scopeEl),
        currentModel,
        forceQuota,
        { refreshQuota }
      );
    }

    mount() {
      if (this.mounted) return;
      this.mounted = true;
      document.addEventListener('pointerdown', this.onOutside, true);
      document.addEventListener('keydown', this.onEscape, true);
      document.addEventListener('visibilitychange', this.onVisibility);
      document.addEventListener('click', this.onUserSubmit, true);
      document.addEventListener('keydown', this.onUserSubmit, true);
      this.collector = telemetryApi.create();
      this.route = location.pathname;
      this.render();
      this.scheduleQuotaRefresh();
      this.pollTelemetry({ forceQuota: false, refreshQuota: true }).then(() => {
        if (!this.mounted) return;
        this.updateView();
        if (this.schedulePendingRetry()) return;
        if (this.telemetry.running) {
          this.wasRunning = true;
          this.schedulePoll(2000 + Math.random() * 1500);
        }
      });
      const composerScope = document.querySelector('[data-testid="agent-input-box"]') || document.body;
      this.composerObserver = new MutationObserver(() => {
        if (this.composerDebounce) return;
        this.composerDebounce = setTimeout(() => {
          this.composerDebounce = null;
          if (!this.mounted || this.pollTimer || this.telemetry.running) return;
          const stopBtn = composerScope.querySelector?.('button[aria-label*="Stop"], button[aria-label*="Cancel"], button[aria-label*="停止"]');
          if (stopBtn) this.wakeUp(12000);
        }, 400);
      });
      this.composerObserver.observe(composerScope, { childList: true, subtree: true });
    }

    unmount() {
      if (!this.mounted) return;
      this.mounted = false;
      document.removeEventListener('pointerdown', this.onOutside, true);
      document.removeEventListener('keydown', this.onEscape, true);
      document.removeEventListener('visibilitychange', this.onVisibility);
      document.removeEventListener('click', this.onUserSubmit, true);
      document.removeEventListener('keydown', this.onUserSubmit, true);
      this.collector?.stop();
      this.clearPollTimer();
      this.clearQuotaTimer();
      if (this.composerDebounce) clearTimeout(this.composerDebounce);
      this.composerDebounce = null;
      if (this.composerObserver) this.composerObserver.disconnect();
      this.composerObserver = null;
      const root = this.root;
      if (root) root.remove();
      this.root = null;
      this.reports?.destroy();
      this.reports = null;
      this.callsPanel?.destroy();
      this.callsPanel = null;
      this.hud?.remove();
      this.hud = null;
      this.hideHUD();
    }

    render() {
      const footer = this.footer;
      if (!footer) return;


      let root = this.root;
      if (!root || !root.isConnected) {
        root = document.createElement('button');
        root.type = 'button';
        root.setAttribute('aria-label', 'AGY-KIT 上下文与配额');
        root.setAttribute('aria-haspopup', 'dialog');
        root.setAttribute('aria-expanded', 'false');
        root.setAttribute('aria-controls', `agy-kit-hud-popover-${this.serial}`);
        root.id = this.serial === 1 ? 'agy-kit-capsule-root' : `agy-kit-capsule-root-${this.serial}`;
        this.root = root;
        root.className = 'relative flex items-center shrink-0 border-none bg-transparent p-0 rounded-full';

        this.footer.insertBefore(root, this.footer.firstChild);

        // 与模型、模式选择器保持一致：仅点击开关面板。
        root.addEventListener('click', (e) => {
          e.stopPropagation();
          e.preventDefault();
          this.toggleHUD(root);
        });
      }

      this.updateView();
    }

    updateView() {
      const root = this.root;
      if (!root) return;

      const hasContextData = Number.isFinite(this.telemetry.tokensUsed) && Number.isFinite(this.telemetry.tokenBudget) && this.telemetry.tokenBudget > 0;
      const percent = hasContextData ? Math.min(100, Math.max(0, Math.round((this.telemetry.tokensUsed / this.telemetry.tokenBudget) * 100))) : 0;
      const quotaPercent = this.telemetry.quotaReady ? Math.min(100, Math.max(0, this.telemetry.quota.percent)) : 0;
      const quotaColor = !this.telemetry.quotaReady ? '#0ea5e9' : (quotaPercent <= 20 ? '#e5484d' : (quotaPercent <= 50 ? '#d97706' : '#0ea5e9'));
      const qInfo = this.telemetry.quota || {};
      const quotaTitle = this.telemetry.quotaReady
        ? `${qInfo.windowLabel || '5h 限额'}: ${qInfo.percent}% 可用${qInfo.weeklyPercent !== null && qInfo.windowLabel !== '周限额' ? ` · 周限额: ${qInfo.weeklyPercent}%` : ''}`
        : '宿主未提供配额数据';
      const kVal = hasContextData ? (this.telemetry.tokensUsed / 1000).toFixed(1) : '--';
      const escAttr = v => String(v ?? '').replace(/[&<>"']/g, ch => `&#${ch.charCodeAt(0)};`);
      const ctxColor = percent >= 85 ? '#f43f5e' : (percent >= 60 ? '#f59e0b' : '#10b981');
      const tpsVal = this.telemetry.speedTps > 0 ? `${this.telemetry.liveEstimate ? '≈' : ''}${this.telemetry.speedTps}` : '--';
      const ttftVal = Number.isFinite(this.telemetry.timing?.ttft) ? `${this.telemetry.timing.ttft}s` : null;

      const ringR = 5;
      const ringC = +(2 * Math.PI * ringR).toFixed(2);
      const ringOffset = +(ringC * (1 - quotaPercent / 100)).toFixed(2);
      const showQuota = store.config.modules.quotaPool && this.telemetry.quotaReady;
      const ctxPillBg = percent >= 85
        ? 'rgba(244,63,94,.14)'
        : (percent >= 60 ? 'rgba(245,158,11,.14)' : 'rgba(16,185,129,.14)');
      const dotColor = this.telemetry.running
        ? '#10b981'
        : (this.telemetry.speedTps > 0 ? '#10b981' : 'rgba(120,120,128,.45)');
      const view = `
        <div class="agy-kit-capsule agy-kit-capsule-top notranslate flex cursor-pointer items-center gap-2 rounded-full text-xs select-none outline-none shrink-0 whitespace-nowrap" title="${escAttr(this.telemetry.modelName)} · 点击展开监控详情">
          <span class="flex items-center gap-1 font-mono" title="最近一轮生成速率">
            <span class="rounded-full shrink-0 ${this.telemetry.running ? 'agy-kit-pulse-dot' : ''}" style="width:6px;height:6px;background:${dotColor};"></span>
            <span class="tabular-nums font-semibold" style="color:var(--foreground);font-size:0.75rem">${tpsVal}</span>
            <span style="color:var(--muted-foreground, #71717a);font-size:0.65rem">t/s</span>
          </span>
          ${ttftVal ? `
          <span class="agy-kit-top-sep"></span>
          <span class="flex items-center gap-1 font-mono" title="首字延迟 (TTFT)">
            <svg width="11" height="11" viewBox="0 0 16 16" fill="none" class="shrink-0" style="color:var(--muted-foreground, #71717a)">
              <circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.5"/>
              <path d="M8 4.8V8.2L10.3 9.6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
            <span class="tabular-nums font-medium" style="color:var(--foreground);font-size:0.75rem">${ttftVal}</span>
          </span>` : ''}
          <span class="agy-kit-top-sep"></span>
          <span class="flex items-center gap-1.5 font-mono" title="${hasContextData ? `上下文占用: ${kVal}K (${percent}%)` : '等待宿主上下文数据'}">
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" class="shrink-0" style="color:${ctxColor}">
              <path d="M8 2L14 5.5L8 9L2 5.5L8 2Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>
              <path d="M2 8.5L8 12L14 8.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
              <path d="M2 11.5L8 15L14 11.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
            ${hasContextData ? `
            <span class="tabular-nums font-medium" style="color:var(--foreground);font-size:0.75rem">${kVal}k</span>
            <span class="tabular-nums font-medium rounded-full px-1.5" style="background:${ctxPillBg};color:${ctxColor};font-size:0.65rem;line-height:1.45">${percent}%</span>
            ` : `<span style="color:var(--muted-foreground, #71717a);font-size:0.7rem">--</span>`}
          </span>
          ${showQuota ? `
          <span class="agy-kit-top-sep"></span>
          <span class="flex items-center gap-1 font-mono" title="${escAttr(quotaTitle)}">
            <svg width="13" height="13" viewBox="0 0 14 14" class="shrink-0" style="transform:rotate(-90deg)">
              <circle cx="7" cy="7" r="${ringR}" fill="none" stroke="rgba(120,120,128,.22)" stroke-width="2"></circle>
              ${quotaPercent > 0 ? `<circle cx="7" cy="7" r="${ringR}" fill="none" stroke="${quotaColor}" stroke-width="2" stroke-linecap="round" stroke-dasharray="${ringC}" stroke-dashoffset="${ringOffset}"></circle>` : ''}
            </svg>
            <span class="tabular-nums font-semibold" style="color:${quotaPercent <= 50 ? quotaColor : 'var(--foreground)'};font-size:0.75rem">${Math.round(quotaPercent)}%</span>
          </span>` : ''}
          ${this.telemetry.error && hasContextData ? `<span class="text-rose-500 font-semibold" title="${escAttr(this.telemetry.error)}">!</span>` : ''}
        </div>
      `;

      if (root.__agyView !== view) {
        root.innerHTML = view;
        root.__agyView = view;
      }
      // 数据变化时更新详情；独立设置页由自己的生命周期管理。
      const hudState = JSON.stringify({ telemetry: this.telemetry });
      if (this.hudOpen && this.lastHudState !== hudState) {
        this.lastHudState = hudState;
        this.renderHUDContent();
      }
    }

    estimateSignature(groups = this.telemetry?.quota?.groups) {
      if (!Array.isArray(groups) || !groups.length) return '';
      return JSON.stringify({
        g: groups.map(g => [g.name, (g.buckets || []).map(b => [b.window, b.percent, b.resetTimeMs])]),
        t: this.telemetry?.sessionStats?.totalTokens || 0
      });
    }

    applyEstimateData(data, sig) {
      this.estimateData = data;
      if (sig !== undefined) this.estimateSig = sig;
      this.estimateFetchedAt = Date.now();
      if (this.reports) {
        this.reports.estimateData = data;
        if (this.activeTab === 'usage' && this.reports.subTab === 'estimate' && this.reports.estimatePanel && !this.reports.suspended) {
          this.reports.estimatePanel.setData(data, '');
        }
      }
    }

    async refreshLiveEstimate(force = false) {
      if (!this.mounted || !this.hudOpen || this.estimateInFlight) return;
      if (store.config.modules.history === false || store.config.modules.quotaPool === false) return;
      const groups = this.telemetry?.quota?.groups;
      if (!this.telemetry?.quotaReady || !Array.isArray(groups) || !groups.length) return;
      const sig = this.estimateSignature(groups);
      if (!force && sig === this.estimateSig && Date.now() - this.estimateFetchedAt < 15000) return;
      const bc = typeof bridgeClient === 'function' ? bridgeClient() : null;
      if (!bc?.call) return;
      this.estimateInFlight = true;
      try {
        const sessionMeta = insightsApi?.collectAllSessionMeta?.() || {};
        const res = await bc.call('/quota-estimate', { quotaGroups: groups, sessionMeta }, 15000);
        if (!this.mounted) return;
        this.applyEstimateData(res, sig);
        if (this.hudOpen && this.activeTab === 'live') this.renderHUDContent();
      } catch {}
      finally { this.estimateInFlight = false; }
    }

    showHUD(anchorEl) {
      if (!anchorEl) return;
      let hud = this.hud;
      if (!hud) {
        hud = document.createElement('div');
        hud.id = `agy-kit-hud-popover-${this.serial}`;
        this.hud = hud;
        hud.className = 'agy-kit-hud-popover fixed z-[9999] bg-background/95 text-foreground p-4 text-xs font-sans';

        hud.setAttribute('role', 'dialog');
        hud.setAttribute('aria-label', '上下文与配额详情');

        document.body.appendChild(hud);
      }

      const hudW = Math.min(460, Math.max(320, (window.innerWidth || 1200) - 32));
      hud.style.width = `${hudW}px`;
      hud.style.minWidth = `${hudW}px`;
      hud.style.maxWidth = 'calc(100vw - 32px)';
      const rect = anchorEl.getBoundingClientRect();
      hud.dataset.placement = 'bottom';
      hud.style.bottom = '';
      hud.style.top = `${Math.round(rect.bottom + 8)}px`;
      hud.style.left = `${Math.max(16, Math.min(window.innerWidth - hudW - 16, rect.right - hudW))}px`;
      hud.style.display = 'block';
      this.hudOpen = true;
      anchorEl.setAttribute('aria-expanded', 'true');

      this.renderHUDContent();
      const now = Date.now();
      if (now - this.lastHudPollAt > 5000) {
        this.lastHudPollAt = now;
        this.pollTelemetry({ forceQuota: true, refreshQuota: true }).then(() => {
          if (this.mounted && this.hudOpen) {
            this.updateView();
            this.renderHUDContent();
          }
        });
      }
    }

    hideHUD() {
      const hud = this.hud;
      if (hud) hud.style.display = 'none';
      ns.__AGY_KIT_TERMINAL_FONT_PICKER__?.removeAllDropdowns?.();
      this.reports?.suspend();
      this.hudOpen = false;
      this.root?.setAttribute('aria-expanded', 'false');
    }

    toggleHUD(anchorEl) {
      if (this.hudOpen) this.hideHUD();
      else this.showHUD(anchorEl);
    }

    // =========================================================================
    // 5. 模块 B：DSH 六色堆叠详细上下文面板 (对标 dsh-context)
    // =========================================================================
    renderHUDContent() {
      const hud = this.hud;
      if (!hud) return;

      const c = this.telemetry.composition;
      const hasUsage = Number.isFinite(this.telemetry.tokensUsed);
      const totalUsed = hasUsage ? this.telemetry.tokensUsed : 0;
      const hasBudget = Number.isFinite(this.telemetry.tokenBudget) && this.telemetry.tokenBudget > 0;
      const budget = hasBudget ? this.telemetry.tokenBudget : 1;

      const breakdownSum = c.system + c.tools + c.user + c.response + c.toolResults;
      const percent = hasBudget ? Math.round((breakdownSum / budget) * 100) : null;
      const barBase = budget;
      const pSys = ((c.system / barBase) * 100).toFixed(1);
      const pTools = ((c.tools / barBase) * 100).toFixed(1);
      const pUser = ((c.user / barBase) * 100).toFixed(1);
      const pResp = ((c.response / barBase) * 100).toFixed(1);
      const pResults = ((c.toolResults / barBase) * 100).toFixed(1);

      const categoryColors = { results: '#10b981', response: '#3b82f6', tools: '#f59e0b', system: '#8b5cf6', user: '#06b6d4', other: 'var(--muted-foreground, #71717a)' };
      const sourceTip = '发送前本地分词估算，分类比例均以宿主上下文预算为分母；思考含在回复中';
      const sourceExpanded = hud.querySelector('details')?.open || false;
      const fmtTok = (n) => {
        if (!Number.isFinite(n)) return '--';
        if (n >= 1e6) return `${(n / 1e6).toFixed(2).replace(/\.?0+$/, '')}M`;
        if (n >= 1e3) return `${(n / 1e3).toFixed(1).replace(/\.0$/, '')}K`;
        return String(Math.round(n));
      };
      const tStats = this.telemetry.turnStats || {};
      const sStats = this.telemetry.sessionStats || {};
      const cStats = this.telemetry.costStats || {};
      const fmtUsd = v => { const n = Number(v); if (!Number.isFinite(n) || n < 0) return ''; if (n > 0 && n < 0.005) return '<$0.01'; if (n < 10) return `$${n.toFixed(2)}`; if (n < 100) return `$${n.toFixed(1)}`; return `$${Math.round(n)}`; };
      const speedMain = this.telemetry.speedTps > 0
        ? `${this.telemetry.liveEstimate ? '≈' : ''}${this.telemetry.speedTps}<span class="font-normal text-muted-foreground" style="font-size:0.7rem;margin-left:1px">/s</span>`
        : (this.telemetry.liveEstimate ? '估算中' : '--');
      const ttftMain = Number.isFinite(this.telemetry.timing?.ttft) ? `${this.telemetry.timing.ttft}<span class="font-normal text-muted-foreground" style="font-size:0.7rem;margin-left:1px">s</span>` : '--';
      const ttftTitle = Number.isFinite(this.telemetry.durationSec)
        ? `首字延迟 (TTFT) · 本轮总耗时 ${this.telemetry.durationSec}s${Number.isFinite(sStats.avgTtft) ? ` · 会话平均 ${sStats.avgTtft}s` : ''}`
        : `首字延迟 (TTFT)${Number.isFinite(sStats.avgTtft) ? ` · 会话平均 ${sStats.avgTtft}s` : ''}`;
      const cacheMain = c.cacheHitRatio || '未上报';
      const cacheSavedText = cStats.priced && cStats.sessionSavedUsd > 0 ? `省 ${fmtUsd(cStats.sessionSavedUsd)}` : '';
      const cacheTitle = `${Number.isFinite(tStats.cacheReadTokens) ? `Prompt 缓存命中率 · 本轮命中 ${fmtTok(tStats.cacheReadTokens)}` : 'Prompt 缓存命中率'}${cStats.priced && cStats.sessionSavedUsd > 0 ? ` · 本会话缓存节省 ${fmtUsd(cStats.sessionSavedUsd)}` : ''}`;
      const sessionMain = sStats.totalTokens > 0 ? fmtTok(sStats.totalTokens) : (hasUsage ? fmtTok(totalUsed) : '--');
      const sessionCostText = cStats.priced && cStats.sessionUsd > 0 ? `${cStats.partial ? '≥' : '≈'}${fmtUsd(cStats.sessionUsd)}` : '';
      const sessionTitle = `${sStats.turns > 0
        ? `当前会话累计 · 共 ${sStats.turns} 轮${Number.isFinite(tStats.outputTokens) ? ` · 本轮输出 ${fmtTok(tStats.outputTokens)}` : ''}`
        : '当前会话累计消耗 Token'}${Number.isFinite(cStats.turnUsd) ? ` · 本轮 ${fmtUsd(cStats.turnUsd)}` : ''}${sessionCostText ? ` · 累计 ${sessionCostText}` : ''}`;
      const speedTitle = this.telemetry.liveEstimate
        ? '当前生成中端到端实时估算速度（含等待首字耗时）'
        : `端到端平均速度（总耗时 ${this.telemetry.durationSec || '--'}s，含等待与思考）${Number.isFinite(this.telemetry.streamSpeedTps) ? ` · 回复流式速率约 ${this.telemetry.streamSpeedTps} tok/s（不含思考）` : ''}${Number.isFinite(sStats.avgSpeedTps) ? ` · 会话均速 ${sStats.avgSpeedTps} t/s` : ''}`;
      const ctxItems = [
        { label: '工具结果', val: c.toolResults, pct: pResults, color: categoryColors.results, title: `工具结果: ${c.toolResults} (${pResults}%)` },
        { label: '思考+回复', val: c.response, pct: pResp, color: categoryColors.response, title: `思考+回复: ${c.response} (${pResp}%)` },
        { label: '工具定义', val: c.tools, pct: pTools, color: categoryColors.tools, title: `工具定义: ${c.tools} (${pTools}%)` },
        { label: '系统规则', val: c.system, pct: pSys, color: categoryColors.system, title: `系统规则: ${c.system} (${pSys}%)` },
        { label: '用户消息', val: c.user, pct: pUser, color: categoryColors.user, title: `用户消息: ${c.user} (${pUser}%)` }
      ];
      const detailedList = Array.isArray(this.telemetry.compositionDetailed) && this.telemetry.compositionDetailed.length
        ? this.telemetry.compositionDetailed.map(d => {
            const pct = ((d.tokens / barBase) * 100).toFixed(1);
            return { label: d.label, val: d.tokens, pct, color: d.color, title: `${d.label}: ${d.tokens} (${pct}%)` };
          })
        : null;
      const sortedCtx = detailedList || [...ctxItems].sort((a, b) => b.val - a.val);
      const matchedPool = this.telemetry.quota?.matchedGroup
        ? (/argon/i.test(this.telemetry.quota.matchedGroup) ? 'Argon' : (/claude|gpt/i.test(this.telemetry.quota.matchedGroup) ? 'Claude & GPT' : 'Gemini'))
        : '';

      const escHtml = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
      const activeModelLabel = this.telemetry.modelName ? escHtml(this.telemetry.modelName) : '';
      const poolTip = matchedPool
        ? `${activeModelLabel ? `${activeModelLabel} · ` : ''}所属配额池：${matchedPool}`
        : activeModelLabel;

      hud.style.maxHeight = 'min(650px, 75vh)';
      hud.style.overflowY = 'auto';
      let shell = hud.querySelector('[data-agy-hud-shell]');
      if (!shell) {
        hud.innerHTML = `<div data-agy-hud-shell class="flex flex-col gap-2.5">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-1.5 min-w-0">
              <span class="font-semibold text-sm shrink-0" style="color:var(--primary, var(--cta, #007acc))">✦</span>
              <span data-agy-hud-title class="font-semibold text-foreground text-xs tracking-wide truncate">AGY-KIT</span>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <span data-agy-hud-status class="agy-kit-status-pill"></span>
              <button type="button" data-agy-hud-refresh class="agy-kit-icon-btn" title="立即刷新监控与配额" aria-label="刷新监控数据">
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M13.5 8a5.5 5.5 0 1 1-1.35-3.6M13.5 2.5v2.6h-2.6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
                </svg>
              </button>
            </div>
          </div>
          <div role="tablist" aria-label="AGY-KIT 监控标签" class="agy-kit-hud-tabs">
            <button type="button" role="tab" data-agy-hud-tab="live" aria-selected="true" class="agy-kit-hud-tab">实时监控</button>
            <button type="button" role="tab" data-agy-hud-tab="calls" aria-selected="false" class="agy-kit-hud-tab">调用明细</button>
            <button type="button" role="tab" data-agy-hud-tab="usage" aria-selected="false" class="agy-kit-hud-tab">用量统计</button>
            <button type="button" role="tab" data-agy-hud-tab="settings" aria-selected="false" class="agy-kit-hud-tab">偏好设置</button>
          </div>
          <div data-agy-hud-pane="live" class="flex flex-col gap-2.5"></div>
          <div data-agy-hud-pane="calls" class="flex flex-col gap-2.5" hidden></div>
          <div data-agy-hud-pane="usage" class="agy-kit-hud-reports" hidden></div>
          <div data-agy-hud-pane="settings" class="flex flex-col gap-2.5" hidden></div>
        </div>`;
        shell = hud.querySelector('[data-agy-hud-shell]');
        for (const tabBtn of hud.querySelectorAll('[data-agy-hud-tab]')) {
          tabBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.selectHUDTab(tabBtn.dataset.agyHudTab);
          });
        }
        const refreshBtn = hud.querySelector('[data-agy-hud-refresh]');
        if (refreshBtn) {
          refreshBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.refreshHUD();
          });
        }
      }
      this.updateHudStatus();
      const livePane = hud.querySelector('[data-agy-hud-pane="live"]');
      const liveExpanded = (livePane || hud).querySelector('details')?.open || false;
      const liveHtml = `
        <!-- 4 列居中核心指标方块 -->
        <div class="agy-kit-kpi-grid" data-agy-kpi-grid>
          <div class="agy-kit-kpi-card" title="${speedTitle}">
            <span class="text-muted-foreground truncate" style="font-size:0.65rem">输出速度</span>
            <span class="font-mono font-semibold text-foreground tabular-nums whitespace-nowrap" style="font-size:1.125rem;line-height:1.25">${speedMain}</span>
          </div>
          <div class="agy-kit-kpi-card" title="${ttftTitle}">
            <span class="text-muted-foreground truncate" style="font-size:0.65rem">首字延迟</span>
            <span class="font-mono font-semibold text-foreground tabular-nums whitespace-nowrap" style="font-size:1.125rem;line-height:1.25">${ttftMain}</span>
          </div>
          <div class="agy-kit-kpi-card" title="${cacheTitle}">
            <span class="text-muted-foreground truncate" style="font-size:0.65rem">缓存命中</span>
            <span class="font-mono font-semibold tabular-nums whitespace-nowrap" style="font-size:1.125rem;line-height:1.25;color:var(--success, #10b981)">${cacheMain}</span>
            ${cacheSavedText ? `<span class="font-mono tabular-nums text-muted-foreground" style="font-size:0.5625rem;line-height:1">${cacheSavedText}</span>` : ''}
          </div>
          <div class="agy-kit-kpi-card" title="${sessionTitle}">
            <span class="text-muted-foreground truncate" style="font-size:0.65rem">会话累计</span>
            <span class="font-mono font-semibold text-foreground tabular-nums whitespace-nowrap" style="font-size:1.125rem;line-height:1.25">${sessionMain}</span>
            ${sessionCostText ? `<span class="font-mono tabular-nums text-muted-foreground" style="font-size:0.5625rem;line-height:1">${sessionCostText}</span>` : ''}
          </div>
        </div>

        <!-- 上下文窗口卡片（分段胶囊条 + 2 列图文清单） -->
        <div data-agy-module="contextDetailed" class="agy-kit-section-card">
          <div class="flex justify-between items-center text-xs gap-2">
            <span class="text-foreground font-medium">上下文构成 · 估算</span>
            <span class="font-mono text-muted-foreground tabular-nums shrink-0" title="${sourceTip}">
              ${(breakdownSum / 1000).toFixed(1)}K${hasBudget ? ` / ${(budget / 1000).toFixed(0)}K (${percent}%)` : (this.telemetry.compositionReady || hasUsage ? ' · 预算未上报' : '')}
            </span>
          </div>

          <!-- 分段胶囊进度条（圆角段落 + 2px 间隙 + 85% 缓冲带） -->
          <div style="position:relative;height:7px;display:${this.telemetry.compositionReady && !hasBudget ? 'none' : 'flex'};gap:2px;background:var(--secondary,rgba(120,120,128,.2));border-radius:9999px;overflow:hidden" class="w-full" title="估算分类占宿主上下文预算的比例">
            ${this.telemetry.compositionReady ? sortedCtx.filter(it => Number(it.pct) > 0).map(it =>
              `<div style="width:${it.pct}%;background:${it.color};height:7px;border-radius:9999px;flex-shrink:0;" class="transition-all" title="${it.title}"></div>`
            ).join('') : ''}
            <div style="position:absolute;top:0;bottom:0;left:85%;right:0;background:repeating-linear-gradient(45deg,rgba(245,158,11,.22) 0 4px,transparent 4px 8px);border-left:1.5px solid rgba(245,158,11,.75);z-index:10;pointer-events:auto" title="85% 上下文参考缓冲带，不代表宿主强制压缩阈值"></div>
          </div>

          ${this.telemetry.compositionReady ? `
          <div class="grid grid-cols-2 gap-y-1.5 gap-x-4 pt-0.5 font-mono" style="font-size:0.6875rem">
            ${sortedCtx.map(it => `
              <div class="flex items-center justify-between gap-2 min-w-0" title="${it.title}">
                <span class="flex items-center gap-1.5 min-w-0 text-muted-foreground">
                  <span class="w-2 h-2 rounded-[2px] shrink-0" style="background:${it.color}"></span>
                  <span class="truncate font-sans">${it.label}</span>
                </span>
                <span class="tabular-nums text-foreground/90 shrink-0">${fmtTok(it.val)}</span>
              </div>
            `).join('')}
            <div class="flex items-center justify-between gap-2 min-w-0" title="Prompt 缓存命中率">
              <span class="flex items-center gap-1.5 min-w-0" style="color:var(--success, #10b981)">
                <span class="w-2 h-2 rounded-full shrink-0" style="background:var(--success, #10b981)"></span>
                <span class="truncate font-sans">缓存命中</span>
              </span>
              <span class="tabular-nums shrink-0" style="color:var(--success, #10b981)">${c.cacheHitRatio}</span>
            </div>
          </div>` : (hasUsage ? `<div class="text-muted-foreground/75 font-mono" style="font-size:0.625rem">最近一轮实际用量（含输出）：${(totalUsed / 1000).toFixed(1)}K</div>` : '')}
        </div>

        <!-- 可用额度卡片 -->
        <div data-agy-module="quotaPool" class="agy-kit-section-card">
          <div class="flex items-center justify-between gap-2 text-xs">
            <span class="text-foreground font-medium shrink-0">可用额度</span>
            ${(activeModelLabel || matchedPool) ? `
            <span data-agy-active-model class="flex items-center gap-1 min-w-0 justify-end" title="${poolTip}" style="max-width:72%">
              ${activeModelLabel ? `<span class="shrink-0" style="color:var(--warning, #f59e0b);font-size:0.75rem">✦</span><span class="text-muted-foreground font-medium truncate" style="font-size:0.6875rem">${activeModelLabel}</span>` : `<span class="text-muted-foreground truncate" style="font-size:0.6875rem">${matchedPool}</span>`}
            </span>` : ''}
          </div>
          ${this.telemetry.quotaReady
            ? quotaPanelApi.render(this.telemetry)
            : '<div class="text-muted-foreground" style="font-size:0.6875rem">当前模型未上报配额</div>'}
          ${this.telemetry.quotaReady && store.config.modules.history !== false && typeof quotaEstimatePanelApi !== 'undefined' && quotaEstimatePanelApi?.renderLiveSummary
            ? quotaEstimatePanelApi.renderLiveSummary(this.estimateData, this.telemetry)
            : ''}
        </div>

        ${this.telemetry.error && this.telemetry.error !== '配额耗尽' ? `<p class="text-rose-500 pt-2 pb-1 text-xs font-medium">${this.telemetry.error.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)}</p>` : ''}
        ${this.telemetry.archiveError ? '<p class="text-xs text-muted-foreground pt-1.5 pb-0.5">用量归档暂不可用，稍后自动重试。</p>' : ''}
        ${this.telemetry.compression ? `<p class="pt-1.5 pb-0.5">已压缩：${(this.telemetry.compression.before/1000).toFixed(1)}K → ${(this.telemetry.compression.after/1000).toFixed(1)}K，释放 ${(this.telemetry.compression.released/1000).toFixed(1)}K</p>` : ''}
        ${this.telemetry.sources?.length ? (() => {
          const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
          const items = this.telemetry.sources;
          const other = this.telemetry.sourcesOther;
          const blocks = [...items, ...(other?.tokens > 0 ? [other] : [])].filter(b => b.tokens > 0);
          const totalMap = blocks.reduce((s, x) => s + x.tokens, 0) || 1;
          const topShare = Math.min(100, (items.reduce((s, x) => s + x.tokens, 0) / totalMap) * 100).toFixed(0);
          const W = 428, H = 128;
          const laid = insightsApi?.squarify ? insightsApi.squarify(blocks, W, H) : [];
          return `
            <details class="border-b border-border/40 pb-2">
              <summary class="cursor-pointer py-2 text-xs text-muted-foreground hover:text-foreground transition-colors">上下文占用分布（Top ${items.length} 占 ${topShare}%）</summary>
              <div class="pb-2 pt-1">
                <!-- 纯净磁盘占用矩形树图 (Treemap 无下方冗余列表，悬停即看完整明细) -->
                <div style="position:relative;width:100%;height:${H}px">
                  ${laid.map(({ item, rect }) => {
                    const isOther = item.category === 'other';
                    const color = categoryColors[item.category] || 'var(--link, #5b95f5)';
                    const pct = ((item.tokens / totalMap) * 100).toFixed(1);
                    const tokLabel = item.tokens >= 1000 ? `${(item.tokens / 1000).toFixed(1)}K` : `${item.tokens}`;
                    const bg = isOther ? 'var(--secondary, rgba(120,120,128,0.16))' : `color-mix(in srgb, ${color} 22%, transparent)`;
                    const bd = isOther ? 'var(--border, rgba(120,120,128,0.42))' : `color-mix(in srgb, ${color} 52%, transparent)`;
                    const showTitle = (rect.w >= 22 && rect.h >= 24) || (rect.w >= 60 && rect.h >= 14);
                    const showNum = rect.w >= 20 && rect.h >= 14;
                    const numText = rect.w >= 52 && rect.h >= 26 ? `${tokLabel} · ${pct}%` : `${pct}%`;
                    const pad = rect.w < 48 ? '2px 3px' : '3px 5px';
                    const gap = rect.h < 34 ? '1px' : '2px';
                    const tip = `${item.name}${!isOther && item.count > 1 ? ` ×${item.count}` : ''}：${item.tokens.toLocaleString()} tok (${pct}%)`;
                    return `<div title="${esc(tip)}" style="position:absolute;left:${(rect.x / W * 100).toFixed(2)}%;top:${(rect.y / H * 100).toFixed(2)}%;width:calc(${(rect.w / W * 100).toFixed(2)}% - 2px);height:calc(${(rect.h / H * 100).toFixed(2)}% - 2px);background:${bg};border:1px solid ${bd};border-radius:4px;padding:${pad};box-sizing:border-box;overflow:hidden;display:flex;flex-direction:column;justify-content:center;gap:${gap}">
                      ${showTitle ? `<span class="truncate font-medium ${isOther ? 'text-muted-foreground' : 'text-foreground'}" style="font-size:0.625rem;line-height:1.15;letter-spacing:-0.2px">${esc(item.name)}${!isOther && item.count > 1 && rect.w >= 44 ? ` <span class="opacity-60 font-normal">×${item.count}</span>` : ''}</span>` : ''}
                      ${showNum ? `<span class="truncate font-mono tabular-nums text-muted-foreground" style="font-size:0.5625rem;line-height:1.1;letter-spacing:-0.3px">${numText}</span>` : ''}
                    </div>`;
                  }).join('')}
                </div>
              </div>
            </details>
          `;
        })() : ''}
      `;

      if (!livePane) {
        hud.innerHTML = `<div class="flex flex-col gap-2.5">${liveHtml}</div>`;
      } else {
        livePane.innerHTML = liveHtml;
      }
      const targetScope = livePane || hud;
      const sourceDetails = targetScope.querySelector('details');
      if (sourceDetails) sourceDetails.open = liveExpanded || sourceExpanded;
      targetScope.querySelectorAll('[data-agy-module]').forEach(section => {
        section.hidden = !store.config.modules[section.dataset.agyModule];
      });
      const openEstBtn = targetScope.querySelector('[data-agy-open-estimate]');
      if (openEstBtn) {
        openEstBtn.onclick = (e) => {
          e.stopPropagation();
          this.selectHUDTab('usage', { subTab: 'estimate' });
        };
      }
      if (livePane) {
        this.renderHUDSettings();
        if (this.activeTab === 'calls') {
          this.callsPanel?.update(this.telemetry.recentTurns, this.telemetry.sessionStats);
        }
        if (this.hudOpen && this.activeTab === 'live') {
          this.refreshLiveEstimate(false);
        }
        this.selectHUDTab(this.activeTab || 'live', { fromRender: true });
      }
    }

    selectHUDTab(tab, options = {}) {
      const nextTab = ['live', 'usage', 'calls', 'settings'].includes(tab) ? tab : 'live';
      const prevTab = this.activeTab;
      this.activeTab = nextTab;
      const hud = this.hud;
      if (!hud) return;
      for (const btn of hud.querySelectorAll('[data-agy-hud-tab]')) {
        btn.setAttribute('aria-selected', String(btn.dataset.agyHudTab === nextTab));
      }
      for (const pane of hud.querySelectorAll('[data-agy-hud-pane]')) {
        pane.hidden = pane.dataset.agyHudPane !== nextTab;
      }
      const usagePane = hud.querySelector('[data-agy-hud-pane="usage"]');
      if (nextTab === 'usage' && usagePane) {
        const ReportsCtor = ns.__AGY_KIT_REPORTS_PANEL__ || window.__AGY_KIT_REPORTS_PANEL__;
        if (!this.reports && ReportsCtor) {
          this.reports = new ReportsCtor(usagePane);
          this.reports.mount();
          this.reports.onEstimateData = (data) => this.applyEstimateData(data, this.estimateSignature());
        }
        this.reports?.setModules(store.config.modules);
        const alreadyLoaded = options.fromRender && prevTab === 'usage' && this.reports?.root && !this.reports.root.hidden && !this.reports.suspended;
        if (alreadyLoaded) {
          if (this.reports) this.reports.quotaGroups = this.telemetry.quota?.groups || [];
        } else {
          this.reports?.show('usage', { subTab: options.subTab, quotaGroups: this.telemetry.quota?.groups || [], estimateData: this.estimateData });
        }
      } else {
        this.reports?.suspend();
      }
      const callsPane = hud.querySelector('[data-agy-hud-pane="calls"]');
      if (nextTab === 'calls' && callsPane) {
        const CallsCtor = ns.__AGY_KIT_CALLS_PANEL__ || window.__AGY_KIT_CALLS_PANEL__;
        if (!this.callsPanel && CallsCtor) {
          this.callsPanel = new CallsCtor(callsPane);
        }
        this.callsPanel?.update(this.telemetry.recentTurns, this.telemetry.sessionStats);
      }
      if (nextTab === 'settings') this.renderHUDSettings();
      else ns.__AGY_KIT_TERMINAL_FONT_PICKER__?.removeAllDropdowns?.();
    }

    updateHudStatus() {
      const statusEl = this.hud?.querySelector('[data-agy-hud-status]');
      if (!statusEl) return;
      const t = this.telemetry;
      let label = '监控中';
      let tone = 'var(--success, #10b981)';
      let pulse = false;
      let tip = '本地只读 RPC 实时监控已连接';
      let neutralBg = true;
      if (t.running) {
        label = '生成中';
        pulse = true;
        neutralBg = false;
        tip = '模型正在流式输出，高频采样中';
      } else if (t.retryAt > Date.now()) {
        label = '冷却中';
        tone = 'var(--warning, #f59e0b)';
        neutralBg = false;
        tip = `接口限流保护，约 ${Math.max(1, Math.ceil((t.retryAt - Date.now()) / 1000))} 秒后恢复`;
      } else if (t.error && t.error !== '配额耗尽') {
        label = '异常';
        tone = 'var(--destructive, #ef4444)';
        neutralBg = false;
        tip = String(t.error);
      } else if (t.error === '配额耗尽') {
        label = '配额已尽';
        tone = 'var(--warning, #f59e0b)';
        neutralBg = false;
        tip = '当前配额已耗尽，等待额度恢复';
      } else if (t.archiveError) {
        label = '归档待重试';
        tone = 'var(--warning, #f59e0b)';
        tip = '用量归档暂未落盘，稍后自动重试';
      }
      statusEl.title = tip;
      statusEl.style.color = neutralBg ? 'var(--foreground)' : tone;
      statusEl.style.background = neutralBg
        ? 'color-mix(in srgb, var(--secondary, rgba(120,120,128,.14)) 65%, transparent)'
        : `color-mix(in srgb, ${tone} 13%, transparent)`;
      statusEl.style.borderColor = neutralBg
        ? 'color-mix(in srgb, var(--border, rgba(120,120,128,.22)) 70%, transparent)'
        : `color-mix(in srgb, ${tone} 35%, transparent)`;
      statusEl.innerHTML = `<span class="rounded-full shrink-0 ${pulse ? 'agy-kit-pulse-dot' : ''}" style="width:6px;height:6px;background:${tone}"></span><span>${label}</span>`;
    }

    async refreshHUD() {
      if (this.refreshing) return;
      this.refreshing = true;
      const btn = this.hud?.querySelector('[data-agy-hud-refresh]');
      const svg = btn?.querySelector?.('svg');
      if (btn) btn.disabled = true;
      svg?.classList?.add('agy-kit-spin');
      try {
        this.estimateSig = '';
        await this.pollTelemetry({ forceQuota: true, refreshQuota: true });
        if (this.activeTab === 'usage' && this.reports) {
          this.reports.quotaGroups = this.telemetry.quota?.groups || [];
          if (this.reports.subTab === 'estimate') await this.reports.loadEstimate();
          else if (this.reports.loadHistory) await this.reports.loadHistory(true);
        } else if (this.activeTab === 'live') {
          await this.refreshLiveEstimate(true);
        }
      } finally {
        this.refreshing = false;
        if (btn) btn.disabled = false;
        svg?.classList?.remove('agy-kit-spin');
        if (this.mounted) {
          this.updateView();
          if (this.hudOpen) this.renderHUDContent();
        }
      }
    }

    renderHUDSettings() {
      const settingsPane = this.hud?.querySelector('[data-agy-hud-pane="settings"]');
      if (!settingsPane) return;
      const cfg = store.config;
      const toggleItems = [
        ['contextDetailed', '上下文明细', '显示系统、工具、用户与回复构成及 Top 5 分布'],
        ['quotaPool', '模型配额', '显示 5 小时与每周配额余量；关闭后停止请求配额接口'],
        ['history', '使用统计', '自动记录客户端用量、热力图、趋势曲线与排行'],
        ['inlineUndo', '原地撤回编辑', '点击撤回后就近确认并原地重编，保留附件与回滚'],
        ['recentSection', '侧边栏最近任务', '在项目列表顶部展示最近 5/10 条对话（含项目名），待处理与进行中置顶'],
        ['folderStatus', '折叠项目角标', '项目折叠时在右侧汇总已完成（未读）、运行中与待处理状态'],
        ['terminalFont', '终端 Nerd Font', '替换内置终端字体并自动重算行列，正常显示 Powerline 与图标']
      ];
      const termFontMod = (typeof terminalFontApi !== 'undefined' ? terminalFontApi : null) || ns.__AGY_KIT_TERMINAL_FONT__;
      const termPickerMod = ns.__AGY_KIT_TERMINAL_FONT_PICKER__;
      const termFont = cfg.terminalFontFamily || termFontMod?.DEFAULT_TERMINAL_FONT_FAMILY || "'JetBrainsMono Nerd Font', monospace";
      const termSize = Number(cfg.terminalFontSize) || 13;
      const termConfigSlot = cfg.modules.terminalFont ? `<div data-agy-term-picker-host></div>` : '';
      settingsPane.innerHTML = `
        <div class="agy-kit-section-card" style="gap:0">
          <div class="text-foreground font-medium text-xs" style="padding-bottom:8px">功能模块</div>
          <div class="flex flex-col">
            ${toggleItems.map(([key, title, desc], idx) => {
              const on = !!cfg.modules[key];
              const borderStyle = idx > 0 ? 'border-top:1px solid color-mix(in srgb, var(--border, rgba(120,120,128,.22)) 45%, transparent);' : '';
              return `<div class="flex items-center justify-between gap-3" style="padding:7px 0;${borderStyle}">
                <div class="min-w-0">
                  <div style="font-size:0.78rem;font-weight:500;line-height:1.35;color:var(--foreground)">${title}</div>
                  <div style="font-size:0.6875rem;line-height:1.35;margin-top:1px;color:var(--muted-foreground, #71717a);opacity:0.85">${desc}</div>
                </div>
                <button type="button" role="switch" aria-label="${title}" aria-checked="${on}" data-agy-quick-mod="${key}" class="relative inline-flex items-center rounded-full shrink-0 h-5 w-9 cursor-pointer transition-colors" style="border:0;padding:0;background:${on ? 'var(--primary, var(--cta, #007acc))' : 'var(--secondary)'}">
                  <span class="inline-block rounded-full transition-transform h-3.5 w-3.5" style="background:#fff;transform:translateX(${on ? 19 : 3}px)"></span>
                </button>
              </div>`;
            }).join('')}
          </div>
        </div>
        ${termConfigSlot}
        <div class="text-muted-foreground/80 px-1" style="font-size:0.6875rem">设置自动保存到本地，跨客户端重启自动生效；按 Esc 或点击外部关闭面板。</div>`;
      for (const b of settingsPane.querySelectorAll('[data-agy-quick-mod]')) {
        b.onclick = (e) => { e.stopPropagation(); const k = b.dataset.agyQuickMod; store.setModule(k, !store.config.modules[k]); };
      }
      const pickerHost = settingsPane.querySelector('[data-agy-term-picker-host]');
      termPickerMod?.removeAllDropdowns?.();
      if (pickerHost && termPickerMod?.mountTerminalFontPicker) {
        const pickerCtrl = termPickerMod.mountTerminalFontPicker({
          host: pickerHost,
          fontFamily: termFont,
          fontSize: termSize,
          bridgeClient: typeof bridgeClient === 'function' ? bridgeClient() : null,
          onSelectFont: next => store.setTerminalFont?.({ fontFamily: next }),
          onSelectSize: next => store.setTerminalFont?.({ fontSize: next })
        });
        if (this.hud) {
          this.hud.__agyTermPickerCtrl = pickerCtrl;
          if (!this.hud.__agyTermScrollBound) {
            this.hud.__agyTermScrollBound = true;
            this.hud.addEventListener('scroll', () => {
              if (this.activeTab === 'settings') this.hud.__agyTermPickerCtrl?.reposition?.();
            }, { passive: true });
          }
        }
      }
    }
  }

  // =========================================================================
  // 6. 总控驱动 (Lifecycle Controller)
  // =========================================================================
  class AgKitApp {
    constructor() {
      this.panes = new Map();
      this.inlineUndo = new inlineUndoCtor();
      this.folderStatus = folderStatusCtor ? new folderStatusCtor() : null;
      this.recentSection = recentSectionCtor ? new recentSectionCtor() : null;
      this.terminalFont = terminalFontApi?.TerminalFontModule ? new terminalFontApi.TerminalFontModule({
        fontFamily: store.config.terminalFontFamily,
        fontSize: store.config.terminalFontSize
      }) : null;
      this.unsubscribe = null;
      this.syncTimer = null;
    }

    start() {
      if (this.unsubscribe) return;
      this.paneObserver = new MutationObserver(() => {
        if (this.syncTimer) return;
        this.syncTimer = setTimeout(() => {
          this.syncTimer = null;
          this.syncPanes(true);
        }, 250);
      });
      this.paneObserver.observe(document.body, { childList: true, subtree: true });
      this.applyModules(store.config);
      this.unsubscribe = store.subscribe((cfg) => {
        this.applyModules(cfg);
      });
      console.log('✨ [agy-kit] 顶部状态胶囊套件已启动');
    }

    applyModules(cfg) {
      const modules = cfg?.modules || cfg || {};
      this.syncPanes();
      for (const pane of this.panes.values()) {
        if (pane.hudOpen) pane.renderHUDContent();
        else pane.reports?.setModules(modules);
      }

      if (modules.inlineUndo) this.inlineUndo.mount(); else this.inlineUndo.unmount();
      if (this.folderStatus) {
        if (modules.folderStatus !== false) this.folderStatus.mount();
        else this.folderStatus.unmount();
      }
      if (this.recentSection) {
        if (modules.recentSection !== false) this.recentSection.mount();
        else this.recentSection.unmount();
      }
      if (this.terminalFont) {
        this.terminalFont.setConfig({
          fontFamily: cfg?.terminalFontFamily,
          fontSize: cfg?.terminalFontSize
        });
        if (modules.terminalFont) this.terminalFont.mount();
        else this.terminalFont.unmount();
      }
    }

    syncPanes(fromObserver = false) {
      let topTarget = null;
      if (fromObserver && this.panes.size === 1) {
        const [existingContainer, existingPane] = this.panes.entries().next().value;
        if (existingContainer?.isConnected && existingPane?.root?.isConnected) {
          topTarget = existingContainer;
        }
      }
      if (!topTarget) topTarget = findTopTitlebarTarget();
      for (const [container, pane] of this.panes) {
        if (container !== topTarget) {
          pane.unmount();
          this.panes.delete(container);
        }
      }
      if (topTarget && !this.panes.has(topTarget)) {
        const pane = new CapsuleModule(topTarget);
        this.panes.set(topTarget, pane);
        pane.mount();
      }
      for (const pane of this.panes.values()) pane.onDomSync();
      // 侧边栏模块自带 Redux 订阅与局部监听；全局 DOM 变动时仅在未连接或非流式高频触发时调度。
      if (!fromObserver) {
        if (store.config.modules.folderStatus !== false) this.folderStatus?.scheduleSync();
        if (store.config.modules.recentSection !== false) this.recentSection?.scheduleSync();
      } else {
        if (store.config.modules.recentSection !== false && this.recentSection && !this.recentSection.section?.isConnected) {
          this.recentSection.scheduleSync();
        }
      }
      if (store.config.modules.terminalFont) this.terminalFont?.scheduleSync();
    }

    destroy() {
      if (this.unsubscribe) this.unsubscribe();
      if (this.syncTimer) clearTimeout(this.syncTimer);
      this.syncTimer = null;
      this.paneObserver?.disconnect();
      for (const pane of this.panes.values()) pane.unmount();
      this.panes.clear();
      this.folderStatus?.unmount();
      this.recentSection?.unmount();
      this.terminalFont?.unmount();
      this.inlineUndo.unmount();
      bridgeClient()?.destroy();
      const style = document.querySelector('#agy-kit-styles');
      if (style) style.remove();
    }
  }

  const instance = new AgKitApp();
  ns.__AGY_KIT_INSTANCE__ = instance;
  ns.instance = instance;
  instance.start();
})();
