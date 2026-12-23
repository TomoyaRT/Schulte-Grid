/*
 * 舒爾特方格（Schulte-Grid）核心邏輯（純函式，不碰 DOM）
 * 瀏覽器中掛在 window.SchulteLogic；Node 中用 require 載入以便測試。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.SchulteLogic = api;
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** Fisher–Yates 洗牌，回傳新陣列；rng 可注入以利測試 */
  function shuffle(array, rng = Math.random) {
    const a = array.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  /** 產生 size×size 的盤面（1..size² 隨機排列） */
  function createBoard(size = 5, rng = Math.random) {
    if (!Number.isInteger(size) || size < 1) {
      throw new RangeError('size must be a positive integer');
    }
    const total = size * size;
    const nums = Array.from({ length: total }, (_, i) => i + 1);
    return shuffle(nums, rng);
  }

  /** 建立一局新遊戲的狀態 */
  function createGame(size = 5, rng = Math.random) {
    const board = createBoard(size, rng);
    return {
      size,
      total: size * size,
      board,
      next: 1,
      status: 'ready', // ready → playing → finished
      startTime: null,
      endTime: null,
      lastHitTime: null,
      errors: 0,
      splits: [], // 每個數字花費的毫秒數，splits[n-1] 對應數字 n
      timedFromStart: false, // true：按下開始就計時，找數字 1 的時間也算進成績
    };
  }

  /**
   * 按下「開始」立即開始計時（ready → playing）。之後點對 1 記錄的是找 1 花的時間，
   * 開始後點錯任何格子都算錯誤。回傳是否成功開始。
   */
  function start(state, now) {
    if (state.status !== 'ready') return false;
    state.status = 'playing';
    state.startTime = now;
    state.lastHitTime = now;
    state.timedFromStart = true;
    return true;
  }

  /** 統計時第一個要算進去的 splits 索引：按開始就計時時含數字 1，否則數字 1 只是起點 */
  const firstSplit = (state) => (state.timedFromStart ? 0 : 1);

  /**
   * 處理一次點擊。會就地更新 state 並回傳結果：
   *   { result: 'correct' | 'wrong' | 'finished' | 'ignored', value }
   * 規則：未呼叫 start 時點下 1 才開始計時；遊戲未開始時點錯不算錯誤；完成後的點擊忽略。
   */
  function pick(state, value, now) {
    if (state.status === 'finished') return { result: 'ignored', value };

    if (value !== state.next) {
      if (state.status === 'playing') {
        state.errors += 1;
        return { result: 'wrong', value };
      }
      return { result: 'ignored', value };
    }

    if (state.status === 'ready') {
      state.status = 'playing';
      state.startTime = now;
      state.lastHitTime = now;
      state.splits.push(0); // 數字 1 是起點
    } else {
      state.splits.push(Math.max(0, now - state.lastHitTime));
      state.lastHitTime = now;
    }

    if (state.next === state.total) {
      state.status = 'finished';
      state.endTime = now;
      state.next = state.total + 1;
      return { result: 'finished', value };
    }

    state.next += 1;
    return { result: 'correct', value };
  }

  /** 目前用時（毫秒） */
  function elapsed(state, now) {
    if (state.startTime === null) return 0;
    const end = state.endTime !== null ? state.endTime : now;
    return Math.max(0, end - state.startTime);
  }

  /** 找出卡最久的數字（數字 1 只是起點時不含 1） */
  function slowest(state) {
    let best = null;
    for (let i = firstSplit(state); i < state.splits.length; i++) {
      if (best === null || state.splits[i] > best.ms) {
        best = { number: i + 1, ms: state.splits[i] };
      }
    }
    return best;
  }

  /** 找出最快的數字（數字 1 只是起點時不含 1） */
  function fastest(state) {
    let best = null;
    for (let i = firstSplit(state); i < state.splits.length; i++) {
      if (best === null || state.splits[i] < best.ms) {
        best = { number: i + 1, ms: state.splits[i] };
      }
    }
    return best;
  }

  /** 平均每個數字耗時（毫秒；數字 1 只是起點時不含 1） */
  function averageSplit(state) {
    const count = state.splits.length - firstSplit(state);
    if (count <= 0) return 0;
    return elapsed(state, state.lastHitTime ?? state.startTime) / count;
  }

  /** 正確率（0..100 的百分比數值） */
  function accuracy(state) {
    const hits = state.splits.length;
    const attempts = hits + state.errors;
    if (attempts === 0) return 100;
    return (hits / attempts) * 100;
  }

  /**
   * 成績分級（由高到低 SSS、SS、S、A、B、C、D、E），門檻為 5×5 的完賽毫秒數上限（未達即屬該級）。
   * 計時從按下開始算起、共找 N² 個數字，其他尺寸依格數等比換算成 5×5（3×3 的 9 秒 ≈ 5×5 的 25 秒）。
   */
  const RATING_TIERS = [
    { tier: 'SSS', limit: 8000, label: '神速反應' },
    { tier: 'SS', limit: 11000, label: '超凡反應' },
    { tier: 'S', limit: 15000, label: '頂尖專注' },
    { tier: 'A', limit: 19000, label: '優秀反應' },
    { tier: 'B', limit: 24000, label: '穩定良好' },
    { tier: 'C', limit: 32000, label: '持續進步' },
    { tier: 'D', limit: 45000, label: '熱身練習' },
    { tier: 'E', limit: Infinity, label: '起步練習' },
  ];

  function ratePerformance(size, ms) {
    const cells = Math.max(1, size * size);
    const normalized5x5 = (Math.max(0, ms) / cells) * 25;
    const hit = RATING_TIERS.find((r) => normalized5x5 < r.limit) || RATING_TIERS[RATING_TIERS.length - 1];
    return { tier: hit.tier, label: hit.label };
  }

  /** 結算摘要 */
  function summarize(state) {
    const ms = elapsed(state, state.endTime ?? state.lastHitTime ?? 0);
    return {
      ms,
      errors: state.errors,
      accuracy: accuracy(state),
      averageMs: averageSplit(state),
      slowest: slowest(state),
      fastest: fastest(state),
      rating: ratePerformance(state.size, ms),
      splits: state.splits.slice(firstSplit(state)).map((stepMs, idx) => ({
        number: idx + firstSplit(state) + 1,
        ms: stepMs,
      })),
    };
  }

  /** 新增歷史紀錄（新到舊，最多保留 max 筆） */
  function addHistory(list, entry, max = 10) {
    const safeList = Array.isArray(list) ? list : [];
    return [entry, ...safeList].slice(0, max);
  }

  /** 計算歷史紀錄平均用時（毫秒）；空陣列回傳 null */
  function historyAverage(list) {
    if (!Array.isArray(list) || list.length === 0) return null;
    const sum = list.reduce((acc, item) => acc + item.ms, 0);
    return sum / list.length;
  }

  /**
   * 點擊音效區段：整局分成「前段 → 中段 → 收尾段」三段，每段用一種固定的點擊音，
   * 讓玩家光聽聲音就知道大概點了多少、還剩多少（不是在固定格數插播提示音）。
   *   收尾段：最後「邊長」格（5×5 為最後 5 格：21–25）
   *   其餘格數平均分成前段與中段（5×5：1–10 前段、11–20 中段；3×3：1–3、4–6、7–9；7×7：1–21、22–42、43–49）
   * 回傳 0（前段）、1（中段）、2（收尾段）；completed 為含這一下在內已點對的格數。
   */
  function soundZone(completed, size) {
    const n = Math.floor(Number(size));
    if (!(n > 0)) return 0;
    const total = n * n;
    const c = Math.min(total, Math.max(0, Math.floor(Number(completed) || 0)));
    const body = total - n;
    if (c > body) return 2;
    if (c > Math.ceil(body / 2)) return 1;
    return 0;
  }

  /** 速度分級門檻（毫秒，最近幾步的平均單步耗時） */
  const SPEED_THRESHOLDS = [850, 600, 420]; // ≤850 順暢、≤600 快速、≤420 極速

  /**
   * 點擊速度等級（0..3）：取最近 window 步（不含起點 1）的平均耗時。
   * 步數不足 2 時一律回傳 0，避免剛開局一兩下就跳級。
   */
  function speedTier(splits, window = 3) {
    if (!Array.isArray(splits)) return 0;
    const steps = splits.slice(1).slice(-window);
    if (steps.length < 2) return 0;
    const avg = steps.reduce((a, b) => a + b, 0) / steps.length;
    let tier = 0;
    for (const limit of SPEED_THRESHOLDS) {
      if (avg <= limit) tier += 1;
    }
    return tier;
  }

  /** 毫秒格式化成「12.34」秒 */
  function formatTime(ms) {
    return (Math.max(0, ms) / 1000).toFixed(2);
  }

  return {
    shuffle,
    createBoard,
    createGame,
    start,
    pick,
    elapsed,
    slowest,
    fastest,
    averageSplit,
    accuracy,
    ratePerformance,
    summarize,
    addHistory,
    historyAverage,
    soundZone,
    speedTier,
    formatTime,
  };
});
