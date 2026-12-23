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
    const total = size * size;
    const nums = Array.from({ length: total }, (_, i) => i + 1);
    return shuffle(nums, rng);
  }

  /** 建立一局新遊戲的狀態 */
  function createGame(size = 5, rng = Math.random) {
    return {
      size,
      total: size * size,
      board: createBoard(size, rng),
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
      state.splits.push(now - state.lastHitTime);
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
    return end - state.startTime;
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

  /** 毫秒格式化成「12.34」秒 */
  function formatTime(ms) {
    return (ms / 1000).toFixed(2);
  }

  return { shuffle, createBoard, createGame, pick, elapsed, slowest, formatTime };
});
