// 執行：node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../logic.js');

test('createBoard 產生 1..25 不重複不遺漏', () => {
  for (let k = 0; k < 200; k++) {
    const b = L.createBoard(5);
    assert.equal(b.length, 25);
    assert.deepEqual(b.slice().sort((x, y) => x - y), Array.from({ length: 25 }, (_, i) => i + 1));
  }
});

test('createBoard 支援不同尺寸並拒絕無效尺寸', () => {
  for (const size of [3, 4, 6, 7]) {
    const b = L.createBoard(size);
    assert.equal(b.length, size * size);
    assert.deepEqual(b.slice().sort((x, y) => x - y), Array.from({ length: size * size }, (_, i) => i + 1));
  }
  assert.throws(() => L.createBoard(0), RangeError);
  assert.throws(() => L.createBoard(-3), RangeError);
  assert.throws(() => L.createBoard(2.5), RangeError);
});

test('shuffle 不修改原陣列且可由自訂 rng 重現', () => {
  const src = [1, 2, 3, 4];
  const out = L.shuffle(src, () => 0);
  assert.deepEqual(src, [1, 2, 3, 4]);
  assert.deepEqual(out, [2, 3, 4, 1]);
});

test('依序點完 1..25 會結束並計時與計算摘要', () => {
  const g = L.createGame(5);
  let t = 1000;
  for (let n = 1; n <= 25; n++) {
    const r = L.pick(g, n, t);
    assert.equal(r.result, n === 25 ? 'finished' : 'correct');
    t += 100 * n;
  }
  assert.equal(g.status, 'finished');
  assert.equal(g.errors, 0);
  assert.equal(g.splits.length, 25);
  assert.equal(L.elapsed(g, 999999), g.endTime - g.startTime);
  assert.equal(L.slowest(g).number, 25);
  assert.equal(L.fastest(g).number, 2);

  const summary = L.summarize(g);
  assert.equal(summary.ms, g.endTime - g.startTime);
  assert.equal(summary.errors, 0);
  assert.equal(summary.accuracy, 100);
  assert.equal(summary.splits.length, 24);
  assert.equal(summary.splits[0].number, 2);
  assert.equal(summary.splits[23].number, 25);
  assert.equal(summary.slowest.number, 25);
  assert.equal(summary.fastest.number, 2);
  assert.equal(summary.averageMs, summary.ms / 24);
});

test('開始前點錯不算錯誤、也不開始計時', () => {
  const g = L.createGame(5);
  assert.equal(L.pick(g, 7, 0).result, 'ignored');
  assert.equal(g.errors, 0);
  assert.equal(g.status, 'ready');
  assert.equal(L.elapsed(g, 500), 0);
  assert.equal(L.accuracy(g), 100);
  assert.equal(L.averageSplit(g), 0);
});

test('進行中點錯累計錯誤，且不前進、正確率下降', () => {
  const g = L.createGame(5);
  L.pick(g, 1, 0);
  assert.equal(L.pick(g, 3, 10).result, 'wrong');
  assert.equal(L.pick(g, 1, 20).result, 'wrong'); // 重點已完成的格也算錯
  assert.equal(g.errors, 2);
  assert.equal(g.next, 2);
  // 1 次命中 + 2 次錯誤 = 33.33...%
  assert.ok(Math.abs(L.accuracy(g) - (100 / 3)) < 1e-9);
});

test('完成後點擊一律忽略', () => {
  const g = L.createGame(3);
  for (let n = 1; n <= 9; n++) L.pick(g, n, n * 500);
  assert.equal(L.pick(g, 5, 10000).result, 'ignored');
  assert.equal(g.errors, 0);
});

test('elapsed 與 splits 不會因時間回退變負數', () => {
  const g = L.createGame(3);
  L.pick(g, 1, 1000);
  assert.equal(L.elapsed(g, 900), 0);
  L.pick(g, 2, 950);
  assert.equal(g.splits[1], 0);
});

test('ratePerformance 依 5x5 基準給出合理分級', () => {
  assert.equal(L.ratePerformance(5, 12000).tier, 'S');
  assert.equal(L.ratePerformance(5, 18000).tier, 'A');
  assert.equal(L.ratePerformance(5, 28000).tier, 'B');
  assert.equal(L.ratePerformance(5, 40000).tier, 'C');
  assert.equal(L.ratePerformance(5, 55000).tier, 'D');
  // 3x3 有 8 個切換（為 5x5 的 1/3），4000ms 相當於 5x5 的 12000ms → S
  assert.equal(L.ratePerformance(3, 4000).tier, 'S');
});

test('addHistory 與 historyAverage 正確截斷並計算平均', () => {
  let list = [];
  for (let i = 1; i <= 12; i++) {
    list = L.addHistory(list, { ms: i * 1000, errors: 0 }, 10);
  }
  assert.equal(list.length, 10);
  assert.equal(list[0].ms, 12000);
  assert.equal(list[9].ms, 3000);
  assert.equal(L.historyAverage(list), 7500);
  assert.equal(L.historyAverage([]), null);
});

test('formatTime', () => {
  assert.equal(L.formatTime(12345), '12.35');
  assert.equal(L.formatTime(0), '0.00');
  assert.equal(L.formatTime(-50), '0.00');
});

test('rhythmStage 每「邊長」格一個階段，第 5、10、15、20 格為里程碑，完賽格不算', () => {
  const s = (c, n) => ({ ...L.rhythmStage(c, n) });
  assert.deepEqual(s(1, 5), { stage: 0, milestone: false });
  assert.deepEqual(s(4, 5), { stage: 0, milestone: false });
  assert.deepEqual(s(5, 5), { stage: 1, milestone: true });
  assert.deepEqual(s(9, 5), { stage: 1, milestone: false });
  assert.deepEqual(s(10, 5), { stage: 2, milestone: true });
  assert.deepEqual(s(20, 5), { stage: 4, milestone: true });
  assert.deepEqual(s(24, 5), { stage: 4, milestone: false });
  assert.deepEqual(s(25, 5), { stage: 4, milestone: false });
  // 3×3 每 3 格、7×7 每 7 格
  assert.deepEqual(s(3, 3), { stage: 1, milestone: true });
  assert.deepEqual(s(6, 3), { stage: 2, milestone: true });
  assert.deepEqual(s(9, 3), { stage: 2, milestone: false });
  assert.deepEqual(s(7, 7), { stage: 1, milestone: true });
  assert.deepEqual(s(48, 7), { stage: 6, milestone: false });
  // 異常輸入安全處理
  assert.deepEqual(s(0, 5), { stage: 0, milestone: false });
  assert.deepEqual(s(3, 0), { stage: 0, milestone: false });
  assert.deepEqual(s(-2, 5), { stage: 0, milestone: false });
  assert.deepEqual(s(99, 5), { stage: 4, milestone: false });
});

test('speedTier 依最近幾步平均耗時分級，步數不足不升級', () => {
  assert.equal(L.speedTier([0]), 0);
  assert.equal(L.speedTier([0, 200]), 0, '只有一步不升級');
  assert.equal(L.speedTier([0, 1200, 1000]), 0);
  assert.equal(L.speedTier([0, 800, 700]), 1);
  assert.equal(L.speedTier([0, 500, 550, 600]), 2);
  assert.equal(L.speedTier([0, 300, 350, 400]), 3);
  // 只看最近 3 步：前面慢、後面快仍是極速
  assert.equal(L.speedTier([0, 3000, 3000, 300, 300, 300]), 3);
  // 快速連點後停頓一次就會降級
  assert.equal(L.speedTier([0, 300, 300, 2000]), 0);
  assert.equal(L.speedTier(null), 0);
});
