/* 舒爾特方格 UI 層：負責 DOM、事件、計時顯示與最佳成績 */
(function () {
  'use strict';
  const L = window.SchulteLogic;
  const $ = (id) => document.getElementById(id);

  const el = {
    board: $('board'),
    cover: $('cover'),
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
  };

  const SETTINGS_KEY = 'schulte.settings';
  const THEMES = ['system', 'light', 'dark'];
  const THEME_LABELS = { system: '主題：自動', light: '主題：淺色', dark: '主題：深色' };
  let theme = 'system';
  let state = null;
  let rafId = 0;
  let resultTimerId = 0;
  let revealTimerId = 0;
  let veiled = true;
  let audioCtx = null;
  let comboBase = 0;
  let fxOrder = 0;

  // ---------- 音效回饋（純 Web Audio API 合成，無外部檔案） ----------
  function ensureAudio() {
    if (!el.sound || !el.sound.checked) return null;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      return audioCtx;
    } catch (_) {
      return null;
    }
  }

  function playBeep(freq, durationSec, type, gainPeak, delaySec = 0, glideFrom = 0) {
    const ctx = ensureAudio();
    if (!ctx) return;
    try {
      const now = ctx.currentTime + delaySec;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      if (glideFrom > 0) {
        // 衝刺段：從略低音高快速上滑到目標音，製造「往上衝」的感覺
        osc.frequency.setValueAtTime(glideFrom, now);
        osc.frequency.exponentialRampToValueAtTime(freq, now + Math.min(0.045, durationSec * 0.6));
      } else {
        osc.frequency.setValueAtTime(freq, now);
      }
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + durationSec + 0.01);
    } catch (_) { /* 瀏覽器限制或環境不支援時靜默忽略 */ }
  }

  // 五聲音階（C 大調五聲，從 C4 爬升整整兩個八度至 C6），倒數第二格正好抵達最高點並銜接完賽琶音
  const PENTA = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];
  const BASE_HZ = 261.63;
  function progressFreq(completed, total) {
    const r = total > 2 ? (completed - 1) / (total - 2) : 1;
    const idx = Math.round(Math.min(1, Math.max(0, r)) * (PENTA.length - 1));
    return BASE_HZ * Math.pow(2, PENTA[idx] / 12);
  }

  /**
   * 正確音效依進度分四階段疊加「能量層」：
   *   0 起步：乾淨單音
   *   1 加速：＋柔和五度和聲
   *   2 升溫：主音轉亮（三角波）＋高八度泛音
   *   3 衝刺：主音上滑＋低八度厚度，聲音最飽滿
   */
  function playProgressTone(completed, total) {
    const f = progressFreq(completed, total);
    const stage = L.soundStage(completed, total);
    if (stage === 0) {
      playBeep(f, 0.06, 'sine', 0.05);
      return;
    }
    if (stage === 1) {
      playBeep(f, 0.065, 'sine', 0.052);
      playBeep(f * 1.5, 0.06, 'sine', 0.018);
      return;
    }
    if (stage === 2) {
      playBeep(f, 0.075, 'triangle', 0.055);
      playBeep(f * 1.5, 0.07, 'sine', 0.022);
      playBeep(f * 2, 0.06, 'sine', 0.012);
      return;
    }
    playBeep(f, 0.09, 'triangle', 0.06, 0, f * 0.92);
    playBeep(f * 1.5, 0.085, 'sine', 0.026, 0, f * 1.5 * 0.92);
    playBeep(f * 2, 0.08, 'sine', 0.016);
    playBeep(f * 0.5, 0.1, 'sine', 0.03);
  }

  function playFeedback(kind) {
    if (kind === 'ok') {
      if (state) playProgressTone(state.splits.length, state.total);
    } else if (kind === 'bad') {
      playBeep(175, 0.1, 'triangle', 0.075);
    } else if (kind === 'finish') {
      // 完成：承接衝刺段頂點 C6 往上衝出琶音（C6→E6→G6），收在飽滿的 C 大調和弦
      playBeep(1046.5, 0.085, 'sine', 0.055, 0);
      playBeep(1318.51, 0.09, 'sine', 0.052, 0.065);
      playBeep(1567.98, 0.1, 'sine', 0.045, 0.13);
      playBeep(1318.51, 0.34, 'triangle', 0.045, 0.195);
      playBeep(1046.5, 0.34, 'triangle', 0.05, 0.195);
      playBeep(783.99, 0.34, 'sine', 0.032, 0.195);
      playBeep(523.25, 0.34, 'sine', 0.032, 0.195);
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

  function renderBest() {
    const best = store.get(bestKey(), null);
    el.best.textContent = best === null ? '--' : `${L.formatTime(best)}s`;
  }

  function renderHistory() {
    if (!el.historySummary || !el.historyList || !state) return;
    const list = store.get(historyKey(), []);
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
    const maxMs = Math.max(1, ...summary.splits.map((s) => s.ms));
    el.rChart.replaceChildren(
      ...summary.splits.map((s, idx) => {
        const bar = document.createElement('div');
        bar.className = 'split-bar';
        bar.style.setProperty('--i', idx); // 結算時長條依序長出
        if (summary.slowest && s.number === summary.slowest.number) bar.classList.add('slowest');
        else if (summary.fastest && s.number === summary.fastest.number) bar.classList.add('fastest');
        bar.style.height = `${Math.max(8, Math.round((s.ms / maxMs) * 100))}%`;
        bar.title = `數字 ${s.number}：${L.formatTime(s.ms)} 秒`;
        return bar;
      })
    );
  }

  function updateProgress() {
    if (!el.progressFill || !state) return;
    const completed = state.splits.length;
    el.progressFill.style.width = `${(completed / state.total) * 100}%`;
  }

  // ---------- 開局遮罩：開始前看不到數字，避免變成記憶力挑戰 ----------
  function setVeil(on) {
    veiled = on;
    el.board.classList.toggle('veiled', on);
    el.board.inert = on; // 遮罩時盤面不可聚焦／點擊，避免 Tab 穿過去誤觸
    if (on) el.board.setAttribute('aria-hidden', 'true');
    else el.board.removeAttribute('aria-hidden');
    if (el.cover) {
      // 先退焦再隱藏，避免瀏覽器報「aria-hidden 元素保留焦點」的無障礙警告
      if (!on && typeof el.cover.blur === 'function') el.cover.blur();
      el.cover.classList.toggle('gone', !on);
      el.cover.inert = !on;
      el.cover.tabIndex = on ? 0 : -1;
      el.cover.setAttribute('aria-hidden', on ? 'false' : 'true');
    }
  }

  function reveal(fromKeyboard) {
    if (!veiled || !state || state.status !== 'ready') return;
    ensureAudio(); // 在開局點擊手勢預熱音效，降低點下 1 時的冷啟動延遲
    setVeil(false);
    el.board.classList.add('reveal');
    clearTimeout(revealTimerId);
    revealTimerId = setTimeout(() => {
      revealTimerId = 0;
      el.board.classList.remove('reveal');
    }, 600);
    el.hint.textContent = `點下 1 開始計時，點到 ${state.total} 停止（按 R 可快速重開）。`;
    // 鍵盤揭開時把焦點交給盤面，讓鍵盤玩家能直接 Tab / Enter 作答
    if (fromKeyboard) {
      const first = el.board.children[0];
      if (first && typeof first.focus === 'function') first.focus({ preventScroll: true });
    }
  }

  // ---------- 盤面 ----------
  function newGame() {
    cancelAnimationFrame(rafId);
    clearTimeout(resultTimerId);
    resultTimerId = 0;
    clearTimeout(revealTimerId);
    revealTimerId = 0;
    el.board.classList.remove('reveal', 'finished');
    if (el.result && el.result.open && typeof el.result.close === 'function') {
      el.result.close('restart');
    }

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
        b.setAttribute('role', 'gridcell');
        b.setAttribute('aria-label', `數字 ${value}`);
        // 揭開時由左上往右下的斜向波浪淡入
        b.style.setProperty('--d', `${(Math.floor(idx / size) + (idx % size)) * 16}ms`);
        return b;
      })
    );

    el.total.textContent = state.total;
    el.next.textContent = '1';
    el.time.textContent = '0.00';
    el.errors.textContent = '0';
    el.hint.textContent = `點擊盤面揭開數字（每局位置都會重新洗牌），再從 1 依序點到 ${state.total}。`;
    setVeil(true);
    comboBase = 0;
    fxOrder = 0;
    setSpeed(0);
    updateProgress();
    renderBest();
    renderHistory();
  }

  function tick() {
    const now = performance.now();
    el.time.textContent = L.formatTime(L.elapsed(state, now));
    if (speed > 0 && state.lastHitTime !== null && now - state.lastHitTime > SPEED_IDLE_MS) setSpeed(0);
    if (state.status === 'playing') rafId = requestAnimationFrame(tick);
  }

  const FX_CLASSES = ['fx-1', 'fx-2', 'fx-3'];
  function flash(cell, cls, tier = 0) {
    cell.classList.remove('flash-ok', 'flash-bad', ...FX_CLASSES);
    void cell.offsetWidth; // 重新觸發動畫
    cell.classList.add(cls);
    if (tier > 0) cell.classList.add(FX_CLASSES[tier - 1]);
    // 快速連擊的擴散波紋按點擊先後遞增層級，避免被後方格子遮住（盤面已設 isolation 不會蓋到遮罩）
    if (tier >= 2) cell.style.zIndex = String(++fxOrder);
  }

  /** 依點擊速度切換盤面、進度條與 HUD 的「節奏」氛圍：0 慢速（原本樣式）→ 3 極速連擊 */
  let speed = 0;
  const SPEED_IDLE_MS = 1100; // 停頓超過這段時間就退回慢速氛圍
  function setSpeed(tier) {
    speed = tier;
    el.board.dataset.speed = String(tier);
    if (el.progressTrack) el.progressTrack.dataset.speed = String(tier);
    if (el.hud) el.hud.dataset.speed = String(tier);
  }

  // 用 pointerdown 而非 click，減少觸控/放開延遲，更貼近反應時間
  el.board.addEventListener('pointerdown', (e) => {
    const cell = e.target.closest('.cell');
    if (!cell || !state || veiled) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    handlePick(cell, performance.now());
  });

  // 鍵盤操作（Enter / Space）作為無障礙備援
  el.board.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (e.repeat) return; // 長按不重複觸發，避免一次誤按累計多次錯誤
    const cell = e.target.closest('.cell');
    if (!cell || veiled) return;
    e.preventDefault();
    handlePick(cell, performance.now());
  });

  function handlePick(cell, now) {
    const value = Number(cell.dataset.value);
    const wasReady = state.status === 'ready';
    const { result } = L.pick(state, value, now);

    if (result === 'ignored') {
      if (wasReady && value !== 1) {
        el.hint.textContent = '請先找出並點選 1 開始計時（開局前誤點不計錯誤）。';
      }
      return;
    }

    if (result === 'wrong') {
      flash(cell, 'flash-bad');
      comboBase = state.splits.length; // 點錯重置連擊計算起點，避免下一格立刻跳回極速
      setSpeed(0); // 點錯立即中斷連擊氛圍
      playFeedback('bad');
      el.errors.textContent = state.errors;
      if (navigator.vibrate) navigator.vibrate(40);
      return;
    }

    // 這一步停頓超過閒置門檻（tick 已退回慢速）就切斷舊連擊視窗：本次慢點維持 Tier 0，需重新連續快點才升級
    if (state.splits[state.splits.length - 1] > SPEED_IDLE_MS) comboBase = state.splits.length - 1;
    const tier = L.speedTier(comboBase ? state.splits.slice(comboBase) : state.splits);
    cell.classList.add('done');
    flash(cell, 'flash-ok', tier);
    setSpeed(tier);
    updateProgress();

    if (wasReady) {
      el.hint.textContent = '保持視線放鬆，用餘光找下一個數字。';
      rafId = requestAnimationFrame(tick);
    }

    if (result === 'finished') {
      cancelAnimationFrame(rafId);
      setSpeed(0);
      el.board.classList.add('finished'); // 完賽收尾光波，接著淡入結算彈窗
      playFeedback('finish');
      el.next.textContent = '✓';
      el.time.textContent = L.formatTime(L.elapsed(state, now));
      finish();
    } else {
      playFeedback('ok');
      el.next.textContent = state.next;
    }
  }

  function finish() {
    const summary = L.summarize(state);
    const ms = summary.ms;
    const prev = store.get(bestKey(), null);
    const isNewBest = prev === null || ms < prev;
    if (isNewBest) store.set(bestKey(), ms);
    renderBest();

    const prevHistory = store.get(historyKey(), []);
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

    // 稍微延遲，讓最後一格的回饋看得到；若中途重開會在 newGame 清除
    clearTimeout(resultTimerId);
    resultTimerId = setTimeout(() => {
      resultTimerId = 0;
      if (state.status === 'finished' && typeof el.result.showModal === 'function') {
        // 瀏覽器在 Esc 關閉時不會重設 returnValue，需先清空，避免沿用上一局的 'again' 而誤開新局
        el.result.returnValue = '';
        el.result.showModal();
      }
    }, 250);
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
      hideNext: el.hideNext.checked,
      sound: el.sound ? el.sound.checked : true,
      theme,
    });
  }

  function loadSettings() {
    const s = store.get(SETTINGS_KEY, null);
    if (!s) return;
    if ([...el.size.options].some((o) => o.value === String(s.size))) el.size.value = String(s.size);
    el.hard.checked = !!s.hard;
    el.hideNext.checked = !!s.hideNext;
    if (el.sound) el.sound.checked = s.sound !== false;
    if (THEMES.includes(s.theme)) theme = s.theme;
  }

  el.restart.addEventListener('click', (e) => {
    newGame();
    // 滑鼠按「重新開始」後退焦，避免接著按 Space/Enter 又誤觸重開；鍵盤操作則把焦點移到遮罩
    if (e && e.detail === 0) {
      if (el.cover && typeof el.cover.focus === 'function') el.cover.focus({ preventScroll: true });
    } else if (typeof el.restart.blur === 'function') {
      el.restart.blur();
    }
  });
  if (el.cover) {
    // e.detail === 0 代表由鍵盤（Enter / Space）觸發的 click
    el.cover.addEventListener('click', (e) => reveal(e && e.detail === 0));
  }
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
  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    if ((e.key === ' ' || e.key === 'Enter') && veiled && tag !== 'BUTTON' && tag !== 'SUMMARY') {
      // 遮罩中在頁面任意處按 Space / Enter 也能揭開（按鈕上交給按鈕自己處理）
      if (e.repeat) return;
      e.preventDefault();
      reveal(true);
      return;
    }
    if (e.key !== 'r' && e.key !== 'R') return;
    if (e.repeat) return;
    e.preventDefault();
    newGame();
  });
  el.size.addEventListener('change', () => { saveSettings(); newGame(); });
  // 換模式會影響成績公平性，所以重開一局
  el.hard.addEventListener('change', () => { saveSettings(); applyView(); newGame(); });
  el.hideNext.addEventListener('change', () => { saveSettings(); applyView(); });
  if (el.sound) el.sound.addEventListener('change', saveSettings);

  loadSettings();
  applyView();
  newGame();
})();
