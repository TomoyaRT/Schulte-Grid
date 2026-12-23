// 執行：node --test tests/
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

test('shuffle 不修改原陣列', () => {
  const src = [1, 2, 3, 4];
  L.shuffle(src);
  assert.deepEqual(src, [1, 2, 3, 4]);
});

test('依序點完 1..25 會結束並計時', () => {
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
});

test('開始前點錯不算錯誤、也不開始計時', () => {
  const g = L.createGame(5);
  assert.equal(L.pick(g, 7, 0).result, 'ignored');
  assert.equal(g.errors, 0);
  assert.equal(g.status, 'ready');
  assert.equal(L.elapsed(g, 500), 0);
});

test('進行中點錯累計錯誤，且不前進', () => {
  const g = L.createGame(5);
  L.pick(g, 1, 0);
  assert.equal(L.pick(g, 3, 10).result, 'wrong');
  assert.equal(L.pick(g, 1, 20).result, 'wrong'); // 重點已完成的格也算錯
  assert.equal(g.errors, 2);
  assert.equal(g.next, 2);
});

test('完成後點擊一律忽略', () => {
  const g = L.createGame(3);
  for (let n = 1; n <= 9; n++) L.pick(g, n, n);
  assert.equal(L.pick(g, 5, 100).result, 'ignored');
  assert.equal(g.errors, 0);
});

test('formatTime', () => {
  assert.equal(L.formatTime(12345), '12.35');
  assert.equal(L.formatTime(0), '0.00');
});
