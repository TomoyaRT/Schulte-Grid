/* 舒爾特方格 UI 層：負責 DOM、事件、計時顯示與最佳成績 */
(function () {
  'use strict';
  const L = window.SchulteLogic;
  const $ = (id) => document.getElementById(id);

  const el = {
    board: $('board'),
    fixation: $('fixation'),
    next: $('next'),
    time: $('time'),
    errors: $('errors'),
    best: $('best'),
    total: $('total'),
    hud: document.querySelector('.hud'),
    progressTrack: document.querySelector('.progress-track'),
    progressFill: $('progressFill'),
    restart: $('restart'),
    themeBtn: $('themeBtn'),
    size: $('size'),
    hard: $('hard'),
    showFix: $('showFix'),
    hideNext: $('hideNext'),
    sound: $('sound'),
    hint: $('hint'),
    historySummary: $('historySummary'),
    historyList: $('historyList'),
    result: $('result'),
    rRating: $('rRating'),
    rTime: $('rTime'),
    rErrors: $('rErrors'),
    rAccuracy: $('rAccuracy'),
    rAvg: $('rAvg'),
    rFast: $('rFast'),
    rSlow: $('rSlow'),
    rBestLine: $('rBestLine'),
    rTotal: $('rTotal'),
    rChart: $('rChart'),
    rChartReadout: $('rChartReadout'),
    again: $('again'),
    showResult: $('showResult'),
  };

  const SETTINGS_KEY = 'schulte.settings';
  const THEMES = ['system', 'light', 'dark'];
  const THEME_LABELS = { system: '主題：自動', light: '主題：淺色', dark: '主題：深色' };
  let theme = 'system';
  let state = null;
  let rafId = 0;
  let resultTimerId = 0;
  let enterTimerId = 0;
  let audioCtx = null;

  // 過場時長（需與 style.css 的 cell-in / wave 動畫總長一致）
  const ENTER_MS = 700;      // 進場：錯開總長 240ms + 單格 320ms + 緩衝
  const CELEBRATE_MS = 850;  // 慶祝波浪：錯開總長 360ms + 單格 450ms + 緩衝，之後才彈結算
  const reducedMotion = () =>
    typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------- 音效回饋（純 Web Audio API 合成，無外部檔案） ----------
  function ensureAudio() {
    if (!el.sound || !el.sound.checked) return null;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      if (!audioCtx) audioCtx = new Ctx();
      return audioCtx;
    } catch (_) {
      return null;
    }
  }

  function playBeep(freq, durationSec, type, gainPeak, delaySec = 0) {
    const ctx = ensureAudio();
    if (!ctx) return;
    // 首次點擊時 AudioContext 仍在 suspended，resume() 是非同步的；
    // 立刻排程會被瀏覽器吞掉，所以等喚醒完成再播。
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      Promise.resolve(ctx.resume())
        .then(() => scheduleBeep(ctx, freq, durationSec, type, gainPeak, delaySec))
        .catch(() => {});
      return;
    }
    scheduleBeep(ctx, freq, durationSec, type, gainPeak, delaySec);
  }

  function scheduleBeep(ctx, freq, durationSec, type, gainPeak, delaySec) {
    try {
      const now = ctx.currentTime + delaySec;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + durationSec + 0.01);
    } catch (_) { /* 瀏覽器限制或環境不支援時靜默忽略 */ }
  }

  function playFeedback(kind) {
    if (kind === 'ok') {
      const ratio = state ? state.splits.length / state.total : 0;
      playBeep(560 + ratio * 240, 0.05, 'sine', 0.055);
    } else if (kind === 'bad') {
      playBeep(175, 0.1, 'triangle', 0.075);
    } else if (kind === 'finish') {
      playBeep(523.25, 0.09, 'sine', 0.065, 0);
      playBeep(659.25, 0.09, 'sine', 0.065, 0.08);
      playBeep(783.99, 0.16, 'sine', 0.07, 0.16);
    }
  }

  // ---------- 本機儲存（只存在瀏覽器 localStorage） ----------
  const store = {
    get(key, fallback) {
      try {
        const v = localStorage.getItem(key);
        return v === null ? fallback : JSON.parse(v);
      } catch (_) {
        return fallback;
      }
    },
    set(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) { /* 私密模式等情況忽略 */ }
    },
  };

  const modeTag = () => (el.hard.checked ? 'hard' : 'normal');
  const bestKey = () => `schulte.best.${state.size}.${modeTag()}`;
  const historyKey = () => `schulte.history.${state.size}.${modeTag()}`;

  // 本機資料可能被手動改壞或來自舊版本，一律經過清洗再使用
  const readBest = () => L.sanitizeBest(store.get(bestKey(), null));
  const readHistory = () => L.sanitizeHistory(store.get(historyKey(), []));

  function renderBest() {
    const best = readBest();
    el.best.textContent = best === null ? '--' : `${L.formatTime(best)}s`;
  }

  function renderHistory() {
    if (!el.historySummary || !el.historyList || !state) return;
    const list = readHistory();
    const modeLabel = el.hard.checked ? '困難' : '一般';
    const avg = L.historyAverage(list);
    if (list.length === 0) {
      el.historySummary.textContent = `近期紀錄（${state.size}×${state.size} ${modeLabel}・尚無成績）`;
      const empty = document.createElement('li');
      empty.className = 'history-empty';
      empty.textContent = '完成一局後會在這裡保留最近 10 次成績（僅存於本機）。';
      el.historyList.replaceChildren(empty);
      return;
    }

    el.historySummary.textContent =
      `近期紀錄（${state.size}×${state.size} ${modeLabel}・近 ${list.length} 局平均 ${L.formatTime(avg)}s）`;

    el.historyList.replaceChildren(
      ...list.map((item, idx) => {
        const li = document.createElement('li');
        li.className = 'history-item';
        const left = document.createElement('span');
        left.textContent = `#${idx + 1}　${L.formatTime(item.ms)}s`;
        const right = document.createElement('span');
        right.className = 'meta';
        right.textContent = `${item.tier} 級・錯誤 ${item.errors}`;
        li.append(left, right);
        return li;
      })
    );
  }

  function renderSplitChart(summary) {
    if (!el.rChart) return;
    if (el.rTotal) el.rTotal.textContent = state.total;
    if (el.rChartReadout) el.rChartReadout.textContent = CHART_READOUT_HINT;
    const maxMs = Math.max(1, ...summary.splits.map((s) => s.ms));
    el.rChart.replaceChildren(
      ...summary.splits.map((s) => {
        const bar = document.createElement('div');
        bar.className = 'split-bar';
        if (summary.slowest && s.number === summary.slowest.number) bar.classList.add('slowest');
        else if (summary.fastest && s.number === summary.fastest.number) bar.classList.add('fastest');
        bar.style.height = `${Math.max(8, Math.round((s.ms / maxMs) * 100))}%`;
        bar.title = `數字 ${s.number}：${L.formatTime(s.ms)} 秒`;
        bar.dataset.number = s.number;
        bar.dataset.ms = s.ms;
        return bar;
      })
    );
  }

  // 分布圖讀值：title 在觸控裝置看不到，且 7×7 的長條只有幾 px 寬難以點中，
  // 所以依手指／滑鼠的水平位置選最近的長條，並在圖下方顯示數字與耗時。
  const CHART_READOUT_HINT = '點按或滑過長條，查看各數字耗時';
  function showChartReadout(e) {
    if (!el.rChart || !el.rChartReadout) return;
    const bars = el.rChart.children;
    if (!bars.length) return;
    let bar = e.target && e.target.closest ? e.target.closest('.split-bar') : null;
    if (typeof el.rChart.getBoundingClientRect === 'function' && typeof e.clientX === 'number') {
      const r = el.rChart.getBoundingClientRect();
      if (r.right > r.left) {
        const ratio = Math.min(0.9999, Math.max(0, (e.clientX - r.left) / (r.right - r.left)));
        bar = bars[Math.floor(ratio * bars.length)];
      }
    }
    if (!bar || !bar.dataset || !bar.dataset.number) return;
    Array.prototype.forEach.call(bars, (b) => b.classList.remove('active'));
    bar.classList.add('active');
    let tag = '';
    if (bar.classList.contains('slowest')) tag = '（卡最久）';
    else if (bar.classList.contains('fastest')) tag = '（最快）';
    el.rChartReadout.textContent = `數字 ${bar.dataset.number}：${L.formatTime(Number(bar.dataset.ms))} 秒${tag}`;
  }
  if (el.rChart) {
    el.rChart.addEventListener('pointerdown', showChartReadout);
    el.rChart.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse' || e.buttons) showChartReadout(e);
    });
  }

  function updateProgress() {
    if (!el.progressFill || !state) return;
    const completed = state.splits.length;
    el.progressFill.style.width = `${(completed / state.total) * 100}%`;
  }

  // ---------- 盤面 ----------
  function newGame() {
    cancelAnimationFrame(rafId);
    clearTimeout(resultTimerId);
    resultTimerId = 0;
    if (el.result && el.result.open && typeof el.result.close === 'function') {
      el.result.close('restart');
    }
    if (el.showResult) el.showResult.hidden = true;

    const size = Number(el.size.value);
    state = L.createGame(size);

    el.board.style.setProperty('--n', size);
    el.board.replaceChildren(
      ...state.board.map((value, idx) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'cell';
        b.textContent = value;
        b.dataset.value = value;
        b.style.setProperty('--i', idx);
        b.setAttribute('aria-label', `數字 ${value}`);
        return b;
      })
    );
    setStatus('ready');
    lastPick = { cell: null, at: -Infinity };
    pointerPending = { cell: null, at: -Infinity, upAt: null };
    // 洗牌進場過場：每格依序淡入縮放，讓玩家清楚看到盤面已刷新
    el.board.classList.remove('celebrate');
    pulse(el.board, 'entering');
    clearTimeout(enterTimerId);
    enterTimerId = setTimeout(() => el.board.classList.remove('entering'), ENTER_MS);

    el.total.textContent = state.total;
    el.next.textContent = '1';
    el.time.textContent = '0.00';
    el.errors.textContent = '0';
    el.hint.textContent = `點下 1 開始計時，點到 ${state.total} 停止（按 R 可快速重開）。`;
    updateProgress();
    renderBest();
    renderHistory();
  }

  function tick() {
    el.time.textContent = L.formatTime(L.elapsed(state, performance.now()));
    if (state.status === 'playing') rafId = requestAnimationFrame(tick);
  }

  function flash(cell, cls) {
    cell.classList.remove('flash-ok', 'flash-bad', 'flash-nudge', 'cue');
    void cell.offsetWidth; // 重新觸發動畫
    cell.classList.add(cls);
  }

  // pointerdown 的 preventDefault 會阻止焦點移動；若焦點還留在剛操作過的
  // 設定（select / checkbox），之後按 R 會被攔截、按空白鍵還會誤切設定並重開盤面。
  // 所以點盤面時主動讓盤面外的控制項失焦。
  function releaseControlFocus() {
    const active = document.activeElement;
    if (!active || typeof active.blur !== 'function') return;
    if (active === document.body || el.board.contains(active)) return;
    const tag = active.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'BUTTON' || tag === 'TEXTAREA') active.blur();
  }

  // 用 pointerdown 而非 click，減少觸控/放開延遲，更貼近反應時間
  let lastPick = { cell: null, at: -Infinity }; // 鍵盤選取紀錄，用來排除隨後的合成 click
  // 最近一次有效 pointerdown；其後同格的 click 屬於同一次點擊。
  // 以「放開時間」判斷而非按下時間：長按多久都不會在放開後被 click 重算一次，
  // 而放開超過 1 秒才來的同格 click（輔助工具另行觸發）仍會正常處理。
  let pointerPending = { cell: null, at: -Infinity, upAt: null };
  el.board.addEventListener('pointerdown', (e) => {
    const cell = e.target.closest('.cell');
    if (!cell || !state) return;
    if (e.isPrimary === false) return; // 多指觸控時只認第一根手指，避免邊緣誤觸連環扣錯
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const now = performance.now();
    pointerPending = { cell, at: now, upAt: null };
    e.preventDefault();
    releaseControlFocus();
    handlePick(cell, now);
  });
  const markPointerUp = () => {
    if (pointerPending.cell && pointerPending.upAt === null) pointerPending.upAt = performance.now();
  };
  document.addEventListener('pointerup', markPointerUp);
  document.addEventListener('pointercancel', markPointerUp);

  // click 備援：部分 WebView 與輔助工具（VoiceOver、Switch Control）只派發 click。
  // 由 pointerdown 或鍵盤處理過的同一次操作會跳過，避免算兩次（長按後放開也一樣）。
  el.board.addEventListener('click', (e) => {
    const cell = e.target.closest('.cell');
    if (!cell || !state) return;
    const now = performance.now();
    if (pointerPending.cell === cell && (pointerPending.upAt === null || now - pointerPending.upAt < 1000)) {
      pointerPending = { cell: null, at: -Infinity, upAt: null };
      return;
    }
    if (lastPick.cell === cell && now - lastPick.at < 1000) return;
    handlePick(cell, now);
  });

  // 方向鍵在格子間移動焦點，讓鍵盤玩家不必連按 Tab
  const ARROWS = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] };
  el.board.addEventListener('keydown', (e) => {
    const delta = ARROWS[e.key];
    if (!delta || !state) return;
    const cell = e.target.closest('.cell');
    if (!cell) return;
    const idx = Array.prototype.indexOf.call(el.board.children, cell);
    if (idx < 0) return;
    const n = state.size;
    const row = Math.min(n - 1, Math.max(0, Math.floor(idx / n) + delta[0]));
    const col = Math.min(n - 1, Math.max(0, (idx % n) + delta[1]));
    const target = el.board.children[row * n + col];
    e.preventDefault();
    if (target && typeof target.focus === 'function') target.focus();
  });

  // 鍵盤操作（Enter / Space）作為無障礙備援
  el.board.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (e.repeat) return; // 長按不重複觸發，避免一次誤按累計多次錯誤
    const cell = e.target.closest('.cell');
    if (!cell || !state) return;
    e.preventDefault();
    const now = performance.now();
    lastPick = { cell, at: now };
    handlePick(cell, now);
  });

  function handlePick(cell, now) {
    const value = Number(cell.dataset.value);
    const wasReady = state.status === 'ready';
    const { result } = L.pick(state, value, now);

    if (result === 'ignored') {
      if (wasReady && value !== 1) {
        // 開局前誤點：以前只改頁面底部灰字（常在畫面外），玩家會以為盤面壞了點不動。
        // 現在在盤面上直接給回饋：點到的格子輕晃、數字 1 脈衝提示。
        el.hint.textContent = '請先找出並點選 1 開始計時（開局前誤點不計錯誤）。';
        flash(cell, 'flash-nudge');
        const one = cellByValue(1);
        if (one) flash(one, 'cue');
        pulse(el.next, 'bump');
      }
      return;
    }

    if (result === 'wrong') {
      flash(cell, 'flash-bad');
      playFeedback('bad');
      el.errors.textContent = state.errors;
      pulse(el.errors.parentElement || el.errors, 'shake');
      if (navigator.vibrate) navigator.vibrate(40);
      return;
    }

    cell.classList.add('done');
    flash(cell, 'flash-ok');
    updateProgress();

    if (wasReady) {
      el.hint.textContent = '盯住中央注視點，用餘光找下一個數字。';
      setStatus('playing');
      rafId = requestAnimationFrame(tick);
    }

    if (result === 'finished') {
      cancelAnimationFrame(rafId);
      playFeedback('finish');
      el.next.textContent = '✓';
      el.time.textContent = L.formatTime(L.elapsed(state, now));
      setStatus('finished');
      el.board.classList.add('celebrate');
      finish();
    } else {
      playFeedback('ok');
      el.next.textContent = state.next;
      pulse(el.next, 'bump');
    }
  }

  function cellByValue(value) {
    return Array.prototype.find.call(el.board.children, (c) => Number(c.dataset.value) === value) || null;
  }

  // 重新觸發一次性的 CSS 動畫 class
  function pulse(node, cls) {
    if (!node || !node.classList) return;
    node.classList.remove(cls);
    void node.offsetWidth;
    node.classList.add(cls);
  }

  // 盤面狀態寫在 data-status 上，CSS 用它切換待機／計時中／完成的視覺
  function setStatus(status) {
    el.board.dataset.status = status;
    if (el.hud && el.hud.dataset) el.hud.dataset.status = status;
  }

  function finish() {
    const summary = L.summarize(state);
    const ms = summary.ms;
    const prev = readBest();
    const isNewBest = prev === null || ms < prev;
    if (isNewBest) store.set(bestKey(), ms);
    renderBest();

    const prevHistory = readHistory();
    const nextHistory = L.addHistory(prevHistory, {
      ms,
      errors: summary.errors,
      tier: summary.rating.tier,
      at: Date.now(),
    });
    store.set(historyKey(), nextHistory);
    renderHistory();

    if (el.rRating) {
      el.rRating.className = `rating-badge tier-${summary.rating.tier.toLowerCase()}`;
      el.rRating.textContent = `${summary.rating.tier} 級・${summary.rating.label}`;
    }
    el.rTime.textContent = L.formatTime(ms);
    el.rErrors.textContent = summary.errors;
    if (el.rAccuracy) el.rAccuracy.textContent = `${summary.accuracy.toFixed(1)}%`;
    el.rAvg.textContent = L.formatTime(summary.averageMs);
    if (el.rFast) {
      el.rFast.textContent = summary.fastest
        ? `${summary.fastest.number}（${L.formatTime(summary.fastest.ms)} 秒）`
        : '--';
    }
    el.rSlow.textContent = summary.slowest
      ? `${summary.slowest.number}（${L.formatTime(summary.slowest.ms)} 秒）`
      : '--';
    if (isNewBest) {
      el.rBestLine.className = 'new-best';
      el.rBestLine.textContent = '🎉 新的最佳紀錄！';
    } else {
      el.rBestLine.className = '';
      el.rBestLine.textContent = `最佳紀錄：${L.formatTime(prev)} 秒`;
    }
    renderSplitChart(summary);
    el.hint.textContent = '完成！按「重新開始」或 R 鍵再挑戰一次。';

    // 等慶祝波浪跑完再彈結算，避免彈窗蓋掉動畫；降低動態時沒有波浪，只留短暫停頓。
    // 若中途重開會在 newGame 清除
    clearTimeout(resultTimerId);
    resultTimerId = setTimeout(() => {
      resultTimerId = 0;
      if (state.status === 'finished') openResult();
    }, reducedMotion() ? 250 : CELEBRATE_MS);
    if (el.showResult) el.showResult.hidden = false;
  }

  function openResult() {
    if (!el.result || typeof el.result.showModal !== 'function' || el.result.open) return;
    // 瀏覽器在 Esc 關閉時不會重設 returnValue，需先清空，避免沿用上一局的 'again' 而誤開新局
    el.result.returnValue = '';
    el.result.showModal();
    // 預設焦點放在「再玩一次」，按 Enter 直接開下一局
    if (el.again && typeof el.again.focus === 'function') el.again.focus();
  }

  // ---------- 設定 ----------
  function applyTheme() {
    if (theme === 'system') {
      document.documentElement.removeAttribute('data-theme');
    } else {
      document.documentElement.setAttribute('data-theme', theme);
    }
    if (el.themeBtn) el.themeBtn.textContent = THEME_LABELS[theme] || THEME_LABELS.system;
  }

  function applyView() {
    el.board.classList.toggle('hard', el.hard.checked);
    el.fixation.classList.toggle('off', !el.showFix.checked);
    el.hud.classList.toggle('hide-next', el.hideNext.checked);
    if (el.progressTrack) {
      el.progressTrack.classList.toggle('hidden', el.hideNext.checked);
    }
    applyTheme();
  }

  function saveSettings() {
    store.set(SETTINGS_KEY, {
      size: el.size.value,
      hard: el.hard.checked,
      showFix: el.showFix.checked,
      hideNext: el.hideNext.checked,
      sound: el.sound ? el.sound.checked : true,
      theme,
    });
  }

  function loadSettings() {
    const s = store.get(SETTINGS_KEY, null);
    if (!s || typeof s !== 'object') return;
    if ([...el.size.options].some((o) => o.value === String(s.size))) el.size.value = String(s.size);
    el.hard.checked = !!s.hard;
    el.showFix.checked = s.showFix !== false;
    el.hideNext.checked = !!s.hideNext;
    if (el.sound) el.sound.checked = s.sound !== false;
    if (THEMES.includes(s.theme)) theme = s.theme;
  }

  el.restart.addEventListener('click', newGame);
  if (el.themeBtn) {
    el.themeBtn.addEventListener('click', () => {
      theme = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length];
      saveSettings();
      applyTheme();
    });
  }
  el.result.addEventListener('close', () => {
    if (el.result.returnValue === 'again') newGame();
  });
  // 點彈窗外的半透明遮罩也能關閉（只看座標，避免點到彈窗內留白處誤關）
  el.result.addEventListener('click', (e) => {
    if (e.target !== el.result || typeof el.result.getBoundingClientRect !== 'function') return;
    const r = el.result.getBoundingClientRect();
    const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    if (!inside) el.result.close('close');
  });
  if (el.showResult) el.showResult.addEventListener('click', openResult);
  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key !== 'r' && e.key !== 'R') return;
    const tag = e.target && e.target.tagName;
    if (tag === 'SELECT' || tag === 'TEXTAREA') return;
    // 勾選框／單選鈕不吃文字輸入，點完設定後按 R 應照常重開；文字類輸入框才放行給打字
    if (tag === 'INPUT') {
      const type = String(e.target.type || '').toLowerCase();
      if (type !== 'checkbox' && type !== 'radio') return;
    }
    e.preventDefault();
    newGame();
  });
  el.size.addEventListener('change', () => { saveSettings(); newGame(); });
  // 換模式會影響成績公平性，所以重開一局
  el.hard.addEventListener('change', () => { saveSettings(); applyView(); newGame(); });
  el.showFix.addEventListener('change', () => { saveSettings(); applyView(); });
  el.hideNext.addEventListener('change', () => { saveSettings(); applyView(); });
  if (el.sound) el.sound.addEventListener('change', saveSettings);

  loadSettings();
  applyView();
  newGame();
})();
