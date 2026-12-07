/* 内置终端 Nerd Font 与字号增强：动态挂载 xterm 实例，关闭后无损还原默认字体。 */
(function (root) {
  'use strict';
  const ns = root[Symbol.for('agy.kit')] || root;

  const DEFAULT_TERMINAL_FONT_FAMILY = "'JetBrainsMono Nerd Font', 'FiraMono Nerd Font', 'MesloLGS NF', 'Hack Nerd Font', ui-monospace, SFMono-Regular, Menlo, monospace";
  const DEFAULT_TERMINAL_FONT_SIZE = 13;
  const TERMINAL_ACTIVE_SELECTOR = '[data-testid="terminal-active"]';

  const FONT_PRESETS = [
    {
      id: 'jetbrains',
      label: 'JetBrainsMono',
      value: "'JetBrainsMono Nerd Font', 'JetBrainsMono Nerd Font Mono', ui-monospace, SFMono-Regular, Menlo, monospace"
    },
    {
      id: 'firamono',
      label: 'FiraMono',
      value: "'FiraMono Nerd Font', 'FiraMono Nerd Font Mono', ui-monospace, SFMono-Regular, Menlo, monospace"
    },
    {
      id: 'meslo',
      label: 'MesloLGS',
      value: "'MesloLGS NF', 'MesloLGL Nerd Font', ui-monospace, SFMono-Regular, Menlo, monospace"
    },
    {
      id: 'hack',
      label: 'Hack',
      value: "'Hack Nerd Font', 'Hack Nerd Font Mono', ui-monospace, SFMono-Regular, Menlo, monospace"
    }
  ];

  function normalizeFontFamily(value) {
    const text = typeof value === 'string' ? value.trim() : '';
    return text || DEFAULT_TERMINAL_FONT_FAMILY;
  }

  function normalizeFontSize(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return DEFAULT_TERMINAL_FONT_SIZE;
    return Math.min(24, Math.max(10, Math.round(num)));
  }

  function isXtermInstance(val) {
    return !!(
      val &&
      typeof val === 'object' &&
      typeof val.resize === 'function' &&
      typeof val.refresh === 'function' &&
      val.options &&
      typeof val.options === 'object' &&
      'fontFamily' in val.options
    );
  }

  function getFiberFromElement(el) {
    if (!el || typeof el !== 'object') return null;
    for (const key of Object.keys(el)) {
      if (key.startsWith('__reactFiber$') || key.startsWith('__reactInternalInstance$')) {
        return el[key];
      }
    }
    return null;
  }

  function extractTerminalBinding(el) {
    let fiber = getFiberFromElement(el);
    let term = null;
    let process = null;

    for (let depth = 0; fiber && depth < 14; depth++, fiber = fiber.return) {
      const props = fiber.memoizedProps;
      if (!process && props?.process && typeof props.process.resize === 'function') {
        process = props.process;
      }
      if (!term) {
        let hook = fiber.memoizedState;
        for (let step = 0; hook && step < 48; step++, hook = hook.next) {
          if (isXtermInstance(hook.memoizedState)) {
            term = hook.memoizedState;
            break;
          }
        }
      }
      if (term && process) break;
    }

    return term ? { term, process } : null;
  }

  function fitTerminal(term, process, getStyle) {
    if (!term || term._core?._isDisposed) return false;
    const rows = Math.max(1, Number(term.rows) || 1);
    const element = term.element;
    const parent = element?.parentElement;
    const dims = term._core?._renderService?.dimensions;
    const cellW = dims?.css?.cell?.width;
    const cellH = dims?.css?.cell?.height;

    if (element && parent && cellW > 0 && cellH > 0 && typeof getStyle === 'function') {
      const parentStyle = getStyle(parent);
      const elemStyle = getStyle(element);
      const scrollWidth = term.options.scrollback === 0 ? 0 : (term.options.overviewRuler?.width || 14);
      const availW = Math.max(0, parseFloat(parentStyle.getPropertyValue('width')) || 0)
        - (parseFloat(elemStyle.getPropertyValue('padding-left')) || 0)
        - (parseFloat(elemStyle.getPropertyValue('padding-right')) || 0)
        - scrollWidth;
      const availH = (parseFloat(parentStyle.getPropertyValue('height')) || 0)
        - (parseFloat(elemStyle.getPropertyValue('padding-top')) || 0)
        - (parseFloat(elemStyle.getPropertyValue('padding-bottom')) || 0);
      const nextCols = Math.max(2, Math.floor(availW / cellW));
      const nextRows = Math.max(1, Math.floor(availH / cellH));
      if (Number.isFinite(nextCols) && Number.isFinite(nextRows) && (term.cols !== nextCols || term.rows !== nextRows)) {
        term._core?._renderService?.clear?.();
        term.resize(nextCols, nextRows);
      }
      if (term.cols > 0 && term.rows > 0) {
        process?.resize?.(term.cols, term.rows);
      }
    }

    term.refresh(0, Math.max(0, (Number(term.rows) || rows) - 1));
    return true;
  }

  class TerminalFontModule {
    constructor(options = {}) {
      this.mounted = false;
      this.observer = null;
      this.timer = null;
      this.fontFamily = normalizeFontFamily(options.fontFamily);
      this.fontSize = normalizeFontSize(options.fontSize);
      this.originals = new WeakMap();
      this.applied = new WeakMap();
      this.tracked = new Map();
      this.loadedFonts = new Set();
    }

    setConfig({ fontFamily, fontSize } = {}) {
      const nextFamily = fontFamily !== undefined ? normalizeFontFamily(fontFamily) : this.fontFamily;
      const nextSize = fontSize !== undefined ? normalizeFontSize(fontSize) : this.fontSize;
      const changed = nextFamily !== this.fontFamily || nextSize !== this.fontSize;
      this.fontFamily = nextFamily;
      this.fontSize = nextSize;
      if (this.mounted && changed) this.sync();
    }

    mount() {
      if (this.mounted) return;
      this.mounted = true;
      if (typeof MutationObserver === 'function' && typeof document !== 'undefined' && document.body) {
        this.observer = new MutationObserver(() => this.scheduleSync());
        this.observer.observe(document.body, { childList: true, subtree: true });
      }
      this.sync();
    }

    scheduleSync() {
      if (!this.mounted || this.timer) return;
      this.timer = setTimeout(() => {
        this.timer = null;
        this.sync();
      }, 80);
    }

    ensureFontsLoaded(fontFamily, fontSize, onLoaded) {
      if (typeof document === 'undefined' || typeof document.fonts?.load !== 'function') return;
      const primary = String(fontFamily).split(',')[0]?.trim();
      if (!primary) return;
      const spec = `${fontSize}px ${primary}`;
      if (this.loadedFonts.has(spec)) return;
      this.loadedFonts.add(spec);
      Promise.resolve(document.fonts.load(spec))
        .then(() => { if (this.mounted) onLoaded(); })
        .catch(() => {});
    }

    applyToBinding({ term, process }) {
      if (!term || term._core?._isDisposed) return;
      if (!this.originals.has(term)) {
        this.originals.set(term, {
          fontFamily: term.options.fontFamily ?? 'monospace',
          fontSize: term.options.fontSize ?? DEFAULT_TERMINAL_FONT_SIZE
        });
      }
      this.tracked.set(term, process);

      const prev = this.applied.get(term);
      if (prev && prev.fontFamily === this.fontFamily && prev.fontSize === this.fontSize) return;

      term.options.fontFamily = this.fontFamily;
      if (term.options.fontSize !== this.fontSize) {
        term.options.fontSize = this.fontSize;
      }
      this.applied.set(term, { fontFamily: this.fontFamily, fontSize: this.fontSize });

      const getStyle = typeof root.getComputedStyle === 'function' ? root.getComputedStyle.bind(root) : null;
      const refit = () => {
        if (!this.mounted || term._core?._isDisposed) return;
        term._core?._charSizeService?.measure?.();
        fitTerminal(term, process, getStyle);
      };

      if (typeof root.requestAnimationFrame === 'function') {
        root.requestAnimationFrame(refit);
      } else {
        refit();
      }
      this.ensureFontsLoaded(this.fontFamily, this.fontSize, refit);
    }

    sync() {
      if (!this.mounted || typeof document === 'undefined') return;
      for (const term of this.tracked.keys()) {
        if (term?._core?._isDisposed) this.tracked.delete(term);
      }
      const nodes = document.querySelectorAll?.(TERMINAL_ACTIVE_SELECTOR) || [];
      for (const node of nodes) {
        const binding = extractTerminalBinding(node);
        if (binding) this.applyToBinding(binding);
      }
    }

    restoreAll() {
      const getStyle = typeof root.getComputedStyle === 'function' ? root.getComputedStyle.bind(root) : null;
      for (const [term, process] of this.tracked.entries()) {
        if (!term || term._core?._isDisposed) continue;
        const orig = this.originals.get(term);
        if (!orig) continue;
        term.options.fontFamily = orig.fontFamily;
        term.options.fontSize = orig.fontSize;
        this.applied.delete(term);
        term._core?._charSizeService?.measure?.();
        fitTerminal(term, process, getStyle);
      }
      this.tracked.clear();
    }

    unmount() {
      if (!this.mounted) return;
      this.mounted = false;
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
      this.observer?.disconnect();
      this.observer = null;
      this.restoreAll();
    }
  }

  const api = {
    TerminalFontModule,
    DEFAULT_TERMINAL_FONT_FAMILY,
    DEFAULT_TERMINAL_FONT_SIZE,
    FONT_PRESETS,
    normalizeFontFamily,
    normalizeFontSize,
    extractTerminalBinding,
    fitTerminal
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else ns.__AGY_KIT_TERMINAL_FONT__ = api;
})(typeof window === 'object' ? window : globalThis);
