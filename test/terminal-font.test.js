const { test } = require('node:test');
const assert = require('node:assert/strict');
const terminalFont = require('../src/terminal-font');
const fontCatalog = require('../src/font-catalog');
const fontPicker = require('../src/terminal-font-picker');

function makeTerminalStub({ fontFamily = 'monospace', fontSize = 13, cols = 80, rows = 24, cellWidth = 8, cellHeight = 16 } = {}) {
  const calls = { resize: [], refresh: [], clear: 0, measure: 0, processResize: [] };
  const parentElement = { __parent: true };
  const element = { parentElement };
  const term = {
    cols,
    rows,
    element,
    options: { fontFamily, fontSize, scrollback: 1000, overviewRuler: { width: 14 } },
    _core: {
      _isDisposed: false,
      _charSizeService: { measure() { calls.measure++; } },
      _renderService: {
        dimensions: { css: { cell: { width: cellWidth, height: cellHeight } } },
        clear() { calls.clear++; }
      }
    },
    resize(c, r) {
      this.cols = c;
      this.rows = r;
      calls.resize.push([c, r]);
    },
    refresh(start, end) {
      calls.refresh.push([start, end]);
    }
  };
  const process = {
    terminalId: 't-1',
    resize(c, r) {
      calls.processResize.push([c, r]);
    }
  };
  return { term, process, parentElement, element, calls };
}

test('extractTerminalBinding 从 $rd React Fiber 提取 xterm 实例与 process', () => {
  const { term, process } = makeTerminalStub();
  const hostEl = {
    __reactFiber$test: {
      return: {
        memoizedProps: { process },
        memoizedState: {
          memoizedState: { current: null },
          next: {
            memoizedState: { current: false },
            next: { memoizedState: term, next: null }
          }
        }
      }
    }
  };
  const found = terminalFont.extractTerminalBinding(hostEl);
  assert.equal(found?.term, term);
  assert.equal(found?.process, process);
  assert.equal(terminalFont.extractTerminalBinding({}), null);
});

test('TerminalFontModule 支持挂载覆盖字体字号、重算行列同步 PTY 并在卸载时无损恢复', () => {
  const stub = makeTerminalStub({ cols: 80, rows: 24, cellWidth: 10, cellHeight: 20 });
  const hostEl = {
    __reactFiber$test: {
      return: {
        memoizedProps: { process: stub.process },
        memoizedState: { memoizedState: stub.term, next: null }
      }
    }
  };
  const prevDoc = global.document;
  const prevGetComputedStyle = global.getComputedStyle;
  global.document = {
    body: null,
    querySelectorAll: (sel) => (sel === '[data-testid="terminal-active"]' ? [hostEl] : [])
  };
  global.getComputedStyle = (el) => ({
    getPropertyValue(prop) {
      if (el === stub.parentElement) {
        if (prop === 'width') return '654px'; // (654 - 14) / 10 = 64 cols
        if (prop === 'height') return '400px'; // 400 / 20 = 20 rows
      }
      return '0px';
    }
  });

  try {
    const mod = new terminalFont.TerminalFontModule({
      fontFamily: "'JetBrainsMono Nerd Font', monospace",
      fontSize: 14
    });
    mod.mount();

    assert.equal(stub.term.options.fontFamily, "'JetBrainsMono Nerd Font', monospace");
    assert.equal(stub.term.options.fontSize, 14);
    assert.deepEqual(stub.calls.resize, [[64, 20]]);
    assert.deepEqual(stub.calls.processResize, [[64, 20]]);
    assert.equal(stub.calls.clear, 1);
    assert.deepEqual(stub.calls.refresh, [[0, 19]]);

    // 动态修改配置
    mod.setConfig({ fontFamily: "'FiraMono Nerd Font', monospace", fontSize: 15 });
    assert.equal(stub.term.options.fontFamily, "'FiraMono Nerd Font', monospace");
    assert.equal(stub.term.options.fontSize, 15);

    // 卸载时无损还原原字体与字号，且已销毁终端不报错
    mod.unmount();
    assert.equal(stub.term.options.fontFamily, 'monospace');
    assert.equal(stub.term.options.fontSize, 13);

    stub.term._core._isDisposed = true;
    mod.mount();
    mod.unmount();
  } finally {
    global.document = prevDoc;
    global.getComputedStyle = prevGetComputedStyle;
  }
});

test('fontCatalog 正确解析 sfnt name 表、分类字体并按 Nerd > 等宽 > 其他排序', () => {
  // 构造最小化 TTF name 表（platform=3 Windows UTF-16BE, nameId=16="Maple Mono NF"）
  const text = Buffer.from('Maple Mono NF', 'utf16le').swap16();
  const strOffset = 6 + 12;
  const tbl = Buffer.alloc(strOffset + text.length);
  tbl.writeUInt16BE(0, 0);
  tbl.writeUInt16BE(1, 2);
  tbl.writeUInt16BE(strOffset, 4);
  tbl.writeUInt16BE(3, 6);   // platformId
  tbl.writeUInt16BE(1, 8);   // encodingId
  tbl.writeUInt16BE(0x0409, 10);
  tbl.writeUInt16BE(16, 12); // typographic family nameId
  tbl.writeUInt16BE(text.length, 14);
  tbl.writeUInt16BE(0, 16);
  text.copy(tbl, strOffset);

  assert.equal(fontCatalog.parseNameTable(tbl), 'Maple Mono NF');
  assert.equal(fontCatalog.classifyFont('Maple Mono NF'), 'nerd');
  assert.equal(fontCatalog.classifyFont('SF Mono'), 'mono');
  assert.equal(fontCatalog.classifyFont('PingFang SC'), 'other');
});

test('terminalFontPicker 模糊搜索打分排序与下拉交互选择', async () => {
  const fonts = [
    { name: 'PingFang SC', kind: 'other' },
    { name: 'GB18030 Bitmap', kind: 'other' },
    { name: 'Bodoni 72 Smallcaps', kind: 'other' },
    { name: 'JetBrainsMono Nerd Font', kind: 'nerd' },
    { name: 'Maple Mono NF', kind: 'nerd' },
    { name: 'Menlo', kind: 'mono' }
  ];
  // 缩写子序列模糊匹配：jbnf -> JetBrainsMono Nerd Font
  const jbnf = fontPicker.filterFonts(fonts, 'jbnf');
  assert.equal(jbnf[0]?.name, 'JetBrainsMono Nerd Font');
  // 输入 Map 时 Nerd Font 权重优先排在非等宽系统字体之前
  const mapMatches = fontPicker.filterFonts(fonts, 'Map');
  assert.equal(mapMatches[0]?.name, 'Maple Mono NF');
  assert.equal(fontPicker.buildFontStack('Maple Mono NF'), "'Maple Mono NF', ui-monospace, SFMono-Regular, Menlo, monospace");
  assert.equal(fontPicker.extractPrimaryFont("'Maple Mono NF', monospace"), 'Maple Mono NF');

  // 交互测试：Portal 挂载到 body，支持打开、输入过滤、回车应用与清理
  let html = '';
  const elements = {};
  const portalChildren = [];
  const makeEl = (tag) => ({
    tag, value: '', dataset: {}, style: {}, attrs: {},
    setAttribute(k, v) { this.attrs[k] = v; },
    focus() {}, setSelectionRange() {}, scrollIntoView() {},
    remove() {
      const i = portalChildren.indexOf(this);
      if (i !== -1) portalChildren.splice(i, 1);
    },
    querySelector: () => null,
    querySelectorAll: () => []
  });
  const prevDoc = global.document;
  global.document = {
    body: { appendChild(el) { portalChildren.push(el); } },
    createElement: (tag) => makeEl(tag),
    querySelectorAll: (sel) => (sel === '[data-agy-term-dropdown]' ? [...portalChildren] : [])
  };

  try {
    const host = {
      isConnected: true,
      get innerHTML() { return html; },
      set innerHTML(v) {
        html = v;
        elements.search = makeEl('input');
        elements.toggle = makeEl('button');
        elements.trigger = { getBoundingClientRect: () => ({ left: 100, top: 200, bottom: 230, width: 280 }) };
      },
      querySelector(sel) {
        if (sel === '[data-agy-term-search]') return elements.search;
        if (sel === '[data-agy-term-toggle]') return elements.toggle;
        if (sel === '[data-agy-term-trigger]') return elements.trigger;
        return null;
      },
      querySelectorAll: () => []
    };

    const picked = [];
    const ctrl = fontPicker.mountTerminalFontPicker({
      host,
      fontFamily: "'JetBrainsMono Nerd Font', monospace",
      fontSize: 13,
      bridgeClient: { async call() { return { fonts }; } },
      onSelectFont: f => picked.push(f),
      onSelectSize: () => {}
    });

    await new Promise(r => setTimeout(r, 10));
    elements.toggle.onclick({ stopPropagation() {} });
    assert.equal(portalChildren.length, 1);
    assert.equal(portalChildren[0].style.position, 'fixed');
    assert.equal(portalChildren[0].style.zIndex, '2147483647');
    assert.match(portalChildren[0].innerHTML, /Maple Mono NF/);
    elements.search.oninput({ target: { value: 'mnf' } });
    assert.match(portalChildren[0].innerHTML, /Maple Mono NF/);
    elements.search.onkeydown({ key: 'Enter', preventDefault() {}, stopPropagation() {} });
    assert.equal(picked[0], "'Maple Mono NF', ui-monospace, SFMono-Regular, Menlo, monospace");
    assert.equal(portalChildren.length, 0);
    ctrl.close();
  } finally {
    global.document = prevDoc;
  }
});
