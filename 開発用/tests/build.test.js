'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { build, OUT_NAME, SRC_DIR, OUT_DIR } = require('../tools/build.js');

test('1ファイル版が元のファイル（開発用/ の index.html・style.css・js・vendor）と一致している', () => {
  const built = fs.readFileSync(path.join(OUT_DIR, OUT_NAME), 'utf8');
  assert.ok(built === build(SRC_DIR), `${OUT_NAME} が古くなっています。node 開発用/tools/build.js を実行してください。`);
  // 外部ファイルを読みに行かない
  assert.ok(!/<script\s+src=|<link\s+rel="stylesheet"/i.test(built));
});
