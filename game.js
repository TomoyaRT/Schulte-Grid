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
    restart: $('restart'),
    size: $('size'),
    hard: $('hard'),
    showFix: $('showFix'),
    hideNext: $('hideNext'),
    hint: $('hint'),
    result: $('result'),
    rTime: $('rTime'),
    rErrors: $('rErrors'),
    rAvg: $('rAvg'),
    rSlow: $('rSlow'),
    rBestLine: $('rBestLine'),
  };

  const SETTINGS_KEY = 'schulte.settings';
  let state = null;
  let rafId = 0;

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

  const bestKey = () => `schulte.best.${state.size}.${el.hard.checked ? 'hard' : 'normal'}`;

  function renderBest() {
    const best = store.get(bestKey(), null);
    el.best.textContent = best === null ? '--' : L.formatTime(best);
  }

  // ---------- 盤面 ----------
  function newGame() {
    cancelAnimationFrame(rafId);
    const size = Number(el.size.value);
    state = L.createGame(size);

    el.board.style.setProperty('--n', size);
    el.board.replaceChildren(
      ...state.board.map((value) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'cell';
        b.textContent = value;
        b.dataset.value = value;
        b.setAttribute('role', 'gridcell');
        return b;
      })
    );

    el.total.textContent = state.total;
    el.next.textContent = '1';
    el.time.textContent = '0.00';
    el.errors.textContent = '0';
    el.hint.textContent = `點下 1 開始計時，點到 ${state.total} 停止。`;
    renderBest();
  }

  function tick() {
    el.time.textContent = L.formatTime(L.elapsed(state, performance.now()));
    if (state.status === 'playing') rafId = requestAnimationFrame(tick);
  }

  function flash(cell, cls) {
    cell.classList.remove('flash-ok', 'flash-bad');
    void cell.offsetWidth; // 重新觸發動畫
    cell.classList.add(cls);
  }

  // 用 pointerdown 而非 click，減少觸控/放開延遲，更貼近反應時間
  el.board.addEventListener('pointerdown', (e) => {
    const cell = e.target.closest('.cell');
    if (!cell || !state) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    handlePick(cell, performance.now());
  });

  // 鍵盤操作（Enter / Space）作為無障礙備援
  el.board.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const cell = e.target.closest('.cell');
    if (!cell) return;
    e.preventDefault();
    handlePick(cell, performance.now());
  });

  function handlePick(cell, now) {
    const value = Number(cell.dataset.value);
    const wasReady = state.status === 'ready';
    const { result } = L.pick(state, value, now);

    if (result === 'ignored') return;

    if (result === 'wrong') {
      flash(cell, 'flash-bad');
      el.errors.textContent = state.errors;
      if (navigator.vibrate) navigator.vibrate(40);
      return;
    }

    cell.classList.add('done');
    flash(cell, 'flash-ok');

    if (wasReady) {
      el.hint.textContent = '盯住中央注視點，用餘光找下一個數字。';
      rafId = requestAnimationFrame(tick);
    }

    if (result === 'finished') {
      cancelAnimationFrame(rafId);
      el.next.textContent = '✓';
      el.time.textContent = L.formatTime(L.elapsed(state, now));
      finish();
    } else {
      el.next.textContent = state.next;
    }
  }

  function finish() {
    const ms = L.elapsed(state, 0);
    const prev = store.get(bestKey(), null);
    const isNewBest = prev === null || ms < prev;
    if (isNewBest) store.set(bestKey(), ms);
    renderBest();

    const slow = L.slowest(state);
    el.rTime.textContent = L.formatTime(ms);
    el.rErrors.textContent = state.errors;
    el.rAvg.textContent = L.formatTime(ms / (state.total - 1));
    el.rSlow.textContent = slow ? `${slow.number}（${L.formatTime(slow.ms)} 秒）` : '--';
    if (isNewBest) {
      el.rBestLine.className = 'new-best';
      el.rBestLine.textContent = '🎉 新的最佳紀錄！';
    } else {
      el.rBestLine.className = '';
      el.rBestLine.textContent = `最佳紀錄：${L.formatTime(prev)} 秒`;
    }
    el.hint.textContent = '完成！按「重新開始」再挑戰一次。';

    // 稍微延遲，讓最後一格的回饋看得到
    setTimeout(() => {
      if (typeof el.result.showModal === 'function') el.result.showModal();
    }, 250);
  }

  // ---------- 設定 ----------
  function applyView() {
    el.board.classList.toggle('hard', el.hard.checked);
    el.fixation.classList.toggle('off', !el.showFix.checked);
    el.hud.classList.toggle('hide-next', el.hideNext.checked);
  }

  function saveSettings() {
    store.set(SETTINGS_KEY, {
      size: el.size.value,
      hard: el.hard.checked,
      showFix: el.showFix.checked,
      hideNext: el.hideNext.checked,
    });
  }

  function loadSettings() {
    const s = store.get(SETTINGS_KEY, null);
    if (!s) return;
    if ([...el.size.options].some((o) => o.value === String(s.size))) el.size.value = String(s.size);
    el.hard.checked = !!s.hard;
    el.showFix.checked = s.showFix !== false;
    el.hideNext.checked = !!s.hideNext;
  }

  el.restart.addEventListener('click', newGame);
  el.result.addEventListener('close', newGame);
  el.size.addEventListener('change', () => { saveSettings(); newGame(); });
  // 換模式會影響成績公平性，所以重開一局
  el.hard.addEventListener('change', () => { saveSettings(); applyView(); newGame(); });
  el.showFix.addEventListener('change', () => { saveSettings(); applyView(); });
  el.hideNext.addEventListener('change', () => { saveSettings(); applyView(); });

  loadSettings();
  applyView();
  newGame();
})();
