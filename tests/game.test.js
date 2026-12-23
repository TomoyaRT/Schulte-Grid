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

function createHarness(initialStorage = {}, extraGlobals = {}) {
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
  const size = addEl('select', 'size', (el) => {
    el.options = ['3', '4', '5', '6', '7'].map((v) => ({ value: v }));
    el.value = '5';
  });
  const soundToggle = addEl('label', '', (el) => {
    el.className = 'btn secondary ctrl sound-toggle';
  });
  const sound = addEl('input', 'sound', (el) => { el.checked = true; });
  soundToggle.append(sound);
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
      this.sampleRate = 8000;
      this.destination = {};
    }
    resume() { this.state = 'running'; }
    createBuffer(channels, length) {
      const data = new Float32Array(length);
      return { getChannelData: () => data };
    }
    createBufferSource() {
      return {
        buffer: null,
        playbackRate: { value: 1 },
        connect() {},
        start() {
          const isSample = Boolean(this.buffer && this.buffer.sampleBytes);
          audioTones.push({
            type: isSample ? 'sample' : 'noise',
            sampleBytes: isSample ? this.buffer.sampleBytes : 0,
            rate: this.playbackRate.value,
            freq: 0,
            glideFrom: 0,
          });
        },
      };
    }
    // 真實音檔解碼：回傳記錄原始位元組數的假 buffer，方便測試分辨是哪個音檔
    decodeAudioData(arrayBuffer, ok) {
      ok({ sampleBytes: arrayBuffer.byteLength });
    }
    createBiquadFilter() {
      return { type: '', frequency: { value: 0 }, Q: { value: 0 }, connect() {} };
    }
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
          value: 1,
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
    Uint8Array,
    atob: (s) => Buffer.from(s, 'base64').toString('latin1'),
    ...extraGlobals,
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
      progressTrack, progressFill, restart, size, sound, soundToggle, hint,
      historySummary, historyList,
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

test('初始化建立 5x5 盤面；遮罩中不計時，按下開始就立即計時', () => {
  const h = createHarness();
  assert.equal(h.el.board.children.length, 25);
  assert.equal(h.el.next.textContent, '1');
  assert.equal(h.el.best.textContent, '--');
  assert.equal(h.el.progressFill.style.width, '0%');
  assert.match(h.el.hint.textContent, /1/, '開局前提示從 1 依序點');

  // 遮罩中經過再久都不計時
  h.flushTimers(5000);
  h.runFrame();
  assert.equal(h.el.time.textContent, '0.00');

  // 按下開始：還沒點 1，計時就已經在跑
  h.reveal();
  h.flushTimers(1500);
  h.runFrame();
  assert.equal(h.el.time.textContent, '1.50');

  // 已經開始，點錯就算錯誤
  h.clickNumber(9, 100);
  assert.equal(h.el.errors.textContent, '1');
  assert.equal(h.el.next.textContent, '1');

  // 找 1 花的時間也算進成績
  h.clickNumber(1, 400);
  h.runFrame();
  assert.equal(h.el.time.textContent, '2.00');
  assert.equal(h.el.next.textContent, '2');
});

test('鍵盤（Space）開始也立即計時，R 重開後回到遮罩且計時歸零', () => {
  const h = createHarness();
  h.document.dispatch('keydown', { key: ' ' });
  h.flushTimers(800);
  h.runFrame();
  assert.equal(h.el.time.textContent, '0.80');
  h.document.dispatch('keydown', { key: 'r' });
  assert.equal(h.el.time.textContent, '0.00');
  h.flushTimers(800);
  h.runFrame();
  assert.equal(h.el.time.textContent, '0.00', '重開後未按開始不計時');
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
  assert.equal(h.el.rChart.children.length, 25, '按下開始就計時，分布圖含數字 1（1 → 25）');
  // 25 格約 12.3 秒（含 2 秒卡住）→ 5x5 基準 11–15 秒為 S 級
  assert.match(h.el.rRating.textContent, /^S 級・/);
  assert.ok(h.el.rRating.classList.contains('tier-s'));
  assert.match(h.el.historyList.children[0].children[1].textContent, /^S 級/);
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

// 一次點擊產生的有音高聲部（合成音的振盪器聲部）
const pitched = (tones) => tones.filter((t) => t.type !== 'noise' && t.type !== 'sample');

test('5x5 所有成功點擊（1–24）都用收尾段同一種點擊音，不插播提示音、音域不刺耳', () => {
  const h = createHarness();
  h.reveal();
  const perPick = [];
  for (let n = 1; n <= 24; n++) {
    const before = h.audioTones.length;
    h.clickNumber(n, 500);
    perPick.push(h.audioTones.slice(before));
  }
  // 每一下都只有一個乾淨的點擊聲：沒有噪音層、沒有滑音、沒有疊播的提示音
  perPick.forEach((tones, i) => {
    assert.equal(pitched(tones).length, 1, `第 ${i + 1} 格應只有一個點擊聲`);
    assert.ok(!tones.some((t) => t.type === 'noise'), `第 ${i + 1} 格不應有噪音層`);
    assert.ok(pitched(tones).every((t) => t.glideFrom === 0), `第 ${i + 1} 格不應有生硬的起音滑音`);
  });

  const clickFreq = perPick.map((tones) => pitched(tones)[0].freq);
  assert.deepEqual([...new Set(clickFreq)], [880], '1–24 格全部使用收尾段的點擊音（合成備援 880 Hz）');

  // 點擊音壓在 1.2kHz 以下，不尖銳刺耳
  assert.ok(Math.max(...clickFreq) <= 1200, '點擊音不應尖銳刺耳');

  // 完賽：輕快上行，最高音仍不超過 1.2kHz，且高於最後一階點擊音
  const beforeFinish = h.audioTones.length;
  h.clickNumber(25, 500);
  const finishTones = pitched(h.audioTones.slice(beforeFinish));
  assert.ok(finishTones.length >= 4);
  const finishMax = Math.max(...finishTones.map((t) => t.freq));
  assert.ok(finishMax > clickFreq[23] && finishMax <= 1200);

  // 點錯：短促柔和的悶聲，不是低沉的長音
  h.el.restart.dispatch('click');
  h.reveal();
  h.clickNumber(1, 100);
  const beforeBad = h.audioTones.length;
  h.clickNumber(9, 100);
  const badTones = pitched(h.audioTones.slice(beforeBad));
  assert.equal(badTones.length, 1);
  assert.ok(badTones[0].freq >= 250, '錯誤音不應過度低沉');
});

test('有載入真實音檔（window.SchulteSfx）時改播音檔，所有成功點擊都用收尾段音檔 tickLast', () => {
  const b64 = (n) => Buffer.alloc(n, 1).toString('base64');
  // 用不同長度區分各音檔
  const h = createHarness({}, {
    SchulteSfx: { tick: b64(10), tickMid: b64(15), tickLast: b64(18), milestone: b64(20), bad: b64(30), finish: b64(40) },
  });
  h.el.size.value = '3';
  h.el.size.dispatch('change');
  h.reveal();

  const perPick = [];
  for (let n = 1; n <= 8; n++) {
    const before = h.audioTones.length;
    h.clickNumber(n, 300);
    perPick.push(h.audioTones.slice(before));
  }
  // 全部走音檔，不再合成；每格只播一個音檔、原速播放
  perPick.forEach((tones) => {
    assert.equal(pitched(tones).length, 0);
    assert.equal(tones.length, 1);
    assert.equal(tones[0].rate, 1);
  });
  // 3×3：1–8 全部播 tickLast（18 bytes），不再播 tick / tickMid
  assert.deepEqual(perPick.map((t) => t[0].sampleBytes), [18, 18, 18, 18, 18, 18, 18, 18]);
  assert.ok(!perPick.flat().some((t) => t.sampleBytes === 20), '不再播放舊的升級提示音');

  const beforeFinish = h.audioTones.length;
  h.clickNumber(9, 300);
  assert.ok(h.audioTones.slice(beforeFinish).some((t) => t.sampleBytes === 40), '完賽播過關音檔');
});

test('R 鍵快速重開，大小與音效設定重載後保留', () => {
  const h = createHarness();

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

  // 切換大小與音效後，以同一份 localStorage 重新載入，確認設定保留
  h.el.size.value = '6';
  h.el.size.dispatch('change');
  h.el.sound.checked = false;
  h.el.sound.dispatch('change');
  const saved = Object.fromEntries(h.storageMap.entries());
  assert.deepEqual(JSON.parse(saved['schulte.settings']), { size: '6', sound: false });
  const h2 = createHarness(saved);
  assert.equal(h2.el.board.children.length, 36);
  assert.equal(h2.el.sound.checked, false);
  // 統一深色主題：不再寫入 data-theme
  assert.equal(h2.document.documentElement.getAttribute('data-theme'), null);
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

test('小尺寸 3x3 每格同一種點擊音、完賽銜接正確，且靜音時不建立音效環境也不發聲', () => {
  const h = createHarness();
  h.el.size.value = '3';
  h.el.size.dispatch('change');
  h.reveal();
  assert.equal(h.getAudioCtxCount(), 1, '揭開遮罩應預熱 AudioContext');

  const perPick = [];
  for (let n = 1; n <= 8; n++) {
    const before = h.audioTones.length;
    h.clickNumber(n, 400);
    perPick.push(pitched(h.audioTones.slice(before)));
  }
  const clickFreq = perPick.map((tones) => tones[0].freq);
  assert.deepEqual([...new Set(clickFreq)], [880], '3x3 的 1–8 格都用收尾段的點擊音');
  assert.ok(perPick.every((tones) => tones.length === 1), '每格只有一個點擊聲，不插播提示音');

  const beforeFinish = h.audioTones.length;
  h.clickNumber(9, 400);
  const finishTones = pitched(h.audioTones.slice(beforeFinish));
  assert.ok(Math.max(...finishTones.map((t) => t.freq)) > clickFreq[7], '3x3 完賽最高音應高於第 8 格');

  // 靜音模式下重載：揭開與完賽皆不建立 AudioContext、不發聲
  const muted = createHarness({
    'schulte.settings': JSON.stringify({ size: '3', hard: false, hideNext: false, sound: false, theme: 'system' }),
  });
  muted.reveal();
  for (let n = 1; n <= 9; n++) muted.clickNumber(n, 300);
  assert.equal(muted.getAudioCtxCount(), 0);
  assert.equal(muted.audioTones.length, 0);
});

test('遮罩無障礙焦點、鍵盤防連發、切換大小重置與舊版設定相容', () => {
  // 舊版含 showFix / hard / hideNext / theme 欄位的設定能安全載入，已移除的功能被忽略
  const h = createHarness({
    'schulte.settings': JSON.stringify({
      size: '4',
      hard: true,
      showFix: true,
      hideNext: true,
      sound: true,
      theme: 'light',
    }),
  });
  assert.equal(h.el.board.children.length, 16);
  assert.equal(h.el.board.classList.contains('hard'), false, '困難模式已移除，舊設定不應生效');
  assert.equal(h.el.hud.classList.contains('hide-next'), false, '隱藏下一個已移除，舊設定不應生效');
  assert.equal(h.el.progressTrack.classList.contains('hidden'), false);
  assert.equal(h.document.documentElement.getAttribute('data-theme'), null, '主題固定深色，舊的 light 設定不應套用');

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

  // 高速連擊中切換大小：立即重開、重新遮罩、速度退回 0
  for (let n = 2; n <= 4; n++) h.clickNumber(n, 250);
  assert.equal(h.el.board.dataset.speed, '3');
  h.el.size.value = '5';
  h.el.size.dispatch('change');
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
    'progressFill', 'restart', 'size', 'sound', 'hint', 'historySummary', 'historyList', 'result',
    'rRating', 'rTime', 'rErrors', 'rAccuracy', 'rAvg', 'rFast',
    'rSlow', 'rBestLine', 'rTotal', 'rChart',
  ];
  for (const id of requiredIds) {
    assert.ok(html.includes(`id="${id}"`), `index.html 缺少 id="${id}"`);
  }
});

test('靜態檢核：專案名 Schulte-Grid、左上角標題為「舒爾特方格」、副標依方格大小顯示「依序找出 1 → N」、移除舊說明文字', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /<title>舒爾特方格（Schulte-Grid）<\/title>/);
  assert.match(html, /<h1>舒爾特方格<\/h1>/);
  assert.match(html, /依序找出 1 → <span id="total">/);
  assert.doesNotMatch(html, /數字反應力/);
  assert.doesNotMatch(html + gameSource, /用餘光依序找出/);
  assert.doesNotMatch(html + gameSource, /點下 1 開始計時，點到/);
  assert.doesNotMatch(html + gameSource, /按 R 可快速重開/);

  // 副標的結尾數字跟著使用者選的方格大小變動（3×3～7×7）
  const h = createHarness();
  assert.equal(h.el.total.textContent, '25');
  for (const [s, expectedTotal] of [['3', '9'], ['4', '16'], ['5', '25'], ['6', '36'], ['7', '49']]) {
    h.el.size.value = s;
    h.el.size.dispatch('change');
    assert.equal(h.el.total.textContent, expectedTotal, `${s}×${s} 應顯示 1 → ${expectedTotal}`);
  }
  // 揭開後提示欄清空（CSS .hint:empty 不佔版面）
  h.reveal();
  assert.equal(h.el.hint.textContent, '');
});

test('靜態檢核：下方控制項（重新開始／方格大小／音效開關）統一按鈕樣式，音效關閉有對應樣式與狀態同步', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
  assert.match(html, /<button id="restart" class="btn primary ctrl"/);
  assert.match(html, /<select id="size" class="btn secondary ctrl ctrl-select"/);
  assert.match(html, /<label class="btn secondary ctrl sound-toggle">\s*<input type="checkbox" id="sound"/);
  assert.match(html, /class="sound-on"[^>]*>[^<]*音效：開/);
  assert.match(html, /class="sound-off"[^>]*>[^<]*音效：關/);
  // .btn 基礎規則定義在 .controls / .btn.ctrl 之前，避免覆蓋順序反轉
  assert.ok(css.indexOf('\n.btn {') < css.indexOf('\n.controls {'), '.btn 應在 .controls 之前定義');
  // 三個控制項同寬同高
  assert.match(css, /\.controls\s*\{[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(css, /\.btn\.ctrl\s*\{[^}]*width:\s*100%;[^}]*height:\s*44px;/);
  // 音效開／關兩種狀態優先度高於 .btn.secondary.ctrl，且具備 .is-off 降級規則
  assert.match(css, /\.btn\.secondary\.ctrl\.sound-toggle:has\(input:checked\)\s*\{/);
  assert.match(css, /\.btn\.secondary\.ctrl\.sound-toggle:has\(input:not\(:checked\)\)\s*\{/);
  assert.match(css, /\.btn\.secondary\.ctrl\.sound-toggle\.is-off\s*\{/);
  assert.match(css, /input:not\(:checked\) ~ \.sound-off\s*\{\s*display:\s*inline;/);
  assert.doesNotMatch(css, /\.opt\b/, '舊的 .opt 樣式已不再使用');

  // 八級評級徽章各有獨立樣式
  for (const tier of ['sss', 'ss', 's', 'a', 'b', 'c', 'd', 'e']) {
    assert.match(css, new RegExp(`\\.rating-badge\\.tier-${tier}\\s*\\{`), `缺少 .tier-${tier} 樣式`);
  }

  // 執行期切換音效開關與重載：.is-off 狀態同步正確
  const h = createHarness();
  assert.equal(h.el.soundToggle.classList.contains('is-off'), false, '預設音效開啟時不應有 is-off');
  h.el.sound.checked = false;
  h.el.sound.dispatch('change');
  assert.equal(h.el.soundToggle.classList.contains('is-off'), true, '關閉音效時應加上 is-off');

  const hMuted = createHarness(Object.fromEntries(h.storageMap.entries()));
  assert.equal(hMuted.el.sound.checked, false);
  assert.equal(hMuted.el.soundToggle.classList.contains('is-off'), true, '從設定載入關閉狀態時也應加上 is-off');
  hMuted.el.sound.checked = true;
  hMuted.el.sound.dispatch('change');
  assert.equal(hMuted.el.soundToggle.classList.contains('is-off'), false, '重新開啟音效時應移除 is-off');
});

test('靜態檢核：已移除困難模式、隱藏下一個與主題切換，統一深色主題', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
  for (const id of ['themeBtn', 'hard', 'hideNext']) {
    assert.ok(!html.includes(`id="${id}"`), `index.html 不應再有 id="${id}"`);
    assert.ok(!gameSource.includes(`$('${id}')`), `game.js 不應再取用 #${id}`);
  }
  assert.match(html, /<meta name="color-scheme" content="dark"/);
  assert.doesNotMatch(css, /prefers-color-scheme|data-theme/, '不應再有淺色／主題切換樣式');
  assert.doesNotMatch(css, /\.hard\b|hide-next/, '不應殘留已移除功能的樣式');
});

test('真實音效：sfx-data.js 提供三段點擊音與點錯、完賽 WAV 音檔，且在 game.js 之前載入、有 CREDITS 出處', () => {
  const root = path.join(__dirname, '..');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const sfxIdx = html.indexOf('src="sfx-data.js"');
  assert.ok(sfxIdx > 0 && sfxIdx < html.indexOf('src="game.js"'), 'sfx-data.js 要在 game.js 之前載入');

  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'sfx-data.js'), 'utf8'), sandbox);
  const sfx = sandbox.window.SchulteSfx;
  assert.equal(sfx.milestone, undefined, '已移除插播式升級提示音');
  for (const name of ['tick', 'tickMid', 'tickLast', 'bad', 'finish']) {
    const buf = Buffer.from(sfx[name], 'base64');
    assert.equal(buf.toString('ascii', 0, 4), 'RIFF', `${name} 應為 WAV`);
    assert.equal(buf.toString('ascii', 8, 12), 'WAVE', `${name} 應為 WAV`);
    const sampleRate = buf.readUInt32LE(24);
    const byteRate = buf.readUInt32LE(28);
    const seconds = (buf.length - 44) / byteRate;
    assert.ok(sampleRate >= 22050, `${name} 取樣率過低`);
    // 點擊音要短，連點時才不會糊成一片
    if (name.startsWith('tick')) assert.ok(seconds < 0.25, `${name} 長度 ${seconds.toFixed(3)}s 太長`);
    else assert.ok(seconds < 0.6, `${name} 長度 ${seconds.toFixed(3)}s 太長`);
  }

  const credits = fs.readFileSync(path.join(root, 'CREDITS.md'), 'utf8');
  assert.match(credits, /kenney\.nl\/assets\/interface-sounds/);
  assert.match(credits, /CC0/);
});

test('載入實際的 sfx-data.js 時，整局點擊都走真實音檔且不產生噪音層', () => {
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'sfx-data.js'), 'utf8'), sandbox);
  const h = createHarness({}, { SchulteSfx: sandbox.window.SchulteSfx });
  h.reveal();
  for (let n = 1; n <= 25; n++) {
    const before = h.audioTones.length;
    h.clickNumber(n, 400);
    const tones = h.audioTones.slice(before);
    assert.ok(tones.length === 1 && tones[0].type === 'sample', `第 ${n} 格應只播一個真實音檔`);
  }
  h.clickNumber(3, 100); // 完賽後點擊不再發聲
});
