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

test('start：按下開始立即計時，找 1 的時間計入成績與統計', () => {
  const g = L.createGame(3);
  assert.equal(L.start(g, 1000), true);
  assert.equal(g.status, 'playing');
  assert.equal(L.elapsed(g, 1600), 600, '還沒點 1 就已經在計時');
  assert.equal(L.start(g, 2000), false, '已開始不可重設起點');
  assert.equal(L.pick(g, 5, 1200).result, 'wrong', '開始後點錯算錯誤');
  assert.equal(L.pick(g, 1, 1800).result, 'correct');
  assert.equal(g.splits[0], 800, '數字 1 的耗時 = 從開始到點下 1');
  let t = 1800;
  for (let n = 2; n <= 9; n++) L.pick(g, n, (t += 100));
  assert.equal(g.status, 'finished');
  const s = L.summarize(g);
  assert.equal(s.ms, 2600 - 1000);
  assert.equal(s.splits.length, 9);
  assert.equal(s.splits[0].number, 1);
  assert.equal(s.slowest.number, 1);
  assert.equal(s.averageMs, 1600 / 9);
  assert.equal(L.start(g, 5000), false, '完成後不可再開始');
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

test('ratePerformance 分成 SSS／SS／S／A／B／C／D／E 八級（5x5 基準，其他尺寸按格數換算）', () => {
  const cases = [
    [5000, 'SSS'], [7999, 'SSS'], [8000, 'SS'], [10000, 'SS'], [11000, 'S'], [14000, 'S'],
    [15000, 'A'], [18000, 'A'], [19000, 'B'], [23000, 'B'], [24000, 'C'], [31000, 'C'],
    [32000, 'D'], [44000, 'D'], [45000, 'E'], [120000, 'E'],
  ];
  for (const [ms, tier] of cases) assert.equal(L.ratePerformance(5, ms).tier, tier, `5x5 ${ms}ms`);
  // 8 級各有中文說明
  const tiers = new Set();
  for (const [ms] of cases) {
    const r = L.ratePerformance(5, ms);
    assert.ok(r.label && r.label.length > 0);
    tiers.add(r.tier);
  }
  assert.deepEqual([...tiers], ['SSS', 'SS', 'S', 'A', 'B', 'C', 'D', 'E']);
  // 3x3 有 9 格（為 5x5 的 9/25），9000ms 相當於 5x5 的 25000ms → C；2700ms ≈ 7500ms → SSS
  assert.equal(L.ratePerformance(3, 9000).tier, 'C');
  assert.equal(L.ratePerformance(3, 2700).tier, 'SSS');
  // 7x7 49 格：39200ms ≈ 5x5 的 20000ms → B
  assert.equal(L.ratePerformance(7, 39200).tier, 'B');
  assert.equal(L.ratePerformance(5, 0).tier, 'SSS');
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

test('soundZone 把整局分成前段／中段／收尾段（收尾段為最後「邊長」格）', () => {
  const zones = (n) => Array.from({ length: n * n }, (_, i) => L.soundZone(i + 1, n));
  const ranges = (n) => {
    const z = zones(n);
    return [0, 1, 2].map((k) => [z.indexOf(k) + 1, z.lastIndexOf(k) + 1]);
  };
  // 5×5：1–10 前段、11–20 中段、最後 5 格（21–25）收尾段
  assert.deepEqual(ranges(5), [[1, 10], [11, 20], [21, 25]]);
  assert.deepEqual(ranges(3), [[1, 3], [4, 6], [7, 9]]);
  assert.deepEqual(ranges(7), [[1, 21], [22, 42], [43, 49]]);
  assert.deepEqual(ranges(4), [[1, 6], [7, 12], [13, 16]]);
  // 區段只會往前推進，不會倒退
  for (const n of [3, 4, 5, 6, 7]) {
    const z = zones(n);
    for (let i = 1; i < z.length; i++) assert.ok(z[i] >= z[i - 1]);
  }
  // 邊界輸入
  assert.equal(L.soundZone(0, 5), 0);
  assert.equal(L.soundZone(-2, 5), 0);
  assert.equal(L.soundZone(99, 5), 2);
  assert.equal(L.soundZone(3, 0), 0);
  assert.equal(L.soundZone('x', 5), 0);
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
