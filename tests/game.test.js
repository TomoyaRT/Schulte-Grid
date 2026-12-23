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
    this.focused = false;
    this.blurred = false;
  }
  focus() {
    this.focused = true;
    this.blurred = false;
  }
  blur() {
    this.focused = false;
    this.blurred = true;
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

function createHarness(initialStorage = {}) {
  let nowMs = 1000;
  let timerSeq = 1;
  const timers = new Map();
  let rafSeq = 1;
  const rafs = new Map();
  const storageMap = new Map(Object.entries(initialStorage));
  const vibrated = [];
  const audioTones = [];
  let audioCtxCount = 0;

  const elementsById = new Map();
  const addEl = (tag, id, init) => {
    const el = new FakeElement(tag, id);
    if (init) init(el);
    if (id) elementsById.set(id, el);
    return el;
  };

  const board = addEl('div', 'board');
  const cover = addEl('button', 'cover');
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

  const docListeners = new Map();
  const documentElement = new FakeElement('html');
  const document = {
    documentElement,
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

  class FakeAudioContext {
    constructor() {
      audioCtxCount += 1;
      this.state = 'running';
      this.currentTime = 0;
      this.destination = {};
    }
    resume() { this.state = 'running'; }
    createOscillator() {
      const tone = { type: '', freq: 0, glideFrom: 0 };
      return {
        set type(v) { tone.type = v; },
        frequency: {
          setValueAtTime(f) { tone.freq = f; },
          exponentialRampToValueAtTime(f) { tone.glideFrom = tone.freq; tone.freq = f; },
        },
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

  // 點擊開局遮罩揭開數字（detail 1 = 滑鼠點擊）
  function reveal() {
    return cover.dispatch('click', { detail: 1 });
  }

  // 執行一次目前排定的 requestAnimationFrame 回呼
  function runFrame() {
    const pending = [...rafs.entries()];
    rafs.clear();
    for (const [, fn] of pending) fn(nowMs);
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
      board, cover, next, time, errors, best, total, hud,
      progressTrack, progressFill, restart, themeBtn, size, hard,
      hideNext, sound, hint, historySummary, historyList,
      result, rRating, rTime, rErrors, rAccuracy, rAvg, rFast, rSlow,
      rBestLine, rTotal, rChart,
    },
    document,
    storageMap,
    vibrated,
    audioTones,
    getAudioCtxCount: () => audioCtxCount,
    findCell,
    clickNumber,
    reveal,
    runFrame,
    flushTimers,
  };
}

test('初始化建立 5x5 盤面，開局前點錯不計錯誤並給出提示', () => {
  const h = createHarness();
  assert.equal(h.el.board.children.length, 25);
  assert.equal(h.el.next.textContent, '1');
  assert.equal(h.el.best.textContent, '--');
  assert.equal(h.el.progressFill.style.width, '0%');

  h.reveal();
  h.clickNumber(9, 100);
  assert.equal(h.el.errors.textContent, '0');
  assert.equal(h.el.next.textContent, '1');
  assert.match(h.el.hint.textContent, /1/);
});

test('完整遊玩 1 到 25（含中途誤點）正確結算、存歷史與畫分布圖', () => {
  const h = createHarness();
  h.reveal();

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
  h.flushTimers(260);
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
  h.reveal();

  for (let n = 1; n <= 9; n++) h.clickNumber(n, 200);
  h.flushTimers(260);
  h.el.result.close('again');
  assert.equal(h.el.next.textContent, '1');

  h.reveal();
  for (let n = 1; n <= 9; n++) h.clickNumber(n, 200);
  h.flushTimers(260);
  assert.equal(h.el.result.open, true);

  // 模擬 Esc：close() 不帶回傳值
  h.el.result.close();
  assert.equal(h.el.next.textContent, '✓', 'Esc 關閉應保留已完成盤面供檢視');
});

test('剛完賽 250ms 內立刻按重新開始，舊的結算彈窗不會誤跳出', () => {
  const h = createHarness();
  h.el.size.value = '3';
  h.el.size.dispatch('change');
  h.reveal();

  for (let n = 1; n <= 9; n++) h.clickNumber(n, 200);
  assert.equal(h.el.result.open, false);

  // 立即按重新開始
  h.el.restart.dispatch('click');
  assert.equal(h.el.next.textContent, '1');

  // 經過 300ms 仍不應跳出舊的結算彈窗
  h.flushTimers(300);
  assert.equal(h.el.result.open, false);
  assert.equal(h.el.result.modalShowCount, 0);
});

test('正確音效隨進度由低到高、能量層逐段疊加，衝刺段有上滑音', () => {
  const h = createHarness();
  h.reveal();
  const perPick = [];
  for (let n = 1; n <= 24; n++) {
    const before = h.audioTones.length;
    h.clickNumber(n, 500);
    perPick.push(h.audioTones.slice(before));
  }
  const mainFreqs = perPick.map((tones) => tones[0].freq);
  for (let i = 1; i < mainFreqs.length; i++) {
    assert.ok(mainFreqs[i] >= mainFreqs[i - 1], `第 ${i + 1} 格音高不應比前一格低`);
  }
  assert.ok(mainFreqs[23] > mainFreqs[0] * 3, '最後音高應明顯高於開頭（約兩個八度以上）');
  // 層數：起步 1 層 → 衝刺 4 層
  assert.equal(perPick[0].length, 1);
  assert.equal(perPick[9].length, 2);
  assert.equal(perPick[14].length, 3);
  assert.equal(perPick[22].length, 4);
  assert.ok(perPick[22][0].glideFrom > 0 && perPick[22][0].glideFrom < perPick[22][0].freq);
  assert.equal(perPick[0][0].glideFrom, 0, '起步段不上滑');

  // 最後一格（25）完賽琶音應承接第 24 格並往上突破，不往下掉
  const beforeFinish = h.audioTones.length;
  h.clickNumber(25, 500);
  const finishTones = h.audioTones.slice(beforeFinish);
  assert.ok(finishTones.length >= 4);
  assert.ok(Math.max(...finishTones.map((t) => t.freq)) > mainFreqs[23], '完賽最高音應高於第 24 格');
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
  h.reveal();
  h.clickNumber(1, 0);
  assert.equal(h.el.next.textContent, '2');
  h.document.dispatch('keydown', { key: 'r' });
  assert.equal(h.el.next.textContent, '1');

  // 在 input 上按 R 不會誤觸重開
  h.reveal();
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

test('開局遮罩：揭開前看不到也點不到數字，每局重開都重新遮住並重新洗牌', () => {
  const h = createHarness();
  assert.ok(h.el.board.classList.contains('veiled'));
  assert.equal(h.el.board.inert, true);
  assert.equal(h.el.cover.classList.contains('gone'), false);

  // 遮罩中點數字無效
  h.clickNumber(1, 100);
  assert.equal(h.el.next.textContent, '1');
  assert.equal(h.findCell(1).classList.contains('done'), false);

  h.reveal();
  assert.equal(h.el.board.classList.contains('veiled'), false);
  assert.equal(h.el.board.inert, false);
  assert.ok(h.el.cover.classList.contains('gone'));
  assert.ok(h.el.board.classList.contains('reveal'));
  h.flushTimers(700);
  assert.equal(h.el.board.classList.contains('reveal'), false, '揭開動畫結束後移除 class');

  h.clickNumber(1, 100);
  assert.equal(h.el.next.textContent, '2');
  // 遊戲中再點遮罩不會有作用
  h.reveal();
  assert.equal(h.el.next.textContent, '2');

  // 連續重開多次：每次都重新遮住，且至少有一次排列不同（25! 種排列，重複機率可忽略）
  const layouts = new Set();
  for (let k = 0; k < 5; k++) {
    h.el.restart.dispatch('click');
    assert.ok(h.el.board.classList.contains('veiled'));
    assert.equal(h.el.board.inert, true);
    layouts.add(h.el.board.children.map((c) => c.dataset.value).join(','));
  }
  assert.ok(layouts.size > 1);
});

test('遮罩中按 Space 可揭開；R 鍵重開後回到遮罩', () => {
  const h = createHarness();
  h.document.dispatch('keydown', { key: ' ' });
  assert.equal(h.el.board.classList.contains('veiled'), false);
  h.clickNumber(1, 50);
  assert.equal(h.el.next.textContent, '2');

  // 遊戲中按 Space 不會有副作用
  h.document.dispatch('keydown', { key: ' ' });
  assert.equal(h.el.next.textContent, '2');

  h.document.dispatch('keydown', { key: 'r' });
  assert.ok(h.el.board.classList.contains('veiled'));
  assert.equal(h.el.next.textContent, '1');

  // 滑鼠按重新開始後按鈕應退焦（不干擾後續 Space/Enter 揭開）；鍵盤啟動則焦點移至遮罩
  h.el.restart.dispatch('click', { detail: 1 });
  assert.equal(h.el.restart.blurred, true);
  h.el.restart.dispatch('click', { detail: 0 });
  assert.equal(h.el.cover.focused, true);
});

test('點擊越快回饋越強：慢速維持原樣，連續快點升到極速，停頓或點錯退回', () => {
  const h = createHarness();
  h.reveal();
  // 慢慢點：只有原本的綠框
  for (let n = 1; n <= 4; n++) h.clickNumber(n, 1500);
  const slowCell = h.findCell(4);
  assert.ok(slowCell.classList.contains('flash-ok'));
  assert.ok(!['fx-1', 'fx-2', 'fx-3'].some((c) => slowCell.classList.contains(c)));
  assert.equal(h.el.board.dataset.speed, '0');

  // 中速
  for (let n = 5; n <= 7; n++) h.clickNumber(n, 700);
  assert.ok(h.findCell(7).classList.contains('fx-1'));
  assert.equal(h.el.board.dataset.speed, '1');

  // 快速
  for (let n = 8; n <= 10; n++) h.clickNumber(n, 500);
  assert.ok(h.findCell(10).classList.contains('fx-2'));
  assert.equal(h.el.progressTrack.dataset.speed, '2');
  assert.equal(h.el.hud.dataset.speed, '2');

  // 極速連擊：後點的格子層級嚴格高於先點的格子，避免擴散波紋被遮住
  for (let n = 11; n <= 13; n++) h.clickNumber(n, 250);
  assert.ok(h.findCell(13).classList.contains('fx-3'));
  assert.equal(h.el.board.dataset.speed, '3');
  assert.equal(h.el.hud.dataset.speed, '3');
  assert.ok(Number(h.findCell(13).style.zIndex) > Number(h.findCell(12).style.zIndex));

  // 點錯立即退回，且緊接著點對一格不會直接跳回極速，需重新累積快點才升級
  h.clickNumber(20, 100);
  assert.equal(h.el.board.dataset.speed, '0');
  h.clickNumber(14, 150);
  assert.equal(h.el.board.dataset.speed, '0', '點錯後第一格不應沿用舊連擊直接升回極速');

  // 再連續快點回到極速，然後停頓：下一幀 tick 會退回慢速
  for (let n = 15; n <= 17; n++) h.clickNumber(n, 250);
  assert.equal(h.el.board.dataset.speed, '3');
  h.flushTimers(1500);
  h.runFrame();
  assert.equal(h.el.board.dataset.speed, '0');

  // 停頓後的慢點不應沿用舊連擊反彈成 Tier 1/2（回歸：[250, 250, 1300] 平均 600 曾觸發 Tier 2）
  h.clickNumber(18, 0);
  const pausedCell = h.findCell(18);
  assert.ok(!['fx-1', 'fx-2', 'fx-3'].some((c) => pausedCell.classList.contains(c)), '停頓 1.5 秒後的慢點應維持原本樣式');
  assert.equal(h.el.board.dataset.speed, '0');
  h.clickNumber(19, 500);
  assert.equal(h.el.board.dataset.speed, '0', '停頓後只點一格不足以重新累積連擊');
  h.clickNumber(20, 250);
  h.clickNumber(21, 250);
  assert.equal(h.el.board.dataset.speed, '3', '停頓後重新連續快點可再升級');

  // 停頓 1.9 秒（未經 tick）直接點下也一樣切斷連擊
  for (let n = 22; n <= 23; n++) h.clickNumber(n, 250);
  h.clickNumber(24, 1900);
  assert.equal(h.el.board.dataset.speed, '0', '停頓 1.9 秒後的慢點不應觸發 Tier 1');

  // 新局重設
  h.el.restart.dispatch('click');
  assert.equal(h.el.board.dataset.speed, '0');
});

test('小尺寸 3x3 音階與完賽銜接正確，且靜音時不建立音效環境也不發聲', () => {
  const h = createHarness();
  h.el.size.value = '3';
  h.el.size.dispatch('change');
  h.reveal();
  assert.equal(h.getAudioCtxCount(), 1, '揭開遮罩應預熱 AudioContext');

  let penultimateMaxFreq = 0;
  for (let n = 1; n <= 8; n++) {
    const before = h.audioTones.length;
    h.clickNumber(n, 400);
    if (n === 8) {
      const step8 = h.audioTones.slice(before);
      assert.equal(step8.length, 4, '3x3 第 8 格應進入衝刺段 4 層音效');
      penultimateMaxFreq = step8[0].freq;
    }
  }
  const beforeFinish = h.audioTones.length;
  h.clickNumber(9, 400);
  const finishTones = h.audioTones.slice(beforeFinish);
  assert.ok(Math.max(...finishTones.map((t) => t.freq)) > penultimateMaxFreq, '3x3 完賽最高音應高於第 8 格');

  // 靜音模式下重載：揭開與完賽皆不建立 AudioContext、不發聲
  const muted = createHarness({
    'schulte.settings': JSON.stringify({ size: '3', hard: false, hideNext: false, sound: false, theme: 'system' }),
  });
  muted.reveal();
  for (let n = 1; n <= 9; n++) muted.clickNumber(n, 300);
  assert.equal(muted.getAudioCtxCount(), 0);
  assert.equal(muted.audioTones.length, 0);
});

test('遮罩無障礙焦點、鍵盤防連發、切換模式重置與舊版設定相容', () => {
  // 舊版含 showFix 欄位的設定能安全載入且不報錯
  const h = createHarness({
    'schulte.settings': JSON.stringify({
      size: '4',
      hard: false,
      showFix: true,
      hideNext: true,
      sound: true,
      theme: 'light',
    }),
  });
  assert.equal(h.el.board.children.length, 16);
  assert.equal(h.el.hideNext.checked, true);
  assert.equal(h.document.documentElement.getAttribute('data-theme'), 'light');

  // 遮罩中在 SUMMARY / 一般 BUTTON 上按 Space 不誤揭開
  const fakeSummary = new FakeElement('summary');
  h.document.dispatch('keydown', { key: ' ', target: fakeSummary });
  assert.equal(h.el.board.classList.contains('veiled'), true);

  // 滑鼠揭開：cover 先退焦並設 inert + aria-hidden="true"
  h.el.cover.focus();
  h.reveal();
  assert.equal(h.el.cover.blurred, true);
  assert.equal(h.el.cover.inert, true);
  assert.equal(h.el.cover.getAttribute('aria-hidden'), 'true');

  // 鍵盤揭開：焦點移至盤面第一格
  h.el.restart.dispatch('click', { detail: 0 });
  assert.equal(h.el.cover.inert, false);
  h.el.cover.dispatch('click', { detail: 0 });
  assert.equal(h.el.board.children[0].focused, true);

  // 鍵盤長按（repeat: true）在格子上不累計重複錯誤，長按 R 不重複重開
  h.clickNumber(1, 0);
  const wrongCell = h.findCell(5);
  h.el.board.dispatch('keydown', { key: 'Enter', target: wrongCell, repeat: true });
  assert.equal(h.el.errors.textContent, '0');
  h.document.dispatch('keydown', { key: 'r', repeat: true });
  assert.equal(h.el.next.textContent, '2', '長按 R 不應重複重建盤面');

  // 高速連擊中切換困難模式：立即重開、重新遮罩、速度退回 0
  for (let n = 2; n <= 4; n++) h.clickNumber(n, 250);
  assert.equal(h.el.board.dataset.speed, '3');
  h.el.hard.checked = true;
  h.el.hard.dispatch('change');
  assert.equal(h.el.board.classList.contains('veiled'), true);
  assert.equal(h.el.board.dataset.speed, '0');
  assert.equal(h.el.next.textContent, '1');
});

test('靜態檢核：HTML/CSS 無中央紅點殘留且所有 DOM ID 對應完整', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
  assert.doesNotMatch(html, /fixation|showFix|注視/);
  assert.doesNotMatch(css, /fixation/);

  const requiredIds = [
    'board', 'cover', 'next', 'time', 'errors', 'best', 'total',
    'progressFill', 'restart', 'themeBtn', 'size', 'hard', 'hideNext',
    'sound', 'hint', 'historySummary', 'historyList', 'result',
    'rRating', 'rTime', 'rErrors', 'rAccuracy', 'rAvg', 'rFast',
    'rSlow', 'rBestLine', 'rTotal', 'rChart',
  ];
  for (const id of requiredIds) {
    assert.ok(html.includes(`id="${id}"`), `index.html 缺少 id="${id}"`);
  }
});
