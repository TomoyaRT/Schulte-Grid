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

test('README 提供實際遊玩網址，且不再是未來式描述', () => {
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  const url = 'https://tomoyart.github.io/Schulte-Grid/';
  const play = readme.split('## 怎麼玩')[1].split('## ')[0];
  const online = readme.split('## 線上遊玩（電腦／手機）')[1].split('## ')[0];
  assert.ok(play.includes(`<${url}>`), '「怎麼玩」缺少可點擊遊玩網址');
  assert.ok(online.includes(`<${url}>`), '「線上遊玩」缺少可點擊遊玩網址');
  assert.doesNotMatch(readme, /啟用網站託管後/);
  assert.match(online, /已同步填寫於 GitHub 右側 \*\*About → Website\*\*/);
});
