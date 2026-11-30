'use strict';
/**
 * 配布用の1ファイル版を作る：開発用/index.html に style.css・SheetJS・core.js・app.js を埋め込み、
 * いちばん上のフォルダの「会計年度任用職員管理.html」1つで動くようにする（サーバー・外部通信なし）。
 *   node 開発用/tools/build.js
 * 元のファイル（開発用/ の index.html・style.css・js/・vendor/）を直したら、必ず実行して1ファイル版も更新する
 * （開発用/tests/build.test.js で、1ファイル版が元のファイルと一致しているかを確認している）。
 */
const fs = require('fs');
const path = require('path');

const OUT_NAME = '会計年度任用職員管理.html';
// 元のファイルの場所（開発用/）と、1ファイル版を置く場所（いちばん上のフォルダ）
const SRC_DIR = path.join(__dirname, '..');
const OUT_DIR = path.join(__dirname, '..', '..');

function build(root) {
  const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
  // </script を含むと埋め込んだ <script> が途中で閉じるため、念のためエスケープする（JSの意味は変わらない）
  const js = (p) => read(p).replace(/<\/script/gi, '<\\/script');
  let html = read('index.html');
  const swap = (tag, replacement) => {
    if (!html.includes(tag)) throw new Error(`index.html に ${tag} が見つかりません`);
    html = html.replace(tag, () => replacement);
  };
  swap('<link rel="stylesheet" href="style.css">', `<style>\n${read('style.css')}\n</style>`);
  swap('<script src="vendor/xlsx.core.min.js"></script>',
    `<!-- SheetJS Community Edition（Apache License 2.0。全文は 開発用/vendor/xlsx-LICENSE） -->\n<script>\n${js('vendor/xlsx.core.min.js')}\n</script>`);
  swap('<script src="js/core.js"></script>', `<script>\n${js('js/core.js')}\n</script>`);
  swap('<script src="js/app.js"></script>', `<script>\n${js('js/app.js')}\n</script>`);
  const banner = `<!--\n  会計年度任用職員 一元管理（1ファイル版）\n  このファイルだけで動きます。ダブルクリックしてブラウザ（Edge・Chrome）で開いてください。\n  データはこの端末のブラウザに保存されます（ファイルには保存されません）。定期的にバックアップしてください。\n  ※ 開発用/tools/build.js で自動作成したファイルです。直接編集しないでください。\n-->\n`;
  return html.replace(/^<!DOCTYPE html>\n/i, (m) => m + banner);
}

if (require.main === module) {
  const out = path.join(OUT_DIR, OUT_NAME);
  fs.writeFileSync(out, build(SRC_DIR));
  console.log(`${OUT_NAME} を作成しました（${Math.round(fs.statSync(out).size / 1024)} KB）`);
}

module.exports = { build, OUT_NAME, SRC_DIR, OUT_DIR };
