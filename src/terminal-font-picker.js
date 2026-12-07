/* 终端字体可模糊搜索下拉选择器：支持本地字体扫描列表、拼音/首字母模糊打分、样本实时预览与自定义字体栈。 */
(function (root) {
  'use strict';
  const ns = root[Symbol.for('agy.kit')] || root;

  const FALLBACK_FONTS = [
    { name: 'JetBrainsMono Nerd Font', kind: 'nerd' },
    { name: 'FiraMono Nerd Font', kind: 'nerd' },
    { name: 'MesloLGS NF', kind: 'nerd' },
    { name: 'Hack Nerd Font', kind: 'nerd' },
    { name: 'Maple Mono NF', kind: 'nerd' },
    { name: 'CaskaydiaCove Nerd Font', kind: 'nerd' },
    { name: 'Menlo', kind: 'mono' },
    { name: 'SF Mono', kind: 'mono' }
  ];

  let cachedFonts = null;
  let fetchPromise = null;

  function esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  }

  function extractPrimaryFont(fontFamily) {
    const first = String(fontFamily || '').split(',')[0] || '';
    return first.trim().replace(/^['"]|['"]$/g, '');
  }

  function buildFontStack(input) {
    const raw = String(input || '').trim();
    if (!raw) return '';
    if (raw.includes(',')) return raw;
    const clean = raw.replace(/^['"]|['"]$/g, '');
    const safe = clean.includes(' ') ? `'${clean.replace(/'/g, "\\'")}'` : clean;
    return `${safe}, ui-monospace, SFMono-Regular, Menlo, monospace`;
  }

  function fuzzyMatchFont(query, name) {
    const q = String(query || '').trim().toLowerCase();
    const target = String(name || '');
    const low = target.toLowerCase();
    if (!q) return { match: true, score: 0 };

    const idx = low.indexOf(q);
    if (idx !== -1) {
      const bonus = idx === 0 ? 120 : (low[idx - 1] === ' ' || low[idx - 1] === '-' ? 90 : 60);
      return { match: true, score: bonus - idx - (target.length - q.length) * 0.05 };
    }

    let qi = 0;
    let score = 0;
    let consecutive = 0;
    let prevMatch = -2;
    for (let i = 0; i < low.length && qi < q.length; i++) {
      if (low[i] === q[qi]) {
        const isBoundary = i === 0 || low[i - 1] === ' ' || low[i - 1] === '-' || (target[i] >= 'A' && target[i] <= 'Z');
        consecutive = prevMatch === i - 1 ? consecutive + 1 : 0;
        score += 10 + consecutive * 6 + (isBoundary ? 12 : 0);
        prevMatch = i;
        qi++;
      }
    }
    if (qi < q.length) return { match: false, score: -1 };
    return { match: true, score: score - (target.length - q.length) * 0.1 };
  }

  const KIND_BONUS = { nerd: 80, mono: 35, other: 0 };

  function filterFonts(fonts, query) {
    const list = Array.isArray(fonts) && fonts.length ? fonts : FALLBACK_FONTS;
    const q = String(query || '').trim();
    if (!q) return list.slice(0, 60);
    return list
      .map(item => {
        const res = fuzzyMatchFont(q, item.name);
        return { item, match: res.match, score: res.score + (KIND_BONUS[item.kind] || 0) };
      })
      .filter(x => x.match)
      .sort((a, b) => (b.score - a.score) || a.item.name.localeCompare(b.item.name))
      .slice(0, 50)
      .map(x => x.item);
  }

  async function loadSystemFonts(bridgeClient, force = false) {
    if (cachedFonts && !force) return cachedFonts;
    if (fetchPromise && !force) return fetchPromise;
    if (!bridgeClient || typeof bridgeClient.call !== 'function') return FALLBACK_FONTS;
    fetchPromise = bridgeClient.call('/fonts', { refresh: force }, 5000)
      .then(res => {
        if (Array.isArray(res?.fonts) && res.fonts.length) cachedFonts = res.fonts;
        return cachedFonts || FALLBACK_FONTS;
      })
      .catch(() => cachedFonts || FALLBACK_FONTS)
      .finally(() => { fetchPromise = null; });
    return fetchPromise;
  }

  function buildOptions(fonts, query) {
    const matches = filterFonts(fonts, query);
    const trimmed = String(query || '').trim();
    const hasExact = matches.some(m => m.name.toLowerCase() === trimmed.toLowerCase());
    const customOption = trimmed && !hasExact ? { name: trimmed, kind: 'custom', raw: trimmed } : null;
    return customOption ? [...matches, customOption] : matches;
  }

  function renderDropdownHTML({ fontFamily, options, activeIdx }) {
    const primary = extractPrimaryFont(fontFamily) || 'JetBrainsMono Nerd Font';
    const badgeLabel = kind => kind === 'nerd' ? 'Nerd' : kind === 'mono' ? '等宽' : kind === 'custom' ? '自定义' : '';
    return options.length ? options.map((opt, idx) => {
      const active = idx === activeIdx ? ' is-highlighted' : '';
      const selected = opt.kind !== 'custom' && opt.name === primary ? ' is-selected' : '';
      const badge = badgeLabel(opt.kind);
      const val = opt.kind === 'custom' ? opt.raw : buildFontStack(opt.name);
      const previewStyle = opt.kind === 'custom' ? '' : `font-family:'${esc(opt.name)}', monospace`;
      const showSample = opt.kind === 'nerd' || opt.kind === 'mono';
      return `<button type="button" role="option" data-agy-term-opt="${esc(val)}" data-agy-term-idx="${idx}" class="agy-kit-term-opt${active}${selected}">
        <span class="agy-kit-term-opt-main">
          <span class="agy-kit-term-opt-name" style="${previewStyle}">${esc(opt.kind === 'custom' ? `使用自定义：${opt.name}` : opt.name)}</span>
          ${showSample ? `<span class="agy-kit-term-opt-sample" style="${previewStyle}">&#xe0b0; &#xe0a0; &#x276f;</span>` : ''}
        </span>
        ${badge ? `<span class="agy-kit-term-badge" data-kind="${opt.kind}">${badge}</span>` : ''}
      </button>`;
    }).join('') : `<div class="agy-kit-term-empty">未找到匹配字体，可直接输入字体族名后回车</div>`;
  }

  function renderComboHTML({ fontFamily, fontSize, open, query }) {
    const primary = extractPrimaryFont(fontFamily) || 'JetBrainsMono Nerd Font';
    return `
      <div class="agy-kit-section-card" style="gap:7px">
        <div class="flex items-center justify-between gap-2">
          <span class="text-foreground font-medium text-xs">终端字体配置</span>
          <div class="flex items-center gap-1">
            ${[12, 13, 14, 15].map(sz => `<button type="button" data-agy-term-size="${sz}" class="agy-kit-term-chip${fontSize === sz ? ' is-active' : ''}">${sz}px</button>`).join('')}
          </div>
        </div>
        <div class="agy-kit-term-combo" data-agy-term-combo>
          <div class="agy-kit-term-trigger" data-agy-term-trigger>
            <input type="text" data-agy-term-search class="agy-kit-term-input" value="${esc(open ? query : primary)}" placeholder="搜索本机字体（如 jbnf、maple、nerd）或输入字体栈" autocomplete="off" spellcheck="false" />
            <button type="button" data-agy-term-toggle class="agy-kit-term-arrow" aria-label="展开字体列表" aria-expanded="${open}">
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4 6l4 4 4-4" stroke-linecap="round" stroke-linejoin="round"/></svg>
            </button>
          </div>
        </div>
        <div class="agy-kit-term-preview" style="font-family:${esc(fontFamily)}">
          <span>预览:</span> <span>I &#xe0b0; ~/project &#xe0b0; &#xe0a0; main &#x276f;</span>
        </div>
      </div>`;
  }

  function removeAllDropdowns() {
    if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return;
    for (const el of document.querySelectorAll('[data-agy-term-dropdown]')) el.remove();
  }

  function mountTerminalFontPicker({ host, fontFamily, fontSize, bridgeClient, onSelectFont, onSelectSize }) {
    if (!host) return;
    let open = false;
    let query = '';
    let activeIdx = 0;
    let fonts = cachedFonts || FALLBACK_FONTS;
    let dropdownEl = null;
    let docListenerBound = false;

    const getOptions = () => buildOptions(fonts, query);

    const onDocPointerDown = (e) => {
      if (!host.isConnected) { closeDropdown(); return; }
      const combo = host.querySelector('[data-agy-term-combo]');
      if (dropdownEl?.contains?.(e.target) || combo?.contains?.(e.target)) return;
      open = false;
      query = '';
      render(false);
    };

    const closeDropdown = () => {
      if (docListenerBound && typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        document.removeEventListener('pointerdown', onDocPointerDown, true);
        docListenerBound = false;
      }
      if (dropdownEl) {
        dropdownEl.remove();
        dropdownEl = null;
      }
      removeAllDropdowns();
    };

    const positionDropdown = () => {
      if (!dropdownEl || !open) return;
      const trigger = host.querySelector('[data-agy-term-trigger]');
      if (!trigger?.getBoundingClientRect || !host.isConnected) {
        closeDropdown();
        return;
      }
      const rect = trigger.getBoundingClientRect();
      const winH = (typeof window !== 'undefined' && window.innerHeight) || 800;
      const winW = (typeof window !== 'undefined' && window.innerWidth) || 1200;
      const spaceBelow = winH - rect.bottom - 8;
      const spaceAbove = rect.top - 8;
      const openUp = spaceBelow < 180 && spaceAbove > spaceBelow;
      const maxH = Math.min(220, Math.max(110, (openUp ? spaceAbove : spaceBelow) - 4));
      dropdownEl.style.position = 'fixed';
      dropdownEl.style.left = `${Math.max(8, Math.min(winW - rect.width - 8, rect.left))}px`;
      dropdownEl.style.width = `${Math.max(200, rect.width)}px`;
      dropdownEl.style.maxHeight = `${Math.round(maxH)}px`;
      dropdownEl.style.zIndex = '2147483647';
      if (openUp) {
        dropdownEl.style.top = '';
        dropdownEl.style.bottom = `${Math.round(winH - rect.top + 4)}px`;
      } else {
        dropdownEl.style.bottom = '';
        dropdownEl.style.top = `${Math.round(rect.bottom + 4)}px`;
      }
    };

    const selectOption = (rawVal) => {
      const next = buildFontStack(rawVal);
      open = false;
      query = '';
      closeDropdown();
      if (next) onSelectFont?.(next);
    };

    const renderDropdown = () => {
      if (!open) {
        closeDropdown();
        return;
      }
      const options = getOptions();
      if (activeIdx >= options.length) activeIdx = Math.max(0, options.length - 1);
      const listHtml = renderDropdownHTML({ fontFamily, options, activeIdx });
      if (!dropdownEl && typeof document !== 'undefined' && document.body?.appendChild && typeof document.createElement === 'function') {
        removeAllDropdowns();
        dropdownEl = document.createElement('div');
        dropdownEl.className = 'agy-kit-term-dropdown';
        dropdownEl.setAttribute('data-agy-term-dropdown', '1');
        dropdownEl.setAttribute('role', 'listbox');
        document.body.appendChild(dropdownEl);
      }
      if (dropdownEl) {
        if (!docListenerBound && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
          document.addEventListener('pointerdown', onDocPointerDown, true);
          docListenerBound = true;
        }
        dropdownEl.innerHTML = listHtml;
        positionDropdown();
        dropdownEl.querySelector('.is-highlighted')?.scrollIntoView?.({ block: 'nearest' });
        for (const opt of dropdownEl.querySelectorAll('[data-agy-term-opt]')) {
          opt.onmousedown = (e) => { e.preventDefault(); e.stopPropagation(); };
          opt.onclick = (e) => { e.stopPropagation(); selectOption(opt.dataset.agyTermOpt); };
        }
      }
    };

    const render = (focusSearch = false) => {
      const prevInput = host.querySelector('[data-agy-term-search]');
      const selStart = prevInput?.selectionStart;
      host.innerHTML = renderComboHTML({ fontFamily, fontSize, open, query });
      bind(focusSearch, selStart);
      renderDropdown();
    };

    const bind = (focusSearch, selStart) => {
      for (const b of host.querySelectorAll('[data-agy-term-size]')) {
        b.onclick = (e) => { e.stopPropagation(); closeDropdown(); onSelectSize?.(Number(b.dataset.agyTermSize)); };
      }
      const input = host.querySelector('[data-agy-term-search]');
      const toggle = host.querySelector('[data-agy-term-toggle]');

      if (toggle) {
        toggle.onclick = (e) => {
          e.stopPropagation();
          open = !open;
          if (open) { query = ''; activeIdx = 0; }
          render(open);
        };
      }
      if (input) {
        if (focusSearch) {
          input.focus();
          if (typeof selStart === 'number') input.setSelectionRange(selStart, selStart);
        }
        input.onclick = (e) => {
          e.stopPropagation();
          if (!open) { open = true; query = ''; activeIdx = 0; render(true); }
        };
        input.onfocus = () => {
          if (!open) { open = true; query = ''; activeIdx = 0; render(true); }
        };
        input.oninput = (e) => {
          query = e.target.value;
          activeIdx = 0;
          if (!open) { open = true; render(true); }
          else renderDropdown();
        };
        input.onkeydown = (e) => {
          e.stopPropagation();
          const opts = getOptions();
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (!open) { open = true; query = ''; activeIdx = 0; render(true); }
            else if (opts.length) { activeIdx = (activeIdx + 1) % opts.length; renderDropdown(); }
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (open && opts.length) {
              activeIdx = (activeIdx - 1 + opts.length) % opts.length;
              renderDropdown();
            }
          } else if (e.key === 'Enter') {
            e.preventDefault();
            const picked = opts[activeIdx];
            if (picked) selectOption(picked.kind === 'custom' ? picked.raw : picked.name);
            else if (query.trim()) selectOption(query.trim());
          } else if (e.key === 'Escape') {
            if (open) {
              e.preventDefault();
              open = false;
              query = '';
              render(false);
            }
          }
        };
      }
    };

    render(false);
    if (!cachedFonts && bridgeClient) {
      loadSystemFonts(bridgeClient).then(list => {
        if (list !== fonts) {
          fonts = list;
          if (host.isConnected && open) renderDropdown();
        }
      });
    }
    return { close: closeDropdown, reposition: positionDropdown };
  }

  const api = {
    FALLBACK_FONTS,
    extractPrimaryFont,
    buildFontStack,
    fuzzyMatchFont,
    filterFonts,
    loadSystemFonts,
    removeAllDropdowns,
    mountTerminalFontPicker
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else ns.__AGY_KIT_TERMINAL_FONT_PICKER__ = api;
})(typeof window === 'object' ? window : globalThis);
