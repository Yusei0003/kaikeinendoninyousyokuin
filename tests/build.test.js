'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { build, OUT_NAME } = require('../tools/build.js');

test('1ファイル版が元のファイル（index.html・style.css・js・vendor）と一致している', () => {
  const root = path.join(__dirname, '..');
  const built = fs.readFileSync(path.join(root, OUT_NAME), 'utf8');
  assert.ok(built === build(root), `${OUT_NAME} が古くなっています。node tools/build.js を実行してください。`);
  // 外部ファイルを読みに行かない
  assert.ok(!/<script\s+src=|<link\s+rel="stylesheet"/i.test(built));
});
