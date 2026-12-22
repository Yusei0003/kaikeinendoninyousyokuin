'use strict';
// 改修ごとの配布前チェック。途中の確認が省略されないよう、失敗を終了コードで伝える。
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const tests = path.join(__dirname, '../tests');
const jobs = [
  ['build.js'],
  ['--test', ...fs.readdirSync(tests).filter(f=>f.endsWith('.test.js')).sort().map(f=>path.join(tests,f))],
  ['check-retirement.cjs'],
  ['check-review.cjs'],
  ['check-replies.cjs', ...(process.argv[2]?['',path.resolve(process.argv[2])]:[])],
  ['check-followup.cjs', ...(process.argv[2]?['',path.resolve(process.argv[2])]:[])],
  ['check-response.cjs'],
];
for (const args of jobs) {
  const result = spawnSync(process.execPath, args, {cwd:__dirname, stdio:'inherit'});
  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.exitCode = 1;
    if (args[0] === 'build.js') break;
  }
}
