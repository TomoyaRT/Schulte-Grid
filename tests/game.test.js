// 執行：node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const logicSource = fs.readFileSync(path.join(__dirname, '..', 'logic.js'), 'utf8');
const gameSource = fs.readFileSync(path.join(__dirname, '..', 'game.js'), 'utf8');

class FakeClassList {
  constructor(el) {
    this._set = new Set();
    this._el = el;
  }
  add(...names) {
    names.forEach((n) => this._set.add(n));
  }
  remove(...names) {
    names.forEach((n) => this._set.delete(n));
  }
  toggle(name, force) {
    if (force === undefined) {
      if (this._set.has(name)) {
        this._set.delete(name);
        return false;
      }
      this._set.add(name);
      return true;
    }
    if (force) this._set.add(name);
    else this._set.delete(name);
    return !!force;
  }
  contains(name) {
    return this._set.has(name);
  }
  setFromString(str) {
    this._set = new Set(String(str).split(/\s+/).filter(Boolean));
  }
  toString() {
    return [...this._set].join(' ');
  }
}

class FakeElement {
  constructor(tagName, id = '') {
    this.tagName = tagName.toUpperCase();
    this.id = id;
    this.children = [];
    this.parentElement = null;
    this.dataset = {};
    this.attributes = new Map();
    this.style = {
      _props: new Map(),
      setProperty(k, v) { this._props.set(k, String(v)); },
      getPropertyValue(k) { return this._props.get(k) || ''; },
      width: '',
      height: '',
    };
    this.classList = new FakeClassList(this);
    this.listeners = new Map();
    this._textContent = '';
    this.value = '';
    this.checked = false;
    this.title = '';
    this.open = false;
    this.returnValue = '';
    this.options = [];
  }
  get textContent() {
    return this._textContent;
  }
  set textContent(v) {
    this._textContent = v === null || v === undefined ? '' : String(v);
  }
  get className() {
    return this.classList.toString();
  }
  set className(v) {
    this.classList.setFromString(v);
  }
  get offsetWidth() {
    return 100;
  }
  setAttribute(k, v) {
    this.attributes.set(k, String(v));
  }
  getAttribute(k) {
    return this.attributes.has(k) ? this.attributes.get(k) : null;
  }
  removeAttribute(k) {
    this.attributes.delete(k);
  }
  replaceChildren(...nodes) {
    this.children = [];
    this.append(...nodes);
  }
  append(...nodes) {
    for (const node of nodes) {
      node.parentElement = this;
      this.children.push(node);
    }
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  dispatch(type, event = {}) {
    const evt = {
      type,
      target: this,
      preventDefault() { this.defaultPrevented = true; },
      ...event,
    };
    for (const fn of this.listeners.get(type) || []) fn(evt);
    return evt;
  }
  contains(node) {
    let cur = node;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }
  focus() {
    if (FakeElement.doc) FakeElement.doc.activeElement = this;
  }
  blur() {
    if (FakeElement.doc && FakeElement.doc.activeElement === this) {
      FakeElement.doc.activeElement = FakeElement.doc.body;
    }
  }
  closest(selector) {
    const cls = selector.startsWith('.') ? selector.slice(1) : null;
    let cur = this;
    while (cur) {
      if (cls && cur.classList.contains(cls)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }
}

function createHarness(initialStorage = {}, opts = {}) {
  let nowMs = 1000;
  let timerSeq = 1;
  const timers = new Map();
  let rafSeq = 1;
  const rafs = new Map();
  const storageMap = new Map(Object.entries(initialStorage));
  const vibrated = [];
  const audioTones = [];

  const elementsById = new Map();
  const addEl = (tag, id, init) => {
    const el = new FakeElement(tag, id);
    if (init) init(el);
    if (id) elementsById.set(id, el);
    return el;
  };

  const board = addEl('div', 'board');
  const fixation = addEl('div', 'fixation');
  const next = addEl('span', 'next');
  const time = addEl('span', 'time');
  const errors = addEl('span', 'errors');
  const best = addEl('span', 'best');
  const total = addEl('span', 'total');
  const hud = addEl('section', '');
  hud.className = 'hud';
  const progressTrack = addEl('div', '');
  progressTrack.className = 'progress-track';
  const progressFill = addEl('div', 'progressFill');
  const restart = addEl('button', 'restart');
  const themeBtn = addEl('button', 'themeBtn');
  const size = addEl('select', 'size', (el) => {
    el.options = ['3', '4', '5', '6', '7'].map((v) => ({ value: v }));
    el.value = '5';
  });
  const hard = addEl('input', 'hard', (el) => { el.checked = false; });
  const showFix = addEl('input', 'showFix', (el) => { el.checked = true; });
  const hideNext = addEl('input', 'hideNext', (el) => { el.checked = false; });
  const sound = addEl('input', 'sound', (el) => { el.checked = true; });
  const hint = addEl('p', 'hint');
  const historySummary = addEl('summary', 'historySummary');
  const historyList = addEl('ol', 'historyList');
  const result = addEl('dialog', 'result', (el) => {
    el.modalShowCount = 0;
    el.showModal = () => {
      el.open = true;
      el.modalShowCount += 1;
    };
    // 與瀏覽器規格一致：close() 不帶參數（含 Esc 取消）時保留原本的 returnValue
    el.close = (ret) => {
      const wasOpen = el.open;
      el.open = false;
      if (ret !== undefined) el.returnValue = ret;
      if (wasOpen) el.dispatch('close');
    };
  });
  const rRating = addEl('div', 'rRating');
  const rTime = addEl('span', 'rTime');
  const rErrors = addEl('b', 'rErrors');
  const rAccuracy = addEl('b', 'rAccuracy');
  const rAvg = addEl('b', 'rAvg');
  const rFast = addEl('b', 'rFast');
  const rSlow = addEl('b', 'rSlow');
  const rBestLine = addEl('li', 'rBestLine');
  const rTotal = addEl('span', 'rTotal');
  const rChart = addEl('div', 'rChart');
  const rChartReadout = addEl('p', 'rChartReadout');
  const again = addEl('button', 'again');
  const showResult = addEl('button', 'showResult', (el) => { el.hidden = true; });

  const docListeners = new Map();
  const documentElement = new FakeElement('html');
  const body = new FakeElement('body');
  const document = {
    documentElement,
    body,
    activeElement: body,
    getElementById: (id) => elementsById.get(id) || null,
    querySelector: (sel) => {
      if (sel === '.hud') return hud;
      if (sel === '.progress-track') return progressTrack;
      return null;
    },
    createElement: (tag) => new FakeElement(tag),
    addEventListener: (type, fn) => {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatch: (type, event = {}) => {
      const evt = {
        type,
        target: documentElement,
        preventDefault() { this.defaultPrevented = true; },
        ...event,
      };
      for (const fn of docListeners.get(type) || []) fn(evt);
      return evt;
    },
  };
  FakeElement.doc = document;

  class FakeAudioContext {
    constructor() {
      this.state = opts.audioState || 'running';
      this.currentTime = 0;
      this.destination = {};
    }
    resume() { this.state = 'running'; return Promise.resolve(); }
    createOscillator() {
      const tone = { type: '', freq: 0 };
      return {
        set type(v) { tone.type = v; },
        frequency: { setValueAtTime(f) { tone.freq = f; } },
        connect() {},
        start() { audioTones.push(tone); },
        stop() {},
      };
    }
    createGain() {
      return {
        gain: {
          setValueAtTime() {},
          exponentialRampToValueAtTime() {},
        },
        connect() {},
      };
    }
  }

  const localStorage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => { storageMap.set(k, String(v)); },
  };

  const sandbox = {
    document,
    localStorage,
    performance: { now: () => nowMs },
    navigator: { vibrate: (ms) => vibrated.push(ms) },
    AudioContext: FakeAudioContext,
    matchMedia: opts.matchMedia,
    Date,
    Math,
    Number,
    String,
    Array,
    JSON,
    requestAnimationFrame: (fn) => {
      const id = rafSeq++;
      rafs.set(id, fn);
      return id;
    },
    cancelAnimationFrame: (id) => { rafs.delete(id); },
    setTimeout: (fn, ms) => {
      const id = timerSeq++;
      timers.set(id, { fn, at: nowMs + ms });
      return id;
    },
    clearTimeout: (id) => { timers.delete(id); },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;

  const ctx = vm.createContext(sandbox);
  vm.runInContext(logicSource, ctx);
  vm.runInContext(gameSource, ctx);

  function findCell(value) {
    return board.children.find((c) => Number(c.dataset.value) === value);
  }

  function clickNumber(value, deltaMs = 0) {
    nowMs += deltaMs;
    const cell = findCell(value);
    assert.ok(cell, `找不到數字 ${value} 的格子`);
    return board.dispatch('pointerdown', {
      target: cell,
      pointerType: 'mouse',
      button: 0,
    });
  }

  function flushTimers(advanceMs = 300) {
    nowMs += advanceMs;
    for (const [id, t] of [...timers.entries()]) {
      if (t.at <= nowMs) {
        timers.delete(id);
        t.fn();
      }
    }
  }

  return {
    el: {
      board, fixation, next, time, errors, best, total, hud,
      progressTrack, progressFill, restart, themeBtn, size, hard,
      showFix, hideNext, sound, hint, historySummary, historyList,
      result, rRating, rTime, rErrors, rAccuracy, rAvg, rFast, rSlow,
      rBestLine, rTotal, rChart, rChartReadout, again, showResult,
    },
    document,
    storageMap,
    vibrated,
    audioTones,
    findCell,
    clickNumber,
    flushTimers,
  };
}

test('初始化建立 5x5 盤面，開局前點錯不計錯誤並給出提示', () => {
  const h = createHarness();
  assert.equal(h.el.board.children.length, 25);
  assert.equal(h.el.next.textContent, '1');
  assert.equal(h.el.best.textContent, '--');
  assert.equal(h.el.progressFill.style.width, '0%');

  h.clickNumber(9, 100);
  assert.equal(h.el.errors.textContent, '0');
  assert.equal(h.el.next.textContent, '1');
  assert.match(h.el.hint.textContent, /1/);
});

test('完整遊玩 1 到 25（含中途誤點）正確結算、存歷史與畫分布圖', () => {
  const h = createHarness();

  // 點 1 開始
  h.clickNumber(1, 0);
  assert.equal(h.el.next.textContent, '2');
  assert.ok(h.findCell(1).classList.contains('done'));

  // 中途點錯一次
  h.clickNumber(10, 300);
  assert.equal(h.el.errors.textContent, '1');
  assert.deepEqual(h.vibrated, [40]);
  assert.ok(h.findCell(10).classList.contains('flash-bad'));
  assert.equal(h.el.next.textContent, '2');

  // 依序點完 2..25
  for (let n = 2; n <= 25; n++) {
    h.clickNumber(n, n === 14 ? 2000 : 400);
  }

  assert.equal(h.el.next.textContent, '✓');
  assert.equal(h.el.progressFill.style.width, '100%');
  assert.match(h.el.best.textContent, /s$/);
  assert.equal(h.el.rErrors.textContent, '1');
  assert.equal(h.el.rAccuracy.textContent, `${((25 / 26) * 100).toFixed(1)}%`);
  assert.match(h.el.rSlow.textContent, /^14（/);
  assert.equal(h.el.rChart.children.length, 24);
  assert.match(h.el.rRating.textContent, /[SABCD] 級/);
  assert.equal(h.el.historyList.children.length, 1);
  assert.match(h.el.historySummary.textContent, /近 1 局平均/);
  assert.ok(h.audioTones.length >= 25);

  // 250ms 後開啟結算彈窗
  assert.equal(h.el.result.open, false);
  h.flushTimers(900);
  assert.equal(h.el.result.open, true);
  assert.equal(h.el.result.modalShowCount, 1);

  // 關閉檢視不會清空盤面；再玩一次會開新局
  h.el.result.close('close');
  assert.equal(h.el.next.textContent, '✓');
  h.el.result.open = true;
  h.el.result.close('again');
  assert.equal(h.el.next.textContent, '1');
  assert.equal(h.el.progressFill.style.width, '0%');
});

test('上一局按「再玩一次」後，下一局用 Esc 關閉結算不會誤開新局', () => {
  const h = createHarness();
  h.el.size.value = '3';
  h.el.size.dispatch('change');

  for (let n = 1; n <= 9; n++) h.clickNumber(n, 200);
  h.flushTimers(900);
  h.el.result.close('again');
  assert.equal(h.el.next.textContent, '1');

  for (let n = 1; n <= 9; n++) h.clickNumber(n, 200);
  h.flushTimers(900);
  assert.equal(h.el.result.open, true);

  // 模擬 Esc：close() 不帶回傳值
  h.el.result.close();
  assert.equal(h.el.next.textContent, '✓', 'Esc 關閉應保留已完成盤面供檢視');
});

test('剛完賽 250ms 內立刻按重新開始，舊的結算彈窗不會誤跳出', () => {
  const h = createHarness();
  h.el.size.value = '3';
  h.el.size.dispatch('change');

  for (let n = 1; n <= 9; n++) h.clickNumber(n, 200);
  assert.equal(h.el.result.open, false);

  // 立即按重新開始
  h.el.restart.dispatch('click');
  assert.equal(h.el.next.textContent, '1');

  // 經過完整慶祝時長仍不應跳出舊的結算彈窗
  h.flushTimers(1000);
  assert.equal(h.el.result.open, false);
  assert.equal(h.el.result.modalShowCount, 0);
});

test('設定切換、主題循環與重載持久化，以及 R 鍵快速重開', () => {
  const h = createHarness();

  // 切換困難模式與隱藏下一個
  h.el.hard.checked = true;
  h.el.hard.dispatch('change');
  assert.ok(h.el.board.classList.contains('hard'));

  h.el.hideNext.checked = true;
  h.el.hideNext.dispatch('change');
  assert.ok(h.el.hud.classList.contains('hide-next'));
  assert.ok(h.el.progressTrack.classList.contains('hidden'));

  // 切換主題：system -> light -> dark
  h.el.themeBtn.dispatch('click');
  assert.equal(h.document.documentElement.getAttribute('data-theme'), 'light');
  h.el.themeBtn.dispatch('click');
  assert.equal(h.document.documentElement.getAttribute('data-theme'), 'dark');

  // 開始一局並用 R 鍵重開
  h.clickNumber(1, 0);
  assert.equal(h.el.next.textContent, '2');
  h.document.dispatch('keydown', { key: 'r' });
  assert.equal(h.el.next.textContent, '1');

  // 在 input 上按 R 不會誤觸重開
  h.clickNumber(1, 0);
  h.document.dispatch('keydown', { key: 'r', target: h.el.size });
  assert.equal(h.el.next.textContent, '2');

  // 以同一份 localStorage 重新載入，確認設定保留
  const saved = Object.fromEntries(h.storageMap.entries());
  const h2 = createHarness(saved);
  assert.equal(h2.el.hard.checked, true);
  assert.equal(h2.el.hideNext.checked, true);
  assert.equal(h2.document.documentElement.getAttribute('data-theme'), 'dark');
  assert.equal(h2.el.themeBtn.textContent, '主題：深色');
});

test('本機資料損壞時遊戲仍可正常初始化、遊玩與存檔', () => {
  const broken = {
    'schulte.settings': '"oops"',
    'schulte.best.5.normal': '"abc"',
    'schulte.history.5.normal': '{"ms":1}',
  };
  const h = createHarness(broken);
  assert.equal(h.el.board.children.length, 25);
  assert.equal(h.el.best.textContent, '--');
  assert.match(h.el.historySummary.textContent, /尚無成績/);

  for (let n = 1; n <= 25; n++) h.clickNumber(n, 300);
  assert.equal(h.el.next.textContent, '✓');
  assert.match(h.el.best.textContent, /s$/);
  assert.equal(h.el.historyList.children.length, 1);
  assert.ok(Array.isArray(JSON.parse(h.storageMap.get('schulte.history.5.normal'))));
});

test('改過設定後點盤面會釋放控制項焦點，R 鍵快捷鍵仍然有效', () => {
  const h = createHarness();
  // 模擬玩家用滑鼠切換方格大小後，焦點留在 select 上
  h.el.size.focus();
  assert.equal(h.document.activeElement, h.el.size);

  h.clickNumber(1, 100);
  assert.equal(h.document.activeElement, h.document.body, '點盤面後 select 應失焦');

  h.document.dispatch('keydown', { key: 'r', target: h.document.activeElement });
  assert.equal(h.el.next.textContent, '1', 'R 應能重開');
});

test('click 備援可遊玩；pointerdown 後緊接的 click 不會重複計算', () => {
  const h = createHarness();
  // 只派發 click 的環境（輔助工具 / WebView）
  h.el.board.dispatch('click', { target: h.findCell(1) });
  assert.equal(h.el.next.textContent, '2');

  // 一般滑鼠：pointerdown + click 同一格只算一次
  h.clickNumber(2, 100);
  h.el.board.dispatch('click', { target: h.findCell(2) });
  assert.equal(h.el.next.textContent, '3');
  assert.equal(h.el.errors.textContent, '0', '跟隨的 click 不應被當成點錯');
});

test('觸控長按超過 1 秒後放開，click 仍不會重複計算', () => {
  const h = createHarness();
  h.clickNumber(1, 0);
  h.clickNumber(5, 100); // 點錯一次
  h.flushTimers(1500); // 長按 1.5 秒才放開
  h.el.board.dispatch('click', { target: h.findCell(5) });
  assert.equal(h.el.errors.textContent, '1');
});

test('多指觸控的非主要指標會被忽略', () => {
  const h = createHarness();
  h.clickNumber(1, 0);
  h.el.board.dispatch('pointerdown', { target: h.findCell(9), pointerType: 'touch', isPrimary: false });
  assert.equal(h.el.errors.textContent, '0');
});

test('開局前點錯會在盤面上給回饋並提示數字 1', () => {
  const h = createHarness();
  h.clickNumber(7, 50);
  assert.ok(h.findCell(7).classList.contains('flash-nudge'));
  assert.ok(h.findCell(1).classList.contains('cue'));
  assert.equal(h.el.errors.textContent, '0');
  assert.equal(h.el.board.dataset.status, 'ready');

  h.clickNumber(1, 50);
  assert.equal(h.el.board.dataset.status, 'playing');
  assert.ok(!h.findCell(1).classList.contains('cue'), '點到 1 後提示應移除');
});

test('進場過場、完成慶祝與「查看結算」重新開啟', () => {
  const h = createHarness();
  assert.ok(h.el.board.classList.contains('entering'));
  h.flushTimers(2000);
  assert.ok(!h.el.board.classList.contains('entering'), '進場動畫結束後移除 class');

  h.el.size.value = '3';
  h.el.size.dispatch('change');
  assert.equal(h.el.showResult.hidden, true);
  for (let n = 1; n <= 9; n++) h.clickNumber(n, 200);
  assert.equal(h.el.board.dataset.status, 'finished');
  assert.ok(h.el.board.classList.contains('celebrate'));
  assert.equal(h.el.showResult.hidden, false);

  h.flushTimers(900);
  assert.equal(h.el.result.open, true);
  assert.equal(h.document.activeElement, h.el.again, '預設焦點在「再玩一次」');
  h.el.result.close('close');

  h.el.showResult.dispatch('click');
  assert.equal(h.el.result.open, true, '可重新打開結算');
  assert.equal(h.el.result.modalShowCount, 2);

  h.el.result.close('again');
  assert.equal(h.el.showResult.hidden, true);
  assert.ok(!h.el.board.classList.contains('celebrate'));
  assert.equal(h.el.board.dataset.status, 'ready');
});

test('方向鍵在格子間移動焦點且不越界', () => {
  const h = createHarness();
  const cells = h.el.board.children;
  h.el.board.dispatch('keydown', { key: 'ArrowRight', target: cells[0] });
  assert.equal(h.document.activeElement, cells[1]);
  h.el.board.dispatch('keydown', { key: 'ArrowDown', target: cells[1] });
  assert.equal(h.document.activeElement, cells[6]);
  h.el.board.dispatch('keydown', { key: 'ArrowUp', target: cells[1] });
  assert.equal(h.document.activeElement, cells[1], '頂端不越界');
});

test('AudioContext 尚未喚醒時，等 resume 完成後才排程音效', async () => {
  const h = createHarness({}, { audioState: 'suspended' });
  h.clickNumber(1, 0);
  assert.equal(h.audioTones.length, 0, '喚醒前不應排程');
  await new Promise((r) => setImmediate(r));
  assert.equal(h.audioTones.length, 1, '喚醒後補播第一聲');
});

test('右鍵或被忽略的 pointerdown 不會吃掉後續其他格子的 click 備援', () => {
  const h = createHarness();
  h.clickNumber(1, 0);
  // 滑鼠右鍵被忽略，不應影響後續 click-only 裝置
  h.el.board.dispatch('pointerdown', { target: h.findCell(5), pointerType: 'mouse', button: 2 });
  h.el.board.dispatch('click', { target: h.findCell(2) });
  assert.equal(h.el.next.textContent, '3');
  assert.equal(h.el.errors.textContent, '0');
});

test('支援 3x3 到 7x7 完整遊玩，且不同大小與模式紀錄互相獨立', () => {
  const h = createHarness();
  for (const sz of [3, 4, 5, 6, 7]) {
    h.el.size.value = String(sz);
    h.el.size.dispatch('change');
    const total = sz * sz;
    assert.equal(h.el.board.children.length, total);
    assert.equal(h.el.total.textContent, String(total));
    assert.equal(h.el.board.style.getPropertyValue('--n'), String(sz));
    for (let n = 1; n <= total; n++) h.clickNumber(n, 150);
    assert.equal(h.el.next.textContent, '✓');
    assert.equal(h.el.rChart.children.length, total - 1);
  }

  // 切到困難模式後最佳與近期紀錄應獨立，且盤面重開
  h.el.hard.checked = true;
  h.el.hard.dispatch('change');
  assert.equal(h.el.best.textContent, '--');
  assert.match(h.el.historySummary.textContent, /困難・尚無成績/);
  assert.equal(h.el.next.textContent, '1');
});

test('進行中切換視覺／音效開關不中斷遊戲，關閉音效後不再發聲', () => {
  const h = createHarness();
  h.clickNumber(1, 0);
  h.clickNumber(2, 100);
  assert.equal(h.el.next.textContent, '3');

  h.el.showFix.checked = false;
  h.el.showFix.dispatch('change');
  assert.ok(h.el.fixation.classList.contains('off'));
  h.el.hideNext.checked = true;
  h.el.hideNext.dispatch('change');
  const tonesBeforeMute = h.audioTones.length;
  h.el.sound.checked = false;
  h.el.sound.dispatch('change');
  h.el.themeBtn.dispatch('click');

  assert.equal(h.el.next.textContent, '3', '切換檢視或音效設定不應重開進度');
  h.clickNumber(3, 100);
  assert.equal(h.el.next.textContent, '4');
  assert.equal(h.audioTones.length, tonesBeforeMute, '靜音後不應排程新音效');
});

test('純鍵盤（方向鍵＋Enter／Space）可完整通關，長按 repeat 與重複 click 不扣錯', () => {
  const h = createHarness();
  h.el.size.value = '3';
  h.el.size.dispatch('change');
  const cells = h.el.board.children;

  // 四向邊界不越界
  h.el.board.dispatch('keydown', { key: 'ArrowLeft', target: cells[0] });
  assert.equal(h.document.activeElement, cells[0]);
  h.el.board.dispatch('keydown', { key: 'ArrowRight', target: cells[2] });
  assert.equal(h.document.activeElement, cells[2]);
  h.el.board.dispatch('keydown', { key: 'ArrowDown', target: cells[8] });
  assert.equal(h.document.activeElement, cells[8]);

  for (let n = 1; n <= 9; n++) {
    const cell = h.findCell(n);
    const key = n % 2 === 1 ? 'Enter' : ' ';
    h.el.board.dispatch('keydown', { key, target: cell, repeat: true });
    if (n === 1) assert.equal(h.el.next.textContent, '1', '長按 repeat 應被忽略');
    h.el.board.dispatch('keydown', { key, target: cell, repeat: false });
    h.el.board.dispatch('click', { target: cell });
  }
  assert.equal(h.el.next.textContent, '✓');
  assert.equal(h.el.errors.textContent, '0');
});

test('結算彈窗點擊遮罩關閉、彈窗開啟時按 R 重開、Cmd+R 不攔截', () => {
  const h = createHarness();
  h.el.size.value = '3';
  h.el.size.dispatch('change');
  for (let n = 1; n <= 9; n++) h.clickNumber(n, 200);
  h.flushTimers(900);
  assert.equal(h.el.result.open, true);

  h.el.result.getBoundingClientRect = () => ({ left: 100, right: 400, top: 100, bottom: 500 });
  h.el.result.dispatch('click', { target: h.el.result, clientX: 200, clientY: 200 });
  assert.equal(h.el.result.open, true, '點在彈窗內留白處不應關閉');
  h.el.result.dispatch('click', { target: h.el.result, clientX: 10, clientY: 10 });
  assert.equal(h.el.result.open, false, '點在彈窗外遮罩應關閉');
  assert.equal(h.el.next.textContent, '✓');

  h.el.showResult.dispatch('click');
  assert.equal(h.el.result.open, true);
  h.document.dispatch('keydown', { key: 'R', target: h.el.again });
  assert.equal(h.el.result.open, false);
  assert.equal(h.el.next.textContent, '1');

  h.clickNumber(1, 0);
  const cmdR = h.document.dispatch('keydown', { key: 'r', metaKey: true });
  assert.equal(h.el.next.textContent, '2');
  assert.ok(!cmdR.defaultPrevented, '系統快捷鍵 Cmd+R 不應被攔截');
});

test('最佳成績更新與未破紀錄提示正確，歷史紀錄最多保留 10 筆', () => {
  const h = createHarness();
  h.el.size.value = '3';
  h.el.size.dispatch('change');

  for (let n = 1; n <= 9; n++) h.clickNumber(n, 300);
  assert.equal(h.el.rBestLine.className, 'new-best');
  assert.equal(h.el.best.textContent, '2.40s');

  h.el.restart.dispatch('click');
  for (let n = 1; n <= 9; n++) h.clickNumber(n, 500);
  assert.equal(h.el.rBestLine.className, '');
  assert.match(h.el.rBestLine.textContent, /2\.40 秒/);
  assert.equal(h.el.best.textContent, '2.40s');

  for (let g = 0; g < 10; g++) {
    h.el.restart.dispatch('click');
    for (let n = 1; n <= 9; n++) h.clickNumber(n, 200);
  }
  assert.equal(h.el.historyList.children.length, 10);
  assert.equal(h.el.best.textContent, '1.60s');
});

test('慶祝波浪跑完才彈結算；降低動態偏好時縮短等待', () => {
  const h = createHarness();
  h.el.size.value = '3';
  h.el.size.dispatch('change');
  for (let n = 1; n <= 9; n++) h.clickNumber(n, 200);
  h.flushTimers(300);
  assert.equal(h.el.result.open, false, '250ms 時慶祝動畫還在跑，不應被彈窗蓋住');
  h.flushTimers(600);
  assert.equal(h.el.result.open, true);

  const rm = createHarness({}, { matchMedia: (q) => ({ matches: /reduce/.test(q) }) });
  rm.el.size.value = '3';
  rm.el.size.dispatch('change');
  for (let n = 1; n <= 9; n++) rm.clickNumber(n, 200);
  rm.flushTimers(260);
  assert.equal(rm.el.result.open, true, '無波浪時不必久等');
});

test('進場過場固定約 0.7 秒結束，不隨格數變長', () => {
  const h = createHarness();
  h.el.size.value = '7';
  h.el.size.dispatch('change');
  assert.ok(h.el.board.classList.contains('entering'));
  h.flushTimers(710);
  assert.ok(!h.el.board.classList.contains('entering'));
});

test('焦點在勾選框時按 R 可重開，文字輸入框與下拉選單仍不攔截', () => {
  const h = createHarness();
  h.clickNumber(1, 0);
  h.el.hard.type = 'checkbox';
  const evt = h.document.dispatch('keydown', { key: 'r', target: h.el.hard });
  assert.ok(evt.defaultPrevented);
  assert.equal(h.el.next.textContent, '1', '勾選框焦點下 R 應重開');

  h.clickNumber(1, 0);
  const text = { tagName: 'INPUT', type: 'text' };
  h.document.dispatch('keydown', { key: 'r', target: text });
  h.document.dispatch('keydown', { key: 'r', target: h.el.size });
  assert.equal(h.el.next.textContent, '2', '文字框與下拉選單的 R 不應重開');
});

test('長按超過 5 秒後放開，click 仍不重算；放開 1 秒後才來的同格 click 正常處理', () => {
  const h = createHarness();
  h.clickNumber(1, 0);
  h.clickNumber(2, 100);
  h.flushTimers(6000); // 長按 6 秒（舊版 5 秒時窗會在此重複扣錯）
  h.document.dispatch('pointerup', {});
  h.el.board.dispatch('click', { target: h.findCell(2) });
  assert.equal(h.el.errors.textContent, '0');
  assert.equal(h.el.next.textContent, '3');

  // 輔助工具在放開很久之後另行派發 click：視為新的操作
  h.clickNumber(3, 100);
  h.document.dispatch('pointerup', {});
  h.flushTimers(1500);
  h.el.board.dispatch('click', { target: h.findCell(4) });
  assert.equal(h.el.next.textContent, '5');
});

test('結算分布圖：依水平位置讀值，觸控也看得到數字與耗時，重開結算時重置', () => {
  const h = createHarness();
  h.el.size.value = '3';
  h.el.size.dispatch('change');
  for (let n = 1; n <= 9; n++) h.clickNumber(n, n === 5 ? 900 : 200);
  const bars = h.el.rChart.children;
  assert.equal(bars.length, 8);
  assert.match(h.el.rChartReadout.textContent, /點按或滑過/);

  h.el.rChart.getBoundingClientRect = () => ({ left: 0, right: 80, top: 0, bottom: 50 });
  // 8 根長條各 10px 寬；x=35 落在第 4 根（數字 5，最慢）
  h.el.rChart.dispatch('pointerdown', { target: h.el.rChart, clientX: 35, pointerType: 'touch' });
  assert.match(h.el.rChartReadout.textContent, /數字 5：0\.90 秒（卡最久）/);
  assert.ok(bars[3].classList.contains('active'));

  // 手指拖曳可連續讀值；未按住的觸控 move 不改變
  h.el.rChart.dispatch('pointermove', { target: h.el.rChart, clientX: 5, pointerType: 'touch', buttons: 1 });
  assert.match(h.el.rChartReadout.textContent, /數字 2：/);
  assert.ok(!bars[3].classList.contains('active'));
  h.el.rChart.dispatch('pointermove', { target: h.el.rChart, clientX: 75, pointerType: 'touch', buttons: 0 });
  assert.match(h.el.rChartReadout.textContent, /數字 2：/);

  h.el.restart.dispatch('click');
  for (let n = 1; n <= 9; n++) h.clickNumber(n, 200);
  assert.match(h.el.rChartReadout.textContent, /點按或滑過/);
});
