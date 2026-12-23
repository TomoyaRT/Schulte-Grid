// 執行：node --test
// 驗證 Pages 工作流程只發佈指定的 5 個檔案，且這些檔案都存在、index.html 引用的本地資源都在發佈清單內
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const wf = fs.readFileSync(path.join(root, '.github', 'workflows', 'pages.yml'), 'utf8');
const SITE_FILES = ['index.html', 'style.css', 'logic.js', 'game.js', 'sfx-data.js'];

test('Pages 工作流程只複製指定的 5 個檔案', () => {
  const m = wf.match(/^\s*cp (.+) _site\/\s*$/m);
  assert.ok(m, '找不到 cp ... _site/ 指令');
  assert.deepEqual(m[1].trim().split(/\s+/).sort(), SITE_FILES.slice().sort());
  assert.match(wf, /path: _site/);
  assert.match(wf, /cancel-in-progress:\s*false/);
  assert.match(wf, /pages:\s*write/);
  assert.match(wf, /id-token:\s*write/);
});

test('發佈檔案都存在，且 index.html 引用的本地資源都在清單內', () => {
  for (const f of SITE_FILES) assert.ok(fs.existsSync(path.join(root, f)), f + ' 不存在');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const refs = [...html.matchAll(/(?:src|href)="([^"#:]+)"/g)].map((x) => x[1]);
  for (const r of refs) assert.ok(SITE_FILES.includes(r), 'index.html 引用了未發佈的檔案：' + r);
});
