/*
 * 舒爾特方格核心邏輯（純函式，不碰 DOM）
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
    };
  }

  /**
   * 處理一次點擊。會就地更新 state 並回傳結果：
   *   { result: 'correct' | 'wrong' | 'finished' | 'ignored', value }
   * 規則：點下 1 才開始計時；遊戲未開始時點錯不算錯誤；完成後的點擊忽略。
   */
  function pick(state, value, now) {
    if (state.status === 'finished') return { result: 'ignored', value };
    if (!Number.isFinite(now)) return { result: 'ignored', value }; // 非法時間不得污染計時資料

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

  /** 找出卡最久的數字（不含起點 1） */
  function slowest(state) {
    let best = null;
    for (let i = 1; i < state.splits.length; i++) {
      if (best === null || state.splits[i] > best.ms) {
        best = { number: i + 1, ms: state.splits[i] };
      }
    }
    return best;
  }

  /** 找出最快的數字（不含起點 1） */
  function fastest(state) {
    let best = null;
    for (let i = 1; i < state.splits.length; i++) {
      if (best === null || state.splits[i] < best.ms) {
        best = { number: i + 1, ms: state.splits[i] };
      }
    }
    return best;
  }

  /** 平均每個切換耗時（毫秒，不含起點 1） */
  function averageSplit(state) {
    const count = state.splits.length - 1;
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
   * 依方格大小與完賽毫秒數給出訓練參考評級（以標準 5×5 基準按格數等比換算）。
   * 5×5 基準：<15s 頂尖、15–22s 優秀、22–32s 良好、32–45s 穩健、>45s 暖身。
   */
  const TIERS = [
    { tier: 'S', label: '頂尖專注' },
    { tier: 'A', label: '優秀反應' },
    { tier: 'B', label: '穩定良好' },
    { tier: 'C', label: '持續進步' },
    { tier: 'D', label: '熱身練習' },
  ];

  /**
   * 第三參數 accuracyPct 可省略（相容舊呼叫）；提供時，亂點會降級：
   * 正確率 < 90% 降一級、< 75% 降兩級，避免靠亂點刷到 S。
   */
  function ratePerformance(size, ms, accuracyPct = 100) {
    const transitions = Math.max(1, size * size - 1);
    const normalized5x5 = (ms / transitions) * 24;
    let idx;
    if (normalized5x5 < 15000) idx = 0;
    else if (normalized5x5 < 22000) idx = 1;
    else if (normalized5x5 < 32000) idx = 2;
    else if (normalized5x5 < 45000) idx = 3;
    else idx = 4;
    if (accuracyPct < 75) idx += 2;
    else if (accuracyPct < 90) idx += 1;
    return { ...TIERS[Math.min(idx, TIERS.length - 1)] };
  }

  /** 清洗本機讀出的歷史紀錄：非陣列或格式不對的項目一律丟棄，避免壞資料讓畫面崩潰 */
  function sanitizeHistory(list) {
    if (!Array.isArray(list)) return [];
    return list.filter(
      (item) =>
        item !== null &&
        typeof item === 'object' &&
        Number.isFinite(item.ms) &&
        item.ms >= 0
    ).map((item) => ({
      ms: item.ms,
      errors: Number.isFinite(item.errors) ? item.errors : 0,
      tier: typeof item.tier === 'string' ? item.tier : '-',
      at: Number.isFinite(item.at) ? item.at : 0,
    }));
  }

  /** 清洗最佳成績：必須是有限且 >= 0 的數字，否則視為沒有紀錄 */
  function sanitizeBest(value) {
    return Number.isFinite(value) && value >= 0 ? value : null;
  }

  /** 結算摘要 */
  function summarize(state) {
    const ms = elapsed(state, state.endTime ?? state.lastHitTime ?? 0);
    const acc = accuracy(state);
    return {
      ms,
      errors: state.errors,
      accuracy: acc,
      averageMs: averageSplit(state),
      slowest: slowest(state),
      fastest: fastest(state),
      rating: ratePerformance(state.size, ms, acc),
      splits: state.splits.slice(1).map((stepMs, idx) => ({
        number: idx + 2,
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
    const clean = sanitizeHistory(list);
    if (clean.length === 0) return null;
    const sum = clean.reduce((acc, item) => acc + item.ms, 0);
    return sum / clean.length;
  }

  /** 毫秒格式化成「12.34」秒 */
  function formatTime(ms) {
    return (Math.max(0, ms) / 1000).toFixed(2);
  }

  return {
    shuffle,
    createBoard,
    createGame,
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
    sanitizeHistory,
    sanitizeBest,
    formatTime,
  };
});
