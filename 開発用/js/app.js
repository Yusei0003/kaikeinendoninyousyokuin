'use strict';

/* ============================================================
 * 会計年度任用職員 一元管理システム — 画面処理
 * 判定ロジックは core.js（window.Core）にある。
 * ============================================================ */

const C = window.Core;
const STORAGE_KEY = 'kaikei_ninyo_data_v1';
const UI_KEY = 'kaikei_ninyo_ui_v1';

let DATA = C.emptyData();
let selectedExamId = null;

/* ------------------------------------------------------------
 * 保存・共通
 * ------------------------------------------------------------ */
let lastRaw = null; // このタブが最後に読み書きした保存データ（別のタブが書き換えたかの判定に使う）
let staleTab = false; // 別のタブで編集中・書き換え済み：このタブからは保存しない（先の登録を古い内容で消さないため）
let saveBlocked = false; // 直前の保存を staleTab のため止めた（フォームは閉じずに入力を残す）
const STALE_MSG = '別のタブ（ウィンドウ）でこのツールのデータが更新されたため、このタブからは保存していません（別のタブの登録を消さないため）。入力した内容を控えてから、このタブを再読み込みしてください。';
function loadData() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    lastRaw = raw;
    DATA = C.normalizeData(raw ? JSON.parse(raw) : null);
  } catch (e) {
    DATA = C.emptyData();
    showToast('保存データを読み込めませんでした。バックアップから復元してください。');
  }
}
/** 別のタブが書き換えたことを知らせる（1回だけ・画面上部に出したまま） */
function markStale() {
  staleTab = true;
  if (document.getElementById('stale-banner')) return;
  const el = document.createElement('div');
  el.id = 'stale-banner';
  el.setAttribute('role', 'alert');
  el.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:10000;background:#b00020;color:#fff;padding:8px 12px;font-weight:bold';
  el.innerHTML = `${escapeHtml(STALE_MSG)} <button type="button" class="btn-small">再読み込み</button>`;
  el.querySelector('button').onclick = () => location.reload();
  document.body.appendChild(el);
}
/** 保存データを書き込む。別のタブが先に書き換えていたら上書きしない。戻り値：'ok'／'stale'／'fail' */
function writeStore(candidate = DATA) {
  try {
    if (staleTab || localStorage.getItem(STORAGE_KEY) !== lastRaw) { markStale(); return 'stale'; }
    const raw = JSON.stringify(candidate);
    localStorage.setItem(STORAGE_KEY, raw);
    lastRaw = raw;
    return 'ok';
  } catch (e) {
    return 'fail';
  }
}
/**
 * 同じツールを別のタブで開いていたら、後から開いたタブでは編集させない（Web Locks）。先のタブが閉じたら読み込み直して使える。
 * Web Locks が使えないとき（file:// など）は、保存のときの確認（writeStore）で先のタブの登録を守る。
 */
function lockTab() {
  if (!navigator.locks) { init(); return; }
  // 自動保存を含む初期化も順番待ちの対象。先のタブを閉じた時点の最新データを読み込む。
  const notice = document.createElement('dialog');
  notice.id = 'tab-lock';
  notice.style.cssText = 'padding:24px;max-width:min(520px,90vw);border:0;border-radius:8px';
  notice.innerHTML = '<strong>別のタブで会計年度任用職員管理を開いています</strong><p>登録内容を守るため、このタブでは編集できません。先に開いたタブを閉じると、最新のデータを読み込んで自動で再開します。</p>';
  notice.oncancel = e => e.preventDefault();
  document.body.appendChild(notice);
  document.body.inert = true;
  const timer = setTimeout(() => notice.showModal(), 150);
  const start = () => {
    clearTimeout(timer);
    notice.remove();
    document.body.inert = false;
    init();
  };
  let acquired = false;
  navigator.locks.request(STORAGE_KEY, () => {
    acquired = true;
    start();
    return new Promise(() => {}); // タブを閉じるまで保持
  }).catch(err => {
    if (acquired) throw err;
    start(); // 利用できない環境でも writeStore で更新の有無を照合
  });
}
let dataSaved = true; // 直前のブラウザへの保存が成功したか（失敗中は、画面上の登録を根拠に下書きを消さない）
// 削除は関連する記録も含めて書き込みが成功してから確定する。
function commitRemoval(candidate, label) {
  if (writeStore(candidate) !== 'ok') {
    alert(`${label}を削除できませんでした。${saveFailText()}元の記録は残っています。`);
    return false;
  }
  DATA = candidate;
  dataSaved = true;
  renderAll();
  showToast(`${label}を削除しました。`);
  return true;
}
/** ブラウザへ保存する。quiet：失敗のお知らせ（alert）を出さない（呼び出し側が画面の中で知らせ、追加を取り消すとき） */
function saveData(opts) {
  const quiet = !!(opts && opts.quiet === true);
  const r = writeStore();
  if (r === 'stale') saveBlocked = true;
  if (r !== 'ok' && !quiet) alert(r === 'stale' ? STALE_MSG : 'ブラウザへの保存に失敗しました。容量不足の可能性があります。すぐにバックアップを保存してください。');
  dataSaved = r === 'ok';
  if (dataSaved || !quiet) renderAll();
  return r === 'ok';
}
/** 保存に失敗した理由（画面の中で知らせるとき） */
function saveFailText() {
  return staleTab ? STALE_MSG : 'ブラウザへの保存に失敗しました（保存容量の不足など）。';
}
/* ------------------------------------------------------------
 * 素早い保存：チェックボックスなどの1か所の変更で、全タブ（15画面）を描き直さない。
 * 保存したら今の画面だけ描き直し、ほかのタブは開いたときに描き直す（データの持ち方・計算は変えない）。
 * ------------------------------------------------------------ */
const TAB_RENDERERS = {
  home: () => { renderHome(); renderJoukinCalc(); }, staff: () => renderStaff(), appoint: () => renderAppointments(), eval: () => renderEvaluations(),
  exam: () => renderExams(), law: () => renderLaws(), intent: () => renderIntent(), recruit: () => renderRecruit(), reappoint: () => renderReappoint(),
  retire: () => renderRetire(), yearend: () => renderYearEnd(), kamoku: () => renderKamoku(), settings: () => renderSalaryTables(),
};
const staleTabs = new Set();
let headerStale = false;
function activeTab() { const b = document.querySelector('.tab-btn.active'); return b ? b.dataset.tab : ''; }
/** そのタブが古ければ描き直す */
function refreshStaleTab(tab) {
  if (!staleTabs.has(tab)) return;
  staleTabs.delete(tab);
  laidOut.delete(tab); // 描き直したので、配置の計算もし直す
  const f = TAB_RENDERERS[tab];
  if (f) f();
}
function refreshHeaderIfStale() {
  if (!headerStale) return;
  headerStale = false;
  renderFyChips();
  renderSwitchBanner();
  renderTodoBanner();
}
/*
 * 手が空いているときに、ほかのタブを1つずつ裏で描き直しておく（タブを開いたときにすぐ出るように）。
 * クリック・キー入力があったら後回しにし、入力の画面（モーダル）が開いている間や文字の入力中は行わない。
 */
const WARM_ORDER = ['appoint', 'staff', 'home', 'intent', 'retire', 'reappoint', 'yearend', 'eval', 'recruit', 'exam', 'kamoku', 'settings', 'law'];
let warmTimer = null;
function scheduleWarm(delay = 1500) {
  clearTimeout(warmTimer);
  warmTimer = setTimeout(warmNext, delay);
}
function isTyping() {
  const ae = document.activeElement;
  return !!(ae && (ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT' || (ae.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'submit'].includes(ae.type))));
}
/*
 * 隠れているタブの配置の計算も、手が空いているときに1回しておく（高さ0・見えない状態で計算し、結果を残す）。
 * 使える端末（content-visibility に対応）だけ。描き直したタブは計算し直す。
 */
const CAN_KEEP_LAYOUT = !!(window.CSS && CSS.supports && CSS.supports('content-visibility', 'hidden'));
const laidOut = new Set();
function layoutHiddenTab(tab) {
  const panel = document.getElementById(`panel-${tab}`);
  if (!panel) return;
  panel.classList.add('warm-layout');
  const last = panel.lastElementChild;
  if (last) void last.offsetHeight; // ここで中身の配置を計算させる
  panel.classList.remove('warm-layout');
  laidOut.add(tab);
}
function warmNext() {
  warmTimer = null;
  if (!document.getElementById('modal').classList.contains('hidden') || isTyping()) { scheduleWarm(1500); return; }
  const cur = activeTab();
  const skip = (t) => t === cur || (t === 'exam' && !examTabShown());
  let tab = WARM_ORDER.find((t) => !skip(t) && staleTabs.has(t));
  let job = 'render';
  if (!tab && CAN_KEEP_LAYOUT) { tab = WARM_ORDER.find((t) => !skip(t) && !laidOut.has(t)); job = 'layout'; }
  if (!tab) return;
  const run = () => {
    if (job === 'render') refreshStaleTab(tab);
    else if (activeTab() !== tab && !staleTabs.has(tab)) layoutHiddenTab(tab);
    scheduleWarm(150);
  };
  if (window.requestIdleCallback) window.requestIdleCallback(run, { timeout: 1500 }); else run();
}
// 操作中は裏の描き直しを後回しにする
['pointerdown', 'keydown'].forEach((ev) => document.addEventListener(ev, () => { if (warmTimer) scheduleWarm(1500); }, true));
let quickTimer = null;
/** 操作が落ち着いたら（0.9秒）、今の画面の残りと画面上部のお知らせを描き直す（入力中の画面が開いているときは閉じてから） */
function scheduleQuickRefresh() {
  clearTimeout(quickTimer);
  quickTimer = setTimeout(() => {
    if (!document.getElementById('modal').classList.contains('hidden')) return;
    // 文字・日付などを入力中なら、描き直して入力を消さないよう、入力が終わるまで待つ
    if (isTyping()) { scheduleQuickRefresh(); return; }
    refreshHeaderIfStale();
    refreshStaleTab(activeTab());
    scheduleWarm();
  }, 900);
}
/**
 * 保存して、refresh だけ描き直す。refresh：省略＝今のタブ／タブ名＝そのタブ／関数＝その部分だけ（今のタブは少し後で描き直す）
 * 戻り値：保存できたら true（失敗のお知らせは saveData と同じ）
 * opts.quiet：失敗しても知らせ・描き直しをしない（呼び出し側が変更を戻し、画面の中で知らせる）
 */
function saveDataQuick(refresh, opts) {
  // 書き込みは saveData と同じ writeStore（別のタブが書き換えていたら上書きしない）。うまくいかなかったときは saveData と同じ知らせ・描き直し
  const r = writeStore();
  if (r !== 'ok') {
    if (r === 'stale') saveBlocked = true;
    if (opts && opts.quiet === true) { dataSaved = false; return false; }
    alert(r === 'stale' ? STALE_MSG : 'ブラウザへの保存に失敗しました。容量不足の可能性があります。すぐにバックアップを保存してください。');
    dataSaved = false;
    renderAll();
    return false;
  }
  const ok = true;
  dataSaved = ok;
  Object.keys(TAB_RENDERERS).forEach((t) => staleTabs.add(t));
  headerStale = true;
  renderBackupBanner();
  renderGuide();
  if (typeof refresh === 'function') refresh();
  else refreshStaleTab(refresh || activeTab());
  scheduleQuickRefresh();
  return ok;
}
function loadUi() {
  try { return JSON.parse(localStorage.getItem(UI_KEY)) || {}; } catch (e) { return {}; }
}
function saveUi(patch) {
  try { localStorage.setItem(UI_KEY, JSON.stringify({ ...loadUi(), ...patch })); } catch (e) { /* 表示設定のみなので無視 */ }
}

function todayISO() { return C.toISO(new Date()); }
function currentFy() { return Number(document.getElementById('global-fy').value) || C.fiscalYearOf(todayISO()); }

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function showToast(msg) {
  if (staleTab) return;
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.remove('show'), Math.min(9000, Math.max(2800, String(msg).length * 80)));
}
function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}
function writeWorkbook(filename, sheets) {
  const wb = XLSX.utils.book_new();
  for (const { name, rows } of sheets) {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31));
  }
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  downloadBlob(filename, new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
}
function yen(n) {
  if (n === '' || n == null || isNaN(Number(n))) return '';
  return `${Number(n).toLocaleString('ja-JP')}円`;
}
function staffById(id) { return DATA.staff.find((s) => s.id === id) || null; }
function staffLabel(id) {
  const s = staffById(id);
  return s ? [s.number, s.name].filter(Boolean).join('　') : '（削除済み）';
}
function staffName(id) { const s = staffById(id); return s ? s.name : '（削除済み）'; }
function issueBadges(issues) {
  if (!issues.length) return '<span class="badge ok">OK</span>';
  const e = issues.filter((i) => i.level === 'error').length;
  const w = issues.length - e;
  return (e ? `<span class="badge err">エラー${e}</span>` : '') + (w ? `<span class="badge warn">要確認${w}</span>` : '');
}
function issuesHtml(issues) {
  if (!issues.length) return '';
  const sorted = issues.filter((i) => i.level === 'error').concat(issues.filter((i) => i.level !== 'error'));
  return `<ul class="issue-list">${sorted.map((i) =>
    `<li class="${i.level}">${escapeHtml(i.msg)}${i.basis ? `<span class="basis">根拠：${escapeHtml(i.basis)}</span>` : ''}</li>`).join('')}</ul>`;
}
function tableHtml(headers, rowsHtml, emptyText) {
  if (!rowsHtml.length) return `<p class="empty">${escapeHtml(emptyText || 'データがありません。')}</p>`;
  return `<div class="table-wrap"><table><thead><tr>${headers.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rowsHtml.join('')}</tbody></table></div>`;
}

/* ------------------------------------------------------------
 * 表の並べ替え（見出しを押すと昇順 → もう一度で降順 → もう一度で元の並び）
 * 職員台帳・任用一覧・年目・任用意向で使う（ほかの表は所属の列だけ。wireDeptSort）。並べ方は表ごとに覚え、描き直しても保つ（この端末だけ）。
 * ------------------------------------------------------------ */
const SORT_KEY = 'kaikei_ninyo_sort_v1';
const sortState = (() => { try { return JSON.parse(localStorage.getItem(SORT_KEY) || '{}') || {}; } catch (e) { return {}; } })();
function saveSortState() { try { localStorage.setItem(SORT_KEY, JSON.stringify(sortState)); } catch (e) { /* 保存できなくても並べ替えはできる */ } }
const ERA_BASE = { M: 1867, T: 1911, S: 1925, H: 1988, R: 2018 };
/** セルの並べ替えの値：data-sort があればそれ、プルダウンは選んでいる項目、ほかはボタンを除いた文字 */
function sortValueOf(td) {
  if (!td) return null;
  let t;
  if (td.dataset.sort != null) t = td.dataset.sort;
  else {
    const sel = td.querySelector('select');
    if (sel) t = sel.selectedOptions[0] ? sel.selectedOptions[0].textContent : sel.value;
    else {
      const c = td.cloneNode(true);
      c.querySelectorAll('button, details').forEach((x) => x.remove());
      t = c.textContent;
    }
  }
  t = String(t).replace(/\s+/g, ' ').trim();
  if (!t || /^[-—－ー]$/.test(t) || t === '未入力') return null;
  // 和暦の日付・年度（R8.4.1、R10.4）
  const w = t.match(/^([MTSHR])(\d{1,2})\.(\d{1,2})(?:\.(\d{1,2}))?/);
  if (w) return (ERA_BASE[w[1]] + Number(w[2])) * 10000 + Number(w[3]) * 100 + Number(w[4] || 0);
  if (/^初年/.test(t)) return 0;
  const n = t.replace(/,/g, '').match(/^-?\d+(\.\d+)?/);
  if (n) return Number(n[0]);
  return t;
}
/* 所属の列は、所属名ではなく所属CDの順に並べる（所属CDの列は置かない）。所属名→所属CDは職員名簿・科目・任用の登録から引く */
/** 見出しが所属の列か（「所属」「所属・業務内容」「R8年度の所属・職名」「所属名」「課」「担当課」。所属CD・コードの列は除く） */
function isDeptHeader(th) {
  const t = th ? th.textContent.trim() : '';
  if (!t || /CD|コード|款項目|変更/.test(t)) return false;
  return /所属/.test(t) || t === '課' || t === '担当課';
}
/** 所属名→所属CD（同じ所属名なら新しい任用のCDを使う） */
function deptCodeTable() {
  const m = new Map();
  const put = (dept, code) => { const d = String(dept || '').replace(/\s+/g, ''); if (d && code != null && String(code).trim() !== '') m.set(d, String(code).trim()); };
  DATA.staff.forEach((s) => put(s.rosterDept, s.rosterDeptCode));
  (DATA.kamoku || []).forEach((k) => put(k.dept, k.deptCode));
  (DATA.recruitPositions || []).forEach((r) => put(r.dept, r.deptCode));
  DATA.appointments.slice().sort((a, b) => String(a.start).localeCompare(String(b.start))).forEach((a) => put(a.dept, a.deptCode));
  return m;
}
/**
 * 所属の列の並べ替えの値をつくる関数（表1つを並べるたびに作る）。セルの文字の先頭が知っている所属名（長いものを優先）なら所属CD、
 * 所属CDが分からない所属は所属名（所属CDのある所属の後）、空欄は一番下
 */
function deptSortValueMaker() {
  const codes = deptCodeTable();
  const names = [...codes.keys()].sort((a, b) => b.length - a.length);
  const memo = new Map();
  return (td) => {
    if (!td) return null;
    if (td.querySelector('input, select, textarea')) return null;
    const c = td.cloneNode(true);
    c.querySelectorAll('button, details, .badge').forEach((x) => x.remove());
    const text = String(td.dataset.dept != null ? td.dataset.dept : c.textContent).replace(/\s+/g, '');
    if (!text || /^[-—－ー]$/.test(text)) return null;
    if (memo.has(text)) return memo.get(text);
    const name = names.find((n) => text.startsWith(n));
    const code = name ? codes.get(name) : '';
    const v = !code ? text : /^\d+$/.test(code) ? Number(code) : code;
    memo.set(text, v);
    return v;
  };
}
/** 見出しの名前（年度の数字は除く。年度を切り替えても同じ列とみなす） */
const sortLabel = (th) => th.textContent.trim().replace(/[RH]?\d+/g, '');
function compareSortValues(x, y) {
  if (typeof x === 'number' && typeof y === 'number') return x - y;
  if (typeof x === 'number') return -1; // 数字は文字より前
  if (typeof y === 'number') return 1;
  return String(x).localeCompare(String(y), 'ja', { numeric: true });
}
/** 表の見出しを押して並べ替えられるようにする（表を描いた後に呼ぶ） */
/** 並べ替えの状態（表ごと）に合わせた行の順。見出しが変わっていたら並べ替えを解除する */
function sortedRows(original, key, ths) {
  const st = sortState[key];
  if (st && (!ths[st.col] || (st.label && sortLabel(ths[st.col]) !== st.label))) { delete sortState[key]; saveSortState(); return original; }
  if (!st || !ths[st.col].textContent.trim()) return original;
  const sign = st.dir === 'desc' ? -1 : 1;
  const valueOf = isDeptHeader(ths[st.col]) ? deptSortValueMaker() : sortValueOf;
  const rows = original.map((tr, i) => ({ tr, i, v: valueOf(tr.cells[st.col]) }));
  rows.sort((a, b) => {
    // 空欄は昇順・降順とも一番下
    if (a.v == null || b.v == null) return (a.v == null) - (b.v == null) || a.i - b.i;
    return sign * compareSortValues(a.v, b.v) || a.i - b.i;
  });
  return rows.map((r) => r.tr);
}
/**
 * 表の見出しを押して並べ替えられるようにする（表を描いた後に呼ぶ）。
 * opts.original：元の並びの行（少しずつ描く表で、まだ表に入っていない行も含める）。opts.presorted：行はもう並べ替え済み
 */
function enableSort(box, key, opts = {}) {
  const table = box && box.querySelector('table');
  if (!table) return;
  const ths = [...table.querySelectorAll('thead th')];
  const tbody = table.tBodies[0];
  if (!tbody) return;
  table.dataset.sortWired = '1';
  const original = opts.original || [...tbody.rows];
  const apply = (move = true) => {
    const st = sortState[key];
    ths.forEach((th, i) => {
      th.classList.toggle('sort-asc', !!st && st.col === i && st.dir === 'asc');
      th.classList.toggle('sort-desc', !!st && st.col === i && st.dir === 'desc');
    });
    if (!move) return;
    const frag = document.createDocumentFragment();
    sortedRows(original, key, ths).forEach((tr) => frag.appendChild(tr));
    tbody.appendChild(frag);
  };
  ths.forEach((th, i) => {
    if (!th.textContent.trim() || th.textContent.trim() === '操作') return; // 操作ボタンの列は並べ替えない
    if (opts.only && !opts.only(th)) return;
    th.classList.add('sortable');
    th.title = isDeptHeader(th) ? '押すと所属CDの順（昇順）、もう一度押すと降順、もう一度押すと元の並びに戻ります'
      : '押すと昇順、もう一度押すと降順、もう一度押すと元の並びに戻ります';
    th.onclick = (e) => {
      if (e.target.closest('select, input, button, a')) return;
      const st = sortState[key];
      if (!st || st.col !== i) sortState[key] = { col: i, dir: 'asc', label: sortLabel(th) };
      else if (st.dir === 'asc') sortState[key] = { col: i, dir: 'desc', label: sortLabel(th) };
      else delete sortState[key];
      saveSortState();
      apply();
    };
  });
  // 列が入れ替わった（見出しが違う）ときは並べ替えを解除する
  const st = sortState[key];
  if (st && (!ths[st.col] || (st.label && sortLabel(ths[st.col]) !== st.label))) { delete sortState[key]; saveSortState(); }
  // 並べ替えていない表は、行はもう元の並びなので動かさない（描くたびに全部の行を入れ直さない）
  apply(!opts.presorted && !!sortState[key]);
}
/*
 * 大きな表を少しずつ描く：行は画面の外でまとめて組み立て（並べ替えの状態も先に反映）、最初の行だけすぐ表示し、
 * 残りは画面の描画の合間に追加する。列の幅は最初の行で決めて固定し、追加のたびに表全体の幅を計算し直さない。
 */
const progressiveSeq = new WeakMap();
function renderTableProgressive(box, headers, rowsHtml, { sortKey, emptyText, first = 40, chunk = 60, onDone } = {}) {
  const seq = (progressiveSeq.get(box) || 0) + 1;
  progressiveSeq.set(box, seq);
  // 隠れているタブの中では大きさを測らない（測ると、省略している配置の計算をさせてしまう）
  const panel = box.closest('.tab-panel');
  const shown = () => !panel || panel.classList.contains('active');
  const visible = shown();
  // 描き直しの途中で表が短くなって画面の位置（スクロール）が上に飛ばないよう、描き終わるまで前の高さを保つ
  const prevH = visible ? box.offsetHeight : 0;
  if (prevH) box.style.minHeight = `${prevH}px`;
  // 表の中のスクロール位置も保つ（編集して保存した後に、表のいちばん上に戻らないように）
  const prevWrap = visible ? box.querySelector('.table-wrap') : null;
  const prevRows = prevWrap ? prevWrap.querySelectorAll('tbody tr').length : 0;
  const prevScroll = prevWrap ? { top: prevWrap.scrollTop, left: prevWrap.scrollLeft, rowH: prevRows ? (prevWrap.scrollHeight / (prevRows + 1)) : 0, view: prevWrap.clientHeight } : null;
  const finish = () => { box.style.minHeight = ''; if (onDone) onDone(); };
  if (!rowsHtml.length) { box.innerHTML = tableHtml(headers, [], emptyText); finish(); return; }
  box.innerHTML = `<div class="table-wrap"><table><thead><tr>${headers.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody></tbody></table></div>`;
  const table = box.querySelector('table');
  const tbody = table.tBodies[0];
  const tpl = document.createElement('template');
  tpl.innerHTML = `<table><tbody>${rowsHtml.join('')}</tbody></table>`;
  const original = [...tpl.content.querySelector('tbody').rows];
  const ths = [...table.querySelectorAll('thead th')];
  const order = sortKey ? sortedRows(original, sortKey, ths) : original;
  const put = (from, to) => {
    const frag = document.createDocumentFragment();
    for (let i = from; i < to; i++) if (order[i].parentNode !== tbody) frag.appendChild(order[i]);
    tbody.appendChild(frag);
  };
  // 前にスクロールしていた位置までの行は、最初にまとめて出す
  // 検索・絞り込みで行が大きく変わったときは先頭から（編集・1件の削除など、行数がほぼ同じときだけ位置を戻す）
  const keepScroll = prevScroll && Math.abs(order.length - prevRows) <= 2;
  const need = keepScroll && prevScroll.top > 0 && prevScroll.rowH > 0 ? Math.ceil((prevScroll.top + prevScroll.view) / prevScroll.rowH) + 10 : 0;
  const firstCount = Math.min(order.length, Math.max(first, need));
  put(0, firstCount);
  if (sortKey) enableSort(box, sortKey, { original, presorted: true });
  const wrap = box.querySelector('.table-wrap');
  if (keepScroll && wrap) { wrap.scrollTop = prevScroll.top; wrap.scrollLeft = prevScroll.left; }
  let i = firstCount;
  let locked = false;
  const lockWidths = () => {
    // 見えているときだけ（隠れているタブでは幅を測らない）
    if (locked || !shown() || !table.offsetWidth) return;
    locked = true;
    const ws = ths.map((th) => th.getBoundingClientRect().width);
    ths.forEach((th, k) => { th.style.width = `${Math.ceil(ws[k])}px`; });
    table.style.tableLayout = 'fixed';
    table.style.width = `${Math.ceil(ws.reduce((a, b) => a + b, 0))}px`;
  };
  const step = () => {
    if (progressiveSeq.get(box) !== seq) return; // 描き直しが始まったらやめる
    lockWidths();
    const end = Math.min(order.length, i + chunk);
    put(i, end);
    i = end;
    if (i < order.length) requestAnimationFrame(() => setTimeout(step, 0));
    else finish();
  };
  // 最初の行を先に画面に出してから（次の描画の後で）、残りを足していく
  if (i < order.length) requestAnimationFrame(() => setTimeout(step, 0));
  else { requestAnimationFrame(lockWidths); finish(); }
}

/* ------------------------------------------------------------
 * モーダル・汎用フォーム
 * ------------------------------------------------------------ */
let inlineFlow = false; // 取り込んだら ②任用の登録 に進む取込画面か：false／'newhire'（新規採用の①）／'roster'（職員名簿の取込）
function openModal(title, bodyHtml, { wide } = {}) {
  // 入力中の画面（新規採用の②）から別の画面に移るときは、入力を下書きに残してから移る
  if (modalGuard) { try { modalGuard.autosave(); } catch (e) { /* 下書きが残せなくても画面は移る */ } modalGuard = null; }
  if (importRoot) importState = null;
  importRoot = null;
  document.getElementById('modal').scrollTop = 0;
  inlineFlow = false;
  document.getElementById('modal-title').textContent = title;
  document.getElementById('modal-body').innerHTML = bodyHtml;
  document.querySelector('#modal .modal-box').classList.toggle('wide', !!wide);
  document.getElementById('modal').classList.remove('hidden');
}
/**
 * 閉じる（×・キャンセル・Esc・枠の外）。入力中の画面（modalGuard）があり、変更があるときは閉じずに選んでもらう。
 * force === true のときは確かめずに閉じる。戻り値：閉じたら true
 */
function closeModal(force) {
  if (force !== true && modalGuard && !modalGuard.canClose()) return false;
  if (modalGuard && !staleTabs.has('staff')) refreshDraftBadges();
  modalGuard = null;
  const interrupted = force !== true && document.querySelector('#modal-body .hire-resume-hint') && pendingHires().length;
  if (interrupted) showToast('職員台帳には登録済みです。「任用の登録を再開」または職員台帳の「②任用を登録」から続けられます。');
  if (importRoot) importState = null;
  importRoot = null;
  document.getElementById('modal').classList.add('hidden');
  document.getElementById('modal-body').innerHTML = '';
  // 閉じたら、待っていた今のタブをすぐ描き直す（画面上部のお知らせは少し後）
  refreshStaleTab(activeTab());
  if (headerStale) renderTodoBanner();
  if (staleTabs.size || headerStale) scheduleQuickRefresh();
  return true;
}
/* ------------------------------------------------------------
 * 入力中の画面の閉じる前の確認と、新規採用②の下書き（この端末のブラウザに職員・年度ごとに保存）
 * ------------------------------------------------------------ */
let modalGuard = null; // { canClose(): boolean, autosave(): void }
const HIRE_DRAFT_STORE = 'kaikei_ninyo_hire_drafts_v1';
/** 下書きの読み取り。{ ok, data }：ok が false（読めない・壊れている）のときは、上書き・消去をしない */
function readHireDraftsState() {
  let raw;
  try { raw = localStorage.getItem(HIRE_DRAFT_STORE); } catch (e) { return { ok: false, data: {} }; }
  if (!raw) return { ok: true, data: {} };
  try {
    const o = JSON.parse(raw);
    if (o && typeof o === 'object' && !Array.isArray(o)) return { ok: true, data: o };
  } catch (e) { /* 壊れている */ }
  return { ok: false, data: {} };
}
function readHireDrafts() { return readHireDraftsState().data; }
/** 保存済みの下書きの件数（使えるもののみ） */
function hireDraftCount() { return Object.values(readHireDrafts()).filter((d) => d && C.hireDraftStatus(DATA, d).ok).length; }
function writeHireDrafts(o) {
  if (staleTab) return false;
  try { localStorage.setItem(HIRE_DRAFT_STORE, JSON.stringify(o)); } catch (e) { return false; }
  localStorageDraftVersion += 1;
  updateDraftNotices();
  return true;
}
/** 職員・年度の下書き（使えないもの・別の職員や年度のものは返さない） */
function hireDraftOf(staffId, fy) {
  const d = readHireDrafts()[C.hireDraftKey(staffId, fy)];
  return d && d.staffId === staffId && Number(d.fy) === Number(fy) && C.hireDraftStatus(DATA, d).ok ? d : null;
}
/** 職員の使える下書き（新しい順） */
function hireDraftsOfStaff(staffId) {
  return Object.values(readHireDrafts()).filter((d) => d && d.staffId === staffId && C.hireDraftStatus(DATA, d).ok)
    .sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
}
/** 下書きを保存する。prevKey（同じ画面で前に保存したキー）が今のキーと違えば消す。戻り値：保存したキー（失敗は null） */
function saveHireDraft(staffId, values, fallbackFy, prevKey) {
  const d = C.makeHireDraft(staffId, values, fallbackFy, new Date().toISOString());
  const key = C.hireDraftKey(staffId, d.fy);
  // 読めない・壊れた下書きの置き場は、中身を確かめられないので上書きしない（ほかの人の下書きを消さない）
  const st = readHireDraftsState();
  if (!st.ok) { showDraftStatus(false); return null; }
  const all = st.data;
  if (prevKey && prevKey !== key && all[prevKey] && all[prevKey].staffId === staffId) delete all[prevKey];
  all[key] = d;
  const ok = writeHireDrafts(all);
  showDraftStatus(ok);
  return ok ? key : null;
}
/** 下書きを消す。戻り値：消せた（消すものがなかった場合を含む）か。消せなかったときは入力を失ったと誤解させない */
function dropHireDraftKeys(keys) {
  const st = readHireDraftsState();
  if (!st.ok) return false;
  const all = st.data;
  let changed = false;
  for (const k of keys) if (k && all[k]) { delete all[k]; changed = true; }
  return changed ? writeHireDrafts(all) : true;
}
/** 「破棄して閉じる」：下書きを消せたかを正直に知らせる */
function discardHireDrafts(keys) {
  const ok = dropHireDraftKeys(keys);
  if (ok) showToast('入力を破棄しました（職員台帳の登録はそのままです）。');
  else document.getElementById('close-guard-msg').textContent = '下書きを消せませんでした。入力はこの画面に残っています。保存領域を確認して再試行してください。';
  return ok;
}
/** 使えなくなった下書き（登録済み・職員削除）を片づける */
function pruneHireDraftsNow() {
  // 保存に失敗している間は、画面上（メモリ）にしかない登録を根拠に下書きを消さない（読み込み直すと登録も下書きも失われるため）
  if (!dataSaved) return;
  const st = readHireDraftsState();
  if (!st.ok) return;
  const { kept, dropped } = C.pruneHireDrafts(DATA, st.data);
  if (dropped.length) writeHireDrafts(kept);
}
/** 入力画面の下書き保存の状態表示（保存できたか・できていないか） */
function showDraftStatus(ok) {
  const note = document.getElementById('draft-note');
  if (!note) return;
  let el = document.getElementById('draft-save-status');
  if (!el) { el = document.createElement('div'); el.id = 'draft-save-status'; el.setAttribute('role', 'status'); note.after(el); }
  const n = hireDraftCount();
  el.className = ok ? 'muted draft-save-ok' : 'hire-save-fail draft-save-ng';
  el.innerHTML = ok ? `下書きを保存しました（この端末の下書き ${n}件）。JSONバックアップには入りません。`
    : '<strong>下書きを保存できていません。</strong>この画面を閉じる・読み込み直すと入力は失われます。先に登録を済ませてください。';
}
/** 下書きの件数を、画面上部の再開の知らせ・設定・バックアップの説明に反映する（保存・破棄と同時に呼ぶ） */
function draftBackupNoteHtml() {
  const n = hireDraftCount();
  return n ? `<strong>この端末に、任用の登録（②）の下書きが ${n}件 あります。</strong>下書きはブラウザ内にだけあり、<strong>JSONバックアップには含まれません</strong>。別の端末への移行・ブラウザのデータ消去の前に、「任用の登録を再開」で登録を済ませてください。 <button type="button" class="btn-small" data-draft-resume>未完了の一覧を開いて再開</button>`
    : '任用の登録（②）の下書きは、この端末のブラウザ内にだけ保存され、JSONバックアップには含まれません（現在の下書き：0件）。';
}
function updateDraftNotices() {
  if (typeof renderHirePending === 'function' && DATA) renderHirePending();
  document.querySelectorAll('.draft-backup-note').forEach((el) => {
    el.innerHTML = draftBackupNoteHtml();
    el.classList.toggle('warn-text', hireDraftCount() > 0);
    const b = el.querySelector('[data-draft-resume]');
    if (b) b.onclick = () => { closeModalIfOpen(); setTimeout(showPending); };
  });
}
function draftTime(d) {
  const t = new Date(d.savedAt);
  return Number.isNaN(t.getTime()) ? '' : `${C.toWarekiShort(C.toISO(t))} ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
}
/**
 * 新規採用②の本登録がブラウザに保存できなかったときの知らせ（成功表示・③への移動はしない）。
 * draftOk：入力を下書きに残せたか（null は下書きの対象外）。retryLabel：再試行のボタン名
 */
function hireSaveFailHtml(draftOk, retryLabel, count) {
  const who = count > 1 ? `この${count}人の任用は` : 'この任用は';
  const draftText = draftOk === true ? '入力は、この画面と<strong>この端末の下書き</strong>に残っています。'
    : draftOk === false ? '入力はこの画面に残っています（<strong>下書きも保存できませんでした。この画面を閉じると入力は失われます</strong>）。'
      : '入力はこの画面に残っています（閉じると入力は失われます）。';
  return `<div class="hire-save-fail" role="alert"><strong>登録できませんでした：${escapeHtml(saveFailText())}</strong>
    <p>${who}<strong>登録していません</strong>（取り消してあります）。③資格取得手続には進みません。①職員台帳の登録はそのままです。${draftText}</p>
    <p><strong>再試行：</strong>時間をおく、ほかのタブやウィンドウで開いているこのツールを閉じるなどしてから、下の「${escapeHtml(retryLabel)}」を押してください。登録されるのは1回分だけです。何度やっても失敗する場合は、この画面を閉じずにシステムの担当に相談してください（②の入力・下書きはJSONバックアップには入りません）。</p>
    <button type="button" class="btn-primary" id="hire-retry">${escapeHtml(retryLabel)}</button></div>`;
}
/** 閉じる前の確認（入力に戻る／下書き保存して閉じる／破棄して閉じる） */
function showCloseGuard({ save, discard, what }) {
  const body = document.getElementById('modal-body');
  let box = document.getElementById('close-guard');
  if (!box) { box = document.createElement('div'); box.id = 'close-guard'; box.className = 'close-guard'; box.setAttribute('role', 'alertdialog'); body.prepend(box); }
  box.innerHTML = `<strong>入力した内容があります。閉じる前に選んでください。</strong>
    <p>${escapeHtml(what || '入力した内容')}は、下書きとしてこの端末に残せます。次に開いたとき（画面を読み込み直した後も）入力した所から続けられます。</p>
    <div class="row-actions"><button type="button" class="btn-primary" data-guard="back">入力に戻る</button>
      <button type="button" class="btn-secondary" data-guard="save">下書き保存して閉じる</button>
      <button type="button" class="btn-danger" data-guard="discard">破棄して閉じる</button></div>
    <div class="guard-msg" id="close-guard-msg"></div>`;
  document.getElementById('modal').scrollTop = 0;
  box.scrollIntoView({ block: 'nearest' });
  box.querySelector('[data-guard="back"]').focus();
  box.querySelector('[data-guard="back"]').onclick = () => box.remove();
  box.querySelector('[data-guard="save"]').onclick = () => {
    if (!save()) {
      document.getElementById('close-guard-msg').innerHTML = '<p class="error-text">下書きを保存できませんでした（ブラウザの保存容量の不足など）。入力はこの画面に残っています。閉じると入力は失われるので、「入力に戻る」で登録を済ませてください。なお、②の入力・下書きはJSONバックアップには入りません。</p>';
      return;
    }
    closeModal(true);
  };
  box.querySelector('[data-guard="discard"]').onclick = () => { if (discard() !== false) closeModal(true); };
}

/**
 * fields: [{ key, label, type, options:[[value,label]], required, hint, step, full }]
 * onSubmit(values) → 返り値が文字列ならエラー表示、false なら閉じない、それ以外は閉じる
 */
function openForm(title, fields, values, onSubmit, { wide, before = '', after = '', submitLabel = '保存する', altSubmitLabel = '' } = {}) {
  const fieldHtml = (f) => {
    const v = values[f.key] == null ? '' : values[f.key];
    const id = `f-${f.key}`;
    const req = f.required ? ' required' : '';
    const badge = f.badge ? ` <span class="auto-badge" id="badge-${f.key}"></span>` : '';
    const hint = f.hint || f.dynHint ? `<small id="hint-${f.key}">${escapeHtml(f.hint || '')}</small>` : '';
    const reqMark = f.required ? ' <span class="req">必須</span>' : '';
    let control;
    if (f.type === 'select') {
      control = `<select id="${id}"${req}>${f.options.map(([ov, ol]) =>
        `<option value="${escapeHtml(ov)}"${String(ov) === String(v) ? ' selected' : ''}>${escapeHtml(ol)}</option>`).join('')}</select>`;
    } else if (f.type === 'textarea') {
      control = `<textarea id="${id}" rows="${f.rows || 3}">${escapeHtml(v)}</textarea>`;
    } else if (f.type === 'checkbox') {
      return `<label class="checkbox-label${f.full ? ' full' : ''}" id="wrap-${f.key}"><input type="checkbox" id="${id}"${v ? ' checked' : ''}> ${escapeHtml(f.label)}</label>`;
    } else if (f.type === 'combo') {
      // 検索しながら選ぶ入力欄（値は hidden に入れる）
      const cur = f.items.find((it) => String(it.value) === String(v));
      return `<div class="combo-field${f.full ? ' full' : ''}" id="wrap-${f.key}"><span class="combo-label">${escapeHtml(f.label)}${reqMark}${badge}</span>
        <div class="combo"><input type="text" id="${id}-q" autocomplete="off" spellcheck="false" placeholder="${escapeHtml(f.placeholder || '')}" value="${escapeHtml(cur ? cur.label : '')}">
        <input type="hidden" id="${id}" value="${escapeHtml(cur ? cur.value : '')}"><ul class="combo-list" id="${id}-list" hidden></ul></div>${hint}</div>`;
    } else {
      control = `<input type="${f.type || 'text'}" id="${id}" value="${escapeHtml(v)}"${f.step ? ` step="${f.step}"` : ''}${f.placeholder ? ` placeholder="${escapeHtml(f.placeholder)}"` : ''}${f.list ? ` list="dl-${f.key}" autocomplete="off"` : ''}${req}>${f.list ? `<datalist id="dl-${f.key}">${f.list.map((x) => `<option value="${escapeHtml(x)}">`).join('')}</datalist>` : ''}`;
    }
    return `<label class="${f.full ? 'full' : ''}" id="wrap-${f.key}"><span class="lbl">${escapeHtml(f.label)}${reqMark}${badge}</span>${control}${hint}</label>`;
  };
  let inputs;
  if (fields.some((f) => f.type === 'heading' && f.section)) {
    // 見出しごとの区切り（section: 'fixed'＝常に表示、'open'/'closed'＝折りたたみ）
    const groups = [];
    for (const f of fields) {
      if (f.type === 'heading') groups.push({ h: f, items: [] });
      else if (groups.length) groups[groups.length - 1].items.push(f);
      else groups.push({ h: null, items: [f] });
    }
    inputs = groups.map(({ h, items }) => {
      const body = `<div class="form-sec-body">${items.map(fieldHtml).join('')}</div>`;
      if (!h) return `<div class="form-sec full">${body}</div>`;
      const sid = h.id || '';
      if (h.section === 'open' || h.section === 'closed') {
        return `<details class="form-sec form-sec-fold full" id="sec-${sid}"${h.section === 'open' ? ' open' : ''}><summary><span class="sec-title">${escapeHtml(h.label)}</span><span class="sec-sum" id="sum-${sid}"></span></summary>${h.note ? `<p class="hint">${escapeHtml(h.note)}</p>` : ''}${body}</details>`;
      }
      return `<div class="form-sec full" id="sec-${sid}"><h4 class="form-heading">${escapeHtml(h.label)}<span class="sec-sum" id="sum-${sid}"></span></h4>${body}</div>`;
    }).join('');
  } else {
    inputs = fields.map((f) => (f.type === 'heading' ? `<h4 class="form-heading">${escapeHtml(f.label)}</h4>` : fieldHtml(f))).join('');
  }
  openModal(title, `${before}<form id="modal-form" class="grid-form" onsubmit="return false">${inputs}</form>${after}
    <div id="modal-errors"></div>
    <div class="row-actions end modal-actions"><small class="muted kbd-hint">Ctrl＋Enterで${escapeHtml(submitLabel)}</small><button type="button" class="btn-secondary" id="modal-cancel">キャンセル</button>
    ${altSubmitLabel ? `<button type="button" class="btn-secondary" id="modal-submit-alt">${escapeHtml(altSubmitLabel)}</button>` : ''}
    <button type="button" class="btn-primary" id="modal-submit">${escapeHtml(submitLabel)}</button></div>`, { wide });
  fields.filter((f) => f.type === 'combo').forEach((f) => bindCombo(f));
  const collect = () => {
    const out = {};
    for (const f of fields) {
      if (f.type === 'heading') continue;
      const el = document.getElementById(`f-${f.key}`);
      if (f.type === 'checkbox') out[f.key] = el.checked;
      else if (f.type === 'number') out[f.key] = el.value === '' ? '' : Number(el.value);
      else out[f.key] = el.value.trim();
    }
    return out;
  };
  const submit = (alt) => {
    const vals = collect();
    const missing = fields.filter((f) => f.required && (vals[f.key] === '' || vals[f.key] == null));
    if (missing.length) {
      document.getElementById('modal-errors').innerHTML = `<p class="error-text">${missing.map((f) => escapeHtml(f.label)).join('、')}を入力してください。</p>`;
      // 入力漏れの欄が折りたたみの中にあれば開いて、その欄へ移る
      const el = document.getElementById(`f-${missing[0].key}-q`) || document.getElementById(`f-${missing[0].key}`);
      const sec = el && el.closest('details');
      if (sec) sec.open = true;
      if (el) el.focus();
      return;
    }
    saveBlocked = false;
    const res = onSubmit(vals, { alt });
    if (typeof res === 'string') {
      const box = document.getElementById('modal-errors');
      box.innerHTML = res;
      box.querySelector('[role="alert"]')?.scrollIntoView({block: 'center'});
    }
    else if (saveBlocked) { const box = document.getElementById('modal-errors'); if (box) box.innerHTML = `<p class="error-text">${escapeHtml(STALE_MSG)}</p>`; } // 入力を残す
    else if (res !== false) closeModal();
  };
  document.getElementById('modal-cancel').onclick = closeModal;
  document.getElementById('modal-submit').onclick = () => submit(false);
  if (altSubmitLabel) document.getElementById('modal-submit-alt').onclick = () => submit(true);
  document.getElementById('modal-form').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); submit(false); }
  });
  return { collect, submit };
}
const { searchKey } = C;
// 職員番号は文字列のまま表示。応募者は台帳との紐付けがある場合だけ番号を出す。
function staffNumberCell(id, applicant) {
  const st = id && staffById(id);
  const number = st?.number ?? '';
  const who = applicant || st || {};
  const key = [number, who.name, who.kana].map(searchKey).join(' ');
  return `<td data-person="${escapeHtml(key)}">${escapeHtml(number) || '—'}</td>`;
}
// 入力中は行の表示だけを変え、チェックや得点の編集状態、集計対象は変えない。
function filterStaffRows(tab, reset = false) {
  const input = document.getElementById(tab + '-search');
  const key = searchKey(input.value);
  const result = input.closest('.person-search').querySelector('[role="status"]');
  if (!key && !reset) { result.textContent = ''; return; }
  const panel = input.closest('.tab-panel');
  let count = 0;
  for (const td of panel.querySelectorAll('td[data-person]')) {
    const match = !key || td.dataset.person.includes(key);
    td.closest('tr').hidden = !match;
    if (match && !td.closest('.ye-notice[hidden]')) count++;
  }
  result.textContent = key ? (count ? `該当 ${count}件` : '該当する職員はいません。') : '';
}
/**
 * 検索して選ぶ入力欄。f.items: [{ value, label, sub, search }]
 * ↑↓で移動、Enterで決定、Escで閉じる。選ぶと hidden の値を変えて change を発生させる。
 */
function bindCombo(f) {
  const q = document.getElementById(`f-${f.key}-q`);
  const hid = document.getElementById(`f-${f.key}`);
  const list = document.getElementById(`f-${f.key}-list`);
  let shown = [];
  let idx = -1;
  const pick = (it) => {
    q.value = it ? it.label : '';
    const changed = hid.value !== String(it ? it.value : '');
    hid.value = it ? it.value : '';
    list.hidden = true;
    q.classList.toggle('combo-unset', !it);
    if (changed) hid.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const render = () => {
    const key = searchKey(q.value);
    const items = f.items.map((it) => {
      const k = it.search || searchKey(`${it.label} ${it.sub || ''}`);
      const pos = key ? k.indexOf(key) : 0;
      return { it, pos };
    }).filter((x) => x.pos >= 0).sort((a, b) => (a.pos === 0 ? 0 : 1) - (b.pos === 0 ? 0 : 1));
    shown = items.slice(0, 40).map((x) => x.it);
    idx = shown.length ? 0 : -1;
    list.innerHTML = shown.length
      ? shown.map((it, i) => `<li data-i="${i}" class="${i === idx ? 'active' : ''}"><span>${escapeHtml(it.label)}</span>${it.sub ? `<small>${escapeHtml(it.sub)}</small>` : ''}</li>`).join('')
        + (items.length > shown.length ? `<li class="combo-more">ほか${items.length - shown.length}件（続けて入力すると絞り込めます）</li>` : '')
      : `<li class="combo-empty">「${escapeHtml(q.value)}」に当てはまる${escapeHtml(f.emptyLabel || '候補')}がありません。${f.emptyAction ? `<button type="button" class="btn-small" id="f-${f.key}-empty">${escapeHtml(f.emptyAction)}</button>` : ''}</li>`;
    list.hidden = false;
    const btn = document.getElementById(`f-${f.key}-empty`);
    if (btn) btn.onmousedown = (e) => { e.preventDefault(); f.onEmpty(q.value); };
  };
  const move = (d) => {
    if (!shown.length) return;
    idx = (idx + d + shown.length) % shown.length;
    list.querySelectorAll('li[data-i]').forEach((li) => li.classList.toggle('active', Number(li.dataset.i) === idx));
    const act = list.querySelector('li.active');
    if (act) act.scrollIntoView({ block: 'nearest' });
  };
  q.addEventListener('focus', () => { if (hid.value) q.select(); render(); });
  q.addEventListener('input', render);
  q.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (list.hidden) render(); else move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); if (!list.hidden && idx >= 0) pick(shown[idx]); }
    else if (e.key === 'Escape') { if (!list.hidden) { e.stopPropagation(); list.hidden = true; } }
  });
  list.addEventListener('mousedown', (e) => {
    const li = e.target.closest('li[data-i]');
    if (!li) return;
    e.preventDefault();
    pick(shown[Number(li.dataset.i)]);
  });
  q.addEventListener('blur', () => {
    list.hidden = true;
    // 選ばずに離れたら、元の選択に戻す（文字を消した場合は未選択）
    const cur = f.items.find((it) => String(it.value) === hid.value);
    if (!q.value.trim()) pick(null);
    else q.value = cur ? cur.label : '';
  });
  f.setValue = (v) => pick(f.items.find((it) => String(it.value) === String(v)) || null);
}

/* ------------------------------------------------------------
 * タブ・年度
 * ------------------------------------------------------------ */
function initTabs() {
  const buttons = document.querySelectorAll('.tab-btn');
  const activate = (tab) => {
    if (tab === 'exam' && !examTabShown()) tab = 'home';
    buttons.forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `panel-${tab}`));
    // 任用一覧と職員台帳は、やり残しが多い日も検索欄から使える配置にする。
    const banner = document.getElementById('todo-banner');
    const toolbar = ['appoint', 'staff'].includes(tab) && document.querySelector('#panel-' + tab + ' .card-header-row');
    if (toolbar) toolbar.after(banner);
    else document.querySelector('main').prepend(banner);
    saveUi({ tab });
    // 素早い保存の後で古くなっているタブは、開いたときに描き直す
    refreshHeaderIfStale();
    refreshStaleTab(tab);
  };
  buttons.forEach((b) => b.addEventListener('click', () => activate(b.dataset.tab)));
  // 起動時は常に任用一覧を開く
  activate('appoint');
  window.activateTab = activate;
}
function initFiscalYearPicker() {
  const sel = document.getElementById('global-fy');
  const nowFy = C.fiscalYearOf(todayISO());
  const years = new Set([nowFy - 2, nowFy - 1, nowFy, nowFy + 1]);
  DATA.appointments.forEach((a) => a.start && years.add(C.fiscalYearOf(a.start)));
  const sorted = [...years].sort((a, b) => b - a);
  const prev = sel.value || loadUi().fy || nowFy;
  sel.innerHTML = sorted.map((y) => `<option value="${y}">${C.fyLabel(y)}（${y}）</option>`).join('');
  sel.value = sorted.includes(Number(prev)) ? String(prev) : String(nowFy);
  renderFyChips();
}
/** 年度の切替（年度ごとの任用人数つき） */
function renderFyChips() {
  const sel = document.getElementById('global-fy');
  const years = [...sel.options].map((o) => Number(o.value)).sort((a, b) => a - b);
  const cur = Number(sel.value);
  const nowFy = C.fiscalYearOf(todayISO());
  const chips = years.map((y) => {
    const n = C.fiscalYearSummary(DATA, y).staff;
    return `<button class="fy-chip${y === cur ? ' active' : ''}" data-fy="${y}">${C.toWarekiShort(C.fiscalYearStart(y)).replace(/\.4\.1$/, '')}年度${y === nowFy ? '<small>今年度</small>' : ''}<span class="fy-count">${n}人</span></button>`;
  }).join('');
  const box = document.getElementById('fy-chips');
  box.innerHTML = `<button class="fy-nav" data-step="-1" aria-label="前の年度">◀</button>${chips}<button class="fy-nav" data-step="1" aria-label="次の年度">▶</button>`;
  const go = (y) => {
    if (!years.includes(y)) {
      sel.insertAdjacentHTML('beforeend', `<option value="${y}">${C.fyLabel(y)}（${y}）</option>`);
    }
    sel.value = String(y);
    sel.dispatchEvent(new Event('change'));
  };
  box.querySelectorAll('[data-fy]').forEach((b) => (b.onclick = () => go(Number(b.dataset.fy))));
  box.querySelectorAll('[data-step]').forEach((b) => (b.onclick = () => go(cur + Number(b.dataset.step))));
}

/* ------------------------------------------------------------
 * ホーム
 * ------------------------------------------------------------ */
/** 申送事項（総務課職員係）の年間スケジュール。month は該当月（1〜12） */
const YEARLY_SCHEDULE = [
  { month: 4, text: '退職者の社会保険等の喪失手続き（共済組合・厚生年金・雇用保険・総合事務組合）／新規採用者の資格取得手続き（共済短期・厚生年金・雇用保険）' },
  { month: 6, text: '雇用保険料・労働保険料の申告・支払（電子申請）' },
  { month: 7, text: '被保険者報酬月額算定基礎届・賞与支払届の提出' },
  { month: 9, text: '算定基礎届に基づく標準報酬月額の変更（人事システムの保険情報へ反映）' },
  { month: 10, text: '雇用保険から退職手当制度への切替（4/1採用のフルタイム1年目：必要日数以上の月が引き続いて6月を超えた日）' },
  { month: 11, text: '任用希望調査（各課の新規需要の把握）／公募職種及び勤務条件の決定' },
  { month: 12, text: '求人申込書等の提出依頼・公募関係書類作成' },
  { month: 1, text: '再度の任用に関する通知（人事評価の結果・本人の希望による）／募集期間・公募（HP・区長文書・ハローワーク）' },
  { month: 2, text: '選考（書類審査・面接）、合否結果通知、採用手続書類の提出依頼' },
  { month: 3, text: '給料（報酬）額決定、翌年度の任用に関する通知（任用一覧の作成）、各課の任用起案の合議' },
];
/** 今後の手続き（切替時期・保育士確認） */
function upcomingProcedures(t, days) {
  const out = [];
  const limit = C.addDaysISO(t, days);
  for (const a of DATA.appointments) {
    if (a.status === 'canceled' || !a.start || a.end < t) continue;
    const name = staffName(a.staffId);
    const sw = C.fullTimeSwitchDates(DATA, a, DATA.settings);
    if (sw) {
      if (sw.taishu > t && sw.taishu <= limit && sw.taishu <= a.end) out.push({ date: sw.taishu, name, staffId: a.staffId, what: `雇用保険→退職手当の切替（必要日数以上の月が6月超）。${C.toWarekiShort(C.switchNoticeFrom(sw.taishu))}から手続き`, basis: '総合事務組合 退職手当支給条例第2条' });
      if (sw.kyosai > t && sw.kyosai <= limit && sw.kyosai <= C.addDaysISO(a.end, 1)) out.push({ date: sw.kyosai, name, staffId: a.staffId, what: `共済組合（短期）→共済組合への切替（必要日数以上の月が12月超）。${C.toWarekiShort(C.switchNoticeFrom(sw.kyosai))}から手続き`, basis: '【国】地方公務員等共済組合法' });
    }
    if (/保育士/.test(a.title || '') && String(a.hoikushiCheck || '') !== '済') out.push({ date: a.start, name, staffId: a.staffId, what: '保育士特定登録取消者管理システムの確認が未済', basis: '任用一覧の確認項目' });
  }
  for (const s of hiresWithoutAppointment()) {
    if (s.hireDate < C.addDaysISO(t, -days) || s.hireDate > limit) continue;
    out.push({ date: s.hireDate, name: s.name, staffId: s.id, what: `任用が未登録（名簿の採用日。${s.rosterDept || ''} ${s.rosterTitle || ''}）`, basis: '職員名簿の取込' });
  }
  for (const fy of Object.keys(DATA.yearEnd || {})) {
    for (const n of C.yearEndView(DATA, Number(fy), t, DATA.settings)) {
      const s = n.next;
      if (!s || !s.date || s.date > limit || s.date < C.addDaysISO(t, -days)) continue;
      out.push({ date: s.date, name: '', staffId: '', what: `年度替わり事務「${n.title}」：${s.label}（${C.fyLabel(Number(fy))}任用）${s.date < t ? '【遅れ】' : ''}`, basis: n.source });
    }
  }
  return out.sort((x, y) => x.date.localeCompare(y.date));
}
/* ------------------------------------------------------------
 * ホーム：業務の入口（新規採用・任用の変更・退職・年度更新・人事評価・名簿の取込）と次の作業（実際の未処理の数）
 * ------------------------------------------------------------ */
function homeAction(act) {
  const tab = (t) => window.activateTab(t);
  const scrollTo = (id) => { tab('home'); setTimeout(() => { const e = document.getElementById(id); if (e) (e.closest('.card') || e).scrollIntoView({ behavior: 'smooth', block: 'start' }); }); };
  // 件数から入るときは、前に入れた職員の検索を消して対象者を全員出す（行の表示を戻すだけ。描き直しはしない）
  const clearSearch = (t) => {
    const input = document.getElementById(`${t}-search`);
    if (!input || !input.value) return;
    input.value = '';
    // 年目・任用意向／任用一覧は描き直しで絞り込む。ほかは行の表示だけ戻す（開くときに描き直すタブはそのとき戻る）
    if (t !== 'intent' && t !== 'appoint' && !staleTabs.has(t)) filterStaffRows(t, true);
  };
  // 絞り込みを変えたら、開くときに描き直さないタブだけ描き直す（同じ画面を2回描かない）
  const openWith = (t, render) => { const stale = staleTabs.has(t); tab(t); if (!stale) render(); };
  switch (act) {
    case 'newhire': return startNewHire();
    case 'manual': return startNewHireManual();
    case 'restore': return document.getElementById('restore-file').click();
    case 'resume': return showPending();
    case 'shutoku': clearSearch('home'); return scrollTo('home-shutoku');
    case 'procs': clearSearch('home'); return scrollTo('home-procedures');
    case 'appoint': tab('appoint'); document.getElementById('appoint-search').focus(); return undefined;
    case 'issues': {
      const box = document.getElementById('appoint-issue-only');
      const status = document.getElementById('appoint-status-filter');
      const type = document.getElementById('appoint-kubun-filter');
      const changed = !box.checked || !!document.getElementById('appoint-search').value || status.value || type.value;
      status.value = '';
      type.value = '';
      clearSearch('appoint');
      box.checked = true;
      if (changed) openWith('appoint', renderAppointments); else tab('appoint');
      return undefined;
    }
    case 'retire': return openRetirePicker();
    case 'roster-missing': return openRosterMissing();
    case 'retire-procs': {
      // ホームの件数と同じ対象を年度横断で開く。
      clearSearch('retire');
      const sel = document.getElementById('retire-filter');
      sel.value = 'home-procs';
      openWith('retire', renderRetire);
      document.getElementById('retire-search').focus();
      return undefined;
    }
    case 'retire-tab': {
      clearSearch('retire');
      const sel = document.getElementById('retire-filter');
      if (sel.value) { sel.value = ''; openWith('retire', renderRetire); } else tab('retire');
      return undefined;
    }
    case 'yearly': return tab('intent');
    case 'wish': {
      const sel = document.getElementById('intent-filter');
      clearSearch('intent');
      sel.value = 'missing';
      openWith('intent', renderIntent);
      return undefined;
    }
    case 'eval':
    case 'eval-missing': {
      clearSearch('eval');
      document.getElementById('eval-missing-only').checked = act === 'eval-missing';
      return openWith('eval', renderEvaluations);
    }
    case 'roster': return openInlineImport('roster');
    case 'yearend': return tab('yearend');
    case 'switch': window.scrollTo({ top: 0, behavior: 'smooth' }); return undefined;
    default: return undefined;
  }
}
function renderHomeEntry(procsCount) {
  const box = document.getElementById('home-entry');
  const nextBox = document.getElementById('home-next');
  if (!box || !nextBox) return;
  const fy = currentFy();
  const t = todayISO();
  const tile = (act, title, desc, chips = '', primary = false) => `<div class="entry-tile${primary ? ' primary' : ''}">
      <button type="button" class="entry-main" data-entry="${act}"><span class="entry-title">${title}</span><span class="entry-desc">${desc}</span></button>
      ${chips ? `<div class="entry-chips">${chips}</div>` : ''}</div>`;
  if (!DATA.staff.length) {
    box.innerHTML = [
      tile('roster', '職員名簿をまとめて取り込む', '人事システムの職員名簿を貼り付け・Excel → 職員台帳 → 任用', '', true),
      tile('manual', '新しい職員を1人登録する', '① 職員台帳 → ② 任用 → ③ 資格取得手続き'),
      tile('restore', 'バックアップから引き継ぐ', '前の担当者が保存したJSONを選ぶ'),
    ].join('');
    nextBox.innerHTML = '<p class="hint">まだ職員が登録されていません。上の3つのどれかから始めてください。</p>';
  } else {
    const c = C.homeWorkCounts(DATA, fy, t, DATA.settings, resumeTargets().length);
    const procs = procsCount != null ? procsCount : upcomingProcedures(t, 90).length;
    const chip = (n, label, act, tone = 'warn', unit = '人') => (n ? `<button type="button" class="entry-chip ${tone}" data-entry="${act}">${label} <strong>${n}${unit}</strong></button>` : '');
    const fyl = C.fyLabel(fy);
    box.innerHTML = [
      tile('newhire', '新規採用', '① 職員台帳 → ② 任用 → ③ 資格取得手続き', chip(c.resume, '任用の登録が済んでいない', 'resume', 'err') + chip(c.shutokuLeft, '資格取得の手続き残り', 'shutoku'), true),
      tile('appoint', '任用の変更', '職員番号・氏名で探して 編集・任期更新・明示書', chip(c.issues, `${fyl} 要確認の任用`, 'issues', 'warn', '件')),
      tile('retire', '退職', '退職日・退職事由の登録と退職手続き', chip(c.retireLeft, '退職手続きが残っている', 'retire-procs') + chip(c.rosterMissing, '名簿にいない在職中の職員', 'roster-missing', 'err') + chip(c.expiring, `${c.expiryDays}日以内に任期満了（翌年度未登録）`, 'retire-tab')),
      tile('yearly', '年度更新', '年目・任用意向 → 公募職種 → 再度の任用 → 年度替わり事務', chip(c.wishMissing, `${fyl} 本人の希望 未回答`, 'wish')),
      tile('eval', '人事評価', '評語の入力・人事評価の一覧の取込', chip(c.evalMissing, `${fyl} 評価未入力`, 'eval-missing')),
      tile('roster', '職員名簿の取込', '人事システムの職員名簿で台帳を最新に（名簿にいない人は退職の確認へ）'),
    ].join('');
    const month = Number(t.slice(5, 7));
    const items = [
      [c.switches, '社会保険・雇用保険の切替手続き（画面上部のお知らせ）', '件', 'switch', 'err'],
      [c.resume, '職員台帳に登録済みで任用の登録が済んでいない職員', '人', 'resume', 'err'],
      [c.rosterMissing, '職員名簿にいない在職中の職員（退職の確認）', '人', 'roster-missing', 'err'],
      [c.shutokuLeft, '新規採用者の資格取得手続きが残っている', '人', 'shutoku', 'warn'],
      [c.retireLeft, '退職者の退職手続きが残っている', '人', 'retire-procs', 'warn'],
      [c.issues, `${fyl}の任用で要確認のもの`, '件', 'issues', 'warn'],
      [procs, '90日以内の手続き・確認', '件', 'procs', 'warn'],
      [c.expiring, `${c.expiryDays}日以内に任期満了で、翌年度の任用が未登録`, '人', 'retire-tab', 'warn'],
      [c.wishMissing, `${fyl}の本人の希望（再度の任用）が未回答`, '人', 'wish', ''],
      [c.evalMissing, `${fyl}の人事評価が未入力`, '人', 'eval-missing', ''],
    ].filter(([n]) => n > 0);
    const sched = YEARLY_SCHEDULE.filter((x) => x.month === month);
    nextBox.innerHTML = items.length || sched.length ? `<ol class="home-next">${items.map(([n, label, unit, act, tone]) => `<li><button type="button" class="next-item ${tone}" data-entry="${act}"><span>${escapeHtml(label)}</span><strong>${n}${unit}</strong><span class="next-go">開く →</span></button></li>`).join('')}
      ${sched.map((x) => `<li><button type="button" class="next-item info" data-entry="yearend"><span>今月（${month}月）の年間事務：${escapeHtml(x.text)}</span><span class="next-go">開く →</span></button></li>`).join('')}</ol>`
      : '<p class="success-text">未処理の作業はありません。</p>';
  }
  document.querySelectorAll('#home-entry [data-entry], #home-next [data-entry]').forEach((b) => (b.onclick = () => homeAction(b.dataset.entry)));
}
function renderHome() { C.withStaffIndex(DATA, renderHomeBody); filterStaffRows('home'); }
function renderHomeBody() {
  const t = todayISO();
  const procs = upcomingProcedures(t, 90); // 次の作業と一覧で同じものを使う（2回数えない）
  renderHomeEntry(procs.length);
  const fy = currentFy();
  const statuses = DATA.appointments.map((a) => C.appointmentStatus(a, t));
  const active = statuses.filter((s) => s === 'active').length;
  const planned = statuses.filter((s) => s === 'planned').length;
  const issueCount = DATA.appointments.filter((a) => a.status !== 'canceled' && a.start && C.fiscalYearOf(a.start) === fy && C.validateAppointment(a, DATA, DATA.settings).length).length;
  const missing = C.missingEvaluations(DATA, fy);
  const openExams = DATA.exams.filter((e) => e.status !== 'closed');
  const stat = (label, value, tab, tone) =>
    `<button class="stat ${tone || ''}" data-goto="${tab}"><span class="stat-value">${value}</span><span class="stat-label">${label}</span></button>`;
  document.getElementById('home-stats').innerHTML = [
    stat('本日在職中', `${active}人`, 'appoint'),
    stat('任用予定', `${planned}件`, 'appoint'),
    stat(`${C.fyLabel(fy)} 要確認の任用`, `${issueCount}件`, 'appoint', issueCount ? 'warn' : ''),
    stat(`${C.fyLabel(fy)} 評価未入力`, `${missing.length}人`, 'eval', missing.length ? 'warn' : ''),
    stat('90日以内の手続き', `${procs.length}件`, 'home', procs.length ? 'warn' : ''),
    examTabShown() ? stat('実施中の試験', `${openExams.length}件`, 'exam') : '',
  ].join('');
  document.querySelectorAll('#home-stats [data-goto]').forEach((b) => (b.onclick = () => window.activateTab(b.dataset.goto)));

  const nextFy = C.fiscalYearOf(t) + 1;
  const needPublic = DATA.appointments.filter((a) => a.status !== 'canceled' && a.start && C.fiscalYearOf(a.start) === nextFy - 1
    && C.publicRecruitFy(DATA, a, DATA.settings) === nextFy);
  document.getElementById('home-public').innerHTML = `<p class="hint">${C.fyLabel(nextFy - 1)}が${Number(DATA.settings.reappointLimit) + 1}年目の職員です。採用月にかかわらず採用した年度を1年目と数え、毎年4月の再度の任用（更新）は連続${DATA.settings.reappointLimit}回までのため、${C.toWarekiShort(C.fiscalYearStart(nextFy))}の任用は公募となります（市マニュアル第Ⅷ章2）。11月の公募職種の決定に使ってください。</p>`
    + tableHtml(['職員番号', '氏名', '所属', '業務内容', '区分', '採用年度からの年目'], needPublic.map((a) =>
      `<tr>${staffNumberCell(a.staffId)}<td>${nameLink(a.staffId)}</td><td>${escapeHtml(a.dept)}</td><td>${escapeHtml(a.title)}</td><td>${C.KUBUN_LABEL[C.kubunOf(a)]}</td><td>${C.yearInServiceOf(DATA, a)}年目</td></tr>`),
    `${C.toWarekiShort(C.fiscalYearStart(nextFy))}に公募が必要な職員はいません。`);
  const fyList = C.fiscalYearsInData(DATA);
  document.getElementById('home-years').innerHTML = tableHtml(
    ['年度', '任用人数', 'フル', 'パート(月額)', 'パート(日額)', 'パート(時間額)', '公募', '再度の任用', '翌年度も任用', '評価入力', ''],
    fyList.slice().reverse().map((y) => {
      const sm = C.fiscalYearSummary(DATA, y);
      const k = (key) => sm.byKubun[key] || 0;
      return `<tr class="${y === fy ? 'row-selected' : ''}"><td><strong>${C.fyLabel(y)}</strong></td><td>${sm.staff}人</td><td>${k('full')}</td><td>${k('part_monthly')}</td><td>${k('part_daily')}</td><td>${k('part_hourly')}</td>
        <td>${sm.publicCount}</td><td>${sm.reappointCount}</td><td>${sm.continuing}人</td><td>${sm.evaluated}/${sm.staff}</td>
        <td><button class="btn-small" data-open-fy="${y}">この年度を開く</button></td></tr>`;
    }),
    '任用が登録されていません。「Excel取込」から過去の任用一覧を取り込んでください。',
  );
  document.querySelectorAll('[data-open-fy]').forEach((b) => (b.onclick = () => {
    const sel = document.getElementById('global-fy');
    sel.value = b.dataset.openFy;
    sel.dispatchEvent(new Event('change'));
    window.activateTab('appoint');
  }));
  renderShutokuList();
  document.getElementById('home-procedures').innerHTML = tableHtml(
    ['期日', '職員番号', '氏名', '手続き・確認', '根拠'],
    procs.map((p) => `<tr><td>${C.formatDateJa(p.date)}</td>${staffNumberCell(p.staffId)}<td>${p.staffId ? nameLink(p.staffId) : '—'}</td><td>${escapeHtml(p.what)}</td><td><small class="muted">${escapeHtml(p.basis)}</small></td></tr>`),
    '90日以内に予定されている手続きはありません。',
  );
  const month = Number(t.slice(5, 7));
  const order = [...YEARLY_SCHEDULE].sort((a, b) => ((a.month - month + 12) % 12) - ((b.month - month + 12) % 12));
  document.getElementById('home-schedule').innerHTML = `<ul class="schedule">${order.map((s) =>
    `<li class="${s.month === month ? 'now' : ''}"><span class="month">${s.month}月</span>${escapeHtml(s.text)}</li>`).join('')}</ul>`;

  const exp = C.expiringAppointments(DATA, t, Number(DATA.settings.expiryAlertDays) || 60);
  document.getElementById('home-expiring').innerHTML = tableHtml(
    ['職員番号', '氏名', '所属', '業務内容', '任期', '残り日数', '次年度'],
    exp.map(({ appt, daysLeft }) => {
      const nextFy = C.fiscalYearOf(appt.start) + 1;
      const hasNext = DATA.appointments.some((a) => a.staffId === appt.staffId && a.status !== 'canceled' && C.fiscalYearOf(a.start) === nextFy);
      return `<tr>${staffNumberCell(appt.staffId)}<td>${nameLink(appt.staffId)}</td><td>${escapeHtml(appt.dept)}</td><td>${escapeHtml(appt.title)}</td>
        <td>${appt.start}〜${appt.end}</td><td>${daysLeft}日</td><td>${hasNext ? '登録済み' : '<span class="badge warn">未登録（任期満了退職の確認）</span>'}</td></tr>`;
    }),
    '任期満了が近い職員はいません。',
  );
  document.getElementById('home-missing-eval').innerHTML = tableHtml(
    ['職員番号', '氏名', '所属', '業務内容', '任期'],
    missing.map((a) => `<tr>${staffNumberCell(a.staffId)}<td>${nameLink(a.staffId)}</td><td>${escapeHtml(a.dept)}</td><td>${escapeHtml(a.title)}</td><td>${a.start}〜${a.end}</td></tr>`),
    '未入力の職員はいません。',
  );
  document.getElementById('home-exams').innerHTML = tableHtml(
    ['試験名', '方法', '職', '試験日', '応募者', '合格'],
    openExams.map((e) => {
      const apps = DATA.applicants.filter((a) => a.examId === e.id);
      return `<tr><td>${escapeHtml(e.name)}</td><td>${C.EXAM_METHOD_LABEL[e.method] || ''}</td><td>${escapeHtml(e.dept)} ${escapeHtml(e.title)}</td>
        <td>${e.examDate || ''}</td><td>${apps.length}人</td><td>${apps.filter((a) => a.result === 'pass').length}人</td></tr>`;
    }),
    '実施中の試験はありません。',
  );
}
/* ------------------------------------------------------------
 * 切替の手続き（共済（短期）→共済、雇用保険→退手）の知らせ
 * 切替日の前月10日から、どのタブでも画面上部に目立つように出す。
 * ------------------------------------------------------------ */
function renderSwitchBanner() {
  const el = document.getElementById('switch-banner');
  const list = C.switchAlerts(DATA, todayISO(), DATA.settings);
  if (!list.length) { el.classList.add('hidden'); el.innerHTML = ''; return; }
  el.classList.remove('hidden');
  el.innerHTML = `<div class="switch-head">📢 社会保険・雇用保険の切替手続きを始めてください（${list.length}件）</div>
    <p class="switch-lead">切替日の<strong>前月10日</strong>から手続きを始めます（例：7/1から変更 → 6/10から手続き）。終わったら「手続き済み」を押してください。</p>
    <ul class="switch-list">${list.map((x) => `<li class="${x.overdue ? 'over' : ''}">
      <span class="switch-name">${escapeHtml(staffById(x.staffId)?.number)} ${nameLink(x.staffId)}<small>${escapeHtml(x.appt.dept)}</small></span>
      <span class="switch-what"><strong>${C.toWarekiShort(x.date)}から</strong> ${escapeHtml(x.before)} <span class="arrow">→</span> <strong>${escapeHtml(x.after)}</strong></span>
      <span class="switch-when">${x.overdue ? `<span class="badge st-err">切替日を過ぎています</span>` : `手続き ${C.toWarekiShort(x.from)}〜／<strong>切替まであと${x.daysLeft}日</strong>`}${x.estimated ? ' <small class="muted">（勤続開始日は推定）</small>' : ''}</span>
      <span class="switch-basis"><small class="muted">${escapeHtml(x.basis)}</small></span>
      <button class="btn-small" data-switch-done="${escapeHtml(x.key)}">手続き済み</button></li>`).join('')}</ul>`;
  el.querySelectorAll('[data-switch-done]').forEach((b) => (b.onclick = () => {
    const old = DATA.switchDone;
    DATA.switchDone = { ...(old || {}), [b.dataset.switchDone]: todayISO() };
    if (!saveDataQuick(() => { renderSwitchBanner(); refreshStaleTab(activeTab()); }, { quiet: true })) {
      DATA.switchDone = old;
      alert(`保存できませんでした。${saveFailText()}未処理のままです。`);
      return;
    }
    showToast('手続き済みにしました。');
  }));
}
/*
 * どの画面の表でも、所属の見出しを押すと所属CDの順に並べ替える（職員台帳・任用一覧・年目は全部の列が並べ替えられる）。
 * 表が画面に入ったら自動で付ける。入力欄の表（一括登録・募集職種一覧など）は並びに意味があるので付けない。
 */
function wireDeptSort(table) {
  if (!table || table.dataset.sortWired || !table.tHead || !table.tBodies[0]) return;
  const ths = [...table.tHead.querySelectorAll('th')];
  const col = ths.findIndex(isDeptHeader);
  if (col < 0) return;
  const first = table.tBodies[0].rows[0];
  if (!first || (first.cells[col] && first.cells[col].querySelector('input, select, textarea'))) return;
  const holder = table.closest('[id]');
  const key = `dept:${holder ? holder.id : ''}:${ths.map(sortLabel).join('|')}`;
  enableSort(table.closest('.table-wrap') || table.parentNode, key, { only: isDeptHeader });
}
function initDeptSort() {
  const scan = (root) => {
    if (root.tagName === 'TABLE') wireDeptSort(root);
    else root.querySelectorAll('table').forEach(wireDeptSort);
  };
  new MutationObserver((list) => {
    for (const m of list) {
      for (const n of m.addedNodes) {
        if (n.nodeType !== 1 || /^(TR|TD|TH|TBODY|THEAD|OPTION|SPAN|BUTTON|SMALL|STRONG|LABEL|INPUT|BR|A)$/.test(n.tagName)) continue;
        scan(n);
      }
    }
  }).observe(document.body, { childList: true, subtree: true });
  scan(document.body);
}
/* ------------------------------------------------------------
 * やり残しの知らせ（画面上部）：退職者の退職手続き・新規採用者の資格取得手続き
 * ------------------------------------------------------------ */
const TODO_LIMIT = 1;
const todoMore = { retire: false, hire: false };
function todoBannerLists() {
  const t = todayISO();
  const fy = C.fiscalYearOf(t);
  // 新規採用者は「ホーム・手続き」の一覧（採用日が90日前〜翌年度末）のうち、採用日が1か月以内に来る人・過ぎた人。先の人は件数だけ
  const all = C.newHireShutokuList(DATA, C.addDaysISO(t, -90), C.fiscalYearEnd(fy + 1), DATA.settings).filter((x) => !x.done);
  const soon = C.addDaysISO(t, 31);
  return { t, retire: C.retireTodoList(DATA, t), hire: all.filter((x) => x.appt.start <= soon), later: all.length - all.filter((x) => x.appt.start <= soon).length };
}
function renderTodoBanner() {
  const el = document.getElementById('todo-banner');
  if (!el) return;
  const { t, retire, hire, later } = C.withStaffIndex(DATA, todoBannerLists);
  if (!retire.length && !hire.length) { el.classList.add('hidden'); el.innerHTML = ''; return; }
  el.classList.remove('hidden');
  const folded = !!loadUi().todoFold;
  el.classList.toggle('todo-compact', !todoMore.retire && !todoMore.hire);
  const cut = (k, list) => (todoMore[k] ? list : list.slice(0, TODO_LIMIT));
  const more = (k, list) => (list.length > TODO_LIMIT
    ? `<button type="button" class="btn-small todo-more" data-todo-more="${k}">${todoMore[k] ? '先頭の1人だけ表示' : `全員を見る（ほか${list.length - TODO_LIMIT}人）`}</button>` : '');
  const who = (a) => `<span class="switch-name">${escapeHtml(staffById(a.staffId)?.number || '')} ${nameLink(a.staffId)}<small>${escapeHtml(a.dept || '')}${a.title ? `・${escapeHtml(a.title)}` : ''}</small></span>`;
  const when = (passed, days, passedText, leftText) => (passed ? `<span class="badge st-err">${passedText}</span>`
    : days != null ? `<small>${leftText}まであと<strong>${days}日</strong></small>` : '');
  const head = (icon, text, n) => `<div class="todo-head">${icon} ${text}<span class="todo-count">${n}人</span></div>`;
  const parts = [];
  if (retire.length) {
    parts.push(`<section class="todo-sec">${head('📋', '退職者の手続きが残っています', retire.length)}
      ${folded ? '' : `<p class="switch-lead">済んだ手続きにチェックを付けてください（その場で保存）。すべて済むとここから消えます。離職票は本人が希望した場合だけ送付します。</p>
      <ul class="switch-list todo-list">${cut('retire', retire).map((x) => `<li class="${x.passed ? 'over' : ''}">
        ${who(x.appt)}
        <span class="todo-when"><strong>${escapeHtml(C.RETIRE_LABEL[x.appt.retireType] || '')}</strong> ${x.date ? `${C.toWarekiShort(x.date)}退職` : '退職日 未入力'}<br>${when(x.passed, x.daysLeft, '退職日を過ぎています', '退職日')}</span>
        <span class="todo-checks">${x.items.map((it) => `<label class="todo-check${it.done ? ' done' : ''}"><input type="checkbox" data-todo-retire="${escapeHtml(x.appt.id)}" data-key="${it.key}"${it.done ? ' checked' : ''}> ${escapeHtml(it.label)}</label>`).join('')}
          ${x.wishPending ? `<button type="button" class="btn-small todo-wish" data-todo-retire-open="${escapeHtml(x.appt.id)}" data-focus="rishokuWish">離職票の希望を確認 →</button>` : ''}</span>
        <button type="button" class="btn-small" data-todo-retire-open="${escapeHtml(x.appt.id)}">退職の編集</button></li>`).join('')}</ul>${more('retire', retire)}`}</section>`);
  }
  if (hire.length) {
    parts.push(`<section class="todo-sec">${head('📋', '新規採用者の資格取得手続きが残っています', hire.length)}
      ${folded ? '' : `<p class="switch-lead">採用の日から加入する保険の手続きです。済んだものにチェックを付けてください（その場で保存）。「要確認」は条件を確かめてから（「説明・確認」で判定の理由を表示）。${later ? `採用日が1か月より先の${later}人は、その時期になるとここに出ます（「ホーム・手続き」の一覧には出ています）。` : ''}</p>
      <ul class="switch-list todo-list">${cut('hire', hire).map((x) => {
        const passed = x.appt.start <= t;
        const days = Math.round((C.parseISO(x.appt.start) - C.parseISO(t)) / 86400000);
        return `<li class="${passed ? 'over' : ''}">
        ${who(x.appt)}
        <span class="todo-when"><strong>採用</strong> ${C.toWarekiShort(x.appt.start)}<br>${when(passed, days, '採用日を過ぎています', '採用日')}</span>
        <span class="todo-checks">${x.items.filter((it) => !it.na).map((it) => `<label class="todo-check${it.doneAt ? ' done' : ''}"><input type="checkbox" data-todo-hire="${escapeHtml(x.appt.id)}" data-item="${escapeHtml(it.name)}"${it.doneAt ? ' checked' : ''}> ${escapeHtml(it.name === '共済(短期)' ? '共済組合（短期）' : it.name)}${it.need === 'check' ? ' <small class="todo-need">要確認</small>' : ''}</label>`).join('')}</span>
        <button type="button" class="btn-small" data-todo-hire-open="${escapeHtml(x.appt.id)}">説明・確認</button></li>`;
      }).join('')}</ul>${more('hire', hire)}`}</section>`);
  }
  el.innerHTML = `<button type="button" class="btn-small todo-fold" data-todo-fold>${folded ? '一覧を開く' : 'たたむ'}</button>${parts.join('')}`;
}
/** 知らせの中のチェック：その場で保存。保存できなければ元に戻して知らせる */
function todoCommit(undo, a, kind, allDone) {
  const ok = saveDataQuick(() => { renderTodoBanner(); refreshStaleTab(activeTab()); }, { quiet: true });
  if (!ok) {
    undo();
    renderTodoBanner();
    alert(`保存できませんでした：${saveFailText()}\n\nチェックは元に戻しました。原因を解消してから、もう一度チェックしてください。`);
    return;
  }
  if (allDone) showToast(`${staffName(a.staffId)}の${kind === 'retire' ? '退職手続き' : '資格取得手続き'}はすべて済みました（${kind === 'retire' ? '「退職・残留」' : '「ホーム・手続き」'}で確認・修正できます）。`);
}
// 資格取得のチェックは、旧記録の移行や年度替わりの進捗も一緒に戻せるようにする。
function saveShutokuCheck(a, item, checked, refresh, advance) {
  const previous = a.shutoku;
  const yearEnd = JSON.stringify(DATA.yearEnd || {});
  const wasSaved = dataSaved;
  C.setShutoku(DATA, a, item, checked, todayISO());
  if (advance) advance();
  if (saveDataQuick(refresh, { quiet: true })) return true;
  if (previous === undefined) delete a.shutoku;
  else a.shutoku = previous;
  DATA.yearEnd = JSON.parse(yearEnd);
  dataSaved = wasSaved;
  if (typeof refresh === 'function') refresh();
  else renderYearEnd();
  alert(`保存できませんでした。${saveFailText()}チェックは元に戻しました。`);
  return false;
}
function initTodoBanner() {
  const el = document.getElementById('todo-banner');
  el.addEventListener('change', (e) => {
    const c = e.target.closest('input[type="checkbox"]');
    if (!c) return;
    if (c.dataset.todoRetire) {
      const a = DATA.appointments.find((x) => x.id === c.dataset.todoRetire);
      if (!a) return;
      const had = Object.prototype.hasOwnProperty.call(a, 'retireProcs');
      const prev = a.retireProcs;
      a.retireProcs = { ...(prev || {}), [c.dataset.key]: c.checked };
      todoCommit(() => { if (had) a.retireProcs = prev; else delete a.retireProcs; }, a, 'retire', !C.retirementTodo(a));
    } else if (c.dataset.todoHire) {
      const a = DATA.appointments.find((x) => x.id === c.dataset.todoHire);
      if (!a) return;
      const ok = saveShutokuCheck(a, c.dataset.item, c.checked, () => {
        renderTodoBanner();
        refreshStaleTab(activeTab());
      });
      if (ok && C.shutokuStatus(DATA, a, DATA.settings).done) showToast(`${staffName(a.staffId)}の資格取得手続きはすべて済みました。`);
    }
  });
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.todoMore) { todoMore[b.dataset.todoMore] = !todoMore[b.dataset.todoMore]; renderTodoBanner(); return; }
    if (b.hasAttribute('data-todo-fold')) {
      todoMore.retire = todoMore.hire = false;
      saveUi({ todoFold: !loadUi().todoFold });
      renderTodoBanner();
      return;
    }
    if (b.dataset.todoRetireOpen) {
      const a = DATA.appointments.find((x) => x.id === b.dataset.todoRetireOpen);
      if (a) openRetireForm(a, { focus: b.dataset.focus || (C.retirementTodo(a) || {}).focus });
      return;
    }
    if (b.dataset.todoHireOpen) openShutokuCheck(b.dataset.todoHireOpen);
  });
}
/* ------------------------------------------------------------
 * バックアップ警告
 * ------------------------------------------------------------ */
function renderBackupBanner() {
  const el = document.getElementById('backup-banner');
  const status = document.getElementById('backup-status');
  const hasData = DATA.staff.length || DATA.appointments.length || DATA.exams.length;
  const last = DATA.lastBackupAt;
  const lastText = last ? new Date(last).toLocaleString('ja-JP') : 'まだ保存していません';
  status.textContent = `前回のバックアップ：${lastText}${last && DATA.lastBackupFile ? `（${DATA.lastBackupFile}）` : ''}`;
  const hb = document.getElementById('btn-header-backup');
  if (hb) hb.title = `バックアップを保存（Ctrl＋S）\n前回：${lastText}`;
  const days = last ? (Date.now() - new Date(last).getTime()) / 86400000 : Infinity;
  const limit = Number(DATA.settings.backupReminderDays) || 7;
  if (hasData && days > limit) {
    el.innerHTML = `⚠ ${last ? `前回のバックアップから${Math.floor(days)}日経過しています。` : 'まだバックアップを保存していません。'}データはこの端末のブラウザ内にしかありません。
      <button class="btn-small" id="banner-backup">今すぐバックアップ</button>`;
    el.classList.remove('hidden');
    document.getElementById('banner-backup').onclick = doBackup;
  } else {
    el.classList.add('hidden');
  }
}

/* ------------------------------------------------------------
 * 職員台帳
 * ------------------------------------------------------------ */
const GENDER_OPTIONS = [['', '未設定'], ['M', '男性'], ['F', '女性']];
const GENDER_LABEL = { M: '男性', F: '女性', '': '' };

function staffFields() {
  return [
    { key: 'number', label: '職員番号' },
    { key: 'name', label: '氏名', required: true, placeholder: '例：高田 花子' },
    { key: 'kana', label: 'ふりがな' },
    { key: 'gender', label: '性別', type: 'select', options: GENDER_OPTIONS },
    { key: 'birth', label: '生年月日', type: 'date' },
    { key: 'hireDate', label: '採用日（人事システム：最初に採用された日）', type: 'date', hint: '任用履歴がない場合、勤続（年休の継続勤務年数）の起算に使います' },
    { key: 'retireDate', label: '退職日（人事システム）', type: 'date' },
    { key: 'jobType', label: '職種' },
    { key: 'postal', label: '郵便番号' },
    { key: 'address', label: '住所', full: true },
    { key: 'phone', label: '電話' },
    { key: 'mobile', label: '携帯' },
    { key: 'email', label: 'メール' },
    { key: 'emergencyName', label: '緊急時連絡先（氏名）' },
    { key: 'emergencyRelation', label: '緊急時連絡先（続柄）' },
    { key: 'emergencyPhone', label: '緊急時連絡先（電話）' },
    { key: 'note', label: '備考', type: 'textarea', full: true },
  ];
}
/**
 * 職員の日付の整合：未来の生年月日、生年月日より前の採用日・退職日は止める。
 * 退職日が採用日より前は、再採用の前の退職歴か入力ミスかを本人ごとに確認する（rehire：'past' のときだけ許可）。未来の採用予定は許可。
 */
function staffDateIssues(v, rehire) {
  const out = [];
  const t = todayISO();
  if (v.birth && v.birth > t) out.push({ key: 'birth', msg: `生年月日が未来の日付です（${C.formatDateJa(v.birth)}）。年・月・日を確認してください。` });
  if (v.birth && v.hireDate && v.hireDate < v.birth) out.push({ key: 'hireDate', msg: `採用日（${C.formatDateJa(v.hireDate)}）が生年月日（${C.formatDateJa(v.birth)}）より前です。どちらかの入力を確認してください。` });
  if (v.birth && v.retireDate && v.retireDate < v.birth) out.push({ key: 'retireDate', msg: `退職日（${C.formatDateJa(v.retireDate)}）が生年月日（${C.formatDateJa(v.birth)}）より前です。どちらかの入力を確認してください。` });
  if (v.hireDate && v.retireDate && v.retireDate < v.hireDate && !(v.birth && v.retireDate < v.birth)) {
    if (rehire === 'typo') out.push({ key: 'retireDate', msg: '「入力の誤り」を選んでいます。退職日か採用日を直してください。' });
    else if (rehire !== 'past') out.push({ key: 'retireDate', msg: `退職日（${C.formatDateJa(v.retireDate)}）が採用日（${C.formatDateJa(v.hireDate)}）より前です。下の確認で、再採用の過去の退職歴か入力の誤りかを選んでください。`, rehire: true });
  }
  return out;
}
function openStaffForm(staff, afterSave, preset, opts = {}) {
  const isNew = !staff;
  let dateForm = null;
  /** 日付欄の直下に案内を出す（問題がなければ消す）。戻り値：止める問題の一覧 */
  const showDateIssues = (v, focus) => {
    const rehire = (document.querySelector('input[name="rehire-kind"]:checked') || {}).value;
    const dates = `${v.hireDate}|${v.retireDate}`;
    const sig = JSON.stringify([dates, v.number, v.name, v.birth]);
    const radios = document.getElementById('rehire-confirm');
    // この本人について同じ日付の組で確認済み（保存済み）なら、聞き直さない
    const prior = !!(staff && staff.rehireConfirmed && `${staff.rehireConfirmed.hireDate}|${staff.rehireConfirmed.retireDate}` === dates);
    const issues = staffDateIssues(v, prior ? 'past' : radios && radios.dataset.sig === sig ? rehire : undefined);
    document.querySelectorAll('.date-error').forEach((e) => e.remove());
    for (const key of ['birth', 'hireDate', 'retireDate']) {
      const inp = document.getElementById(`f-${key}`);
      if (inp) { inp.removeAttribute('aria-invalid'); inp.classList.remove('input-invalid'); }
    }
    const needRehire = !prior && !!(v.hireDate && v.retireDate && v.retireDate < v.hireDate && !(v.birth && v.retireDate < v.birth));
    if (radios && (!needRehire || radios.dataset.sig !== sig)) radios.remove();
    for (const is of issues) {
      const inp = document.getElementById(`f-${is.key}`);
      if (!inp) continue;
      inp.setAttribute('aria-invalid', 'true');
      inp.classList.add('input-invalid');
      const wrap = document.getElementById(`wrap-${is.key}`) || inp.parentElement;
      wrap.insertAdjacentHTML('beforeend', `<small class="error-text date-error" id="date-error-${is.key}" role="alert">${escapeHtml(is.msg)}</small>`);
    }
    if (needRehire && !document.getElementById('rehire-confirm')) {
      const name = escapeHtml(v.name || 'この職員');
      document.getElementById('wrap-retireDate').insertAdjacentHTML('afterend', `<div class="same-person full" id="rehire-confirm" data-sig="${escapeHtml(sig)}"><strong>${name}さんの退職日が採用日より前です。</strong>
        <label><input type="radio" name="rehire-kind" id="rehire-past" value="past"> 再採用で、この退職日は<strong>以前の退職歴</strong>です（このまま登録できます）</label>
        <label><input type="radio" name="rehire-kind" id="rehire-typo" value="typo"> <strong>入力の誤り</strong>です（日付を直す）</label></div>`);
      document.querySelectorAll('input[name="rehire-kind"]').forEach((r) => { r.onchange = () => showDateIssues(dateForm.collect(), false); });
    }
    if (focus && issues.length) {
      const first = document.getElementById(issues[0].rehire ? 'rehire-past' : `f-${issues[0].key}`);
      if (first) { first.scrollIntoView({ block: 'center' }); first.focus(); }
    }
    return issues;
  };
  dateForm = openForm(opts.title || (isNew ? '職員を追加' : `職員情報を編集：${staffLabel(staff.id)}`), staffFields(), staff || preset || {}, (v) => {
    if (!searchKey(v.name)) return '<p class="error-text">氏名を入力してください。</p>';
    // 日付の整合（入力欄の近くに案内して止める）。再採用の確認が済んだ組み合わせは通す
    const dateIssues = showDateIssues(v, true);
    if (dateIssues.length) return false;
    // 再採用の過去の退職歴として確認した日付の組を、本人に記録する（日付を変えたら外れる）
    v.rehireConfirmed = v.hireDate && v.retireDate && v.retireDate < v.hireDate
      ? (staff && staff.rehireConfirmed && staff.rehireConfirmed.hireDate === v.hireDate && staff.rehireConfirmed.retireDate === v.retireDate ? staff.rehireConfirmed : { hireDate: v.hireDate, retireDate: v.retireDate, at: new Date().toISOString() })
      : undefined;
    const numbered = v.number && DATA.staff.find(s => searchKey(s.number) === searchKey(v.number) && s.id !== staff?.id);
    if (numbered) {
      const box = document.getElementById('modal-errors');
      box.innerHTML = `<div class="same-person">同じ職員番号が既に登録されています。<br>${escapeHtml(numbered.number)}　${escapeHtml(numbered.name)}　生年月日 ${escapeHtml(numbered.birth || '未入力')}
        ${opts.hire ? '<button type="button" class="btn-small" id="use-numbered">この職員を使う</button>' : '職員番号を確認してください。'}</div>`;
      if (opts.hire) document.getElementById('use-numbered').onclick = () => resumeHire(numbered);
      box.scrollIntoView({ block: 'center' });
      return false;
    }
    if (isNew) {
      const same = DATA.staff.filter(s => searchKey(s.name) === searchKey(v.name));
      if (same.length) {
        const signature = JSON.stringify([v.name, v.birth, v.number]);
        const separate = document.getElementById('separate-person');
        if (!separate?.checked || separate.dataset.signature !== signature) {
          const box = document.getElementById('modal-errors');
          box.innerHTML = `<div class="same-person"><strong>同じ氏名の職員が台帳にいます</strong>
            <p>職員番号と生年月日を確かめてください。同じ方なら既存の職員を選択します。</p>
            ${same.map((s,i) => `<p>${escapeHtml(s.name)}　番号 ${escapeHtml(s.number || '未発番')}　生年月日 ${escapeHtml(s.birth || '未入力')}
            <button type="button" class="btn-small" data-existing="${i}">この職員を使う</button></p>`).join('')}
            <label><input type="checkbox" id="separate-person"> 同姓同名の別人と確認したので新規登録する</label></div>`;
          document.getElementById('separate-person').dataset.signature = signature;
          box.querySelectorAll('[data-existing]').forEach(b => b.onclick = () => {
            const existing = same[Number(b.dataset.existing)];
            if (opts.hire) return resumeHire(existing);
            closeModal();
            if (afterSave) afterSave(existing);
            else openStaffDetail(existing.id);
          });
          box.scrollIntoView({ block: 'center' });
          return false;
        }
      }
    }
    let saved;
    const prevSaved = dataSaved;
    if (isNew) {
      saved = { id: C.uid('st'), ...v, category: '会計年度任用職員', createdAt: new Date().toISOString() };
      DATA.staff.push(saved);
    } else {
      const staffList = DATA.staff.map(st => st === staff ? { ...staff, ...v } : st);
      if (writeStore({ ...DATA, staff: staffList }) !== 'ok') {
        return `<p class="hire-save-fail" role="alert">職員情報を保存できませんでした。${escapeHtml(saveFailText())}入力内容はこの画面に残っています。${staleTab ? '' : '空き容量を確認してからもう一度保存してください。'}</p>`;
      }
      Object.assign(staff, v);
      dataSaved = true;
      saved = staff;
    }
    if (isNew) {
      // 新規採用①：保存できたときだけ ② へ。失敗したら追加を取り消し、入力を残す（もう一度押しても1人分だけ）
      if (!saveData({ quiet: true })) {
        DATA.staff.splice(DATA.staff.indexOf(saved), 1);
        dataSaved = prevSaved;
        renderAll();
        return `<p class="hire-save-fail" role="alert"><strong>登録できませんでした。</strong> ${escapeHtml(saveFailText())}職員台帳には登録していません。入力はこのままです。${staleTab ? '' : 'この画面を閉じずに保存先の空き容量を確認し、もう一度登録してください。'}</p>`;
      }
    } else renderAll();
    showToast(isNew ? '職員を追加しました。' : '職員情報を更新しました。');
    if (afterSave) afterSave(saved);
    return undefined;
  }, { before: opts.before || '', submitLabel: opts.submitLabel || '保存する' });
  // 日付は、入力して欄を離れた時点で案内する（保存を待たない）
  ['birth', 'hireDate', 'retireDate'].forEach((k) => {
    const inp = document.getElementById(`f-${k}`);
    if (inp) inp.addEventListener('change', () => showDateIssues(dateForm.collect(), false));
  });
}
// 下書きの有無だけの変更で台帳全体を作り直さない。表示対象が変わる場合は通常の再描画へ。
let staffPendingIds = new Set();
let localStorageDraftVersion = 0;
function refreshDraftBadges() {
  const pending = resumeTargets();
  if (pending.length !== staffPendingIds.size || pending.some(x => !staffPendingIds.has(x.staff.id))) {
    staleTabs.add('staff');
    return;
  }
  const drafts = new Set(pending.filter(x => x.draft).map(x => x.staff.id));
  document.querySelectorAll('#staff-table [data-hire-resume]').forEach(button => {
    const saved = drafts.has(button.dataset.hireResume);
    button.textContent = saved ? '②任用の登録を再開' : '②任用を登録';
    const badge = button.closest('tr').querySelector('[data-draft-badge]');
    if (badge) badge.textContent = saved ? '任用の入力途中（下書きあり）' : '任用未登録';
  });
}
function renderStaff() { return C.withStaffIndex(DATA, renderStaffBody); }
function renderStaffBody() {
  const q = document.getElementById('staff-search').value.trim();
  const t = todayISO();
  const fy = currentFy();
  const fyOnly = document.getElementById('staff-fy-only').checked;
  const inFy = (sid) => DATA.appointments.find((a) => a.staffId === sid && a.status !== 'canceled' && a.start && C.fiscalYearOf(a.start) === fy);
  // 任用の登録が済んでいない職員（新規採用の続き）は、年度で絞っていても表示する。年度で絞って表示しない該当者は人数を出す
  const resume = new Map(resumeTargets().map((x) => [x.staff.id, x]));
  staffPendingIds = new Set(resume.keys());
  const draftSnapshot = localStorageDraftVersion;
  const found = C.staffSearch(DATA, fy, q, fyOnly, [...resume.keys()]);
  const list = found.shown.slice().sort((a, b) => String(a.kana || a.name).localeCompare(String(b.kana || b.name), 'ja'));
  const noteEl = document.getElementById('staff-hidden-note');
  if (noteEl) {
    const n = found.hidden.length;
    const detail = [found.hiddenOtherFy ? `${C.fyLabel(fy)}に任用のない職員 ${found.hiddenOtherFy}人` : '', found.hiddenRetired ? `退職者 ${found.hiddenRetired}人` : ''].filter(Boolean).join('・');
    noteEl.innerHTML = !n ? '' : q
      ? `<div class="staff-hidden-note${list.length ? '' : ' strong'}">「${escapeHtml(document.getElementById('staff-search').value.trim())}」に一致する職員のうち <strong>${n}人</strong> は、「対象年度に任用のある職員のみ」にしているため表示していません（${detail}）。
        <button type="button" class="btn-small btn-primary" id="staff-show-all">全員を表示</button></div>`
      : `<div class="staff-hidden-note muted-note">${C.fyLabel(fy)}に任用のある職員と、任用の登録が済んでいない職員を表示しています。ほかに ${detail} がいます。 <button type="button" class="btn-small" id="staff-show-all">全員を表示</button></div>`;
    const all = document.getElementById('staff-show-all');
    if (all) all.onclick = () => { document.getElementById('staff-fy-only').checked = false; renderStaff(); };
  }
  renderTableProgressive(document.getElementById('staff-table'),
    ['職員番号', '氏名', '操作', 'ふりがな', '性別', '生年月日', '採用日', `${C.fyLabel(fy)}の所属・職名`, '働き始め', '勤続', '任用年度数', '直近の評価'],
    list.map((s) => {
      const appts = C.appointmentsOfStaff(DATA, s.id).filter((a) => a.status !== 'canceled');
      const cur = appts.find((a) => C.appointmentStatus(a, t) === 'active');
      const evs = DATA.evaluations.filter((e) => e.staffId === s.id).sort((a, b) => b.fiscalYear - a.fiscalYear);
      const fys = new Set(appts.map((a) => C.fiscalYearOf(a.start)));
      const fa = inFy(s.id) || (fyOnly ? null : cur);
      const last = appts[appts.length - 1];
      const sy = last ? C.continuousServiceYears(DATA, last) : null;
      const dash = '<span class="muted">—</span>';
      return `<tr><td>${escapeHtml(s.number)}</td><td data-sort="${escapeHtml(s.kana || s.name)}">${nameLink(s.id)}</td>
        <td><div class="staff-actions"><button type="button" class="btn-small btn-secondary" data-edit="${s.id}">編集</button>${resume.has(s.id) ? `<button class="btn-small btn-primary" data-hire-resume="${s.id}">${resume.get(s.id).draft ? '②任用の登録を再開' : '②任用を登録'}</button>` : ''}
          <details class="row-more"><summary>その他</summary><button type="button" class="btn-small" data-detail="${s.id}">経歴</button>
          <button type="button" class="btn-danger" data-del="${s.id}">削除</button></details>
        </div></td><td>${escapeHtml(s.kana)}</td>
        <td>${GENDER_LABEL[s.gender || ''] || dash}</td><td>${s.birth ? C.toWarekiShort(s.birth) : dash}</td><td>${s.hireDate ? C.toWarekiShort(s.hireDate) : dash}</td>
        <td>${fa ? `${escapeHtml(fa.dept)} ${escapeHtml(fa.title)}` : resume.has(s.id) ? (resume.get(s.id).draft ? '<span class="badge warn" data-draft-badge>任用の入力途中（下書きあり）</span>' : '<span class="badge warn" data-draft-badge>任用未登録</span>') : '<span class="muted">—</span>'}</td>
        <td>${(() => { const f = [s.hireDate, appts.length ? appts[0].start : ''].filter((x) => C.parseISO(x)).sort()[0]; return f ? C.toWarekiShort(f) : '<span class="muted">—</span>'; })()}</td>
        <td>${sy == null ? '<span class="muted">—</span>' : sy === 0 ? '初年' : `${sy}年`}</td>
        <td>${fys.size}年度</td>
        <td>${evs[0] ? `${C.fyLabel(Number(evs[0].fiscalYear))}：${escapeHtml(evs[0].overall || '—')}` : '<span class="muted">—</span>'}</td>
        </tr>`;
    }),
    { sortKey: 'staff', onDone: () => { if (draftSnapshot !== localStorageDraftVersion) refreshDraftBadges(); }, emptyText: !DATA.staff.length ? '職員が登録されていません。「職員を追加」または「Excel取込」から登録してください。'
      : found.hidden.length ? `${C.fyLabel(fy)}に任用のある職員には該当する人がいません（上の「全員を表示」で、ほかの年度の職員・退職者も探せます）。` : '該当する職員がいません。' },
  );
  // 行のボタンは表全体で1つの受け口にする（まだ表示していない行にも効く）
  const tbl = document.getElementById('staff-table');
  tbl.onclick = (e) => {
    const b = e.target.closest('button[data-hire-resume], button[data-edit], button[data-detail], button[data-del]');
    if (!b || !tbl.contains(b)) return;
    if (b.dataset.hireResume) { resumeHire(staffById(b.dataset.hireResume)); return; }
    if (b.dataset.edit) { openStaffForm(staffById(b.dataset.edit)); return; }
    if (b.dataset.detail) { openStaffDetail(b.dataset.detail); return; }
    const s = staffById(b.dataset.del);
    const appts = DATA.appointments.filter(a => a.staffId === s.id);
    const evalCount = DATA.evaluations.filter(e => e.staffId === s.id).length;
    const dept = inFy(s.id)?.dept || appts.slice().sort((a,b) => String(b.start || '').localeCompare(String(a.start || '')))[0]?.dept || s.rosterDept || '未登録';
    const label = `職員番号 ${s.number || '未発番'}　${s.name}`;
    if (!confirm(`${label}\n所属　${dept}　生年月日　${s.birth || '未登録'}\nこの職員と任用${appts.length}件・評価${evalCount}件を削除しますか？`)) return;
    commitRemoval({
      ...DATA,
      staff: DATA.staff.filter(x => x.id !== s.id),
      appointments: DATA.appointments.filter(a => a.staffId !== s.id),
      evaluations: DATA.evaluations.filter(e => e.staffId !== s.id),
      applicants: DATA.applicants.map(a => a.staffId === s.id ? { ...a, staffId: null } : a),
    }, label);
  };
}
/** 氏名のリンク（押すと経歴を開く） */
function nameLink(staffId, label) {
  const s = staffById(staffId);
  const text = label != null ? label : s ? s.name : '（削除済み）';
  return s ? `<a href="#" class="name-link" data-staff="${s.id}">${escapeHtml(text)}</a>` : escapeHtml(text);
}
const CHANGE_LABEL = { first: '初任用', gap: '途切れ', dept: '所属変更', title: '職名変更', kubun: '区分変更', hours: '時間変更', pay: '報酬変更', public: '公募', renew: '任期更新' };
function wareki(iso) { return iso ? C.formatDateJa(iso) : '—'; }
function ageOn(birth, iso) {
  const b = C.parseISO(birth);
  const d = C.parseISO(iso);
  let y = d.getFullYear() - b.getFullYear();
  if (d.getMonth() < b.getMonth() || (d.getMonth() === b.getMonth() && d.getDate() < b.getDate())) y -= 1;
  return y;
}
function openStaffDetail(staffId) {
  const s = staffById(staffId);
  if (!s) return;
  const t = todayISO();
  const career = C.careerOf(DATA, s.id, DATA.settings, t);
  const sm = career.summary;
  const evs = DATA.evaluations.filter((e) => e.staffId === s.id).sort((a, b) => b.fiscalYear - a.fiscalYear);
  const apps = DATA.applicants.filter((a) => a.staffId === s.id);
  const cur = sm.current || sm.last;
  const card = (label, value, sub) => `<div class="sum-card"><span class="sum-label">${label}</span><span class="sum-value">${value}</span>${sub ? `<span class="sum-sub">${sub}</span>` : ''}</div>`;
  const timeline = career.rows.slice().reverse().map((r) => {
    const a = r.appt;
    const isCur = sm.current && sm.current.id === a.id;
    return `<li class="tl-item${isCur ? ' current' : ''}">
      <div class="tl-year"><span class="tl-fy">${C.fyLabel(r.fy)}</span><span class="badge">${r.cycleYear}年目</span>${isCur ? '<span class="badge ok">現在</span>' : ''}</div>
      <div class="tl-body">
        <div class="tl-period">${wareki(a.start)} 〜 ${wareki(a.end)}　<small class="muted">${C.RECRUIT_LABEL[a.recruitMethod] || ''}</small></div>
        <div class="tl-main"><strong>${escapeHtml(a.dept || '—')}</strong>${a.workplace && a.workplace !== a.dept ? `（${escapeHtml(a.workplace)}）` : ''}　${escapeHtml(a.title || '—')}</div>
        <div class="tl-sub">${C.KUBUN_LABEL[C.kubunOf(a)]}・${C.hoursOf(a) != null ? `週${C.hoursOf(a)}時間` : escapeHtml(a.hoursText || '勤務時間未設定')}・${C.PAY_TYPE_LABEL[a.payType] || ''} ${yen(a.payAmount)}・勤続${r.serviceYears === 0 ? '初年' : `${r.serviceYears}年`}</div>
        ${r.changes.length ? `<div class="tl-changes">${r.changes.map((c) => `<span class="chg chg-${c.kind}" title="${escapeHtml(c.text)}"><b>${CHANGE_LABEL[c.kind]}</b> ${escapeHtml(c.kind === 'first' ? '' : c.text.replace(/^[^：]*：/, ''))}</span>`).join('')}</div>` : ''}
        <div class="tl-actions"><button class="btn-small" data-career-edit="${a.id}">この任用を開く</button></div>
      </div></li>`;
  }).join('');
  const body = `
    <div class="sum-grid">
      ${card('働き始め（最初の採用）', wareki(sm.firstStart), [{ roster: '職員名簿の採用日', jinji: '人事システムの任用の最初の開始日', history: '任用一覧の最初の任用' }[sm.firstStartSource] || '', sm.fiscalYears ? `任用のある年度：${sm.fiscalYears}年度分` : ''].filter(Boolean).join('<br>'))}
      ${card('勤続（切れ目なく継続）', sm.serviceStart ? `${wareki(sm.serviceStart)}から` : '—', sm.serviceYears == null ? '' : `継続勤務年数 ${sm.serviceYears === 0 ? '初年' : `${sm.serviceYears}年`}${sm.serviceSource === 'jinji' ? '（人事システムの任用から）' : sm.serviceSource === 'roster' ? '（名簿の採用日から通算）' : sm.serviceEstimated ? '（年目から推定）' : sm.serviceSource === 'manual' ? '（勤続開始日の入力値）' : ''}`)}
      ${card(sm.current ? '現在の所属・職名' : '直近の所属・職名', cur ? `${escapeHtml(cur.dept || '—')}` : '—', cur ? `${escapeHtml(cur.title || '')}・${C.KUBUN_LABEL[C.kubunOf(cur)]}` : '')}
      ${card('3年周期', sm.cycleYear ? `${sm.cycleYear}年目` : '—', sm.publicFy ? `${C.toWarekiShort(C.fiscalYearStart(sm.publicFy)).replace(/\.1$/, '')} に公募` : '')}
      ${card('変更の回数', `所属 ${sm.deptChanges}回・職名 ${sm.titleChanges}回`, '')}
    </div>
    <dl class="kv compact">
      <dt>職員番号</dt><dd>${escapeHtml(s.number) || '—'}</dd>
      <dt>ふりがな</dt><dd>${escapeHtml(s.kana) || '—'}</dd>
      <dt>性別</dt><dd>${GENDER_LABEL[s.gender || ''] || '—'}</dd>
      <dt>生年月日</dt><dd>${s.birth ? `${C.formatDateJa(s.birth)}（${ageOn(s.birth, t)}歳）` : '—'}</dd>
      <dt>採用日（人事システム）</dt><dd>${s.hireDate ? C.formatDateJa(s.hireDate) : '—'}</dd>
      <dt>退職日（人事システム）</dt><dd>${s.retireDate ? C.formatDateJa(s.retireDate) : '—'}</dd>
      <dt>区分・職種</dt><dd>${escapeHtml([s.category, s.jobType].filter(Boolean).join('・')) || '—'}</dd>
      <dt>名簿の所属・職名</dt><dd>${escapeHtml([s.rosterDept, s.rosterSection, s.rosterTitle].filter(Boolean).join(' ')) || '—'}</dd>
      <dt>住所</dt><dd>${escapeHtml([s.postal ? `〒${s.postal}` : '', s.address].filter(Boolean).join(' ')) || '—'}</dd>
      <dt>電話・携帯</dt><dd>${escapeHtml([s.phone, s.mobile].filter(Boolean).join('／')) || '—'}</dd>
      <dt>メール</dt><dd>${escapeHtml(s.email) || '—'}</dd>
      <dt>緊急時連絡先</dt><dd>${escapeHtml([s.emergencyName, s.emergencyRelation ? `（${s.emergencyRelation}）` : '', s.emergencyPhone].filter(Boolean).join(' ')) || '—'}</dd>
    </dl>
    ${s.rosterImportedAt ? `<p class="muted">人事システムの名簿から取込：${new Date(s.rosterImportedAt).toLocaleDateString('ja-JP')}</p>` : ''}
    ${(s.employment || []).length ? `<h4>人事システムの任用（在職期間）</h4>
      ${tableHtml(['区分', '開始日', '終了日', '退職事由', '前の期間とのつながり'], C.employmentTimeline(s).map((x) => `<tr class="${x.continuous === false ? 'row-warning' : ''}">
        <td>${escapeHtml(x.kubunText)}</td><td>${wareki(x.start)}</td><td>${x.end ? wareki(x.end) : '<span class="badge ok">継続中</span>'}</td><td>${escapeHtml(x.reason || '')}</td>
        <td>${x.continuous == null ? '—' : x.continuous ? '<span class="badge ok">切れ目なし</span>' : `<span class="badge warn">${x.gapDays}日空き（途切れ）</span>`}</td></tr>`))}
      <p class="muted">人事システムの任用から取込：${new Date(s.employmentImportedAt).toLocaleDateString('ja-JP')}</p>` : ''}
    ${joukinSectionHtml(s)}
    <h4>経歴（新しい順）</h4>
    ${career.rows.length ? `<ol class="timeline">${timeline}</ol>` : '<p class="empty">任用の記録はありません。</p>'}
    <h4>人事評価</h4>
    ${tableHtml(['年度', ...DATA.settings.evalItems, '総合', '再度の任用の可否', '本人の希望', '評価者'], evs.map((e) =>
      `<tr><td>${C.fyLabel(Number(e.fiscalYear))}</td>${DATA.settings.evalItems.map((it) => `<td>${escapeHtml((e.items || {})[it] || '')}</td>`).join('')}
       <td>${escapeHtml(e.overall)}</td><td>${eligLabelFor(e.staffId, Number(e.fiscalYear)) || '—'}</td><td>${C.WISH_LABEL[e.wish || '']}</td><td>${escapeHtml(e.evaluator)}</td></tr>`), '評価の記録はありません。')}
    ${!examTabShown() && !apps.length ? '' : `<h4>採用試験の応募歴</h4>
    ${tableHtml(['試験', '結果'], apps.map((a) => {
      const ex = DATA.exams.find((x) => x.id === a.examId);
      return `<tr><td>${escapeHtml(ex ? ex.name : '（削除済み）')}</td><td>${C.RESULT_LABEL[a.result || 'pending']}</td></tr>`;
    }), '応募歴はありません。')}`}
    ${s.note ? `<h4>備考</h4><p>${escapeHtml(s.note)}</p>` : ''}
    <div class="row-actions end">
      <button class="btn-secondary" id="detail-edit-staff">基本情報を編集</button>
      <button class="btn-secondary" id="detail-export">経歴をExcelに書き出す</button>
      <button class="btn-primary" id="detail-add-appt">この職員の任用を登録</button>
    </div>`;
  openModal(`${staffLabel(staffId)} さんの経歴`, body, { wide: true });
  document.getElementById('detail-add-appt').onclick = () => { closeModal(); openAppointForm(null, { staffId: s.id }); };
  document.getElementById('detail-edit-staff').onclick = () => { closeModal(); openStaffForm(s); };
  document.querySelectorAll('[data-career-edit]').forEach((b) => (b.onclick = () => {
    const a = DATA.appointments.find((x) => x.id === b.dataset.careerEdit);
    closeModal();
    openAppointForm(a);
  }));
  bindJoukinSection(s);
  document.getElementById('detail-export').onclick = () => {
    const rows = [['年度', '3年周期', '勤続', '任期（自）', '任期（至）', '採用方法', '所属', '就業場所', '職名', '区分', '勤務時間/週', '給料・報酬', '変更点']];
    for (const r of career.rows) {
      const a = r.appt;
      rows.push([C.fyLabel(r.fy), `${r.cycleYear}年目`, r.serviceYears === 0 ? '初年' : `${r.serviceYears}年`, a.start, a.end, C.RECRUIT_LABEL[a.recruitMethod] || '',
        a.dept || '', a.workplace || '', a.title || '', C.KUBUN_LABEL[C.kubunOf(a)], C.hoursOf(a) ?? (a.hoursText || ''), a.payAmount === '' ? '' : a.payAmount,
        r.changes.map((c) => `${CHANGE_LABEL[c.kind]}${c.kind === 'first' ? '' : `（${c.text}）`}`).join('／')]);
    }
    writeWorkbook(`経歴_${s.name}_${stamp()}.xlsx`, [{ name: '経歴', rows }]);
  };
}

/* ------------------------------------------------------------
 * 任用管理
 * ------------------------------------------------------------ */
function staffOptions(includeBlank = true) {
  const list = DATA.staff.slice().sort((a, b) => String(a.kana || a.name).localeCompare(String(b.kana || b.name), 'ja'));
  return (includeBlank ? [['', '選択してください']] : []).concat(list.map((s) => [s.id, `${s.name}${s.number ? `（${s.number}）` : ''}`]));
}
const KUBUN_OPTIONS = Object.entries(C.KUBUN_LABEL);
const INS_SOCIAL_OPTIONS = [['', '未記入'], ['共済', '共済'], ['共済(短期)', '共済(短期)'], ['無', '無']];
const INS_EMP_OPTIONS = [['', '未記入'], ['雇用保険', '雇用保険'], ['退手', '退手'], ['無', '無']];
const UMU_OPTIONS = [['', '未記入'], ['有', '有'], ['無', '無']];
const CHECK_OPTIONS = [['', '未記入'], ['済', '済'], ['未', '未'], ['-', '-（対象外）']];

/** 任用の入力候補（所属・業務内容・就業場所）。よく使うものから並べる */
function appointSuggestions() {
  const count = (m, k) => { if (k) m.set(k, (m.get(k) || 0) + 1); };
  const depts = new Map(); const codes = new Map(); const titles = new Map(); const places = new Map();
  const deptByCode = new Map(); const codeByDept = new Map();
  const titleByDept = new Map(); const placeByDept = new Map();
  const pair = (code, dept) => {
    if (code && dept) { deptByCode.set(String(code), dept); codeByDept.set(dept, String(code)); }
  };
  DATA.staff.forEach((s) => { count(depts, s.rosterDept); count(codes, s.rosterDeptCode); pair(s.rosterDeptCode, s.rosterDept); });
  (DATA.kamoku || []).forEach((k) => { count(depts, k.dept); count(codes, k.deptCode); pair(k.deptCode, k.dept); });
  DATA.appointments.slice().sort((a, b) => String(a.start).localeCompare(String(b.start))).forEach((a) => {
    count(depts, a.dept); count(codes, a.deptCode); count(titles, a.title); count(places, a.workplace); pair(a.deptCode, a.dept);
    if (a.dept && a.title) { if (!titleByDept.has(a.dept)) titleByDept.set(a.dept, new Map()); count(titleByDept.get(a.dept), a.title); }
    if (a.dept && a.workplace) { if (!placeByDept.has(a.dept)) placeByDept.set(a.dept, new Map()); count(placeByDept.get(a.dept), a.workplace); }
  });
  const sorted = (m) => [...m.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]), 'ja')).map((x) => x[0]);
  // 同じ所属で使われたものを先に
  const forDept = (all, byDept, dept) => {
    const first = byDept.has(dept) ? sorted(byDept.get(dept)) : [];
    return first.concat(sorted(all).filter((x) => !first.includes(x)));
  };
  return {
    depts: sorted(depts), codes: sorted(codes), deptByCode, codeByDept,
    titlesFor: (dept) => forDept(titles, titleByDept, dept),
    placesFor: (dept) => forDept(places, placeByDept, dept),
  };
}
/** 職員を検索して選ぶ候補（対象年度・前年度に任用のある職員を先に） */
function staffComboItems(fy) {
  const latest = new Map();
  for (const a of DATA.appointments) {
    if (a.status === 'canceled' || !a.start) continue;
    const cur = latest.get(a.staffId);
    if (!cur || a.start > cur.start) latest.set(a.staffId, a);
  }
  const recent = (s) => { const a = latest.get(s.id); return a && C.fiscalYearOf(a.start) >= fy - 1 ? 0 : 1; };
  return DATA.staff.slice()
    .sort((a, b) => recent(a) - recent(b) || String(a.kana || a.name).localeCompare(String(b.kana || b.name), 'ja'))
    .map((s) => {
      const a = latest.get(s.id);
      const inFy = DATA.appointments.some((x) => x.staffId === s.id && x.status !== 'canceled' && x.start && C.fiscalYearOf(x.start) === fy);
      const sub = [s.kana, a ? `${fyShort(C.fiscalYearOf(a.start))}年度 ${a.dept || ''}・${a.title || ''}` : '任用なし', inFy ? `${fyShort(fy)}年度は登録済み` : ''].filter(Boolean).join('／');
      return { value: s.id, label: `${s.number ? `${s.number} ` : ''}${s.name}`, sub, search: searchKey(`${s.number || ''} ${s.name} ${s.kana || ''}`) };
    });
}
const LEAVE_GRANT_OPTIONS = () => Object.entries(C.LEAVE_GRANT_LABEL);
function appointFields(fy, values, sugg, { isNew, onNewStaff } = {}) {
  const deptCode = values.deptCode || '';
  return [
    { type: 'heading', label: '職員・任用期間', section: 'fixed', id: 'who' },
    { key: 'staffId', label: '職員', type: 'combo', items: staffComboItems(fy), required: true, placeholder: '番号・氏名・かなで検索（例：0912、かくう）', emptyLabel: '職員', emptyAction: '職員台帳に追加する', onEmpty: onNewStaff, hint: '選ぶと、前回の任用から所属・業務内容・勤務時間・報酬などを引き継ぎます' },
    { key: 'recruitMethod', label: '採用方法', type: 'select', options: Object.entries(C.RECRUIT_LABEL) },
    { key: 'start', label: '任用期間（開始）', type: 'date', required: true },
    { key: 'end', label: '任用期間（終了）', type: 'date', required: true, dynHint: true },
    { type: 'heading', label: '所属・業務', section: 'fixed', id: 'dept' },
    { key: 'deptCode', label: '所属CD', list: sugg.codes, placeholder: '例：1100' },
    { key: 'dept', label: '所属名', required: true, list: sugg.depts, placeholder: '例：総務課' },
    { key: 'title', label: '業務内容', required: true, list: sugg.titlesFor(values.dept), placeholder: '例：保育士、事務補助員' },
    { key: 'workplace', label: '就業場所', list: sugg.placesFor(values.dept) },
    { key: 'hoikushiCheck', label: '保育士特定登録取消者管理システム', type: 'select', options: CHECK_OPTIONS },
    { key: 'kamokuSel', label: '科目（科目管理の一覧から選ぶ）', type: 'select', options: kamokuOptions(fy, deptCode), full: true, hint: 'フルタイム・月額パートのみ登録します（日額・時間額パートは対象外）。選ぶと会計・予算科目が入ります' },
    { type: 'heading', label: '勤務時間・報酬', section: 'fixed', id: 'work' },
    { key: 'kubun', label: '区分', type: 'select', options: KUBUN_OPTIONS },
    { key: 'weeklyHours', label: '勤務時間/週（時間）', type: 'number', step: '0.25', hint: `フルは${DATA.settings.fullTimeWeeklyHours}時間（入れるとフルに合わせます）` },
    { key: 'salaryTable', label: '給料表', type: 'select', options: [['', '（使わない）'], ...[...new Set(salaryTableNames().concat(values.salaryTable ? [values.salaryTable] : []))].map((n) => [n, n])] },
    { key: 'salaryGrade', label: '級', type: 'number' },
    { key: 'salaryStep', label: '号', type: 'number', dynHint: true },
    { key: 'baseAmount', label: '基礎額（円）', type: 'number', dynHint: true, hint: '給料・報酬額の算定に使います（月額パートは基礎額×週時間÷フルの時間）' },
    { key: 'payAmount', label: '給料・報酬額（円）', type: 'number', badge: true, dynHint: true },
    { key: 'weeklyDays', label: '1週間の勤務日数', type: 'number', hint: '月額パート（週29時間未満）・日額・時間額パートは入力（年休の表の欄に使用）' },
    { key: 'hoursText', label: '勤務時間の記載（週時間が空欄のとき）', placeholder: '例：随時' },
    { key: 'annualWorkDays', label: '任用期間の勤務日数（週で定めない場合）', type: 'number' },
    { type: 'heading', label: '判定で自動入力する項目', section: 'closed', id: 'auto', note: '区分・任用期間・勤務時間から市マニュアルに沿って自動で入ります。書き換えた項目は「手入力」になり、それ以降は自動では変わりません（「判定どおりにする」で戻せます）。' },
    { key: 'payDay', label: '給料・報酬支給日', placeholder: '毎月21日／翌月21日', badge: true, dynHint: true },
    { key: 'commuteDay', label: '通勤手当支給日', placeholder: '毎月21日／翌月21日', badge: true, dynHint: true },
    { key: 'bonus', label: '期末手当 支給の有無', type: 'select', options: UMU_OPTIONS, badge: true, dynHint: true },
    { key: 'leaveGrant', label: '年休の付与', type: 'select', options: LEAVE_GRANT_OPTIONS() },
    { key: 'annualLeave', label: '年休（日数）', type: 'number', badge: true, dynHint: true },
    { key: 'socialIns', label: '社会保険（任用開始時）', type: 'select', options: INS_SOCIAL_OPTIONS, badge: true, dynHint: true },
    { key: 'kyosaiSwitch', label: '健保→共済 切替時期', placeholder: '例：4/1', badge: true, dynHint: true },
    { key: 'empIns', label: '雇保／退手（任用開始時）', type: 'select', options: INS_EMP_OPTIONS, badge: true, dynHint: true },
    { key: 'taishuSwitch', label: '雇保→退手 切替時期', placeholder: '例：10/1', badge: true, dynHint: true },
    { type: 'heading', label: 'そのほかの項目', section: 'closed', id: 'more' },
    { key: 'yearInService', label: '会計年度（3年周期の何年目）', type: 'number', dynHint: true },
    { key: 'account', label: '会計' },
    { key: 'budgetCode', label: '予算科目', hint: '所属（課）＋款項目コード（例：総務課-20106000115）' },
    { key: 'serviceStart', label: '勤続開始日（途中で途切れた場合など）', type: 'date', hint: '空欄なら任用履歴→職員名簿の採用日の順で自動計算（年休に使用）' },
    { key: 'fullTimeStart', label: 'フルタイム継続開始日（履歴がない場合）', type: 'date', hint: '空欄なら任用履歴から自動計算（退手・共済の切替に使用）' },
    { key: 'note', label: '備考', type: 'textarea', full: true },
    ...(isNew ? [] : [{ key: 'canceled', label: 'この任用を取り消す（記録は残す）', type: 'checkbox', full: true }]),
  ];
}
/** フォームの値から任用レコードを組み立てる */
function appointFromForm(v, base) {
  const rec = { ...(base || { id: C.uid('ap'), renewals: [], createdAt: new Date().toISOString() }), ...v };
  C.applyKubun(rec, v.kubun);
  delete rec.kubun;
  rec.fiscalYear = v.start ? C.fiscalYearOf(v.start) : '';
  rec.status = v.canceled ? 'canceled' : '';
  delete rec.canceled;
  delete rec.kamokuSel;
  return rec;
}
/** 市マニュアルに基づく判定結果（フォーム下部に表示） */
function judgeAppointment(rec) {
  const s = DATA.settings;
  const tmp = { ...DATA, appointments: DATA.appointments.filter((a) => a.id !== rec.id).concat([rec]) };
  const calc = C.calcPay(rec, s);
  const bonus = C.bonusEligibility(rec, s);
  const soc = rec.staffId ? C.suggestSocialIns(tmp, rec, s) : null;
  const emp = rec.staffId ? C.suggestEmpIns(tmp, rec, s) : null;
  const sw = rec.staffId ? C.fullTimeSwitchDates(tmp, rec, s) : null;
  const md = (iso) => { const d = C.parseISO(iso); return d ? `${d.getMonth() + 1}/${d.getDate()}` : ''; };
  return {
    payAmount: calc,
    payDay: C.expectedPayDay(rec),
    commuteDay: C.expectedPayDay(rec),
    bonus,
    socialIns: soc ? soc.value : null,
    socialNote: soc && !soc.sure ? soc.note : '',
    empIns: emp ? emp.value : null,
    kyosaiSwitch: sw ? md(sw.kyosai) : null,
    taishuSwitch: sw ? md(sw.taishu) : null,
    sw,
    health: C.healthCheckRequired(rec, s),
    leave: rec.staffId ? C.annualLeaveInfo(tmp, rec, s) : null,
    annualLeave: rec.staffId ? C.annualLeaveDays(tmp, rec, s) : null,
    serviceYears: rec.staffId ? C.continuousServiceYears(tmp, rec) : null,
    service: rec.staffId ? C.serviceStartOf(tmp, rec, false) : null,
    publicFy: rec.staffId ? C.publicRecruitFy(tmp, rec, s) : null,
    year: rec.staffId ? C.yearInServiceOf(tmp, rec) : null,
  };
}
function judgeHtml(j) {
  const v = (x, unit = '') => (x == null || x === '' ? '<span class="muted">判定不可（入力不足）</span>' : `<strong>${escapeHtml(typeof x === 'number' ? x.toLocaleString('ja-JP') : x)}${unit}</strong>`);
  return `<div class="judge-box"><h4>市マニュアルによる判定</h4><dl class="kv">
    <dt>給料・報酬額（算定式）</dt><dd>${v(j.payAmount, '円')} <small class="muted">第Ⅲ章</small></dd>
    <dt>給料・報酬／通勤手当の支給日</dt><dd>${v(j.payDay)} <small class="muted">第Ⅲ章3</small></dd>
    <dt>期末手当</dt><dd>${v(j.bonus)} <small class="muted">第Ⅳ章10（6か月以上かつ週15.5時間以上）</small></dd>
    <dt>年休（付与日数）</dt><dd>${j.leave && !j.leave.granted ? `<strong>付与しない</strong> <small class="muted">${escapeHtml(j.leave.reason)}</small>` : v(j.annualLeave, '日')}${j.leave && j.leave.granted && j.leave.reason ? ` <small class="warn-text">${escapeHtml(j.leave.reason)}</small>` : ''} <small class="muted">第Ⅴ章1（継続勤務年数${j.serviceYears == null ? '—' : j.serviceYears === 0 ? '：任用の日' : `：${j.serviceYears}年`}。繰越分は含まない）</small></dd>
    <dt>社会保険（任用開始時）</dt><dd>${v(j.socialIns)} ${j.socialNote ? `<small class="warn-text">${escapeHtml(j.socialNote)}</small>` : ''} <small class="muted">第Ⅶ章1</small></dd>
    <dt>雇保／退手（任用開始時）</dt><dd>${v(j.empIns)} <small class="muted">第Ⅶ章2</small></dd>
    ${j.sw ? `<dt>フルタイム継続開始日</dt><dd>${j.sw.serviceStart}${j.sw.estimated ? '（年目から推定）' : ''}</dd>
      <dt>雇保→退手 切替</dt><dd><strong>${j.sw.taishu}</strong> <small class="muted">必要日数以上の月が引き続いて${DATA.settings.taishuMonths}月を超えた日（総合事務組合 退職手当支給条例第2条）</small></dd>
      <dt>健保→共済 切替</dt><dd><strong>${j.sw.kyosai}</strong> <small class="muted">必要日数以上の月が引き続き${DATA.settings.kyosaiMonths}月を超えた日（【国】地方公務員等共済組合法）</small></dd>
      <dt>数え方</dt><dd><small>${escapeHtml(switchExplain(j.sw))}</small></dd>` : ''}
    <dt>健康診断・ストレスチェック</dt><dd>${j.health ? '<strong>対象</strong>' : '対象外'} <small class="muted">第Ⅶ章4（任用1年かつ週29時間以上）</small></dd>
    <dt>勤続（継続勤務）</dt><dd>${j.service ? `${j.service.date}から${j.service.manual ? '（入力値）' : j.service.source === 'jinji' ? '（人事システムの任用から）' : j.service.source === 'roster' ? '（職員名簿の採用日から）' : j.service.estimated ? '（年目から推定）' : ''}・継続勤務年数 ${j.serviceYears === 0 ? '任用の日' : `${j.serviceYears}年`}` : '—'} <small class="muted">公募をまたいでも切れ目がなければ通算（年休・退手・共済に使用）</small></dd>
    <dt>3年周期の年目（公募の判断）</dt><dd>${j.year ? `${j.year}年目` : '—'}${j.publicFy ? `・<strong>${C.toWarekiShort(C.fiscalYearStart(j.publicFy)).replace(/\.1$/, '')}に公募</strong>` : ''} <small class="muted">第Ⅷ章2（公募で1年目に戻る）</small></dd>
  </dl>
  <button type="button" class="btn-secondary" id="judge-apply">判定結果を入力欄に反映</button>
  <small class="muted">（給料・報酬額、支給日、期末手当、年休、社会保険、雇保/退手、切替時期を上書きします）</small></div>`;
}
/**
 * 任用の登録・編集フォーム。
 * - 職員を選ぶと前回の任用を引き継ぐ（新規登録のみ）
 * - 判定で決まる項目は自動で入れる（書き換えた項目は手入力として扱い、自動では変えない）
 * - よく変わる項目だけを上に、残りは折りたたみ
 * preset：最初から入れておく値（引き継ぎで上書きしない）。opts.seq：続けて登録の何人目か
 */
function openAppointForm(appt, preset = {}, opts = {}) {
  if (!DATA.staff.length) { startNewHire(); return; }
  const isNew = !appt;
  const fy = currentFy();
  const S = DATA.settings;
  const { onSaved, ...presetValues } = preset;
  const values = appt ? { ...appt, kubun: C.kubunOf(appt), canceled: appt.status === 'canceled' } : {
    recruitMethod: 'public', kubun: 'part_monthly', start: C.fiscalYearStart(fy), end: C.fiscalYearEnd(fy), ...presetValues,
  };
  if (isNew && !presetValues.kubun && (presetValues.type || presetValues.payType)) values.kubun = C.kubunOf(presetValues);
  // 引き継ぎで上書きしない項目（最初から値が渡されたもの。任用期間・区分の既定値は除く）
  const protectedKeys = new Set(Object.keys(presetValues).filter((k) => presetValues[k] !== '' && presetValues[k] != null && !['start', 'end'].includes(k)));
  if (presetValues.type || presetValues.payType) protectedKeys.add('kubun');
  // 新規採用の②：この職員・この年度の下書きがあれば、入力した所から続ける（別の職員・別の年度の下書きは使わない）
  const hireStaffId = opts.flow && isNew ? values.staffId : '';
  let hireGuard = null;
  let restoredDraft = null;
  let draftKey = null;
  if (hireStaffId) {
    const d = hireDraftOf(hireStaffId, values.start ? C.fiscalYearOf(values.start) : fy);
    if (d) {
      restoredDraft = d;
      draftKey = C.hireDraftKey(d.staffId, d.fy);
      Object.assign(values, d.values, { staffId: hireStaffId });
      // 下書きにある項目は、空欄に直したものも含めて最新の入力として扱う（引き継ぎで上書きしない）
      Object.keys(d.values).forEach((k) => protectedKeys.add(k));
    }
  }
  const formFy = values.start ? C.fiscalYearOf(values.start) : fy;
  values.kamokuSel = (C.kamokuOfAppointment(DATA, values) || {}).id || '';
  const sugg = appointSuggestions();
  let form;
  const onNewStaff = (q) => {
    const keep = form.collect();
    delete keep.staffId;
    const pre = /^\d+$/.test(q.trim()) ? { number: q.trim() } : { name: q.trim() };
    openStaffForm(null, (st) => setTimeout(() => openAppointForm(null, { ...keep, staffId: st.id, onSaved }, opts)), pre);
  };
  const fields = appointFields(formFy, values, sugg, { isNew, onNewStaff });
  const staffField = fields.find((f) => f.key === 'staffId');
  const trySave = (v, force) => {
    const rec = appointFromForm(v, appt);
    const issues = C.validateAppointment(rec, DATA, S);
    const errors = issues.filter((i) => i.level === 'error');
    if (errors.length && !rec.status) return issuesHtml(issues);
    const warns = issues.filter((i) => i.level === 'warn');
    if (warns.length && !force) {
      return `${issuesHtml(warns)}<p class="hint">内容を確認のうえ、このまま保存する場合は下のボタンを押してください。</p>
        <button type="button" class="btn-secondary" id="modal-force">確認したのでこのまま保存</button>`;
    }
    if (hireStaffId) {
      // 新規採用②の本登録：保存できたときだけ成功（下書きを消し ③へ）。保存に失敗したら追加を取り消し、入力と下書きを残して画面の中で知らせる
      const prevSaved = dataSaved;
      DATA.appointments.push(rec);
      modalGuard = null;
      if (!saveData({ quiet: true })) {
        const i = DATA.appointments.indexOf(rec);
        if (i >= 0) DATA.appointments.splice(i, 1);
        dataSaved = prevSaved;
        renderAll();
        const key = saveHireDraft(hireStaffId, v, fy, draftKey);
        if (key) draftKey = key;
        modalGuard = hireGuard;
        if (hireGuard) hireGuard.markFailed();
        return hireSaveFailHtml(!!key, 'もう一度登録する', 1);
      }
      document.querySelector('.hire-resume-hint')?.remove();
      dropHireDraftKeys([draftKey, C.hireDraftKey(hireStaffId, C.fiscalYearOf(rec.start))]);
      if (onSaved) onSaved(rec);
      showToast(`任用を登録しました（${staffName(rec.staffId)}）`);
      return undefined;
    }
    document.querySelector('.hire-resume-hint')?.remove();
    const appointments = isNew ? [...DATA.appointments, rec] : DATA.appointments.map(a => a === appt ? rec : a);
    if (writeStore({ ...DATA, appointments }) !== 'ok') {
      return `<p class="hire-save-fail" role="alert">任用を保存できませんでした。${escapeHtml(saveFailText())}入力内容は残っています。</p>`;
    }
    if (isNew) DATA.appointments.push(rec);
    else Object.assign(appt, rec);
    dataSaved = true;
    if (onSaved) onSaved(rec);
    renderAll();
    showToast(`${isNew ? '任用を登録しました' : '任用を更新しました'}（${staffName(rec.staffId)}）`);
    return undefined;
  };
  const next = (v) => setTimeout(() => openAppointForm(null, { start: v.start, end: v.end }, { seq: (opts.seq || 1) + 1 }), 0);
  const title = opts.flow ? `新規採用 ②任用の登録：${staffLabel(values.staffId)}` : isNew ? `任用を登録${opts.seq > 1 ? `（続けて登録：${opts.seq}人目）` : ''}` : `任用を編集：${staffLabel(appt.staffId)}`;
  // 確認後の保存（「確認したのでこのまま保存」）と、保存に失敗したときの「もう一度登録する」
  const bindRetry = (alt) => setTimeout(() => {
    const again = () => {
      const v2 = form.collect();
      const r2 = trySave(v2, true);
      if (r2 === undefined) { closeModal(); if (alt) next(v2); return; }
      const box = document.getElementById('modal-errors');
      box.innerHTML = r2;
      box.scrollIntoView({ block: 'center' });
      bindRetry(alt);
    };
    ['modal-force', 'hire-retry'].forEach((id) => { const b = document.getElementById(id); if (b) b.onclick = again; });
    const fail = document.querySelector('#modal-errors .hire-save-fail');
    if (fail) fail.scrollIntoView({ block: 'center' });
  });
  form = openForm(title, fields, values, (v, { alt }) => {
    const res = trySave(v, false);
    if (typeof res === 'string') bindRetry(alt);
    else if (alt) next(v);
    return res;
  }, {
    wide: true,
    before: `${opts.flow ? `${hireFlowBar(2)}<p class="hire-resume-hint">① 職員台帳には登録済みです。途中で閉じるときは、入力を<strong>下書き</strong>としてこの端末に残せます（「任用の登録を再開」または職員台帳の「②任用を登録」から続けられます）。</p><div id="draft-note"></div><p class="hint">所属・業務内容・任用期間・勤務時間・報酬を入れてください。社会保険・雇保／退手は勤務時間などから自動で判定し、次の画面（③資格取得手続）の説明に使います。</p>` : ''}<div id="carry-note"></div>`,
    after: '<div id="judge-area"></div>',
    submitLabel: opts.flow ? '登録して ③資格取得手続へ' : isNew ? '登録する' : '保存する',
    altSubmitLabel: isNew && !opts.flow ? '登録して続けて入力' : '',
  });

  const el = (k) => document.getElementById(`f-${k}`);
  if (appt?.retireType) {
    el('end').readOnly = true;
    el('end').insertAdjacentHTML('afterend', '<small class="warn-text">退職登録済みです。日付は任用一覧の「退職の確認」で訂正してください。</small>');
  }
  const AUTO = C.AUTO_FIELDS;
  const mode = {};
  const touched = new Set();
  const snapshot = {};
  ['recruitMethod', 'yearInService', 'kubun', ...C.CARRY_FIELDS].forEach((k) => { if (el(k)) snapshot[k] = el(k).value; });
  let carried = null; // 引き継いだ前回の任用（{ base, draft, keys }）
  const rec = () => appointFromForm(form.collect(), appt);
  const setVal = (k, v) => {
    const e = el(k);
    if (!e) return;
    const val = v == null ? '' : String(v);
    if (e.tagName === 'SELECT' && val !== '' && ![...e.options].some((o) => o.value === val)) e.add(new Option(val, val));
    e.value = val;
  };
  const same = (a, b) => String(a == null ? '' : a) === String(b == null ? '' : b);
  const fmt = (k, v) => (v === '' || v == null ? '空欄' : k === 'payAmount' ? `${Number(v).toLocaleString('ja-JP')}円` : k === 'annualLeave' ? `${v}日` : String(v));

  // 判定項目の初期状態：新規は空欄・判定どおりなら自動、編集は判定どおりの値だけ自動
  const av0 = C.appointmentAutoValues(DATA, rec(), S);
  for (const k of AUTO) {
    const cur = el(k).value;
    mode[k] = (cur === '' && isNew) || (cur !== '' && av0[k] != null && same(cur, av0[k])) ? 'auto' : 'manual';
  }

  /* ---------- 所属・科目・候補 ---------- */
  const setList = (k, arr) => { const dl = document.getElementById(`dl-${k}`); if (dl) dl.innerHTML = arr.map((x) => `<option value="${escapeHtml(x)}">`).join(''); };
  const rebuildKamoku = () => {
    const sel = el('kamokuSel');
    const cur = sel.value;
    const f = el('start').value ? C.fiscalYearOf(el('start').value) : fy;
    sel.innerHTML = kamokuOptions(f, el('deptCode').value).map(([v, l]) => `<option value="${escapeHtml(v)}">${escapeHtml(l)}</option>`).join('');
    const match = C.kamokuOfAppointment(DATA, { start: el('start').value, budgetCode: el('budgetCode').value, dept: el('dept').value, deptCode: el('deptCode').value });
    sel.value = [...sel.options].some((o) => o.value === cur) ? cur : (match ? match.id : '');
  };
  const syncKamoku = () => {
    const ok = ['full', 'part_monthly'].includes(el('kubun').value);
    ['kamokuSel', 'account', 'budgetCode'].forEach((k) => { el(k).disabled = !ok; });
    if (!ok) el('kamokuSel').value = '';
  };
  const show = (k, on) => { const w = document.getElementById(`wrap-${k}`); if (w) w.style.display = on ? '' : 'none'; };
  const hasTables = (DATA.salaryTables || []).length > 0;
  const syncSalary = () => {
    const on = hasTables || el('salaryTable').value !== '';
    ['salaryTable', 'salaryGrade', 'salaryStep'].forEach((k) => show(k, on));
    const r = rec();
    const asOf = C.salaryAsOf(r, todayISO());
    const v = C.salaryVersionAt(DATA, asOf);
    const amt = C.salaryAmount(DATA, r, asOf);
    const sh = document.getElementById('hint-salaryStep');
    const bh = document.getElementById('hint-baseAmount');
    const baseHint = '給料・報酬額の算定に使います（月額パートは基礎額×週時間÷フルの時間）';
    if (!C.hasSalaryRef(r)) {
      sh.textContent = on ? '給料表・級・号を選ぶと、基礎額が給料表から入ります' : '';
      bh.textContent = hasTables ? `${baseHint}。給料表の額にするときは、給料表・級・号を選んでください` : `${baseHint}。「設定・バックアップ」で給料表を取り込むと、表・級・号から入ります`;
      return;
    }
    if (!v) { sh.textContent = `${C.formatDateJa(asOf)}に適用される給料表がありません`; bh.textContent = baseHint; return; }
    sh.textContent = amt == null ? `給料表（${C.toWarekiShort(v.effective)}適用）にこの級号はありません` : `給料表（${C.toWarekiShort(v.effective)}適用）：${yen(amt)}`;
    bh.innerHTML = amt != null && !same(el('baseAmount').value, amt)
      ? `給料表の額（${escapeHtml(yen(amt))}）と違います <button type="button" class="link-btn" id="base-from-table">給料表の額にする</button>`
      : escapeHtml(`${baseHint}（給料表から）`);
    const bt = document.getElementById('base-from-table');
    if (bt) bt.onclick = () => { setVal('baseAmount', amt); touched.delete('baseAmount'); refresh(); };
  };
  // 給料表・級・号を変えたら、基礎額を給料表の額にする
  const baseFromTable = () => {
    const r = rec();
    const amt = C.salaryAmount(DATA, r, C.salaryAsOf(r, todayISO()));
    if (amt != null) { setVal('baseAmount', amt); touched.delete('baseAmount'); }
  };
  const syncVisibility = () => {
    const kb = el('kubun').value;
    const dayHour = kb === 'part_daily' || kb === 'part_hourly';
    show('weeklyDays', dayHour || el('weeklyDays').value !== '');
    show('annualWorkDays', dayHour || el('annualWorkDays').value !== '');
    show('hoursText', dayHour || el('hoursText').value !== '');
    show('hoikushiCheck', /保育/.test(el('title').value) || el('hoikushiCheck').value !== '');
    show('kyosaiSwitch', kb === 'full' || el('kyosaiSwitch').value !== '');
    show('taishuSwitch', kb === 'full' || el('taishuSwitch').value !== '');
  };

  /* ---------- 判定値の自動入力 ---------- */
  let lastJ = null;
  const applyAuto = () => {
    const r = rec();
    const av = C.appointmentAutoValues(DATA, r, S);
    for (const k of AUTO) if (mode[k] === 'auto' && av[k] != null) setVal(k, av[k]);
    const r2 = rec();
    lastJ = judgeAppointment(r2);
    for (const k of AUTO) {
      const cur = el(k).value;
      const badge = document.getElementById(`badge-${k}`);
      const hint = document.getElementById(`hint-${k}`);
      if (badge) badge.innerHTML = mode[k] === 'auto' ? '<span class="ab ab-auto">自動</span>' : '<span class="ab ab-manual">手入力</span>';
      if (!hint) continue;
      let h = '';
      if (mode[k] === 'auto' && av[k] == null) h = '判定できません（区分・任用期間・勤務時間を確認）';
      else if (k === 'annualLeave' && lastJ.leave && !lastJ.leave.granted) h = `付与しない：${lastJ.leave.reason}`;
      else if (k === 'socialIns' && lastJ.socialNote) h = lastJ.socialNote;
      if (mode[k] === 'manual' && av[k] != null && !same(cur, av[k])) {
        h = `判定：${escapeHtml(fmt(k, av[k]))} <button type="button" class="link-btn" data-auto-reset="${k}">判定どおりにする</button>`;
      } else h = escapeHtml(h);
      hint.innerHTML = h;
    }
    document.getElementById('judge-area').innerHTML = judgeHtml(lastJ);
    const apply = document.getElementById('judge-apply');
    apply.textContent = 'すべて判定どおりにする';
    apply.nextElementSibling.textContent = '（手入力にした項目も含めて、判定で決まる項目をすべて自動に戻します）';
    apply.onclick = () => { AUTO.forEach((k) => { mode[k] = 'auto'; }); refresh(); };
  };
  const updateSummaries = () => {
    const v = (k) => el(k).value;
    const manual = AUTO.filter((k) => mode[k] === 'manual').length;
    const sw = [v('kyosaiSwitch') ? `共済 ${v('kyosaiSwitch')}〜` : '', v('taishuSwitch') ? `退手 ${v('taishuSwitch')}〜` : ''].filter(Boolean).join('・');
    document.getElementById('sum-auto').textContent = [
      v('payDay') || '支給日：未定', `期末 ${v('bonus') || '—'}`, v('annualLeave') !== '' ? `年休 ${v('annualLeave')}日` : '年休なし',
      `${v('socialIns') || '社保未定'}／${v('empIns') || '雇保未定'}${sw ? `（${sw}）` : ''}`,
    ].join('・') + (manual ? `　手入力 ${manual}項目` : '');
    const y = v('yearInService') || (lastJ && lastJ.year);
    document.getElementById('sum-more').textContent = [y ? `${y}年目` : '', v('budgetCode') ? `予算科目 ${v('budgetCode')}` : '', v('serviceStart') ? `勤続 ${v('serviceStart')}〜` : '', v('note') ? '備考あり' : ''].filter(Boolean).join('・');
    const st = el('start').value;
    const endHint = document.getElementById('hint-end');
    if (endHint) endHint.textContent = st ? `${C.fyLabel(C.fiscalYearOf(st))}の末日（${C.formatDateJa(C.fiscalYearEnd(C.fiscalYearOf(st)))}）まで` : '開始日の属する会計年度の3月31日まで';
    const yh = document.getElementById('hint-yearInService');
    if (yh) yh.textContent = `空欄なら任用履歴から自動計算。公募で1年目に戻る${lastJ && lastJ.year ? `（現在の判定：${lastJ.year}年目${lastJ.publicFy ? `・${fyShort(lastJ.publicFy)}年度に公募` : ''}）` : ''}`;
  };

  /* ---------- 前回の任用の引き継ぎ ---------- */
  const carryKeys = ['recruitMethod', 'yearInService', 'kubun', ...C.CARRY_FIELDS.filter((k) => !['type', 'payType'].includes(k))];
  const canSet = (k) => !touched.has(k) && !protectedKeys.has(k);
  const restoreCarry = () => {
    if (!carried) return;
    for (const k of carried.keys) if (canSet(k)) setVal(k, snapshot[k]);
    carried = null;
  };
  const doCarry = () => {
    const note = document.getElementById('carry-note');
    const sid = el('staffId').value;
    if (!isNew) { note.innerHTML = ''; return; }
    restoreCarry();
    if (!sid) { note.innerHTML = ''; refresh(); return; }
    const start = el('start').value || C.fiscalYearStart(fy);
    const recruit = touched.has('recruitMethod') || protectedKeys.has('recruitMethod') ? el('recruitMethod').value : undefined;
    const c = C.carryOverAppointment(DATA, sid, { start, end: el('end').value, recruitMethod: recruit }, S);
    const dup = DATA.appointments.find((a) => a.staffId === sid && a.status !== 'canceled' && a.start && C.fiscalYearOf(a.start) === C.fiscalYearOf(start));
    const dupHtml = dup ? `<div class="carry-note warn">この職員は${C.fyLabel(C.fiscalYearOf(start))}の任用が登録済みです（${escapeHtml(dup.dept)}・${escapeHtml(dup.title)}、${C.toWarekiShort(dup.start)}〜${C.toWarekiShort(dup.end)}）。年度途中の所属替えなどでなければ、その任用を編集してください。
      <button type="button" class="btn-small" id="carry-open-dup">その任用を開く</button></div>` : '';
    if (!c) {
      if (canSet('recruitMethod')) setVal('recruitMethod', 'public');
      if (canSet('yearInService')) setVal('yearInService', 1);
      carried = { keys: ['recruitMethod', 'yearInService'] };
      note.innerHTML = `${dupHtml}<div class="carry-note new">この職員の任用はまだありません（<strong>新規採用</strong>：公募・1年目）。所属・業務内容・区分・勤務時間を入力してください。</div>`;
    } else {
      const d = { ...c.draft, kubun: C.kubunOf(c.draft) };
      const keys = [];
      for (const k of carryKeys) {
        if (!canSet(k) || !el(k)) continue;
        setVal(k, d[k] != null ? d[k] : snapshot[k]);
        keys.push(k);
        if (AUTO.includes(k)) mode[k] = 'carry';
      }
      carried = { base: c.base, draft: c.draft, keys };
      // 引き継いだ報酬額・支給日などは、判定と同じなら自動、違えば手入力として扱う
      const av = C.appointmentAutoValues(DATA, rec(), S);
      for (const k of AUTO) if (mode[k] === 'carry') mode[k] = el(k).value === '' || (av[k] != null && same(el(k).value, av[k])) ? 'auto' : 'manual';
      rebuildKamoku();
      const b = c.base;
      const gap = c.gapDays != null && c.gapDays > 1 ? `<br><span class="warn-text">前回の任用（${C.toWarekiShort(b.end)}まで）から${c.gapDays - 1}日あいています。勤続・年目を確認してください。</span>` : '';
      const over = c.overLimit && el('recruitMethod').value === 'public' ? `<br><strong>${el('yearInService').value === '1' ? '年目が上限を超えるため「公募」（1年目）にしています。' : ''}</strong>` : '';
      note.innerHTML = `${dupHtml}<div class="carry-note">前回の任用 <strong>${C.toWarekiShort(b.start)}〜${C.toWarekiShort(b.end)}　${escapeHtml(b.dept || '')}・${escapeHtml(b.title || '')}・${C.KUBUN_LABEL[C.kubunOf(b)]}${C.hoursOf(b) ? `・週${C.hoursOf(b)}時間` : ''}</strong> から、所属・業務内容・勤務時間・報酬などを引き継ぎました。<strong>変わったところだけ直してください。</strong>
        （${C.RECRUIT_LABEL[el('recruitMethod').value] || ''}・${el('yearInService').value}年目）${over}${gap}
        <button type="button" class="btn-small" id="carry-undo">引き継ぎを取り消す</button></div>`;
      document.getElementById('carry-undo').onclick = () => {
        restoreCarry();
        AUTO.forEach((k) => { if (mode[k] === 'manual' && !touched.has(k)) mode[k] = 'auto'; });
        note.innerHTML = '<div class="carry-note muted">引き継ぎを取り消しました。もう一度引き継ぐときは、職員を選び直してください。</div>';
        refresh();
      };
    }
    const od = document.getElementById('carry-open-dup');
    if (od) od.onclick = () => { closeModal(); openAppointForm(dup); };
    refresh();
  };
  // 採用方法・開始日を変えたら、引き継いだ年目を合わせる
  const recalcYear = () => {
    if (!carried || !carried.base || !canSet('yearInService')) return;
    const c = C.carryOverAppointment(DATA, el('staffId').value, { start: el('start').value, end: el('end').value, recruitMethod: el('recruitMethod').value }, S);
    if (c) setVal('yearInService', c.draft.yearInService);
  };

  /* ---------- 同じ所属・業務内容の任用を参考にする（新規採用のとき） ---------- */
  const similarBox = document.createElement('div');
  similarBox.className = 'full';
  similarBox.id = 'similar-note';
  document.querySelector('#sec-work .form-sec-body').prepend(similarBox);
  const updateSimilar = () => {
    similarBox.innerHTML = '';
    if (!isNew || (carried && carried.base)) return;
    const dept = searchKey(el('dept').value);
    const ttl = searchKey(el('title').value);
    if (!dept || !ttl) return;
    const ref = DATA.appointments.filter((a) => a.status !== 'canceled' && a.start && searchKey(a.dept) === dept && searchKey(a.title) === ttl)
      .sort((a, b) => (a.start < b.start ? 1 : -1))[0];
    if (!ref) return;
    const differs = !same(el('kubun').value, C.kubunOf(ref)) || !same(el('weeklyHours').value, ref.weeklyHours) || !same(el('payAmount').value, ref.payAmount);
    if (!differs) return;
    similarBox.innerHTML = `<div class="carry-note">同じ所属・業務内容の任用があります：<strong>${escapeHtml(staffLabel(ref.staffId))}さん（${fyShort(C.fiscalYearOf(ref.start))}年度）　${C.KUBUN_LABEL[C.kubunOf(ref)]}${C.hoursOf(ref) ? `・週${C.hoursOf(ref)}時間` : ''}${ref.payAmount ? `・${Number(ref.payAmount).toLocaleString('ja-JP')}円` : ''}</strong>
      <button type="button" class="btn-small" id="similar-apply">区分・勤務時間・報酬などをこれに合わせる</button></div>`;
    document.getElementById('similar-apply').onclick = () => {
      setVal('kubun', C.kubunOf(ref));
      ['weeklyHours', 'weeklyDays', 'hoursText', 'annualWorkDays', 'baseAmount', 'payAmount', 'payDay', 'commuteDay', 'bonus', 'leaveGrant'].forEach((k) => setVal(k, ref[k]));
      if (!el('workplace').value) setVal('workplace', ref.workplace);
      if (!el('budgetCode').value && ref.budgetCode) { setVal('account', ref.account); setVal('budgetCode', ref.budgetCode); }
      const av = C.appointmentAutoValues(DATA, rec(), S);
      ['payAmount', 'payDay', 'commuteDay', 'bonus'].forEach((k) => { mode[k] = el(k).value === '' || (av[k] != null && same(el(k).value, av[k])) ? 'auto' : 'manual'; });
      rebuildKamoku();
      refresh();
    };
  };

  /* ---------- 入力のたびに更新 ---------- */
  const refresh = () => {
    syncKamoku();
    syncVisibility();
    syncSalary();
    applyAuto();
    updateSummaries();
    updateSimilar();
  };
  const formEl = document.getElementById('modal-form');
  const keyOf = (t) => (t && t.id && t.id.startsWith('f-') ? t.id.slice(2).replace(/-q$/, '') : '');
  let timer = null;
  formEl.addEventListener('input', (e) => {
    const k = keyOf(e.target);
    if (!k || k === 'staffId') return;
    touched.add(k);
    if (AUTO.includes(k)) mode[k] = 'manual';
    clearTimeout(timer);
    timer = setTimeout(refresh, 300);
  });
  formEl.addEventListener('change', (e) => {
    if (/-q$/.test(e.target.id || '')) return; // 職員の検索欄（選んだときは hidden の change で処理）
    const k = keyOf(e.target);
    clearTimeout(timer);
    if (k === 'staffId') { doCarry(); return; }
    if (k === 'start') {
      const st = el('start').value;
      const en = el('end').value;
      // 終了日は開始日の年度末に合わせる（手で変えていない場合、または年度が合わない場合）
      if (st && (!touched.has('end') || !en || en < st || C.fiscalYearOf(en) !== C.fiscalYearOf(st))) setVal('end', C.fiscalYearEnd(C.fiscalYearOf(st)));
      recalcYear();
      rebuildKamoku();
    }
    if (k === 'recruitMethod') recalcYear();
    if (k === 'salaryTable' || k === 'salaryGrade' || k === 'salaryStep' || k === 'start') baseFromTable();
    if (k === 'deptCode') {
      const name = sugg.deptByCode.get(el('deptCode').value.trim());
      if (name && (!el('dept').value || !touched.has('dept'))) setVal('dept', name);
    }
    if (k === 'dept') {
      const code = sugg.codeByDept.get(el('dept').value.trim());
      if (code && !el('deptCode').value) setVal('deptCode', code);
    }
    if (k === 'deptCode' || k === 'dept') {
      setList('title', sugg.titlesFor(el('dept').value.trim()));
      setList('workplace', sugg.placesFor(el('dept').value.trim()));
      rebuildKamoku();
    }
    if (k === 'weeklyHours') {
      // 勤務時間がフルタイムの時間ならフルに、フル以外の時間ならパート(月額)に合わせる
      const h = Number(el('weeklyHours').value);
      if (h > 0 && h === Number(S.fullTimeWeeklyHours)) setVal('kubun', 'full');
      else if (h > 0 && el('kubun').value === 'full') setVal('kubun', 'part_monthly');
    }
    if (k === 'kamokuSel') {
      const km = DATA.kamoku.find((x) => x.id === el('kamokuSel').value);
      if (km) {
        setVal('account', km.account || '');
        setVal('budgetCode', C.kamokuKey(km));
        if (!el('deptCode').value) setVal('deptCode', km.deptCode || '');
        if (!el('dept').value) setVal('dept', km.dept || '');
      }
    }
    refresh();
  });
  formEl.addEventListener('click', (e) => {
    const b = e.target.closest('[data-auto-reset]');
    if (!b) return;
    mode[b.dataset.autoReset] = 'auto';
    touched.delete(b.dataset.autoReset);
    refresh();
  });

  if (!isNew && (appt.payHistory || []).length) {
    document.getElementById('carry-note').innerHTML = `<div class="carry-note muted">給与改定の履歴：${appt.payHistory.map((h) => `${C.toWarekiShort(h.effective)}適用 基礎額 ${yen(h.oldBase) || '—'}→${yen(h.newBase)}${h.oldPay !== h.newPay ? `・給料/報酬 ${yen(h.oldPay) || '—'}→${yen(h.newPay)}` : ''}`).join('／')}</div>`;
  }
  if (isNew && el('staffId').value) doCarry();
  else refresh();
  if (hireStaffId) setupHireDraft();
  /** 新規採用の②：下書きの自動保存と、閉じる前の確認 */
  function setupHireDraft() {
    // 職員は①で決まっているので選び直せないようにする（別の人の下書きが混ざらないように）
    const q = document.getElementById('f-staffId-q');
    if (q) { q.readOnly = true; q.title = '新規採用の②では職員を変えられません（①で登録した職員）'; }
    const snap = () => JSON.stringify(form.collect());
    const baseline = snap();
    let lastSaved = baseline; // 下書きに残した最後の内容（入力を初期値に戻したときも、残っている古い下書きを最新に直すため）
    let failed = false; // 本登録の保存に失敗した後は、変更がなくても閉じる前に確かめる
    const pendingSync = () => snap() !== lastSaved;
    const dirty = () => failed || snap() !== baseline || pendingSync();
    const saveNow = () => {
      const cur = form.collect();
      if (cur.staffId && cur.staffId !== hireStaffId) return false;
      const s = JSON.stringify(cur);
      // 下書きがなかった人がすべて元に戻したら、空の下書きは数えない。
      if (!restoredDraft && !failed && s === baseline) {
        if (draftKey && !dropHireDraftKeys([draftKey])) { showDraftStatus(false); return false; }
        draftKey = null;
        lastSaved = s;
        document.getElementById('draft-save-status')?.remove();
        return true;
      }
      const key = saveHireDraft(hireStaffId, cur, fy, draftKey);
      if (key) { draftKey = key; lastSaved = s; }
      return !!key;
    };
    const note = document.getElementById('draft-note');
    if (note && restoredDraft) {
      note.innerHTML = `<div class="carry-note draft">下書きを復元しました（${escapeHtml(draftTime(restoredDraft))} 保存）。入力した所から続けてください。
        <button type="button" class="btn-small" id="draft-discard">下書きを破棄して最初から</button></div>`;
      document.getElementById('draft-discard').onclick = () => {
        if (!confirm('この職員の下書きを消して、最初から入力し直しますか？（職員台帳の登録はそのままです）')) return;
        if (!dropHireDraftKeys([draftKey])) { alert('この端末の下書きを消せませんでした（ブラウザの保存領域を確認してください）。入力はこの画面に残しています。'); return; }
        closeModal(true);
        setTimeout(() => resumeHire(staffById(hireStaffId)));
      };
    }
    // 入力のたびに下書きを残す（画面の読み込み直し・ブラウザを閉じたときも入力が残る）
    let t = null;
    const auto = () => { clearTimeout(t); t = setTimeout(() => { if (modalGuard === guard && pendingSync()) saveNow(); }, 120); };
    formEl.addEventListener('input', auto);
    formEl.addEventListener('change', auto);
    const guard = {
      canClose: () => {
        // 入力直後に閉じても、最新の内容を下書きに合わせてから判断する（保存できなければ閉じる前の確認に進む）
        clearTimeout(t);
        if (pendingSync() && snap() === baseline) saveNow();
        if (!dirty()) return true;
        showCloseGuard({
          what: `${staffName(hireStaffId)}さんの②任用の登録の入力`,
          save: () => { const ok = saveNow(); if (ok) showToast(`下書きを保存しました（${staffName(hireStaffId)}）。「任用の登録を再開」または職員台帳の「②任用の登録を再開」から続けられます。`); return ok; },
          discard: () => discardHireDrafts([draftKey]),
        });
        return false;
      },
      autosave: () => { clearTimeout(t); return !pendingSync() || saveNow(); },
      markFailed: () => { failed = true; },
    };
    modalGuard = guard;
    hireGuard = guard;
  }
  // 新規は職員の検索欄から入力を始める（職員が決まっていれば所属から）
  setTimeout(() => {
    const first = isNew && !el('staffId').value ? document.getElementById('f-staffId-q') : null;
    if (first) first.focus();
  }, 0);
  return { staffField };
}
function openRenewForm(appt) {
  if (appt.retireType) return openRetireForm(appt);
  openForm(`任期の更新：${staffLabel(appt.staffId)}`, [
    { key: 'newEnd', label: '更新後の任期の終了日', type: 'date', required: true, hint: `現在：${appt.end}／${C.fyLabel(C.fiscalYearOf(appt.start))}の末日まで` },
    { key: 'date', label: '更新日', type: 'date', required: true },
    { key: 'reason', label: '更新理由（勤務実績の考慮など）', type: 'textarea', full: true },
  ], { newEnd: C.fiscalYearEnd(C.fiscalYearOf(appt.start)), date: todayISO() }, (v) => {
    const issues = C.validateRenewal(appt, v.newEnd);
    if (issues.some((i) => i.level === 'error')) return issuesHtml(issues);
    const next = { ...appt, end: v.newEnd };
    const other = C.validateAppointment(next, DATA, DATA.settings).filter((i) => i.level === 'error');
    if (other.length) return issuesHtml(other);
    next.renewals = (appt.renewals || []).concat([{ date: v.date, oldEnd: appt.end, newEnd: v.newEnd, reason: v.reason }]);
    const appointments = DATA.appointments.map(a => a === appt ? next : a);
    if (writeStore({ ...DATA, appointments }) !== 'ok') {
      return `<p class="error-text" role="alert">任期を更新できませんでした。${escapeHtml(saveFailText())}入力内容は残っています。</p>`;
    }
    Object.assign(appt, next);
    dataSaved = true;
    renderAll();
    showToast('任期を更新しました。');
    return undefined;
  }, { before: '<p class="hint">任期の更新は、同一会計年度内で任期を延長する場合に使います（【国】地方公務員法第22条の2）。翌年度の任用は「再度の任用」として新たに登録してください。</p>' });
}
/** 任用一覧の基準日（その年度の中。未指定・年度外なら今日、今日が年度外なら年度の初日か末日） */
function appointAsOf() {
  const fy = currentFy();
  const from = C.fiscalYearStart(fy);
  const to = C.fiscalYearEnd(fy);
  const el = document.getElementById('appoint-asof');
  let v = el.value;
  if (!v || v < from || v > to) {
    const t = todayISO();
    v = t < from ? from : t > to ? to : t;
    el.value = v;
  }
  el.min = from;
  el.max = to;
  return v;
}
function filteredAppointments() {
  const fy = currentFy();
  const t = appointAsOf();
  const q = searchKey(document.getElementById('appoint-search').value);
  const st = document.getElementById('appoint-status-filter').value;
  const kb = document.getElementById('appoint-kubun-filter').value;
  const issueOnly = document.getElementById('appoint-issue-only').checked;
  return DATA.appointments
    .filter((a) => a.start && C.fiscalYearOf(a.start) === fy)
    .filter((a) => !kb || C.kubunOf(a) === kb)
    .filter((a) => !q || [staffName(a.staffId), (staffById(a.staffId) || {}).number, a.dept, a.workplace, a.title, a.account, a.budgetCode,
      (C.kamokuOfAppointment(DATA, a) || {}).name, (C.kamokuOfAppointment(DATA, a) || {}).display].some((s) => searchKey(s).includes(q)))
    .map((a) => ({ a, status: C.appointmentStatus(a, t), issues: a.status === 'canceled' ? [] : C.validateAppointment(a, DATA, DATA.settings) }))
    .filter((x) => !st || x.status === st)
    .filter((x) => !issueOnly || x.issues.length)
    .sort((x, y) => String(x.a.deptCode || '').localeCompare(String(y.a.deptCode || '')) || String(x.a.dept).localeCompare(String(y.a.dept), 'ja')
      || String(staffName(x.a.staffId)).localeCompare(staffName(y.a.staffId), 'ja'));
}
/** 任用一覧（様式）の書き出し：基準日に在職している人だけ（既定）か、年度のすべての任用か */
function openAppointExport() {
  const fy = currentFy();
  const asOf = appointAsOf();
  const fyAppts = DATA.appointments.filter((a) => a.status !== 'canceled' && a.start && C.fiscalYearOf(a.start) === fy);
  const gone = fyAppts.map((a) => ({ a, svc: C.inServiceAt(DATA, a, asOf) })).filter((x) => !x.svc.ok);
  openModal('任用一覧（様式）で書き出す', `
    <p class="hint">決裁などに使うときは、<strong>基準日に在職している人だけ</strong>を書き出してください（退職済みの人・まだ採用前の人は入りません）。基準日は任用一覧の「基準日」で変えられます。</p>
    <div class="export-choice">
      <label><input type="radio" name="exp-range" value="asof" checked> <strong>${C.formatDateJa(asOf)}時点で在職している人</strong>（${fyAppts.length - gone.length}件）</label>
      <label><input type="radio" name="exp-range" value="all"> ${C.fyLabel(fy)}のすべての任用（退職済み・採用前を含む ${fyAppts.length}件）</label>
    </div>
    ${gone.length ? `<details class="gone-details" open><summary>${C.formatDateJa(asOf)}時点で除く人（${gone.length}件）</summary>
      ${tableHtml(['職員番号', '氏名', '所属', '任期', '理由'], gone.map(({ a, svc }) => `<tr class="row-muted">${staffNumberCell(a.staffId)}<td>${escapeHtml(staffName(a.staffId))}</td><td>${escapeHtml(a.dept || '')}</td><td>${C.toWarekiShort(a.start)}〜${C.toWarekiShort(a.end)}</td><td><span class="badge ${/採用前/.test(svc.reason) ? '' : 'warn'}">${escapeHtml(svc.reason)}</span></td></tr>`))}</details>` : '<p class="success-text">基準日時点で除く人はいません。</p>'}
    <div class="row-actions end modal-actions"><button type="button" class="btn-primary" id="btn-exp-run">書き出す</button></div>`, { wide: true });
  document.getElementById('btn-exp-run').onclick = () => {
    const all = document.querySelector('input[name="exp-range"]:checked').value === 'all';
    const rows = C.ninyoIchiranRows(DATA, fy, DATA.settings, all ? {} : { asOf });
    writeWorkbook(`${C.fyLabel(fy)}任用者一覧_${all ? '全任用' : `${C.toWarekiShort(asOf)}時点`}_${stamp()}.xlsx`, [{ name: 'Sheet1', rows }]);
    closeModal();
  };
}
/** 公募が必要になる年度（翌年度なら強調） */
function publicRecruitCell(a) {
  const pfy = C.publicRecruitFy(DATA, a, DATA.settings);
  if (pfy == null) return '<span class="muted">-</span>';
  const label = C.toWarekiShort(C.fiscalYearStart(pfy)).replace(/\.1$/, '');
  return pfy <= C.fiscalYearOf(a.start) + 1 ? `<span class="badge warn">${label}</span>` : label;
}
/** 勤続（継続勤務年数）。公募をまたいでも通算 */
function serviceCell(a) {
  const ss = C.serviceStartOf(DATA, a, false);
  if (!ss) return '<span class="muted">-</span>';
  const y = C.continuousServiceYears(DATA, a);
  const mark = ss.source === 'jinji' ? '<small class="muted" title="人事システムの任用（在職期間）から">人</small>' : ss.source === 'roster' ? '<small class="muted" title="職員名簿の採用日から通算">名</small>' : ss.estimated ? '<small class="muted" title="3年周期の年目から推定">推</small>' : '';
  return `<span title="${ss.date}から${ss.source === 'roster' ? '（名簿の採用日から）' : ss.estimated ? '（推定）' : ''}">${y === 0 ? '初年' : `${y}年`}${mark}</span>`;
}
function renderAppointments() { return C.withStaffIndex(DATA, renderAppointmentsBody); }
function renderAppointmentsBody() {
  const rows = filteredAppointments();
  // 基準日の表示と、基準日時点の人数（区分別）
  const asOf = appointAsOf();
  const isToday = asOf === todayISO();
  document.getElementById('appoint-asof-title').textContent = `（${C.formatDateJa(asOf)}時点）`;
  document.getElementById('appoint-asof-text').innerHTML = `<strong>${C.formatDateJa(asOf)}時点</strong>${isToday ? '（今日）' : ''}`;
  document.getElementById('appoint-asof-today').hidden = isToday;
  const fyAll = DATA.appointments.filter((a) => a.start && C.fiscalYearOf(a.start) === currentFy() && a.status !== 'canceled');
  const activeAt = fyAll.filter((a) => C.appointmentStatus(a, asOf) === 'active');
  const byKubun = (k) => new Set(activeAt.filter((a) => C.kubunOf(a) === k).map((a) => a.staffId)).size;
  const missing = C.rosterMissingList(DATA, todayISO());
  const ra = document.getElementById('appoint-roster-alert');
  if (ra) {
    ra.innerHTML = missing.length ? `<div class="years-alert roster-alert"><strong>最新の職員名簿（${C.toWarekiShort(DATA.rosterFullImportedAt || missing[0].staff.rosterMissing.at)}取込）に載っていない在職中の職員が ${missing.length}人 います。</strong>退職していれば退職を登録してください（このままだと一覧・照会・書き出しに入ります）。
      <button type="button" class="btn-primary" id="btn-roster-missing">名簿にいない職員の確認</button></div>` : '';
    const rb = document.getElementById('btn-roster-missing');
    if (rb) rb.onclick = openRosterMissing;
  }
  document.getElementById('appoint-summary').innerHTML = miniStats([
    [`${C.formatDateJa(asOf)}に在職`, `${new Set(activeAt.map((a) => a.staffId)).size}人`, 'ok'],
    ...Object.entries(C.KUBUN_LABEL).map(([k, l]) => [l, `${byKubun(k)}人`]),
    ['任用予定（この日より後に開始）', `${new Set(fyAll.filter((a) => C.appointmentStatus(a, asOf) === 'planned').map((a) => a.staffId)).size}人`],
    ['任期満了（この日より前に終了）', `${new Set(fyAll.filter((a) => C.appointmentStatus(a, asOf) === 'ended').map((a) => a.staffId)).size}人`],
  ]);
  const dash = (v) => (v === '' || v == null ? '<span class="muted">-</span>' : escapeHtml(v));
  // 大きな表なので、最初の行をすぐ出し、残りは描画の合間に足す（並べ替えの状態は先に反映）
  renderTableProgressive(document.getElementById('appoint-table'),
    ['職員番号', '氏名', '年目', '公募', '勤続', '区分', '所属', '業務内容', '科目', '任用期間', '時間/週', '年休', '基礎額', '給料・報酬', '期末', '社会保険', '雇保/退手', '保育士確認', '状態', '点検', ''],
    rows.map(({ a, status, issues }) => {
      const s = staffById(a.staffId) || {};
      return `<tr class="${status === 'canceled' ? 'row-muted' : issues.some((i) => i.level === 'error') ? 'row-error' : issues.length ? 'row-warning' : ''}">
      <td>${escapeHtml(s.number)}</td>
      <td data-sort="${escapeHtml(s.kana || s.name || '')}">${nameLink(a.staffId)} <button class="btn-small" data-edit="${a.id}">編集</button>${s.kana ? `<br><small class="muted">${escapeHtml(s.kana)}</small>` : ''}</td>
      <td>${C.yearInServiceOf(DATA, a)}</td>
      <td>${publicRecruitCell(a)}</td>
      <td>${serviceCell(a)}</td>
      <td>${C.KUBUN_LABEL[C.kubunOf(a)]}</td>
      <td>${escapeHtml(a.dept)}${a.workplace && a.workplace !== a.dept ? `<br><small>${escapeHtml(a.workplace)}</small>` : ''}</td>
      <td>${escapeHtml(a.title)}</td>
      <td class="kamoku-cell">${kamokuCell(a)}</td>
      <td>${C.toWarekiShort(a.start)}～${C.toWarekiShort(a.end)}${(a.renewals || []).length ? `<br><small>更新${a.renewals.length}回</small>` : ''}</td>
      <td>${C.hoursOf(a) != null ? C.hoursOf(a) : dash(a.hoursText)}</td>
      <td>${dash(a.annualLeave)}</td>
      <td class="num">${a.baseAmount ? Number(a.baseAmount).toLocaleString('ja-JP') : dash('')}${C.hasSalaryRef(a) ? `<br><small class="muted">${a.salaryGrade}級${a.salaryStep}号</small>` : ''}</td>
      <td class="num">${C.PAY_TYPE_LABEL[a.payType] || ''} ${a.payAmount ? Number(a.payAmount).toLocaleString('ja-JP') : ''}</td>
      <td>${dash(a.bonus)}</td>
      <td>${dash(a.socialIns)}${a.kyosaiSwitch ? `<br><small>→共済 ${escapeHtml(a.kyosaiSwitch)}</small>` : ''}</td>
      <td>${dash(a.empIns)}${a.taishuSwitch ? `<br><small>→退手 ${escapeHtml(a.taishuSwitch)}</small>` : ''}</td>
      <td>${dash(a.hoikushiCheck)}</td>
      <td>${C.STATUS_LABEL[status]}</td>
      <td class="issues-cell">${issueBadges(issues)}${issues.length ? `<details class="issue-details"><summary>内容を見る</summary>${issuesHtml(issues)}</details>` : ''}</td>
      <td class="actions">
        ${status !== 'canceled' ? `${a.retireType ? `<button class="btn-small" data-retire-row="${a.id}" title="退職登録済みのため任期更新はできません">退職の確認</button>` : `<button class="btn-small" data-renew="${a.id}">任期更新</button>`}<button class="btn-small" data-print="${a.id}">明示書</button>` : ''}
        <details class="row-more"><summary>その他の操作</summary>
        ${status !== 'canceled' && !a.retireType ? `<button class="btn-small" data-retire-row="${a.id}">退職</button>` : ''}
        <button class="btn-danger" data-del="${a.id}">削除</button></details></td></tr>`;
    }),
    { sortKey: 'appoint', emptyText: `${C.fyLabel(currentFy())}の任用はありません。` },
  );
  // 行のボタンは表全体で1つの受け口にする（行ごとに付けない。まだ表示していない行にも効く）
  const tbl = document.getElementById('appoint-table');
  const find = (id) => DATA.appointments.find((a) => a.id === id);
  tbl.onclick = (e) => {
    const b = e.target.closest('button[data-edit], button[data-renew], button[data-print], button[data-retire-row], button[data-del]');
    if (!b || !tbl.contains(b)) return;
    const d = b.dataset;
    if (d.edit) openAppointForm(find(d.edit));
    else if (d.renew) openRenewForm(find(d.renew));
    else if (d.print) printConditions(find(d.print));
    else if (d.retireRow) { const a = find(d.retireRow); openRetireForm(a, { preset: { retireType: 'resign', retireDate: retireDefaultDate(a) } }); }
    else if (d.del) {
      const a = find(d.del);
      if (!confirm(`${staffLabel(a.staffId)}（${a.dept}・${a.title}）の任用（${a.start}〜${a.end}）を削除しますか？\n記録を残す場合は「編集」から取消にしてください。`)) return;
      commitRemoval({ ...DATA, appointments: DATA.appointments.filter(x => x.id !== a.id) }, '任用');
    }
  };
}
function printConditions(appt) {
  if (appt.retireType && appt.retireDate !== appt.end) {
    alert('退職日と任期の終了日が一致しないため、明示書の印刷を止めました。退職日を確認して保存してください。');
    return openRetireForm(appt);
  }
  const s = staffById(appt.staffId) || {};
  const set = DATA.settings;
  const pe = C.probationEnd(appt, set);
  document.getElementById('print-area').innerHTML = `
    <div class="print-doc">
      <p class="right">${C.formatDateJa(todayISO())}</p>
      <p>${escapeHtml(s.name)} 様</p>
      <p class="right">${escapeHtml(set.orgName)}長</p>
      <h2>会計年度任用職員の任期等について（明示）</h2>
      <p>あなたを会計年度任用職員として次のとおり任用します。</p>
      <table>
        <tr><th>所属</th><td>${escapeHtml(appt.dept)} ${escapeHtml(appt.section || '')}</td></tr>
        <tr><th>職名・業務</th><td>${escapeHtml(appt.title)}</td></tr>
        <tr><th>任用の区分</th><td>${C.APPOINT_TYPE_LABEL[appt.type]}</td></tr>
        <tr><th>任期</th><td>${C.formatDateJa(appt.start)} から ${C.formatDateJa(appt.end)} まで</td></tr>
        <tr><th>1週間当たりの勤務時間</th><td>${appt.weeklyHours}時間</td></tr>
        <tr><th>報酬（給料）</th><td>${C.PAY_TYPE_LABEL[appt.payType]} ${yen(appt.payAmount)}</td></tr>
        ${pe ? `<tr><th>条件付採用期間</th><td>${C.formatDateJa(appt.start)} から ${C.formatDateJa(pe)} まで</td></tr>` : ''}
        ${(appt.renewals || []).map((r) => `<tr><th>任期の更新</th><td>${C.formatDateJa(r.date)} 更新：終了日を ${C.formatDateJa(r.newEnd)} に変更</td></tr>`).join('')}
      </table>
      <p class="small">根拠：【国】地方公務員法第22条の2／【市】陸前高田市会計年度任用職員の給与等に関する条例・規則<br>
      ※本様式は参考様式です。正式な様式・記載事項は市の定めを確認してください。</p>
    </div>`;
  window.print();
}

/* ------------------------------------------------------------
 * 人事評価
 * ------------------------------------------------------------ */
function renderEvaluations() { C.withStaffIndex(DATA, renderEvaluationsBody); filterStaffRows('eval'); }
function renderEvaluationsBody() {
  const fy = currentFy();
  const missingOnly = document.getElementById('eval-missing-only').checked;
  const seen = new Map();
  for (const a of DATA.appointments) {
    if (a.status === 'canceled' || !a.start || C.fiscalYearOf(a.start) !== fy) continue;
    const cur = seen.get(a.staffId);
    if (!cur || a.end > cur.end) seen.set(a.staffId, a);
  }
  const items = DATA.settings.evalItems;
  const rows = [...seen.values()]
    .map((a) => ({ a, ev: C.evaluationFor(DATA, a.staffId, fy) }))
    .filter((x) => !missingOnly || !C.hasGrades(x.ev))
    .sort((x, y) => String(x.a.dept).localeCompare(String(y.a.dept), 'ja'));
  document.getElementById('eval-table').innerHTML = tableHtml(
    ['職員番号', '氏名', '所属・業務内容', '年目', ...items.map(escapeHtml), '総合', '再度の任用の可否', '本人の希望', '評価者', '評価日', ''],
    rows.map(({ a, ev }) => `<tr class="${C.hasGrades(ev) ? '' : 'row-warning'}">${staffNumberCell(a.staffId)}<td>${nameLink(a.staffId)}</td><td>${escapeHtml(a.dept)} ${escapeHtml(a.title)}</td><td>${C.yearInServiceOf(DATA, a)}年目</td>
      ${items.map((it) => `<td>${ev ? escapeHtml((ev.items || {})[it] || '') : ''}</td>`).join('')}
      <td><strong>${ev ? escapeHtml(ev.overall) : ''}</strong></td><td>${eligCell(a)}</td>
      <td>${ev && ev.wish === 'yes' ? '希望する' : ev && ev.wish === 'no' ? '<span class="badge warn">希望しない</span>' : '<span class="badge error">未回答</span>'}</td>
      <td>${ev ? escapeHtml(ev.evaluator) : ''}</td><td>${ev ? ev.evaluatedAt || '' : ''}</td>
      <td class="actions"><button class="btn-small" data-eval="${a.staffId}">${C.hasGrades(ev) ? '編集' : '入力'}</button>${ev ? `<button class="btn-danger" data-del="${escapeHtml(ev.id)}">削除範囲を選ぶ</button>` : ''}</td></tr>`),
    missingOnly && seen.size ? '評価未入力の職員はいません。' : `${C.fyLabel(fy)}に任用のある職員がいません。`,
  );
  const tbl = document.getElementById('eval-table');
  tbl.querySelectorAll('[data-eval]').forEach((b) => (b.onclick = () => openEvalForm(b.dataset.eval, fy)));
  tbl.querySelectorAll('[data-del]').forEach((b) => (b.onclick = () => {
    const ev = DATA.evaluations.find(e => e.id === b.dataset.del);
    if (ev) openEvaluationRemoval(ev);
  }));
}
function openEvaluationRemoval(ev) {
  const who = `${C.fyLabel(ev.fiscalYear)}　${staffLabel(ev.staffId)}`;
  openModal('人事評価の削除範囲を選ぶ', `<p><strong>${escapeHtml(who)}</strong></p>
    <p>「評価だけを消す」で評語・点数・評価者・評価日・所見を消します。本人の希望、照会の回答記録、退職の意向・印、年数の記録は残ります。</p>
    <p>現在の希望　${escapeHtml(C.WISH_LABEL[ev.wish] || '未回答')}　／　退職の意向　${escapeHtml(ev.retireText || (ev.retireIntent ? 'あり' : 'なし'))}　／　評価一覧の「退職」　${ev.retiredMark ? 'あり' : 'なし'}</p>
    <div id="eval-remove-error" role="alert" class="error-text"></div>
    <div class="row-actions"><button class="btn-secondary" id="eval-remove-cancel">キャンセル</button>
    <button type="button" class="btn-primary" id="eval-clear-grades">評価だけを消す</button></div>
    <details><summary>本人の希望や退職情報も含めて削除する場合</summary>
    <p>この年度の評価記録を丸ごと削除します。本人の希望、照会の記録、退職の意向・印と評価一覧の年数確認記録も消えます。職員台帳・任用・退職手続きは残ります。</p>
    <button type="button" class="btn-danger" id="eval-remove-all">この年度の評価記録をすべて削除</button></details>`);
  const remove = all => {
    if (all && !confirm(`${who}\n評価と本人の希望、照会の記録、退職の意向・印、年数確認記録も削除します。元に戻せません。よろしいですか？`)) return;
    const evaluations = all ? DATA.evaluations.filter(e => e !== ev)
      : DATA.evaluations.map(e => e === ev ? C.clearEvaluationGrades(e) : e);
    if (writeStore({ ...DATA, evaluations }) !== 'ok') {
      document.getElementById('eval-remove-error').textContent = `削除できませんでした。${saveFailText()}元の記録は残っています。`;
      return;
    }
    DATA.evaluations = evaluations;
    dataSaved = true;
    renderAll();
    closeModal();
    showToast(all ? 'この年度の評価記録を削除しました。' : '評価だけを消しました。本人の希望や退職情報は残っています。');
  };
  document.getElementById('eval-remove-cancel').onclick = closeModal;
  document.getElementById('eval-clear-grades').onclick = () => remove(false);
  document.getElementById('eval-remove-all').onclick = () => remove(true);
}
function openEvalForm(staffId, fy) {
  const ev = C.evaluationFor(DATA, staffId, fy);
  const set = DATA.settings;
  const grades = [['', '—']].concat(set.gradeScale.map((g) => [g, g]));
  const itemFields = set.evalItems.map((it, i) => ({ key: `item_${i}`, label: it, type: 'select', options: grades }));
  const values = {
    evaluator: ev ? ev.evaluator : '',
    evaluatedAt: ev ? ev.evaluatedAt : todayISO(),
    overall: ev ? ev.overall : '',
    recommend: ev ? ev.recommend : '',
    wish: ev ? ev.wish || '' : '',
    retireText: ev ? ev.retireText || '' : '',
    comment: ev ? ev.comment : '',
  };
  set.evalItems.forEach((it, i) => { values[`item_${i}`] = ev ? (ev.items || {})[it] || '' : ''; });
  openForm(`${C.fyLabel(fy)} 人事評価：${staffLabel(staffId)}`, [
    ...(ev?.retiredMark ? [{ key: 'correctRetiredMark', type: 'checkbox', full: true,
      label: '評価一覧の「退職」が誤りだと確認したので、退職の印を解除する（退職登録は変更しません）' }] : []),
    ...itemFields,
    { key: 'overall', label: '総合評価', type: 'select', options: grades, hint: '各項目を選ぶと目安が自動で入ります（変更可）' },
    { key: 'wish', label: '本人の希望（再度の任用）', type: 'select', options: Object.entries(C.WISH_LABEL),
      hint: C.wishSourceLabel(ev) ? `入力元：${C.wishSourceLabel(ev)}${ev.wishNote ? `／備考：${ev.wishNote}` : ''}（変えると手入力として記録します）` : '' },
    ...(ev?.wishNote ? [{ key: 'keepWishNote', type: 'checkbox', full: true,
      label: '希望を変更するとき、前の備考も引き継ぐ（チェックなし、または未回答に戻す場合は履歴にのみ残します）' }] : []),
    { key: 'retireText', label: '退職の意向', placeholder: '空欄・「無」＝なし／「有」や理由＝あり', hint: '入力すると「退職の意向あり」として、翌年度の見込みが「残らない見込み」になります' },
    { key: 'evaluator', label: '評価者' },
    { key: 'evaluatedAt', label: '評価日', type: 'date' },
    { key: 'comment', label: '所見・コメント', type: 'textarea', full: true, rows: 4 },
  ], values, (v) => {
    const items = {};
    set.evalItems.forEach((it, i) => { items[it] = v[`item_${i}`]; });
    const ri = C.parseRetireIntent(v.retireText);
    const rec = { staffId, fiscalYear: fy, items, overall: v.overall, wish: v.wish, retireText: ri.text, retireIntent: ri.flag, evaluator: v.evaluator, evaluatedAt: v.evaluatedAt, comment: v.comment };
    if (ev?.retiredMark && v.correctRetiredMark) rec.retiredMark = false;
    // 希望を変えたら手入力として記録（照会の回答などの備考は引き継ぐか確かめ、引き継がない備考と前の出典は履歴へ）
    if (ev && rec.wish !== (ev.wish || '')) Object.assign(rec, manualWishPatch(ev, rec.wish, v.keepWishNote));
    else if (!ev && rec.wish) rec.wishSource = { via: '手入力', at: new Date().toISOString(), before: '' };
    const merged = (e) => { const x = { ...e, ...rec }; if (x.wishNote === '') delete x.wishNote; return x; };
    // 成功するまで入力内容を保存中のデータに混ぜない。別の職員の保存でも反映されない。
    const evaluations = ev ? DATA.evaluations.map(e => e === ev ? merged(e) : e)
      : [...DATA.evaluations, { id: C.uid('ev'), ...rec }];
    if (writeStore({ ...DATA, evaluations }) !== 'ok') {
      return `<p class="error-text" role="alert">評価を保存できませんでした。${escapeHtml(saveFailText())}入力内容はこの画面に残っています。${staleTab ? '' : '空き容量を確認し、もう一度「保存する」を押してください。'}</p>`;
    }
    DATA.evaluations = evaluations;
    dataSaved = true;
    renderAll();
    showToast('評価を保存しました。');
    return undefined;
  }, { wide: true, before: (ev?.retiredMark ? '<p role="status" class="warn-text"><strong>人事評価の一覧に「退職」の記載があります。</strong> 本人の希望と原本を確認してください。本人の回答が変わったときは希望欄を修正します。「退職」が誤記の場合のみ、下の欄にチェックを入れてください。</p>' : '') + '<p class="hint">任期の長短・フル／パートにかかわらず人事評価の対象です。結果は再度の任用の判断要素のひとつですが、任用の優先権を与えるものではありません（市マニュアル第Ⅶ章5）。</p>' });
  const overallEl = document.getElementById('f-overall');
  let touched = !!values.overall;
  overallEl.addEventListener('change', () => { touched = true; });
  set.evalItems.forEach((it, i) => document.getElementById(`f-item_${i}`).addEventListener('change', () => {
    if (touched) return;
    const g = {};
    set.evalItems.forEach((x, j) => { g[x] = document.getElementById(`f-item_${j}`).value; });
    overallEl.value = C.suggestOverall(g, set.gradeScale);
  }));
}

/* ------------------------------------------------------------
 * 採用試験
 * ------------------------------------------------------------ */
function examFields() {
  return [
    { key: 'name', label: '試験・選考の名称', required: true, full: true, placeholder: '例：令和9年度 事務補助員 採用選考' },
    { key: 'method', label: '方法', type: 'select', options: Object.entries(C.EXAM_METHOD_LABEL) },
    { key: 'dept', label: '配属予定の所属' },
    { key: 'title', label: '職名・業務', required: true },
    { key: 'type', label: '区分', type: 'select', options: Object.entries(C.APPOINT_TYPE_LABEL) },
    { key: 'positions', label: '採用予定人数', type: 'number' },
    { key: 'applyFrom', label: '募集開始日', type: 'date' },
    { key: 'applyTo', label: '募集締切日', type: 'date' },
    { key: 'examDate', label: '試験・面接日', type: 'date' },
    { key: 'stagesText', label: '選考区分（読点「、」区切り）', required: true, hint: '例：書類、面接　区分ごとに得点を入力します', full: true },
    { key: 'status', label: '状態', type: 'select', options: [['open', '実施中'], ['closed', '終了']] },
    { key: 'note', label: '備考', type: 'textarea', full: true },
  ];
}
function openExamForm(exam) {
  const isNew = !exam;
  const values = exam ? { ...exam, stagesText: (exam.stages || []).join('、') } : { method: 'selection', type: 'part', stagesText: '書類、面接', status: 'open' };
  openForm(isNew ? '試験・選考を登録' : '試験・選考を編集', examFields(), values, (v) => {
    const stages = v.stagesText.split(/[、,，\s]+/).map((s) => s.trim()).filter(Boolean);
    if (!stages.length) return '<p class="error-text">選考区分を1つ以上入力してください。</p>';
    const rec = { ...v, stages };
    delete rec.stagesText;
    if (isNew) { const e = { id: C.uid('ex'), ...rec }; DATA.exams.push(e); selectedExamId = e.id; }
    else Object.assign(exam, rec);
    saveData();
    return undefined;
  }, { wide: true });
}
function renderExams() {
  const list = DATA.exams.slice().sort((a, b) => String(b.examDate || '').localeCompare(String(a.examDate || '')));
  document.getElementById('exam-table').innerHTML = tableHtml(
    ['名称', '方法', '職', '募集期間', '試験日', '応募', '合格', '状態', ''],
    list.map((e) => {
      const apps = DATA.applicants.filter((a) => a.examId === e.id);
      return `<tr class="${e.id === selectedExamId ? 'row-selected' : ''}"><td>${escapeHtml(e.name)}</td><td>${C.EXAM_METHOD_LABEL[e.method] || ''}</td>
        <td>${escapeHtml(e.dept)} ${escapeHtml(e.title)}</td><td>${e.applyFrom || ''}〜${e.applyTo || ''}</td><td>${e.examDate || ''}</td>
        <td>${apps.length}人</td><td>${apps.filter((a) => a.result === 'pass').length}/${e.positions || '—'}人</td><td>${e.status === 'closed' ? '終了' : '実施中'}</td>
        <td class="actions"><button class="btn-small" data-open="${e.id}">応募者・採点</button><button class="btn-small" data-edit="${e.id}">編集</button><button class="btn-danger" data-del="${e.id}">削除</button></td></tr>`;
    }),
    '試験・選考が登録されていません。',
  );
  const tbl = document.getElementById('exam-table');
  const find = (id) => DATA.exams.find((e) => e.id === id);
  tbl.querySelectorAll('[data-open]').forEach((b) => (b.onclick = () => { selectedExamId = b.dataset.open; renderExams(); }));
  tbl.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => openExamForm(find(b.dataset.edit))));
  tbl.querySelectorAll('[data-del]').forEach((b) => (b.onclick = () => {
    const e = find(b.dataset.del);
    if (!confirm(`「${e.name}」と応募者の記録を削除しますか？`)) return;
    DATA.exams = DATA.exams.filter((x) => x.id !== e.id);
    DATA.applicants = DATA.applicants.filter((a) => a.examId !== e.id);
    if (selectedExamId === e.id) selectedExamId = null;
    saveData();
  }));
  renderExamDetail();
}
/** 合格者に提出を求める書類（市マニュアル第Ⅷ章1⑹） */
const HIRE_DOCS = ['採用承諾書', '住民票の写し', '健康診断書', '被保険者記録照会回答票'];
function renderExamDetail() {
  const el = document.getElementById('exam-detail');
  const exam = DATA.exams.find((e) => e.id === selectedExamId);
  document.getElementById('exam-search').closest('.person-search').hidden = !exam;
  if (!exam) { el.innerHTML = ''; return; }
  const ranked = C.rankApplicants(DATA.applicants, exam);
  const declined = DATA.applicants.filter((a) => a.examId === exam.id && a.result === 'decline');
  const rowHtml = (a, rank, total, complete) => `<tr class="${a.result === 'pass' ? 'row-pass' : a.result === 'decline' ? 'row-muted' : ''}">
    <td>${rank || '—'}</td>${staffNumberCell(a.staffId, a)}<td>${escapeHtml(a.name)}${a.kana ? `<br><small>${escapeHtml(a.kana)}</small>` : ''}</td>
    ${exam.stages.map((st) => `<td><input type="number" class="score" data-app="${a.id}" data-stage="${escapeHtml(st)}" value="${escapeHtml((a.scores || {})[st] ?? '')}"></td>`).join('')}
    <td><strong>${total}</strong>${complete ? '' : '<br><small class="muted">未採点あり</small>'}</td>
    <td><select class="result-select" data-result="${a.id}">${Object.entries(C.RESULT_LABEL).map(([v, l]) => `<option value="${v}"${(a.result || 'pending') === v ? ' selected' : ''}>${l}</option>`).join('')}</select></td>
    <td>${a.result === 'pass' ? `<div class="doc-checks">${HIRE_DOCS.map((d) => `<label><input type="checkbox" data-doc="${a.id}" data-docname="${d}"${(a.docs || {})[d] ? ' checked' : ''}> ${d}</label>`).join('')}</div>` : ''}</td>
    <td class="actions">${a.result === 'pass' ? (a.appointmentId ? '<span class="badge ok">任用登録済み</span>' : `<button class="btn-small" data-hire="${a.id}">任用登録</button>`) : ''}
      <button class="btn-small" data-edit-app="${a.id}">編集</button><button class="btn-danger" data-del-app="${a.id}">削除</button></td></tr>`;
  el.innerHTML = `<div class="card">
    <div class="card-header-row"><h2>${escapeHtml(exam.name)}：応募者・採点</h2>
      <div class="row-actions">
        <button class="btn-primary" id="btn-app-add">応募者を追加</button>
        ${(() => { const n = DATA.applicants.filter((a) => a.examId === exam.id && a.result === 'pass' && !a.appointmentId).length; return n ? `<button class="btn-primary" id="btn-bulk-hire">合格者の任用をまとめて登録（${n}人）</button>` : ''; })()}
        <label class="btn-secondary file-btn">応募者をExcelから取込<input type="file" id="app-import" accept=".xlsx,.xls,.csv" hidden></label>
        <button class="btn-secondary" id="btn-app-export">結果をExcelに書き出す</button>
      </div></div>
    <p class="hint">得点を入力すると自動で保存され、合計点の高い順に並びます（辞退者は順位から除外）。採用予定人数：${exam.positions || '—'}人<br>
      合格者には採用承諾書・住民票の写し・健康診断書（任用期間1年かつ週29時間以上の者のみ）・被保険者記録照会回答票の提出を依頼します。年金記録にない職歴は在職証明書で確認し、給料（報酬）額を決定します（市マニュアル第Ⅷ章1⑹⑺）。</p>
    ${tableHtml(['順位', '職員番号', '氏名', ...exam.stages.map(escapeHtml), '合計', '結果', '提出書類', ''],
      ranked.map((r) => rowHtml(r.a, r.rank, r.total, r.complete)).concat(declined.map((a) => rowHtml(a, null, C.applicantTotal(a, exam).total, true))),
      '応募者が登録されていません。')}
  </div>`;
  filterStaffRows('exam');
  const find = (id) => DATA.applicants.find((a) => a.id === id);
  el.querySelectorAll('.score').forEach((inp) => (inp.onchange = () => {
    const a = find(inp.dataset.app);
    a.scores = { ...(a.scores || {}), [inp.dataset.stage]: inp.value === '' ? '' : Number(inp.value) };
    // 入力中の欄を作り直すとフォーカスが外れるため、描画を遅らせてフォーカスを戻す
    setTimeout(() => {
      const act = document.activeElement;
      const focusKey = act && act.classList.contains('score') ? [act.dataset.app, act.dataset.stage] : null;
      saveData();
      if (focusKey) {
        const again = [...document.querySelectorAll('#exam-detail .score')].find((x) => x.dataset.app === focusKey[0] && x.dataset.stage === focusKey[1]);
        if (again) again.focus();
      }
    });
  }));
  el.querySelectorAll('[data-result]').forEach((s) => (s.onchange = () => { find(s.dataset.result).result = s.value; saveDataQuick(); }));
  el.querySelectorAll('[data-doc]').forEach((c) => (c.onchange = () => {
    const a = find(c.dataset.doc);
    a.docs = { ...(a.docs || {}), [c.dataset.docname]: c.checked };
    saveDataQuick();
  }));
  el.querySelectorAll('[data-edit-app]').forEach((b) => (b.onclick = () => openApplicantForm(exam, find(b.dataset.editApp))));
  el.querySelectorAll('[data-del-app]').forEach((b) => (b.onclick = () => {
    if (!confirm('この応募者を削除しますか？')) return;
    DATA.applicants = DATA.applicants.filter((a) => a.id !== b.dataset.delApp);
    saveData();
  }));
  el.querySelectorAll('[data-hire]').forEach((b) => (b.onclick = () => hireApplicant(exam, find(b.dataset.hire))));
  document.getElementById('btn-app-add').onclick = () => openApplicantForm(exam, null);
  if (document.getElementById('btn-bulk-hire')) document.getElementById('btn-bulk-hire').onclick = () => openBulkHire(exam);
  document.getElementById('app-import').onchange = (ev) => importApplicants(exam, ev.target.files[0], ev.target);
  document.getElementById('btn-app-export').onclick = () => {
    const rows = [['順位', '氏名', 'ふりがな', '性別', '生年月日', '連絡先', ...exam.stages, '合計', '結果']];
    for (const r of ranked) rows.push([r.rank, r.a.name, r.a.kana || '', GENDER_LABEL[r.a.gender || ''], r.a.birth || '', r.a.phone || '', ...exam.stages.map((st) => (r.a.scores || {})[st] ?? ''), r.total, C.RESULT_LABEL[r.a.result || 'pending']]);
    for (const a of declined) rows.push(['', a.name, a.kana || '', GENDER_LABEL[a.gender || ''], a.birth || '', a.phone || '', ...exam.stages.map(() => ''), '', '辞退']);
    writeWorkbook(`採用試験結果_${exam.name}_${stamp()}.xlsx`, [{ name: '結果', rows }]);
  };
}
function openApplicantForm(exam, app) {
  openForm(app ? '応募者を編集' : '応募者を追加', [
    { key: 'name', label: '氏名', required: true },
    { key: 'kana', label: 'ふりがな' },
    { key: 'gender', label: '性別', type: 'select', options: GENDER_OPTIONS },
    { key: 'birth', label: '生年月日', type: 'date' },
    { key: 'phone', label: '連絡先' },
    { key: 'address', label: '住所', full: true },
    { key: 'note', label: '備考', type: 'textarea', full: true },
  ], app || {}, (v) => {
    if (app) Object.assign(app, v);
    else DATA.applicants.push({ id: C.uid('apl'), examId: exam.id, result: 'pending', scores: {}, ...v });
    saveData();
    return undefined;
  });
}
/* ---------- 新規採用：職員の登録 → 任用の登録 → 資格取得手続の状況 ---------- */
const HIRE_FLOW = ['職員の登録', '任用の登録', '資格取得手続の状況'];
function hireFlowBar(step) {
  return `<ol class="hire-flow">${HIRE_FLOW.map((l, i) => `<li class="${i + 1 < step ? 'done' : i + 1 === step ? 'now' : ''}"><span class="hire-flow-no">${i + 1 < step ? '✓' : i + 1}</span>${l}</li>`).join('')}</ol>`;
}
/** ① 職員の登録から始める（職員名簿の貼り付け・Excel取込。1人だけなら手入力も可） */
// 途中で閉じても、職員台帳を再登録せずに任用から再開できる（入力の途中は下書きから続ける）。
/** 任用が1件もない職員（退職日がある人・過年度に任用がある人は含めない） */
function pendingHires() { return C.unregisteredStaff(DATA); }
/** 任用の登録を続けられる職員（任用が未登録＋下書きがある職員） */
function resumeTargets() { return C.hireResumeTargets(DATA, readHireDrafts()); }
function renderGuide() {
  const empty = !DATA.staff.length;
  const guide = document.getElementById('work-guide');
  if (guide.dataset.empty !== String(empty)) guide.open = empty;
  guide.dataset.empty = String(empty);
  document.getElementById('guide-daily').classList.toggle('hidden', empty);
  for (const key of ['btn-appoint-add','btn-retire-global','btn-appoint-next']) {
    document.getElementById(key).classList.toggle('hidden', empty);
  }
  pruneHireDraftsNow();
  updateDraftNotices();
}
/** 画面上部の「任用の登録を再開」の知らせ（下書きの件数つき） */
function renderHirePending() {
  const pending = resumeTargets();
  const drafts = pending.filter((x) => x.draft).length;
  const el = document.getElementById('hire-pending');
  if (!el) return;
  el.classList.toggle('hidden', !pending.length);
  el.innerHTML = pending.length ? `職員台帳に登録済みで任用の登録が済んでいない職員が ${pending.length}人います${drafts ? `（うち入力途中の下書きあり ${drafts}人）` : ''}。 <button class="btn-small">任用の登録を再開</button>` : '';
  if (pending.length) el.querySelector('button').onclick = showPending;
}
/** ②任用の登録を始める・続ける（下書きがあれば、その年度・入力した所から） */
function resumeHire(st) {
  if (!st) return;
  const d = hireDraftsOfStaff(st.id)[0];
  if (!d && !pendingHires().some((x) => x.id === st.id)) { openAppointForm(null, { staffId: st.id }); return; }
  const defaults = C.hireDefaultsFromStaff(st, C.fiscalYearStart(currentFy()));
  hireStep2(st, { dept: defaults.dept, deptCode: defaults.deptCode, title: defaults.title, ...(d && d.values.start ? { start: d.values.start } : {}) });
}
function showPending() {
  const pending = resumeTargets();
  openModal('任用の登録を再開', `<p class="hint">職員台帳に登録済みで、任用の登録が済んでいない職員です。氏名・生年月日を確認し、②任用の登録に進んでください。<strong>下書きがある人は、入力した所から続けられます。</strong></p>
    <input class="resume-query" type="search" placeholder="職員番号・氏名・かなで検索" aria-label="登録済み職員を検索">
    <div id="resume-list"></div>`, { wide: true });
  const input = document.querySelector('.resume-query');
  const render = () => {
    const list = pending.filter(({ staff: st }) => searchKey([st.number,st.name,st.kana].join(' ')).includes(searchKey(input.value)));
    const box = document.getElementById('resume-list');
    box.innerHTML = tableHtml(['番号','氏名','生年月日','採用日','入力の途中',''], list.map(({ staff: st, draft }, i) =>
      `<tr><td>${escapeHtml(st.number || '未発番')}</td><td>${escapeHtml(st.name)}</td><td>${escapeHtml(st.birth || '未入力')}</td><td>${escapeHtml(st.hireDate || '未入力')}</td>
        <td>${draft ? `<span class="badge warn">下書きあり</span> <small class="muted">${escapeHtml(fyShort(draft.fy))}年度・${escapeHtml(draftTime(draft))}保存</small>` : '<span class="muted">なし</span>'}</td>
        <td><button class="btn-small${draft ? ' btn-primary' : ''}" data-resume="${i}">${draft ? '② 続きから入力' : '② 任用を登録'}</button></td></tr>`), '一致する職員がいません。');
    box.querySelectorAll('[data-resume]').forEach(btn => btn.onclick = () => resumeHire(list[Number(btn.dataset.resume)].staff));
  };
  input.oninput = render;
  render();
  input.focus();
}
function initGuide() {
  const guide = document.getElementById('work-guide');
  guide.querySelectorAll('[data-work]').forEach(btn => btn.onclick = () => {
    const job = btn.dataset.work;
    if (job === 'manual') return startNewHireManual();
    if (job === 'roster') return openInlineImport('roster');
    if (job === 'restore') return document.getElementById('restore-file').click();
    guide.open = false;
    window.activateTab(job);
    if (job === 'appoint') document.getElementById('appoint-search').focus();
  });
}
function startNewHire() { openInlineImport('newhire'); }
/** 取り込んだ職員のうち、任用が未登録の人（名簿の採用日を含む任用がない・採用日がなければ今後の任用がない） */
function newHireCandidates(staffIds) {
  const t = todayISO();
  const fyStart = C.fiscalYearStart(currentFy());
  return [...new Set(staffIds)].map(staffById).filter(Boolean).filter((s) => {
    if (C.isRetiredStaff(s)) return false;
    if (s.hireDate) return s.hireDate >= fyStart && !C.hasAppointmentOn(DATA, s.id, s.hireDate);
    return !DATA.appointments.some((a) => a.staffId === s.id && a.status !== 'canceled' && (a.end || '9999') >= t);
  });
}
/** ① の取込が終わったら：任用が未登録の人がいれば、そのまま ② 任用の登録へ進む（進んだら true） */
function newHireAfterImport(box, res) {
  const cands = newHireCandidates(res.touched || []);
  if (!cands.length) {
    box.innerHTML += '<p class="hint">取り込んだ職員は、すべて任用が登録済みです（対象年度より前の採用日の人・退職日がある人は除いています）。</p>';
    return false;
  }
  const note = `職員台帳に取り込みました（新規 ${res.add}人・更新 ${res.update}人）。そのうち任用が未登録の ${cands.length}人 の任用を登録します。`;
  const roster = inlineFlow === 'roster';
  closeModal();
  setTimeout(() => openNewHireAppoint(cands.map((x) => x.id), note, { roster }));
  return true;
}
/** ② 取り込んだ職員の任用をまとめて登録 */
function openNewHireAppoint(staffIds, note = '', opts = {}) {
  const fyStart = C.fiscalYearStart(currentFy());
  const rows = staffIds.map(staffById).filter(Boolean).map((st) => ({
    id: st.id, name: st.name, kana: st.kana || '', tag: st.number ? `<small class="muted">職員番号 ${escapeHtml(st.number)}</small>` : '<small class="muted">職員番号なし</small>',
    def: C.hireDefaultsFromStaff(st, fyStart),
    make: (v) => ({ staff: st, isNewStaff: false, draft: C.newHireDraft(DATA, st, v, DATA.settings) }),
  }));
  openHireAppointTable({ title: `${opts.roster ? '職員名簿の取込' : '新規採用'} ②任用の登録（${rows.length}人）`, rows, flow: true, note, draftable: true,
    intro: '職員名簿の所属・職名・採用日（〜年度末）を入れてあります。区分・週の勤務時間（週29時間未満の月額パート・日額・時間額パートは週の日数も）を入れてください（勤務時間から社会保険・雇用保険を判定して③資格取得手続に、週の日数は年休の判定に使います）。報酬など、ここにない項目は ③ の画面の「任用を編集」で入れられます。' });
}
/** 1人だけ手で入力（① 職員のフォーム → ② 任用のフォーム → ③） */
function startNewHireManual() {
  openStaffForm(null, (st) => setTimeout(() => hireStep2(st)), {}, {
    hire: true, title: '新規採用 ①職員の登録',
    before: `${hireFlowBar(1)}<p class="hint">新しく採用する人を職員台帳に登録します。職員番号は人事システムで付いたら入れてください（あとで職員名簿を取り込むと照合されます）。<strong>すでに台帳にいる人（以前勤めていた人など）</strong>は、ここではなく「台帳にいる職員の任用を登録」から職員を選んでください。</p>`,
    submitLabel: '登録して ②任用の登録へ',
  });
}
/** ② 任用の登録（保存したら ③ へ） */
function hireStep2(st, extra = {}) {
  const { onSaved: after, ...rest } = extra;
  const start = rest.start || (st.hireDate && st.hireDate >= C.fiscalYearStart(currentFy()) ? st.hireDate : C.fiscalYearStart(currentFy()));
  openAppointForm(null, {
    staffId: st.id, recruitMethod: 'public', yearInService: 1, start, end: C.fiscalYearEnd(C.fiscalYearOf(start)), ...rest,
    onSaved: (rec) => { if (after) after(rec); setTimeout(() => openShutokuCheck(rec.id, { flow: true })); },
  }, { flow: 2 });
}
const NEED_BADGE = { yes: '<span class="badge warn">必要</span>', check: '<span class="badge error">要確認</span>', no: '<span class="badge">対象外</span>' };
/** ③ 資格取得手続の状況（なぜ必要か・対象外かの説明とチェック） */
function openShutokuCheck(apptId, { flow, back } = {}) {
  const a = DATA.appointments.find((x) => x.id === apptId);
  if (!a) return;
  const render = () => {
    const ex = C.shutokuExplain(DATA, a, DATA.settings);
    const st = C.shutokuStatus(DATA, a, DATA.settings);
    const newHire = C.isNewHire(DATA, a);
    const days = ex.days ? `${ex.days}日` : '—';
    document.getElementById('modal-body').innerHTML = `
      ${flow ? hireFlowBar(3) : ''}
      <div class="shutoku-head">
        <div><strong>${escapeHtml(staffLabel(a.staffId))}</strong>　${escapeHtml(a.dept || '')}・${escapeHtml(a.title || '')}</div>
        <div class="muted">${escapeHtml(ex.kubun)}・${ex.hours == null ? '週の勤務時間 未入力' : `週${ex.hours}時間`}・任期 ${C.formatDateJa(a.start)}〜${C.formatDateJa(a.end)}（${days}）</div>
      </div>
      ${newHire ? '' : '<p class="warn-text">この任用は前の任用から引き続いているため、新たな資格取得の手続きはありません（下は参考の判定です）。</p>'}
      <div class="shutoku-steps">
        <p class="shutoku-lead">採用の日（${C.formatDateJa(a.start)}）から加入する保険の資格取得手続きです。勤務時間などから、次のように判定しました。</p>
        ${st.items.map((it) => `<div class="shutoku-item ${it.na ? 'na' : it.doneAt ? 'done' : 'todo'}">
          <div class="shutoku-item-head">
            <strong>${escapeHtml(it.name === '共済(短期)' ? '共済組合（短期）' : it.name)}</strong> ${NEED_BADGE[it.need] || ''}
            ${it.na ? '' : `<label class="shutoku-check"><input type="checkbox" data-shutoku="${escapeHtml(it.name)}"${it.doneAt ? ' checked' : ''}> 手続き済み${it.doneAt && it.doneAt !== true ? `<small class="muted">（${C.formatDateJa(it.doneAt)}）</small>` : ''}</label>`}
          </div>
          <div class="shutoku-reason">${escapeHtml(it.reason || '')} <small class="muted">${escapeHtml(it.basis || '')}</small></div>
        </div>`).join('')}
        ${shutokuRuleHtml(a, ex)}
        ${ex.switches.length ? `<div class="shutoku-switch"><strong>今後の切替（その日が来たら改めて手続き）</strong>
          <ul>${ex.switches.map((w) => `<li>${escapeHtml(w.label)}：<strong>${C.formatDateJa(w.date)}</strong> <small class="muted">${escapeHtml(w.basis)}</small></li>`).join('')}</ul>
          <small class="muted">切替の日が近づくと「ホーム・手続き」の「今後90日以内の手続き・確認」にも出ます。</small></div>` : ''}
      </div>
      <div class="shutoku-foot">${st.done ? '<span class="badge ok">資格取得の手続きはすべて済みです</span>' : `<span class="badge warn">残り ${st.left}件</span>`}
        <small class="muted">あとからでも「ホーム・手続き」タブの「新規採用者の資格取得手続き」で確認・チェックできます。判定が違うときは任用の「社会保険」「雇保／退手」を直してください。</small></div>
      <div class="row-actions end modal-actions">
        <button type="button" class="btn-secondary" id="btn-shutoku-edit">任用を確認・修正</button>
        ${flow ? '<button type="button" class="btn-secondary" id="btn-shutoku-another">続けて次の新規採用者を登録</button>' : ''}
        <button type="button" class="btn-primary" id="btn-shutoku-close">${back ? '一覧に戻る' : '閉じる'}</button>
      </div>`;
    document.querySelectorAll('#modal-body [data-shutoku]').forEach((c) => (c.onchange = () => {
      saveShutokuCheck(a, c.dataset.shutoku, c.checked, render);
    }));
    document.getElementById('btn-shutoku-close').onclick = () => { closeModal(); if (back) back(); };
    document.getElementById('btn-shutoku-edit').onclick = () => { closeModal(); setTimeout(() => openAppointForm(a, back ? { onSaved: back } : {})); };
    const another = document.getElementById('btn-shutoku-another');
    if (another) another.onclick = () => { closeModal(); setTimeout(startNewHire); };
  };
  openModal(flow ? '新規採用 ③資格取得手続の状況' : `資格取得手続の状況：${staffLabel(a.staffId)}`, '', { wide: true });
  render();
}
/** 判定のしくみ（どの行に当てはまるかを強調） */
function shutokuRuleHtml(a, ex) {
  const S = DATA.settings;
  const h = ex.hours;
  const full = a.type === 'full';
  const socKey = full ? 'full' : h == null ? '' : h >= Number(S.socialInsHours) ? 'over' : h >= 20 ? 'mid' : 'under';
  const empKey = full ? 'full' : h == null ? '' : h >= Number(S.empInsHours) && ex.days >= 31 ? 'yes' : 'no';
  const row = (on, cond, res) => `<tr class="${on ? 'rule-on' : ''}"><td>${on ? '<span class="rule-mark">この人</span>' : ''}</td><td>${cond}</td><td>${res}</td></tr>`;
  return `<details class="shutoku-rule" open><summary>判定のしくみ（どの条件に当てはまったか）</summary>
    <div class="shutoku-rule-grid">
      <div><strong>共済組合（短期）・厚生年金</strong> <small class="muted">市マニュアル第Ⅶ章1</small>
        <table class="rule-table"><tbody>
          ${row(socKey === 'full', 'フルタイム', '加入')}
          ${row(socKey === 'over', `パート：週${S.socialInsHours}時間以上`, '加入')}
          ${row(socKey === 'mid', `パート：週20時間以上${S.socialInsHours}時間未満`, '要件を確認（賃金月額8.8万円以上・雇用期間1年以上見込み・学生でない）')}
          ${row(socKey === 'under', 'パート：週20時間未満', '対象外')}
        </tbody></table></div>
      <div><strong>雇用保険</strong> <small class="muted">市マニュアル第Ⅶ章2</small>
        <table class="rule-table"><tbody>
          ${row(empKey === 'full', 'フルタイム', `加入（必要日数以上の月が引き続いて${S.taishuMonths}月を超えると退職手当に切替）`)}
          ${row(empKey === 'yes', `パート：週${S.empInsHours}時間以上かつ任期31日以上`, '加入')}
          ${row(empKey === 'no', `パート：週${S.empInsHours}時間未満、または任期31日未満`, '対象外')}
        </tbody></table></div>
    </div>
    ${h == null && !full ? '<p class="warn-text">週の勤務時間が未入力のため、当てはまる行を決められません。任用に勤務時間を入れてください。</p>' : ''}
  </details>`;
}
/** 状況・手続き：新規採用者の資格取得手続き（対象年度と翌年度に採用日がある人） */
function renderShutokuList() {
  const box = document.getElementById('home-shutoku');
  if (!box) return;
  const fy = currentFy();
  const t = todayISO();
  const showDone = document.getElementById('home-shutoku-done') && document.getElementById('home-shutoku-done').checked;
  // 採用日が90日前〜翌年度末の人（それより前の採用者は、この画面を使う前に手続き済みのことが多いため追わない）
  const from = C.addDaysISO(t, -90);
  const all = C.newHireShutokuList(DATA, from, C.fiscalYearEnd(fy + 1), DATA.settings);
  const list = all.filter((x) => showDone || !x.done);
  const left = all.filter((x) => !x.done);
  const late = left.filter((x) => x.appt.start <= t);
  document.getElementById('home-shutoku-summary').innerHTML = miniStats([
    ['新規採用者', `${all.length}人`],
    ['手続きが残っている', `${left.length}人`, left.length ? 'warn' : 'ok'],
    ['採用日を過ぎて未済', `${late.length}人`, late.length ? 'err' : ''],
  ]);
  box.innerHTML = tableHtml(['採用日', '職員番号', '氏名', '所属・業務内容', ...C.SHUTOKU_ITEMS.map((x) => (x === '共済(短期)' ? '共済組合（短期）' : x)), ''],
    list.map((x) => `<tr class="${x.done ? 'row-muted' : x.appt.start <= t ? 'row-warning' : ''}">
      <td>${C.formatDateJa(x.appt.start)}${!x.done && x.appt.start <= t ? '<br><span class="badge error">採用日を過ぎています</span>' : ''}</td>
      ${staffNumberCell(x.appt.staffId)}<td>${nameLink(x.appt.staffId)}</td><td>${escapeHtml(x.appt.dept || '')}<br><small class="muted">${escapeHtml(x.appt.title || '')}・${C.KUBUN_LABEL[C.kubunOf(x.appt)]}</small></td>
      ${x.items.map((it) => `<td class="center">${it.na ? '<small class="muted">対象外</small>' : `<label class="shutoku-cell${it.need === 'check' ? ' check' : ''}"><input type="checkbox" data-shutoku-appt="${x.appt.id}" data-shutoku-item="${escapeHtml(it.name)}"${it.doneAt ? ' checked' : ''}>${it.need === 'check' ? '<small>要確認</small>' : ''}</label>`}</td>`).join('')}
      <td><button class="btn-small" data-shutoku-open="${x.appt.id}">説明・確認</button></td></tr>`),
    all.length ? '手続きが残っている新規採用者はいません。' : `${C.formatDateJa(from)}以降に採用日がある新規採用者はいません（「新規採用を登録」や採用試験の合格者の登録から挙がります）。`);
  filterStaffRows('home');
  box.querySelectorAll('[data-shutoku-appt]').forEach((c) => (c.onchange = () => {
    const a = DATA.appointments.find((x) => x.id === c.dataset.shutokuAppt);
    saveShutokuCheck(a, c.dataset.shutokuItem, c.checked, renderShutokuList);
  }));
  box.querySelectorAll('[data-shutoku-open]').forEach((b) => (b.onclick = () => openShutokuCheck(b.dataset.shutokuOpen)));
}
/** 採用試験の合格者をまとめて任用登録 */
function openBulkHire(exam) {
  const passers = DATA.applicants.filter((a) => a.examId === exam.id && a.result === 'pass' && !a.appointmentId);
  if (!passers.length) { alert('任用が未登録の合格者はいません。'); return; }
  const def = C.hireDefaults(exam);
  const rows = passers.map((p) => {
    const hit = C.findStaffForApplicant(DATA, p);
    return {
      id: p.id, name: p.name, kana: p.kana || '',
      tag: hit ? `<span class="badge">台帳にいる人</span><br><small>${escapeHtml(hit.name)}${hit.number ? `（${escapeHtml(hit.number)}）` : ''}と同一人物として登録</small>` : '<span class="badge ok">台帳に新規に追加</span>',
      def: { ...def, weeklyHours: '' },
      make: (v) => C.hireDraftFromApplicant(DATA, exam, p, v, DATA.settings),
      // 保存に失敗したときに元に戻せるよう、戻す関数を返す
      after: (res) => { const prev = { staffId: p.staffId, appointmentId: p.appointmentId }; p.staffId = res.staff.id; p.appointmentId = res.draft.id; return () => Object.assign(p, prev); },
    };
  });
  openHireAppointTable({ title: `合格者の任用をまとめて登録：${exam.name}`, rows,
    intro: `任用が未登録の合格者（${rows.length}人）を、職員台帳への登録とあわせて一度に任用登録します（公募による採用・1年目）。所属・業務・区分・任用期間は試験の内容から入れてあります。週の勤務時間を入れると、③資格取得手続の判定に使えます。` });
}
/**
 * 新規採用の任用をまとめて登録する表（②）。登録したら ③資格取得手続の状況（複数人）へ進む。
 * rows：[{ id, name, kana, tag, def:{dept,title,kubun,start,end,weeklyHours}, make(v)→{staff,isNewStaff,draft}, after(res) }]
 */
function openHireAppointTable({ title, rows, intro, flow, note, draftable }) {
  const S = DATA.settings;
  const kubunOpts = (v) => Object.entries(C.KUBUN_LABEL).map(([k, l]) => `<option value="${k}"${k === v ? ' selected' : ''}>${l}</option>`).join('');
  const rowHtml = (r) => `<tr data-bulk-row="${r.id}">
      <td><input type="checkbox" class="bulk-pick" checked></td>
      <td><strong>${escapeHtml(r.name)}</strong>${r.kana ? `<br><small class="muted">${escapeHtml(r.kana)}</small>` : ''}<br>${r.tag || ''}</td>
      <td><input class="bulk-in" data-k="dept" value="${escapeHtml(r.def.dept || '')}" placeholder="所属"></td>
      <td><input class="bulk-in" data-k="title" value="${escapeHtml(r.def.title || '')}" placeholder="職名・業務"></td>
      <td><select class="bulk-in" data-k="kubun">${kubunOpts(r.def.kubun)}</select></td>
      <td><input type="number" step="0.25" class="bulk-in bulk-hours" data-k="weeklyHours" value="${r.def.kubun === 'full' ? S.fullTimeWeeklyHours : escapeHtml(r.def.weeklyHours || '')}" placeholder="時間"></td>
      <td><input type="number" step="1" min="1" max="7" class="bulk-in bulk-days" data-k="weeklyDays" value="${r.def.kubun === 'full' ? 5 : escapeHtml(r.def.weeklyDays || '')}" placeholder="日" title="1週間の勤務日数（週29時間未満の月額パート・日額・時間額パートは年休の判定に必要）"></td>
      <td><input type="date" class="bulk-in" data-k="start" value="${r.def.start || ''}"></td>
      <td><input type="date" class="bulk-in" data-k="end" value="${r.def.end || ''}"></td></tr>`;
  openModal(title, `
    ${flow ? hireFlowBar(2) : ''}
    ${flow && pendingHires().some(s => rows.some(r => r.id === s.id)) ? '<p class="hire-resume-hint">職員台帳には登録済みです。途中で閉じるときは、入力を<strong>下書き</strong>としてこの端末に残せます（「任用の登録を再開」または職員台帳の「②任用を登録」から続けられます）。</p>' : ''}
    <div id="draft-note"></div>
    ${note ? `<p class="success-text">${escapeHtml(note)}</p>` : ''}
    <p class="hint">${intro || ''}</p>
    <div class="bulk-common row-actions">
      <strong>全員に同じ値を入れる：</strong>
      <input class="bulk-all" data-k="dept" placeholder="所属"><input class="bulk-all" data-k="title" placeholder="職名・業務">
      <select class="bulk-all" data-k="kubun"><option value="">区分</option>${kubunOpts('')}</select>
      <input type="number" step="0.25" class="bulk-all" data-k="weeklyHours" placeholder="週時間">
      <input type="number" step="1" class="bulk-all" data-k="weeklyDays" placeholder="週日数">
      <input type="date" class="bulk-all" data-k="start" title="開始日"><input type="date" class="bulk-all" data-k="end" title="終了日">
      <button type="button" class="btn-small" id="btn-bulk-all">入れる</button>
    </div>
    <div class="table-wrap"><table class="bulk-hire"><thead><tr><th>登録</th><th>氏名</th><th>所属</th><th>職名・業務</th><th>区分</th><th>週の時間</th><th>週の日数</th><th>開始日</th><th>終了日</th></tr></thead>
      <tbody>${rows.map(rowHtml).join('')}</tbody></table></div>
    <div id="bulk-save-error"></div>
    <div class="row-actions end modal-actions"><button type="button" class="btn-primary" id="btn-bulk-run">${flow ? 'チェックした人を登録して ③資格取得手続へ' : 'チェックした人を登録'}</button></div>`, { wide: true });
  // 新規採用の②（台帳の職員）：人ごと・年度ごとの下書きを復元し、入力のたびに残す。閉じる前に確かめる
  const rowTr = (r) => [...document.querySelectorAll('[data-bulk-row]')].find((tr) => tr.dataset.bulkRow === r.id);
  const rowVals = (tr) => Object.fromEntries([...tr.querySelectorAll('.bulk-in')].map((x) => [x.dataset.k, x.value]));
  const rowFy = (r) => (r.def.start ? C.fiscalYearOf(r.def.start) : currentFy());
  let bulkGuard = null;
  let saveRowsNow = null; // 下書きに残す（保存できたら true）
  let bulkFailed = false; // 本登録の保存に失敗した後は、変更がなくても閉じる前に確かめる
  if (draftable) {
    const restored = [];
    for (const r of rows) {
      const tr = rowTr(r);
      const d = tr && (hireDraftOf(r.id, rowFy(r)) || hireDraftsOfStaff(r.id)[0]);
      if (!d) continue;
      // 下書きにある項目は、空欄に直したものも含めて最新の入力として戻す
      tr.querySelectorAll('.bulk-in').forEach((x) => {
        const v = d.values[x.dataset.k];
        if (v == null) return;
        if (x.tagName === 'SELECT' && ![...x.options].some((o) => o.value === String(v))) return;
        x.value = v;
      });
      r.draftKey = C.hireDraftKey(d.staffId, d.fy);
      r.draftBase = d.values;
      restored.push(r.name);
    }
    if (restored.length) document.getElementById('draft-note').innerHTML = `<div class="carry-note draft">下書きを復元しました：${restored.map(escapeHtml).join('、')}（入力した所から続けてください）</div>`;
    rows.forEach((r) => { const tr = rowTr(r); r.baseline = tr ? JSON.stringify(rowVals(tr)) : ''; r.lastSaved = r.baseline; });
    const cur = (r) => JSON.stringify(rowVals(rowTr(r)));
    // 下書きに残した最後の内容と違う行（初期値に戻した行も含む：古い下書きを最新に直す）
    const needSync = () => rows.filter((r) => rowTr(r) && cur(r) !== r.lastSaved);
    const dirtyRows = () => rows.filter((r) => rowTr(r) && (cur(r) !== r.baseline || cur(r) !== r.lastSaved));
    const saveRows = saveRowsNow = (list) => (list || needSync()).every((r) => {
      const s = cur(r);
      if (!bulkFailed && !r.draftBase && s === r.baseline) {
        if (r.draftKey && !dropHireDraftKeys([r.draftKey])) { showDraftStatus(false); return false; }
        r.draftKey = null;
        r.lastSaved = s;
        if (hireDraftCount()) showDraftStatus(true);
        else document.getElementById('draft-save-status')?.remove();
        return true;
      }
      const key = saveHireDraft(r.id, { ...(r.draftBase || {}), ...rowVals(rowTr(r)) }, rowFy(r), r.draftKey);
      if (key) { r.draftKey = key; r.lastSaved = s; }
      return !!key;
    });
    let t = null;
    const body = document.getElementById('modal-body');
    const auto = () => { clearTimeout(t); t = setTimeout(() => { if (modalGuard === bulkGuard && needSync().length) saveRows(); }, 120); };
    // 同じ要素に前の表の監視が残らないようにする
    if (body._hireAuto) { body.removeEventListener('input', body._hireAuto); body.removeEventListener('change', body._hireAuto); }
    body._hireAuto = auto;
    body.addEventListener('input', auto);
    body.addEventListener('change', auto);
    bulkGuard = {
      canClose: () => {
        // 入力直後に閉じても、最新の内容を下書きに合わせてから判断する（保存できなければ閉じる前の確認に進む）
        clearTimeout(t);
        saveRows(needSync().filter((r) => cur(r) === r.baseline));
        const n = dirtyRows().length;
        if (!n && !bulkFailed) return true;
        showCloseGuard({
          what: n ? `②任用の登録の入力（${n}人分）` : '②任用の登録の入力',
          save: () => { const ok = saveRows(); if (ok) showToast('下書きを保存しました。「任用の登録を再開」または職員台帳の「②任用を登録」から続けられます。'); return ok; },
          discard: () => discardHireDrafts(rows.map((r) => r.draftKey)),
        });
        return false;
      },
      autosave: () => { clearTimeout(t); return saveRows(); },
    };
    modalGuard = bulkGuard;
  }
  // 区分をフルにしたら週の時間をフルの時間に
  document.querySelectorAll('[data-bulk-row] select[data-k="kubun"]').forEach((sel) => (sel.onchange = () => {
    const h = sel.closest('tr').querySelector('[data-k="weeklyHours"]');
    if (sel.value === 'full') { h.value = S.fullTimeWeeklyHours; sel.closest('tr').querySelector('[data-k="weeklyDays"]').value = 5; }
  }));
  document.getElementById('btn-bulk-all').onclick = () => {
    document.querySelectorAll('.bulk-all').forEach((inp) => {
      if (!inp.value) return;
      document.querySelectorAll(`[data-bulk-row] .bulk-in[data-k="${inp.dataset.k}"]`).forEach((x) => { x.value = inp.value; if (x.tagName === 'SELECT') x.onchange && x.onchange(); });
    });
  };
  document.getElementById('btn-bulk-run').onclick = () => {
    const trs = [...document.querySelectorAll('[data-bulk-row]')].filter((tr) => tr.querySelector('.bulk-pick').checked);
    if (!trs.length) { alert('登録する人にチェックを入れてください。'); return; }
    const bad = trs.find((tr) => { const g = (k) => tr.querySelector(`[data-k="${k}"]`).value; return !g('start') || !g('end') || g('end') < g('start') || !g('title') || !g('dept'); });
    if (bad) { alert('所属・職名・業務、開始日・終了日（開始日以降）を入れてください。'); return; }
    if (!confirm(`${trs.length}人の任用を登録します。よろしいですか？`)) return;
    const ids = [];
    const added = { staff: [], appts: [], undo: [] };
    const prevSaved = dataSaved;
    for (const tr of trs) {
      const r = rows.find((x) => x.id === tr.dataset.bulkRow);
      const v = Object.fromEntries([...tr.querySelectorAll('.bulk-in')].map((x) => [x.dataset.k, x.value]));
      if (r.def.deptCode && v.dept === r.def.dept) v.deptCode = r.def.deptCode;
      const res = r.make(v);
      if (res.isNewStaff) { DATA.staff.push(res.staff); added.staff.push(res.staff); }
      DATA.appointments.push(res.draft);
      added.appts.push(res.draft);
      if (r.after) { const u = r.after(res); if (typeof u === 'function') added.undo.push(u); }
      ids.push(res.draft.id);
      r.registered = res.draft;
    }
    modalGuard = null;
    const saved = saveData({ quiet: true });
    if (!saved) {
      // 保存できなかった：今回の追加をすべて取り消し、入力・下書き・①台帳はそのまま。成功表示・③への移動はしない
      DATA.appointments = DATA.appointments.filter((a) => !added.appts.includes(a));
      DATA.staff = DATA.staff.filter((x) => !added.staff.includes(x));
      added.undo.reverse().forEach((u) => u());
      rows.forEach((r) => { delete r.registered; });
      dataSaved = prevSaved;
      renderAll();
      const tried = trs.map((tr) => rows.find((x) => x.id === tr.dataset.bulkRow)).filter(Boolean);
      const draftOk = saveRowsNow ? saveRowsNow(tried) : null;
      bulkFailed = true;
      // 下書きのない表（採用試験の合格者）は、閉じると入力が失われることを確かめる
      modalGuard = bulkGuard || { canClose: () => confirm('登録できていない入力があります。閉じると、この表の入力は失われます（JSONバックアップにも入っていません）。閉じますか？'), autosave: () => {} };
      const box = document.getElementById('bulk-save-error');
      box.innerHTML = hireSaveFailHtml(draftOk, document.getElementById('btn-bulk-run').textContent, ids.length);
      box.scrollIntoView({ block: 'center' });
      document.getElementById('hire-retry').onclick = () => document.getElementById('btn-bulk-run').click();
      return;
    }
    if (draftable) {
      // 登録できた人の下書きを消す（ブラウザへの保存に失敗したときは残す）
      if (saved) dropHireDraftKeys(rows.filter((r) => r.registered).flatMap((r) => [r.draftKey, C.hireDraftKey(r.id, C.fiscalYearOf(r.registered.start))]));
    }
    initFiscalYearPicker();
    renderAll();
    document.querySelector('.hire-resume-hint')?.remove();
    showToast(`${ids.length}人の任用を登録しました。`);
    closeModal();
    setTimeout(() => openShutokuMulti(ids, { flow: true }));
  };
}
/** ③ 資格取得手続の状況（複数人）。人ごとの説明・任用の編集から、この一覧に戻る */
function openShutokuMulti(apptIds, { flow } = {}) {
  const list = apptIds.map((id) => DATA.appointments.find((a) => a.id === id)).filter(Boolean);
  if (!list.length) return;
  const again = () => setTimeout(() => openShutokuMulti(apptIds, { flow }));
  const render = () => {
    const rows = list.map((a) => ({ a, st: C.shutokuStatus(DATA, a, DATA.settings), newHire: C.isNewHire(DATA, a), issues: C.validateAppointment(a, DATA, DATA.settings).filter((i) => i.level === 'error' || i.level === 'warn') }));
    const left = rows.filter((x) => x.newHire && !x.st.done).length;
    document.getElementById('modal-body').innerHTML = `
      ${flow ? hireFlowBar(3) : ''}
      <p class="hint">登録した ${rows.length}人 の資格取得手続（共済組合（短期）・厚生年金・雇用保険）です。勤務時間などから必要か・対象外かを判定しています（市マニュアル第Ⅶ章1・2）。<strong>「説明」</strong>で、なぜ必要か・どの条件に当てはまったかを確認できます。手続きが済んだらチェックしてください。</p>
      <div class="table-wrap"><table><thead><tr><th>職員番号</th><th>氏名</th><th>採用日</th><th>区分・週の時間</th>${C.SHUTOKU_ITEMS.map((x) => `<th class="center">${x === '共済(短期)' ? '共済組合（短期）' : x}</th>`).join('')}<th>任用の内容</th><th></th></tr></thead><tbody>
      ${rows.map(({ a, st, newHire, issues }) => `<tr class="${!newHire || st.done ? 'row-muted' : ''}">
        ${staffNumberCell(a.staffId)}<td>${nameLink(a.staffId)}<br><small class="muted">${escapeHtml(a.dept || '')}・${escapeHtml(a.title || '')}</small></td>
        <td>${C.formatDateJa(a.start)}</td>
        <td>${C.KUBUN_LABEL[C.kubunOf(a)]}<br><small class="${a.weeklyHours === '' || a.weeklyHours == null ? 'warn-text' : 'muted'}">${a.weeklyHours === '' || a.weeklyHours == null ? '週の時間 未入力' : `週${a.weeklyHours}時間`}</small></td>
        ${!newHire ? `<td colspan="${C.SHUTOKU_ITEMS.length}" class="center"><small class="muted">前の任用から継続のため不要</small></td>` : st.items.map((it) => `<td class="center">${it.na ? '<small class="muted">対象外</small>' : `<label class="shutoku-cell${it.need === 'check' ? ' check' : ''}" title="${escapeHtml(it.reason || '')}"><input type="checkbox" data-multi-appt="${a.id}" data-multi-item="${escapeHtml(it.name)}"${it.doneAt ? ' checked' : ''}>${it.need === 'check' ? '<small>要確認</small>' : ''}</label>`}</td>`).join('')}
        <td>${issues.length ? `<span class="badge warn" title="${escapeHtml(issues.map((i) => i.msg).join('\n'))}">要確認 ${issues.length}</span> ` : '<span class="badge ok">OK</span> '}<button class="btn-small" data-multi-edit="${a.id}">任用を編集</button></td>
        <td><button class="btn-small" data-multi-explain="${a.id}">説明</button></td></tr>`).join('')}
      </tbody></table></div>
      <div class="shutoku-foot">${left ? `<span class="badge warn">手続きが残っている ${left}人</span>` : '<span class="badge ok">資格取得の手続きはすべて済みです</span>'}
        <small class="muted">あとからでも「ホーム・手続き」タブの「新規採用者の資格取得手続き」で確認・チェックできます。「任用の内容」が要確認の人は、報酬（基礎額）などを「任用を編集」で入れてください。</small></div>
      <div class="row-actions end modal-actions">${flow ? '<button type="button" class="btn-secondary" id="btn-multi-another">続けて別の新規採用者を登録</button>' : ''}<button type="button" class="btn-primary" id="btn-multi-close">閉じる</button></div>`;
    const body = document.getElementById('modal-body');
    body.querySelectorAll('[data-multi-appt]').forEach((c) => (c.onchange = () => {
      const a = list.find((x) => x.id === c.dataset.multiAppt);
      saveShutokuCheck(a, c.dataset.multiItem, c.checked, render);
    }));
    body.querySelectorAll('[data-multi-edit]').forEach((b) => (b.onclick = () => {
      closeModal();
      setTimeout(() => openAppointForm(list.find((x) => x.id === b.dataset.multiEdit), { onSaved: again }));
    }));
    body.querySelectorAll('[data-multi-explain]').forEach((b) => (b.onclick = () => { closeModal(); setTimeout(() => openShutokuCheck(b.dataset.multiExplain, { back: again })); }));
    document.getElementById('btn-multi-close').onclick = closeModal;
    const another = document.getElementById('btn-multi-another');
    if (another) another.onclick = () => { closeModal(); setTimeout(startNewHire); };
  };
  openModal(flow ? `新規採用 ③資格取得手続の状況（${list.length}人）` : `資格取得手続の状況（${list.length}人）`, '', { wide: true });
  render();
}
function hireApplicant(exam, app) {
  // 同一人物が台帳にいれば紐づけ、いなければ新規登録
  let staff = app.staffId ? staffById(app.staffId) : null;
  if (!staff) {
    const key = String(app.name).replace(/[\s　]/g, '');
    staff = DATA.staff.find((s) => String(s.name).replace(/[\s　]/g, '') === key && (!app.birth || !s.birth || s.birth === app.birth)) || null;
  }
  const proceed = () => {
    const d = C.hireDefaults(exam);
    hireStep2(staff, {
      dept: d.dept, title: d.title, kubun: d.kubun, start: d.start, end: d.end, note: `${exam.name} 合格`,
      onSaved: (rec) => { app.staffId = staff.id; app.appointmentId = rec.id; rec.examId = exam.id; },
    });
  };
  if (staff) {
    if (!confirm(`職員台帳の「${staff.name}」さんと同一人物として任用を登録します。よろしいですか？`)) return;
    proceed();
  } else {
    staff = { id: C.uid('st'), name: app.name, kana: app.kana || '', gender: app.gender || '', birth: app.birth || '', phone: app.phone || '', address: app.address || '', note: '', createdAt: new Date().toISOString() };
    DATA.staff.push(staff);
    app.staffId = staff.id;
    saveData();
    showToast('職員台帳に登録しました。続けて任用内容を入力してください。');
    proceed();
  }
}

/* ------------------------------------------------------------
 * Excel取込
 * ------------------------------------------------------------ */
let importState = null;
// 取込画面の置き場所：null＝「Excel取込」タブ、要素＝職員台帳・任用一覧から開いた取込画面（モーダル）
let importRoot = null;
function impEl(id) { return (importRoot || document.getElementById('panel-import')).querySelector(`#${id}`); }
/** 判別した種類を選ぶ（その画面の選択肢にない種類なら変えない） */
function setImportKind(k) {
  const sel = impEl('import-kind');
  if (sel.querySelector(`option[value="${k}"]`)) sel.value = k;
  else if (importState) importState.otherKind = k;
}
const OTHER_KIND_LABEL = { shokaiReply: '照会の回答（再任用の希望の有無）' };
const IMPORT_KIND_PLACE = { shokaiReply: '「年目・任用意向」タブの「照会の回答を取り込む」', meibo: '職員台帳タブの「職員名簿を取り込む」', staff: '職員台帳タブの「職員名簿を取り込む」', ninyoIchiran: '任用一覧タブの「任用を取り込む」', jinjiNinyo: '任用一覧タブの「任用を取り込む」', appointments: '任用一覧タブの「任用を取り込む」' };

function readWorkbook(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        resolve(XLSX.read(new Uint8Array(e.target.result), { type: 'array', cellDates: true }));
      } catch (err) { reject(err); }
    };
    reader.onerror = reject;
    reader.readAsArrayBuffer(file);
  });
}
function sheetRows(ws) {
  return XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null });
}
function readBytes(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve(new Uint8Array(e.target.result));
    reader.onerror = reject;
    reader.readAsArrayBuffer(file);
  });
}
/** テキスト（タブ区切り・CSV）をシート1枚のブックにする。値は書かれた文字のまま（日付や先頭の0を変えない） */
function textWorkbook(text) {
  const res = C.parseDelimitedText(text);
  if (res.error) throw new Error(res.error);
  const ws = XLSX.utils.aoa_to_sheet(res.rows.map((r) => r.map((c) => (c === '' ? null : c))));
  return { wb: { SheetNames: ['テキスト'], Sheets: { テキスト: ws } }, delimiter: res.delimiter };
}
const isTextFile = (name) => /\.(txt|tsv|tab|dat)$/i.test(name || '');
async function onImportFile() {
  const input = impEl('import-file');
  const file = input.files[0];
  if (!file) return;
  const current = () => input.isConnected && input === impEl('import-file') && input.files[0] === file;
  importState = null;
  impEl('import-text').value = '';
  impEl('import-preview').textContent = '読み込み中…';
  try {
    if (isTextFile(file.name)) {
      const { wb, delimiter } = textWorkbook(C.decodeText(await readBytes(file)));
      if (current()) loadImportWorkbook(wb, file.name, delimiter);
    } else {
      const wb = await readWorkbook(file);
      if (!current()) return;
      loadImportWorkbook(wb, file.name, '');
      // 照会の回答なら、回答の取込画面にこのファイルを渡して開けるようにする
      if (importState && importState.otherKind === 'shokaiReply') {
        impEl('import-preview').innerHTML = `<p class="error-text">このファイルは「照会の回答（再任用の希望の有無）」のようです。</p>
          <div class="row-actions"><button type="button" class="btn-primary" id="btn-open-reply">照会の回答の取込で開く</button></div>`;
        impEl('btn-open-reply').onclick = () => openShokaiReplyImport([file]);
      }
    }
  } catch (e) {
    if (!current()) return;
    importState = null;
    impEl('import-preview').innerHTML = `<p class="error-text">ファイルを読み込めませんでした：${escapeHtml(e.message)}</p>`;
  }
}
/** 貼り付けたテキストを読み込む（人事システムの画面からコピーした内容など） */
function onImportPaste() {
  const text = impEl('import-text').value;
  try {
    const { wb, delimiter } = textWorkbook(text);
    impEl('import-file').value = '';
    loadImportWorkbook(wb, '貼り付けたテキスト', delimiter);
  } catch (e) {
    importState = null;
    impEl('import-preview').innerHTML = `<p class="error-text">テキストを読み込めませんでした：${escapeHtml(e.message)}</p>`;
  }
}
function loadImportWorkbook(wb, fileName, delimiter) {
  importState = { wb, fileName, nensuFy: null, textDelimiter: delimiter };
  const sel = impEl('import-sheet');
  sel.innerHTML = wb.SheetNames.map((n) => `<option>${escapeHtml(n)}</option>`).join('');
  // 見出しから名簿・任用一覧を自動判別（データのあるシートを選ぶ）
  const withData = wb.SheetNames.find((n) => wb.Sheets[n]['!ref']);
  if (withData) sel.value = withData;
  const head = (sheetRows(wb.Sheets[sel.value]).slice(0, 10) || []).map((r) => (r || []).map((c) => String(c == null ? '' : c).normalize('NFKC').replace(/\s/g, '')));
  const has = (h) => head.some((r) => r.includes(h));
  if (has('級') && (has('号俸') || has('号給')) && (has('給料月額') || has('月額'))) setImportKind('kyuryo');
  else if (has('款項目コード') || has('款項目表示')) setImportKind('kamoku');
  else if (has('氏名') && has('区分名') && has('採用日')) setImportKind('meibo');
  else if (has('氏名') && has('開始日') && has('終了日')) setImportKind('jinjiNinyo');
  else if (has('氏名') && head.some((r) => r.some((c) => c.includes('希望の有無')))) setImportKind('shokaiReply');
  else if (has('氏名') && (has('再度の任用の希望') || has('退職の意向') || (has('評価') && has('総合評価')))) setImportKind('hyoka');
  else if (has('氏名') && head.some((r) => r.some((c) => c.includes('任用年数')))) setImportKind('nensu');
  else if (has('氏名') && has('任用期間')) setImportKind('ninyoIchiran');
  if (importRoot) impEl('import-kind').onchange();
  else renderImportPreview();
  if (importState.otherKind) {
    const label = document.querySelector(`#panel-import #import-kind option[value="${importState.otherKind}"]`);
    impEl('import-preview').insertAdjacentHTML('afterbegin', `<p class="error-text">このファイルは「${escapeHtml(label ? label.textContent : OTHER_KIND_LABEL[importState.otherKind] || importState.otherKind)}」のようです。${escapeHtml(IMPORT_KIND_PLACE[importState.otherKind] || '「Excel取込」タブ')}から取り込んでください。</p>`);
  }
}
function renderImportPreview() {
  if (importState) {
    importState.previewFy = currentFy();
    const key = JSON.stringify([impEl('import-kind').value, impEl('import-sheet').value, currentFy()]);
    if (importState.choiceKey !== key || importState.snapshot !== lastRaw) {
      importState.choiceKey = key;
      importState.dupChoice = {};
      importState.yearsChoice = {};
    }
    importState.snapshot = lastRaw;
  }
  renderImportPreviewInner();
  // 新規採用の流れ（①）から開いたときは、取り込んだらそのまま ② へ進む
  const run = importRoot && inlineFlow ? impEl('btn-import-run') : null;
  if (run && !run.disabled && !run.textContent.includes('保留')) run.textContent = inlineFlow === 'roster' ? '取り込む（任用が未登録の人がいれば ②任用の登録へ）' : '取り込んで ②任用の登録へ';
}
/** 「台帳にない職員は自動で追加する」を使う様式と、チェックに関係なく常に追加する様式 */
const CREATE_STAFF_KINDS = ['hyoka', 'appointments', 'evaluations'];
function syncCreateStaffUi(kind) {
  const el = impEl('import-create-staff');
  const label = el.closest('label');
  const txt = label.querySelector('.create-staff-text');
  label.style.display = ['kyuryo', 'kamoku'].includes(kind) ? 'none' : '';
  if (CREATE_STAFF_KINDS.includes(kind)) {
    if (el.disabled) { el.checked = el.dataset.pref !== '0'; el.disabled = false; }
    txt.textContent = '台帳にない職員は自動で追加する（オフにすると、未登録の職員の行は追加せず保留します）';
  } else {
    if (!el.disabled) el.dataset.pref = el.checked ? '1' : '0';
    el.checked = true;
    el.disabled = true;
    txt.textContent = 'この様式では、台帳にない職員は常に自動で追加されます（このチェックは使いません）';
  }
}
function createStaffOn(kind) { return !CREATE_STAFF_KINDS.includes(kind) || impEl('import-create-staff').checked; }
function hyokaCreateStaff() { return createStaffOn('hyoka'); }
function renderImportPreviewInner() {
  const box = impEl('import-preview');
  syncCreateStaffUi(impEl('import-kind').value);
  if (!importState) { box.innerHTML = ''; return; }
  const kind = impEl('import-kind').value;
  const ws = importState.wb.Sheets[impEl('import-sheet').value];
  if (kind === 'ninyoIchiran') { renderIchiranPreview(box, ws); return; }
  if (kind === 'meibo') { renderMeiboPreview(box, ws); return; }
  if (kind === 'jinjiNinyo') { renderJinjiPreview(box, ws); return; }
  if (kind === 'nensu') { renderNensuPreview(box, ws); return; }
  if (kind === 'hyoka') { renderHyokaPreview(box, ws); return; }
  if (kind === 'kyuryo') {
    box.innerHTML = `<p class="hint">給料表（表・級・号俸・給料月額）です。適用日を選び、新しい金額になる任用を確認してから取り込みます。</p>
      <div class="row-actions"><button class="btn-primary" id="btn-import-kyuryo">給料表の取込内容を確認する</button></div>`;
    impEl('btn-import-kyuryo').onclick = () => openSalaryImport(sheetRows(ws), importState.fileName);
    return;
  }
  if (kind === 'kamoku') {
    box.innerHTML = `<p class="hint">科目（会計・款項目）の一覧です。「科目管理」タブで、何年度の科目として取り込むかを選んで取り込みます。</p>
      <div class="row-actions"><button class="btn-primary" id="btn-import-kamoku">科目管理で取込内容を確認する</button></div>`;
    impEl('btn-import-kamoku').onclick = () => startKamokuImport(sheetRows(ws), importState.fileName);
    return;
  }
  const res = C.rowsToRecords(sheetRows(ws), kind, DATA.settings);
  importState.result = res;
  importState.kind = kind;
  if (res.error) { box.innerHTML = `<p class="error-text">${escapeHtml(res.error)}</p>`; return; }
  const schema = C.IMPORT_SCHEMAS[kind];
  const used = Object.keys(res.map);
  const header = sheetRows(ws)[res.headerRow] || [];
  const mapping = used.map((f) => `<li>${escapeHtml(schema.fields[f][0])} ← 「${escapeHtml(header[res.map[f]])}」列</li>`).join('');
  const selection = kind === 'evaluations' ? hyokaSelection(res.records, createStaffOn(kind)) : null;
  const plan = planImport(kind, selection ? selection.recs : res.records, createStaffOn(kind));
  if (selection) plan.skip.push(...selection.held);
  const cols = used.filter((f) => f !== 'number' || kind === 'staff' || kind === 'evaluations');
  const blocked = (selection || plan.skip.some(x => x.identity)) && !plan.add && !plan.update;
  box.innerHTML = `
    <h3>取込内容の確認</h3>
    ${selection ? hyokaHeldHtml(selection) : importMismatchHtml(plan.skip, kind === 'staff')}
    ${selection && selection.merged ? '<p class="hint">同じ内容の重複 '+selection.merged+'行をまとめました。</p>' : ''}
    <div class="import-summary">
      <div><strong>見出し行：</strong>${res.headerRow + 1}行目</div>
      <div><strong>対応付けた列</strong><ul>${mapping}</ul></div>
      <div><strong>結果（見込み）：</strong>新規 ${plan.add}件／更新 ${plan.update}件／スキップ ${plan.skip.length + res.skipped.length}件${plan.newStaff ? `／職員を自動追加 ${plan.newStaff}人` : ''}</div>
    </div>
    ${res.skipped.concat(plan.skip).length ? `<details><summary>スキップする行（${res.skipped.length + plan.skip.length}件）</summary><ul>${res.skipped.concat(plan.skip).map((s) => `<li>${s.row}行目：${escapeHtml(s.reason)}</li>`).join('')}</ul></details>` : ''}
    ${tableHtml(['行', ...cols.map((f) => escapeHtml(schema.fields[f][0]))], res.records.slice(0, 50).map((r) =>
      `<tr><td>${r._row}</td>${cols.map((f) => `<td>${escapeHtml(r[f])}</td>`).join('')}</tr>`))}
    ${res.records.length > 50 ? `<p class="muted">先頭50件を表示しています（全${res.records.length}件）。</p>` : ''}
    <div class="row-actions"><button class="btn-primary" id="btn-import-run"${blocked ? ' disabled' : ''}>${blocked ? '取り込める行がありません' : plan.skip.some(x => x.identity || x.hold) ? '保留分を除いて取り込む' : 'この内容で取り込む'}</button></div>`;
  if (selection) bindHyokaDupChoice(box, selection);
  impEl('btn-import-run').onclick = runImport;
}
// 同じ原本の中で番号が重複したら、行順で採用する人を決めない。
function duplicateRosterNumbers(records) {
  const seen = new Set(), duplicates = new Set();
  for (const r of records) {
    const key = C.searchKey(r.number);
    if (!key) continue;
    if (seen.has(key)) duplicates.add(key);
    seen.add(key);
  }
  return duplicates;
}
function matchRosterRow(data, row, index, duplicates) {
  const m = C.matchRosterStaff(data, row, index);
  if (duplicates.has(C.searchKey(row.number))) {
    return { staff: null, candidates: m.candidates, conflict: '原本内で職員番号が重複しています。該当行をすべて保留します' };
  }
  if (!m.conflict) {
    // 空欄は既存値を維持するため、更新後の組み合わせで日付を確認する。
    const dates = {};
    for (const key of ['birth', 'hireDate', 'retireDate']) dates[key] = row[key] || m.staff?.[key] || '';
    const prior = m.staff?.rehireConfirmed;
    const past = prior && dates.hireDate === prior.hireDate && dates.retireDate === prior.retireDate;
    const issues = staffDateIssues(dates, past ? 'past' : '');
    if (issues.length) {
      const msg = issues.map(x => x.rehire
        ? '退職日が採用日より前です。過去の退職歴の場合は、職員台帳で本人と両方の日付を確認して登録してから、再度取り込んでください。'
        : x.msg).join(' ');
      return { ...m, staff: null, conflict: msg };
    }
  }
  return m;
}
/** 人事システムの職員名簿の取込確認 */
function renderMeiboPreview(box, ws) {
  const res = C.parseMeibo(sheetRows(ws));
  importState.result = res;
  importState.kind = 'meibo';
  if (res.error) { box.innerHTML = `<p class="error-text">${escapeHtml(res.error)}</p>`; return; }
  const plan = planImport('meibo', res.records, true);
  const g = (v) => GENDER_LABEL[v || ''] || '';
  const index = C.importStaffIndex(DATA);
  const duplicates = duplicateRosterNumbers(res.records);
  const nHeld = plan.skip.filter((x) => x.identity).length;
  const nOk = plan.add + plan.update;
  box.innerHTML = `
    <h3>取込内容の確認（人事システムの職員名簿）</h3>
    ${importState.textDelimiter ? `<p class="muted">テキスト（${importState.textDelimiter === 'tab' ? 'タブ' : 'カンマ'}区切り）から読み込みました：${escapeHtml(importState.fileName)}</p>` : ''}
    ${importMismatchHtml(plan.skip, true)}
    <div class="import-summary">
      <div><strong>見出し行：</strong>${res.headerRow + 1}行目／<strong>取込対象：</strong>${res.records.length}人（職員台帳に新規 ${plan.add}人・更新 ${plan.update}人${nHeld ? `・<strong>要確認で保留 ${nHeld}人</strong>` : ''}）</div>
      <div><strong>読み込む項目：</strong>番号・氏名・ﾌﾘｶﾞﾅ・性別（1＝男性、0/2＝女性）・生年月日・採用日・退職日・区分名・職種・所属・職名・係・級・号・在職・郵便番号・住所・電話・携帯・Mail・緊急時連絡先</div>
      <div class="muted">C列（区分名）が「会計年度任用職員」の行だけを対象にします。PASS・内線等・財務・労務・経歴などの列は読み込みません。既存の職員とは職員番号・氏名・生年月日で照合し、名簿の値で上書きします。番号・氏名・生年月日が食い違う行や同姓同名で特定できない行は、台帳を変えずに保留します。</div>
    </div>
    ${res.excludedCount ? `<p class="muted">C列（区分名）が「会計年度任用職員」ではない行が${res.excludedCount}件あります。これらの行は内容を読まずに除外しました。</p>` : ''}
    ${res.skipped.length ? `<details><summary>取り込まない行（${res.skipped.length}件）</summary><ul>${res.skipped.map((x) => `<li>${x.row}行目：${escapeHtml(x.reason)}</li>`).join('')}</ul></details>` : ''}
    ${tableHtml(['行', '番号', '氏名', 'ﾌﾘｶﾞﾅ', '性別', '生年月日', '採用日', '退職日', '所属', '職名', '在職', '職員台帳'],
      res.records.slice(0, 100).map((r) => {
        const m = matchRosterRow(DATA, r, index, duplicates);
        const hit = m.staff;
        return `<tr class="${m.conflict ? 'row-warning' : ''}"><td>${r._row}</td><td>${escapeHtml(r.number)}</td><td>${escapeHtml(r.name)}</td><td>${escapeHtml(r.kana)}</td><td>${g(r.gender)}</td>
          <td>${C.toWarekiShort(r.birth)}</td><td>${C.toWarekiShort(r.hireDate)}</td><td>${C.toWarekiShort(r.retireDate)}</td>
          <td>${escapeHtml(r.dept)}${r.section ? `<br><small>${escapeHtml(r.section)}</small>` : ''}</td><td>${escapeHtml(r.title)}</td><td>${escapeHtml(r.inService)}</td>
          <td>${m.conflict ? `<span class="badge error">要確認</span> <small>${escapeHtml(m.conflict)}</small>` : hit ? `<span class="badge">更新</span> ${escapeHtml(hit.name)}` : '<span class="badge ok">新規</span>'}</td></tr>`;
      }),
      '取り込む職員がいません（C列の区分名が「会計年度任用職員」の行がありません）。')}
    ${res.records.length > 100 ? `<p class="muted">先頭100件を表示しています（全${res.records.length}件）。</p>` : ''}
    ${rosterAbsentHtml(res.records)}
    <div class="row-actions"><button class="btn-primary" id="btn-import-run"${nOk ? '' : ' disabled'}>${!nOk ? '取り込める行がありません' : nHeld ? `保留分を除く${nOk}人を取り込む` : 'この内容で取り込む'}</button></div>`;
  impEl('btn-import-run').onclick = runImport;
}
/** 名簿にいない在職中の職員（退職している可能性）：取込前の確認 */
/** 名簿に載っている職員（ids）と、照合を保留した行の候補者（held：在否を判定しない） */
function rosterPresence(records) {
  const index = C.importStaffIndex(DATA);
  const duplicates = duplicateRosterNumbers(records);
  const ids = [], held = [];
  for (const r of records) {
    const m = matchRosterRow(DATA, r, index, duplicates);
    if (m.conflict) held.push(...m.candidates.map((s) => s.id));
    else if (m.staff) ids.push(m.staff.id);
  }
  return { ids, held };
}
function rosterAbsentHtml(records) {
  const t = todayISO();
  const { ids, held } = rosterPresence(records);
  const heldSet = new Set(held);
  const absent = C.rosterAbsent(DATA, ids, t).filter((x) => !heldSet.has(x.staff.id));
  const full = C.rosterLooksFull(DATA, ids.concat(held), t);
  return `<div class="roster-absent${absent.length && full ? ' warn' : ''}">
    <label class="checkbox-label"><input type="checkbox" id="import-roster-full"${full ? ' checked' : ''}> この名簿は<strong>会計年度任用職員の全員分</strong>（名簿にいない在職中の職員を「退職の確認」の対象にする）</label>
    ${held.length ? `<div class="muted">要確認で保留した行の台帳の職員（${heldSet.size}人）は、名簿にいるか判定できないため「名簿にいない職員」にしません。</div>` : ''}
    ${absent.length
    ? `<div><strong>名簿にいない在職中の職員：${absent.length}人</strong>（退職者は名簿から消えるため、退職している可能性があります）<br>${absent.map(({ appt, staff }) => `${escapeHtml(staff.name || '')}<small class="muted">（${escapeHtml(appt.dept || '')}）</small>`).join('、')}</div>
       <div class="muted">取り込んだあと、任用一覧の「名簿にいない職員の確認」で、退職を登録するか、在職中（名簿漏れ）にしてください。${full ? '' : '一部の人だけの名簿のときは、チェックを外して取り込んでください。'}</div>`
    : '<div class="muted">名簿にいない在職中の職員はいません。</div>'}
  </div>`;
}
/** 人事システムの任用（在職期間）の取込確認 */
function groupByPerson(records) {
  const map = new Map();
  for (const r of records) {
    const k = r.number ? `no:${r.number}` : `nm:${String(r.name).replace(/[\s　]/g, '')}`;
    if (!map.has(k)) map.set(k, { number: r.number, name: r.name, rows: [] });
    map.get(k).rows.push(r);
  }
  return [...map.values()];
}
function periodText(x, withKubun) {
  return `${withKubun ? `${escapeHtml(x.kubunText)}：` : ''}${C.toWarekiShort(x.start)}～${x.end ? C.toWarekiShort(x.end) : '（継続中）'}${x.reason ? `（${escapeHtml(x.reason)}）` : ''}${x.continuous === false ? ` <span class="badge warn">${x.gapDays}日空き</span>` : ''}`;
}
function renderJinjiPreview(box, ws) {
  const res = C.parseJinjiNinyo(sheetRows(ws));
  importState.result = res;
  importState.kind = 'jinjiNinyo';
  if (res.error) { box.innerHTML = `<p class="error-text">${escapeHtml(res.error)}</p>`; return; }
  const people = groupByPerson(res.records);
  box.innerHTML = `
    <h3>取込内容の確認（人事システムの任用）</h3>
    <div class="import-summary">
      <div><strong>見出し行：</strong>${res.headerRow + 1}行目／<strong>在職期間：</strong>${res.records.length}件（${people.length}人）</div>
      <div class="muted">職員ごとに、人事システムの在職期間（区分・開始日・終了日・退職事由）で置き換えます。任用一覧の任用は変更しません。勤続（年休の継続勤務年数）と、フルタイムの継続（退手・共済の切替）の判定に使い、任期が継続しているか（途切れ）を確認できます。見出しのない列（「変・複」など）は読み込みません。</div>
    </div>
    ${res.skipped.length ? `<details><summary>取り込まない行（${res.skipped.length}件）</summary><ul>${res.skipped.map((x) => `<li>${x.row}行目：${escapeHtml(x.reason)}</li>`).join('')}</ul></details>` : ''}
    ${tableHtml(['職員番号', '氏名', '在職期間（古い順）', '継続', '職員台帳'], people.slice(0, 200).map((pp) => {
      const tl = C.employmentTimeline({ employment: pp.rows });
      const gaps = tl.filter((x) => x.continuous === false);
      const open = pp.rows.some((x) => !x.end);
      const hit = C.findStaffForMeibo(DATA, pp);
      return `<tr class="${gaps.length ? 'row-warning' : ''}"><td>${escapeHtml(pp.number)}</td><td>${escapeHtml(pp.name)}</td>
        <td>${tl.map((x) => periodText(x, true)).join('<br>')}</td>
        <td>${gaps.length ? '<span class="badge warn">途切れあり</span>' : '<span class="badge ok">途切れなし</span>'}${open ? '<br><small>在職中</small>' : '<br><small class="muted">退職済み</small>'}</td>
        <td>${hit ? `<span class="badge">更新</span> ${escapeHtml(hit.name)}` : '<span class="badge ok">新規</span>'}</td></tr>`;
    }), '取り込む在職期間がありません。')}
    <div class="row-actions"><button class="btn-primary" id="btn-import-run"${res.records.length ? '' : ' disabled'}>この内容で取り込む</button></div>`;
  impEl('btn-import-run').onclick = runImport;
}
/** 年数確認データの取込確認 */
function renderNensuPreview(box, ws) {
  const res = C.parseNensu(sheetRows(ws));
  importState.result = res;
  importState.kind = 'nensu';
  if (res.error) { box.innerHTML = `<p class="error-text">${escapeHtml(res.error)}</p>`; return; }
  // 何年度の年目として取り込むか（既定は画面上部で選んでいる年度）
  if (!importState.nensuFy) importState.nensuFy = currentFy();
  const fy = importState.nensuFy;
  const baseFy = C.fiscalYearOf(todayISO());
  const fyOptions = [...new Set([baseFy - 2, baseFy - 1, baseFy, baseFy + 1, baseFy + 2, currentFy(), fy])].sort((a, b) => a - b);
  const limit = Number(DATA.settings.reappointLimit);
  box.innerHTML = `
    <h3>取込内容の確認（年数確認データ）</h3>
    <div class="import-summary">
      <div><strong>見出し行：</strong>${res.headerRow + 1}行目／<strong>対象：</strong>${res.records.length}人</div>
      <div class="nensu-fy"><label><strong>「会計年度任用年数」を何年度の年目として取り込むか</strong>
        <select id="nensu-fy">${fyOptions.map((y) => `<option value="${y}"${y === fy ? ' selected' : ''}>${C.fyLabel(y)}（${y}）${y === baseFy ? '・今年度' : y === baseFy + 1 ? '・翌年度' : ''}</option>`).join('')}</select></label>
        <small class="muted">例：今年度の年目をまとめたデータなら今年度、翌年度に何年目になるかをまとめたデータなら翌年度を選びます。</small></div>
      <div class="muted">${C.fyLabel(fy)}の任用がある職員は、その任用の「会計年度（3年周期の何年目）」にも入れます。${limit + 1}年目の職員は翌年度が公募の対象になります（市マニュアル第Ⅷ章2）。</div>
    </div>
    ${res.skipped.length ? `<details><summary>取り込まない行（${res.skipped.length}件）</summary><ul>${res.skipped.map((x) => `<li>${x.row}行目：${escapeHtml(x.reason)}</li>`).join('')}</ul></details>` : ''}
    ${tableHtml(['番号', '氏名', '身分', '所属名', '職名', `${fyShort(fy)}年度の年目`, '公募年度', '現在の登録', '職員台帳'], res.records.slice(0, 300).map((r) => {
      const hit = C.findStaffForMeibo(DATA, r);
      const appt = hit ? C.latestAppointmentsOfFy(DATA, fy).find((a) => a.staffId === hit.id) : null;
      const cur = appt ? C.yearInServiceOf(DATA, appt) : null;
      const pfy = fy + limit + 2 - r.years;
      return `<tr class="${pfy === fy + 1 ? 'row-info' : ''}"><td>${escapeHtml(r.number)}</td><td>${escapeHtml(r.name)}</td><td>${escapeHtml(r.kubunText)}</td>
        <td>${escapeHtml(r.dept)}</td><td>${escapeHtml(r.title)}</td><td><strong>${r.years}年目</strong></td>
        <td>${pfy === fy + 1 ? `<span class="badge warn">${fyShort(pfy)}.4 公募</span>` : `${fyShort(pfy)}.4`}</td>
        <td>${cur == null ? '<span class="muted">任用なし</span>' : cur === r.years ? `${cur}年目` : `<span class="badge warn">${cur}年目 → ${r.years}年目</span>`}</td>
        <td>${hit ? `<span class="badge">更新</span> ${escapeHtml(hit.name)}` : '<span class="badge ok">新規</span>'}</td></tr>`;
    }), '取り込む職員がいません。')}
    <div class="row-actions"><button class="btn-primary" id="btn-import-run"${res.records.length ? '' : ' disabled'}>${C.fyLabel(fy)}の年目として取り込む</button></div>`;
  impEl('nensu-fy').onchange = (e) => { importState.nensuFy = Number(e.target.value); renderImportPreview(); };
  impEl('btn-import-run').onclick = runImport;
}
/** 人事評価の一覧（人事システム）の取込確認：見出しの名前で読んだ列と、取り出す情報を確認する */
function importMismatchText(r, match) {
  const people = match.candidates.map(st => `${st.number || '番号なし'} ${st.name}`).join('、');
  return `原本　${r.number || '番号なし'} ${r.name || '氏名なし'}　／　台帳　${people || '該当なし'}　（${match.conflict}）`;
}
/** 名簿・職員台帳の取込用：生年月日も並べて表示する */
function rosterMismatchText(r, match) {
  const who = (x) => `${x.number || '番号なし'} ${x.name || '氏名なし'}${x.birth ? `（${C.toWarekiShort(x.birth)}生）` : ''}`;
  return `原本　${who(r)}　／　台帳　${match.candidates.map(who).join('、') || '該当なし'}　（${match.conflict}）`;
}
function importMismatchHtml(skips, roster = false) {
  const held = skips.filter(x => x.identity);
  if (!held.length) return '';
  return `<div class="years-alert identity-hold" role="alert"><strong>要確認　${held.length}件は取り込みません</strong>
    <p>${roster ? '職員番号・氏名・生年月日を照合し、原本または台帳を訂正してから再度取り込んでください。保留した行以外は取り込めます。<br>改姓や職員番号の変更で食い違う場合は、職員台帳で本人であることを確認したうえで台帳の氏名・職員番号を訂正し、もう一度取り込んでください。' : '職員番号と氏名を照合し、原本または台帳を訂正してから再度取り込んでください。'}</p>
    <ul>${held.map(x => `<li>${x.row}行目　${escapeHtml(x.reason)}</li>`).join('')}</ul></div>`;
}
/**
 * 人事評価の一覧：取り込む行を決める（確認画面と取込の実行で同じ処理を使い、件数を一致させる）。
 * 1) 別人・同姓同名の食い違いは保留（最優先）  2) 自動追加がオフなら台帳に未登録の職員は保留
 * 3) 同一職員・同年度・同じ期（期なし同士を含む）の行は、内容が完全に同じなら1件、異なる回答は選ばれるまで全行保留
 */
const HYOKA_DIFF_FIELDS = [['grade', '評語'], ['total', '合計点'], ['retiredMark', '退職の評価'], ['comment', '評価コメント'], ['years', '会計年度任用年数'], ['wish', '再度の任用の希望'],
  ['retireIntent', '退職の意向'], ['retireText', '退職の意向（記載）'], ['evaluator', '評価者'], ['evaluatedAt', '評価年月日'],
  ['overall', '総合評価'], ['ability', '能力評価'], ['performance', '業績評価'], ['recommend', '再度の任用']];
function hyokaPeriodKey(p) {
  const s = String(p || '').normalize('NFKC').replace(/\s/g, '');
  return /上/.test(s) ? '上期' : /下/.test(s) ? '下期' : s;
}
function hyokaSig(r) { return JSON.stringify(HYOKA_DIFF_FIELDS.map(([f]) => (typeof r[f] === 'string' ? r[f].trim() : r[f]))); }
function hyokaSelection(records, createStaff) {
  const index = C.importStaffIndex(DATA);
  const choices = (importState && importState.dupChoice) || {};
  const matches = new Map();
  const held = [];
  const live = [];
  for (const r of records) {
    const m = C.matchImportStaff(DATA, r, index);
    matches.set(r, m);
    if (m.conflict) held.push({ row: r._row, identity: true, reason: importMismatchText(r, m) });
    else if (!m.staff && !createStaff) held.push({ row: r._row, hold: 'unregistered', reason: `原本　${r.number || '番号なし'} ${r.name || '氏名なし'}　（台帳に未登録です。「台帳にない職員は自動で追加する」がオフのため追加せず保留します）` });
    else live.push(r);
  }
  const fyOf = (r) => r.fiscalYear || currentFy();
  // 台帳にまだない人も、原本内で同じ番号に複数の氏名があれば全行を保留する。
  const names = new Map(), numbers = new Map();
  const addPair = (map, k, v) => {
    if (!k || !v) return;
    if (!map.has(k)) map.set(k, new Set());
    map.get(k).add(v);
  };
  for (const r of live) {
    if (matches.get(r).staff?.number) continue;
    const no = C.searchKey(r.number), name = C.searchKey(r.name);
    addPair(names, no, name);
    addPair(numbers, name, no);
  }
  const byKey = new Map();
  for (const r of live) {
    const name = C.searchKey(r.name), no = C.searchKey(r.number);
    if (!matches.get(r).staff?.number && (names.get(no)?.size > 1 || numbers.get(name)?.size > 1 ||
        (!no && numbers.has(name)))) {
      held.push({ row: r._row, identity: true, reason: `原本内で職員番号と氏名の組合せを確認してください（${r.number || '番号なし'} ${r.name}）` });
      continue;
    }
    const m = matches.get(r);
    const who = m.staff ? m.staff.id : `new:${C.searchKey(r.name)}`;
    const key = `${who}|${fyOf(r)}|${hyokaPeriodKey(r.period)}`;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(r);
  }
  const chosenRows = new Set();
  const groups = [];
  let merged = 0;
  let pendingRows = 0;
  for (const [key, rows] of byKey) {
    const variants = [];
    for (const r of rows) {
      const v = variants.find((x) => x.sig === hyokaSig(r));
      if (v) { v.rows.push(r._row); merged += 1; } else variants.push({ sig: hyokaSig(r), rec: r, rows: [r._row] });
    }
    if (variants.length === 1) { chosenRows.add(variants[0].rec); continue; }
    const pick = variants.find((v) => String(choices[key]) === String(v.rec._row));
    const none = choices[key] === 'none';
    const g = { key, name: rows[0].name, number: rows[0].number, fy: fyOf(rows[0]), period: hyokaPeriodKey(rows[0].period), variants, chosen: pick ? String(pick.rec._row) : none ? 'none' : '' };
    groups.push(g);
    if (pick) chosenRows.add(pick.rec);
    if (!pick) {
      const n = variants.reduce((a, v) => a + v.rows.length, 0);
      if (!none) pendingRows += n;
      for (const v of variants) for (const rn of v.rows) held.push({ row: rn, hold: 'dup', reason: `${g.name}　${fyShort(g.fy)}年度${g.period ? ` ${g.period}` : '（期なし）'}に内容の異なる回答が${variants.length}通りあります。${none ? '「どれも取り込まない」を選択中です' : '採用する行を選ぶまで取り込みません'}` });
    } else {
      for (const v of variants) if (v !== pick) for (const rn of v.rows) held.push({ row: rn, hold: 'dupOther', reason: `${g.name}　同じ期の別の回答（${pick.rec._row}行目）を選んだため取り込みません` });
    }
  }
  const recs = live.filter((r) => chosenRows.has(r)).sort((a, b) => a._row - b._row);
  const newKeys = new Set(recs.filter((r) => !matches.get(r).staff).map((r) => `${C.searchKey(r.number)}\n${C.searchKey(r.name)}`));
  return { recs, held, groups, matches, merged, pendingRows, newStaff: newKeys.size };
}
function hyokaHeldHtml(sel) {
  const unreg = sel.held.filter((x) => x.hold === 'unregistered');
  return `${importMismatchHtml(sel.held)}
    ${unreg.length ? `<div class="years-alert identity-hold" role="alert" id="hyoka-unregistered"><strong>台帳に未登録　${unreg.length}件は追加せず保留します</strong>
      <p>「台帳にない職員は自動で追加する」がオフです。追加するには、チェックをオンにするか、先に職員名簿を取り込んでください。台帳にいる職員の行は通常どおり取り込めます。</p>
      <ul>${unreg.map((x) => `<li>${x.row}行目　${escapeHtml(x.reason)}</li>`).join('')}</ul></div>` : ''}
    ${sel.groups.length ? `<div class="years-alert hyoka-dup" role="alert" id="hyoka-dup-box"><strong>同じ職員・同じ年度・同じ期で、内容が異なる回答があります（${sel.groups.length}組）</strong>
      <p>行の順で上書きはしません。採用する行を選んでください。選ぶまでその組は取り込まず、ほかの行は取り込めます（完全に同じ内容の行は1件にまとめます）。</p>
      ${sel.groups.map((g, gi) => {
    const diffs = HYOKA_DIFF_FIELDS.filter(([f]) => new Set(g.variants.map((v) => JSON.stringify(v.rec[f]))).size > 1).map(([, l]) => l);
    const cell = (r) => 'overall' in r
      ? [['総合評価',r.overall], ['能力',r.ability], ['業績',r.performance], ['再度の任用',C.RECOMMEND_LABEL[r.recommend]], ['評価者',r.evaluator], ['所見',r.comment]]
        .map(([label,value]) => label+' '+escapeHtml(value || '—')).join('／')
      : `評語 ${escapeHtml(r.retiredMark ? '退職' : r.grade || '—')}${r.total !== '' ? `（${r.total}点）` : ''}／年数 ${r.years === '' ? '空欄' : `${r.years}年目`}／希望 ${r.wish === 'yes' ? '希望する' : r.wish === 'no' ? '希望しない' : escapeHtml(r.wishRaw || '空欄')}／退職の意向 ${r.retireIntent ? `あり（${escapeHtml(r.retireText)}）` : 'なし'}${r.comment ? `<br><small>コメント：${escapeHtml(r.comment)}</small>` : ''}${r.evaluator ? `<br><small>${escapeHtml(r.evaluator)}</small>` : ''}${r.evaluatedAt ? `／評価日 ${escapeHtml(r.evaluatedAt)}` : ''}`;
    return `<fieldset class="hyoka-dup-group" data-dup-key="${escapeHtml(g.key)}"><legend>${escapeHtml(g.number)} ${escapeHtml(g.name)}　${fyShort(g.fy)}年度 ${g.period ? escapeHtml(g.period) : '（期なし）'}　<span class="muted">違い：${diffs.length ? diffs.map(escapeHtml).join('・') : '内容'}</span></legend>
        ${g.variants.map((v, vi) => `<label class="checkbox-label"><input type="radio" name="hyoka-dup-${gi}" id="hyoka-dup-${gi}-${vi}" data-dup-group="${gi}" value="${v.rec._row}"${g.chosen === String(v.rec._row) ? ' checked' : ''}> 原本 ${v.rows.join('・')}行目：${cell(v.rec)}</label>`).join('')}
        <label class="checkbox-label"><input type="radio" name="hyoka-dup-${gi}" id="hyoka-dup-${gi}-none" data-dup-group="${gi}" value="none"${g.chosen === 'none' ? ' checked' : ''}> どれも取り込まない</label></fieldset>`;
  }).join('')}
      <div class="muted" id="hyoka-dup-count">選択済み ${sel.groups.filter((g) => g.chosen).length}／${sel.groups.length}組・選択待ち ${sel.pendingRows}行</div></div>` : ''}`;
}
function bindHyokaDupChoice(box, sel) {
  box.querySelectorAll('[data-dup-group]').forEach((inp) => {
    inp.onchange = () => {
      const g = sel.groups[Number(inp.dataset.dupGroup)];
      importState.dupChoice = { ...(importState.dupChoice || {}), [g.key]: inp.value };
      const y = window.scrollY, top = importRoot ? importRoot.scrollTop : 0;
      renderImportPreview();
      window.scrollTo(0, y);
      if (importRoot) importRoot.scrollTop = top;
      const again = box.querySelector(`#${inp.id}`);
      if (again) again.focus({ preventScroll: true });
    };
  });
}
function renderHyokaPreview(box, ws) {
  const res = C.parseHyokaIchiran(sheetRows(ws), DATA.settings);
  importState.result = res;
  importState.kind = 'hyoka';
  if (res.error) { box.innerHTML = `<p class="error-text">${escapeHtml(res.error)}</p>`; return; }
  const sel = hyokaSelection(res.records, hyokaCreateStaff());
  const matches = sel.matches;
  const held = sel.held.filter((x) => x.identity);
  const recs = sel.recs;
  const heldHtml = hyokaHeldHtml(sel);
  if (!recs.length && !sel.groups.length) {
    box.innerHTML = `<h3>取込内容の確認（人事評価の一覧）</h3>${heldHtml}
      <button class="btn-primary" id="btn-import-run" disabled>取り込める行がありません</button>`;
    return;
  }
  const fyOf = (r) => r.fiscalYear || currentFy();
  const cnt = (f) => recs.filter(f).length;
  const fys = [...new Set(recs.map(fyOf))].sort();
  const noted = recs.filter((r) => r._notes.length);
  // 会計年度任用年数をシステムの年目と突き合わせる（違う場合は既定でシステムに合わせる）
  if (!importState.yearsChoice) importState.yearsChoice = {};
  const choice = importState.yearsChoice;
  const sysOf = (r) => {
    const hit = matches.get(r).staff;
    return hit && r.years !== '' ? C.systemCycleYear(DATA, hit.id, fyOf(r)) : null;
  };
  const diffs = recs.filter((r) => { const y = sysOf(r); return y != null && y !== r.years; });
  const adoptOf = (r) => choice[r._row] || 'system';
  box.innerHTML = `
    <h3>取込内容の確認（人事評価の一覧）</h3>
    ${heldHtml}
    ${!recs.length ? '' : diffs.length ? `<div class="years-alert">
      <div class="years-alert-title">⚠ 会計年度任用年数がシステムと違う職員が <strong>${diffs.length}人</strong> います。確認してください。</div>
      <div>基本的にはシステムの年目が正しいため、<strong>既定では「システムに合わせる」</strong>（ファイルの年数は取り込まない）になっています。ファイルのほうが正しい職員だけ「ファイルに合わせる」を選んでください。どちらに合わせたかは記録され、「年目・任用意向」タブで確認できます。</div>
      <div class="row-actions"><button type="button" class="btn-small" id="years-all-system">すべてシステムに合わせる</button><button type="button" class="btn-small" id="years-all-file">すべてファイルに合わせる</button>
        <span class="muted" id="years-choice-count"></span></div>
    </div>` : `<p class="success-text">会計年度任用年数は、システムの年目とすべて一致しています（システムに年目がない職員はファイルの年数を入れます）。</p>`}
    <div class="import-summary">
      <div><strong>見出し行：</strong>${res.headerRow + 1}行目／<strong>取り込む行：</strong><span id="hyoka-import-count">${recs.length}</span>件${fys.length ? `（${fys.map((y) => C.fyLabel(y)).join('・')}）` : ''}${sel.newStaff ? `／職員を自動追加 ${sel.newStaff}人` : ''}${sel.merged ? `／内容が完全に同じ重複 ${sel.merged}行は1件にまとめます` : ''}${sel.pendingRows ? `／<strong>選択待ちで保留 ${sel.pendingRows}行</strong>` : ''}</div>
      <div><strong>見出しの名前で読んだ列</strong>（列の並びが変わっても、見出しの名前が同じなら読めます）：
        <div class="hyoka-cols">${res.columns.map((c) => `<span class="hyoka-col${['years', 'wish', 'retire'].includes(c.field) ? ' key' : ''}">${escapeHtml(c.label)}<small>${XLSX.utils.encode_col(c.col)}列</small></span>`).join('')}</div></div>
      ${res.missing.length ? `<div class="warn-text">見つからない列：${res.missing.map(escapeHtml).join('、')}（この情報は取り込みません）</div>` : ''}
      <div class="muted">読まない列：${res.ignored.length ? res.ignored.map(escapeHtml).join('、') : 'なし'}。「総合評価」の列は${res.overallIsGrade ? '評語' : '評価コメント（文章）'}として読みます。</div>
      <div><strong>取り出す情報：</strong>年目 ${cnt((r) => r.years !== '')}人／再度の任用を希望する ${cnt((r) => r.wish === 'yes')}人・希望しない ${cnt((r) => r.wish === 'no')}人・空欄 ${cnt((r) => !r.wish)}人／<strong>退職の意向あり ${cnt((r) => r.retireIntent)}人</strong>${cnt((r) => r.retiredMark) ? `／評価が「退職」${cnt((r) => r.retiredMark)}人` : ''}</div>
      <div class="muted">会計年度任用年数は、システムと一致・システムに年目がない職員はその年度の「3年周期の年目」として入れ（任用の年目にも反映）、システムと違う職員は上で選んだほうに合わせます。希望・退職の意向が空欄の行は、入力済みの内容を消しません。上期と下期の両方がある場合、評語・コメントは下期を優先します。</div>
    </div>
    ${res.skipped.length ? `<details><summary>取り込まない行（${res.skipped.length}件）</summary><ul>${res.skipped.map((x) => `<li>${x.row}行目：${escapeHtml(x.reason)}</li>`).join('')}</ul></details>` : ''}
    ${noted.length ? `<details open><summary>確認が必要な行（${noted.length}件）</summary><ul>${noted.map((r) => `<li>${r._row}行目 ${escapeHtml(r.name)}：${r._notes.map(escapeHtml).join('／')}</li>`).join('')}</ul></details>` : ''}
    ${tableHtml(['行', '職員番号', '氏名', '所属・職名', '年度・期', '評価（合計）', '会計年度任用年数', '再度の任用の希望', '退職の意向', '職員台帳'], recs.slice(0, 300).map((r) => {
      const hit = matches.get(r).staff;
      const fy = fyOf(r);
      const pfy = r.years !== '' ? fy + Number(DATA.settings.reappointLimit) + 2 - r.years : null;
      const sys = sysOf(r);
      const differs = sys != null && sys !== r.years;
      return `<tr class="${differs ? 'row-years-diff' : r.retireIntent || r.retiredMark || r.wish === 'no' ? 'row-warning' : ''}"><td>${r._row}</td><td>${escapeHtml(r.number)}</td><td>${escapeHtml(r.name)}</td>
        <td>${escapeHtml(r.dept)}<br><small class="muted">${escapeHtml(r.title)}</small></td><td>${fyShort(fy)}年度 ${escapeHtml(r.period)}</td>
        <td>${r.retiredMark ? '<span class="badge warn">退職</span>' : `${escapeHtml(r.grade || '—')}${r.total !== '' ? `（${r.total}点）` : ''}`}</td>
        <td>${r.years === '' ? '<span class="muted">空欄</span>' : differs
          ? `<div class="years-diff"><span class="badge error">確認</span> ファイル <strong>${r.years}年目</strong>／システム <strong>${sys}年目</strong></div>
             <select class="years-choice" data-years-row="${r._row}"><option value="system"${adoptOf(r) === 'system' ? ' selected' : ''}>システムに合わせる（${sys}年目のまま）</option><option value="file"${adoptOf(r) === 'file' ? ' selected' : ''}>ファイルに合わせる（${r.years}年目にする）</option></select>`
          : `<strong>${r.years}年目</strong>${pfy === fy + 1 ? ` <span class="badge warn">${fyShort(pfy)}.4 公募</span>` : ''}${sys == null ? '<br><small class="muted">システムに年目なし → ファイルの年数を入れる</small>' : '<br><small class="muted">システムと一致</small>'}`}</td>
        <td>${r.wish === 'yes' ? '<span class="badge ok">希望する</span>' : r.wish === 'no' ? '<span class="badge warn">希望しない</span>' : `<span class="muted">${escapeHtml(r.wishRaw || '空欄')}</span>`}</td>
        <td>${r.retireIntent ? `<span class="badge warn">あり</span> <small>${escapeHtml(r.retireText)}</small>` : `<span class="muted">${escapeHtml(r.retireText || 'なし')}</span>`}</td>
        <td>${hit ? `<span class="badge">更新</span>` : '<span class="badge ok">新規</span>'}</td></tr>`;
    }), '取り込む職員がいません。')}
    <div class="row-actions"><button class="btn-primary" id="btn-import-run"${recs.length ? '' : ' disabled'}>${sel.held.length || sel.pendingRows ? (recs.length ? `保留分を除く${recs.length}件を取り込む` : '取り込める行がありません') : 'この内容で取り込む'}</button>${diffs.length ? `<span class="warn-text">年数が違う${diffs.length}人は、選んだほうに合わせます</span>` : ''}</div>`;
  impEl('btn-import-run').onclick = runImport;
  bindHyokaDupChoice(box, sel);
  // 選んでも画面を描き直さない（スクロール位置がそのままなので、続けて下の行を選べる）
  const sels = [...box.querySelectorAll('[data-years-row]')];
  const updateCount = () => {
    const el = impEl('years-choice-count');
    if (!el) return;
    const nFile = diffs.filter((r) => adoptOf(r) === 'file').length;
    el.textContent = `現在：システムに合わせる ${diffs.length - nFile}人／ファイルに合わせる ${nFile}人`;
    sels.forEach((sel) => sel.classList.toggle('chosen-file', sel.value === 'file'));
  };
  sels.forEach((sel) => (sel.onchange = () => { choice[sel.dataset.yearsRow] = sel.value; updateCount(); }));
  const all = (v) => () => { diffs.forEach((r) => { choice[r._row] = v; }); sels.forEach((sel) => { sel.value = v; }); updateCount(); };
  if (diffs.length) { impEl('years-all-system').onclick = all('system'); impEl('years-all-file').onclick = all('file'); updateCount(); }
}
/** 名簿の採用日を含む任用が未登録の職員（新規採用者の任用登録漏れ） */
function hiresWithoutAppointment(staffIds) {
  return DATA.staff.filter((s) => (!staffIds || staffIds.includes(s.id)) && s.hireDate && !C.isRetiredStaff(s) && !C.hasAppointmentOn(DATA, s.id, s.hireDate));
}
function hireAppointmentPreset(s) {
  return {
    staffId: s.id, recruitMethod: 'public', yearInService: 1, deptCode: s.rosterDeptCode || '', dept: s.rosterDept || '', workplace: s.rosterDept || '',
    title: s.rosterTitle || '', start: s.hireDate, end: C.fiscalYearEnd(C.fiscalYearOf(s.hireDate)),
  };
}
function hiresTableHtml(list) {
  return tableHtml(['職員番号', '氏名', '採用日', '名簿の所属', '名簿の職名', ''],
    list.map((s) => `<tr>${staffNumberCell(s.id)}<td>${nameLink(s.id)}</td><td>${C.formatDateJa(s.hireDate)}</td><td>${escapeHtml(s.rosterDept || '')}</td><td>${escapeHtml(s.rosterTitle || '')}</td>
      <td><button class="btn-small" data-hire-appt="${s.id}">任用を登録</button></td></tr>`), '');
}
function bindHireButtons(root) {
  root.querySelectorAll('[data-hire-appt]').forEach((b) => (b.onclick = () => openAppointForm(null, hireAppointmentPreset(staffById(b.dataset.hireAppt)))));
}
/** 任用一覧（総務課の様式）の取込確認 */
function renderIchiranPreview(box, ws) {
  const res = C.parseNinyoIchiran(sheetRows(ws), currentFy());
  importState.result = res;
  importState.kind = 'ninyoIchiran';
  if (res.error) { box.innerHTML = `<p class="error-text">${escapeHtml(res.error)}</p>`; return; }
  const plan = planImport('ninyoIchiran', res.records, true);
  const noted = res.records.filter((r) => r._notes.length);
  box.innerHTML = `
    <h3>取込内容の確認（任用一覧）</h3>
    <div class="import-summary">
      <div><strong>見出し行：</strong>${res.headerRow + 1}行目／<strong>年度：</strong>${res.fy ? `${C.fyLabel(res.fy)}（見出し「社会保険」列から判定）` : `見出しから判定できないため${C.fyLabel(currentFy())}を使用`}</div>
      <div><strong>読み取った列：</strong>${Object.keys(res.map).length}列</div>
      <div><strong>結果（見込み）：</strong>任用 新規 ${plan.add}件／更新 ${plan.update}件／スキップ ${res.skipped.length}件${plan.newStaff ? `／職員を台帳に追加 ${plan.newStaff}人` : ''}</div>
      <p class="muted">同じ職員・同じ開始日の任用がすでにあれば、Excelの内容で上書きします（同じファイルを何度取り込んでも二重登録されません）。</p>
    </div>
    ${res.skipped.length ? `<details open><summary>取り込まない行（${res.skipped.length}件）</summary><ul>${res.skipped.map((s) => `<li>${s.row}行目：${escapeHtml(s.reason)}</li>`).join('')}</ul></details>` : ''}
    ${noted.length ? `<details open><summary>確認が必要な行（${noted.length}件）</summary><ul>${noted.map((r) => `<li>${r._row}行目 ${escapeHtml(r.name)}：${r._notes.map(escapeHtml).join('／')}</li>`).join('')}</ul></details>` : ''}
    ${tableHtml(['行', '年目', '職員番号', '氏名', '区分', '所属名', '業務内容', '任用期間', '時間/週', '基礎額', '給料・報酬', '期末', '社会保険', '雇保/退手'],
      res.records.slice(0, 100).map((r) => `<tr class="${r._notes.length ? 'row-warning' : ''}"><td>${r._row}</td><td>${escapeHtml(r.yearInService)}</td>
        <td>${escapeHtml(r.number)}</td><td>${escapeHtml(r.name)}</td><td>${C.KUBUN_LABEL[C.kubunOf(r)]}</td><td>${escapeHtml(r.dept)}</td><td>${escapeHtml(r.title)}</td>
        <td>${C.toWarekiShort(r.start)}～${C.toWarekiShort(r.end)}</td><td>${r.weeklyHours !== '' ? r.weeklyHours : escapeHtml(r.hoursText)}</td>
        <td class="num">${escapeHtml(r.baseAmount)}</td><td class="num">${escapeHtml(r.payAmount)}</td><td>${escapeHtml(r.bonus)}</td><td>${escapeHtml(r.socialIns)}</td><td>${escapeHtml(r.empIns)}</td></tr>`))}
    ${res.records.length > 100 ? `<p class="muted">先頭100件を表示しています（全${res.records.length}件）。</p>` : ''}
    <div class="row-actions"><button class="btn-primary" id="btn-import-run">この内容で取り込む</button></div>`;
  impEl('btn-import-run').onclick = runImport;
}
/**
 * 取込の見込み（dryRun）と実行を同じ処理で行う。
 * 職員：職員番号→氏名の順で照合し、あれば空欄以外を上書き。
 * 任用：同じ職員・同じ任期の任用があればスキップ。
 * 評価：同じ職員・同じ年度の評価があれば上書き。
 */
function planImport(kind, records, createStaff, apply = false) {
  const target = apply ? DATA : JSON.parse(JSON.stringify(DATA));
  const out = { add: 0, update: 0, skip: [], newStaff: 0 };
  const ensureStaff = (r) => {
    let s = C.findStaff(target, r.number, r.name);
    if (!s && createStaff) {
      s = { id: C.uid('st'), number: r.number || '', name: r.name, kana: '', gender: '', birth: '', createdAt: new Date().toISOString() };
      target.staff.push(s);
      out.newStaff += 1;
    }
    return s;
  };
  if (kind === 'jinjiNinyo') {
    for (const pp of groupByPerson(records)) {
      let s = C.findStaffForMeibo(target, pp);
      if (!s) {
        s = { id: C.uid('st'), number: pp.number || '', name: pp.name, category: '会計年度任用職員', createdAt: new Date().toISOString() };
        target.staff.push(s);
        out.add += 1;
      } else {
        if (pp.number && !s.number) s.number = pp.number;
        out.update += 1;
      }
      s.employment = pp.rows.map((r) => ({ kubun: r.kubun, kubunText: r.kubunText, start: r.start, end: r.end, reason: r.reason, note: r.note }))
        .sort((a, b) => a.start.localeCompare(b.start));
      s.employmentImportedAt = new Date().toISOString();
      (out.touched = out.touched || []).push(s.id);
    }
    return out;
  }
  if (kind === 'hyoka') {
    out.years = 0; out.wish = 0; out.retire = 0;
    const at = new Date().toISOString();
    let index = C.importStaffIndex(target);
    // 確認画面と同じ選択（別人保留・未登録保留・同一期の重複）を使う
    const sel = hyokaSelection(records, createStaff);
    out.skip.push(...sel.held);
    out.merged = sel.merged;
    out.pendingRows = sel.pendingRows;
    for (const r of sel.recs) {
      const fy = r.fiscalYear || currentFy();
      const match = C.matchImportStaff(target, r, index);
      if (match.conflict) { out.skip.push({ row: r._row, identity: true, reason: importMismatchText(r, match) }); continue; }
      let s = match.staff;
      if (!s && !createStaff) { out.skip.push({ row: r._row, hold: 'unregistered', reason: `${r.name}は台帳に未登録のため追加しません` }); continue; }
      if (!s) {
        s = { id: C.uid('st'), number: r.number || '', name: r.name, kana: r.kana || '', category: '会計年度任用職員', rosterDept: r.dept, rosterTitle: r.title, createdAt: at };
        target.staff.push(s);
        out.newStaff += 1;
        index = C.importStaffIndex(target);
      } else {
        if (r.number && !s.number) { s.number = r.number; index = C.importStaffIndex(target); }
        if (r.kana && !s.kana) s.kana = r.kana;
      }
      let ev = target.evaluations.find((e) => e.staffId === s.id && Number(e.fiscalYear) === Number(fy));
      if (ev) out.update += 1; else { ev = { id: C.uid('ev'), staffId: s.id, fiscalYear: fy, items: {}, overall: '', recommend: '', evaluator: '', evaluatedAt: '', comment: '' }; target.evaluations.push(ev); out.add += 1; }
      // 上期と下期の両方がある場合、評語・コメントは下期を優先（下期の後に上期を取り込んでも下期のまま）
      const keepLater = /上/.test(r.period) && /下/.test(ev.period || '');
      if (!keepLater) {
        if (r.grade) ev.overall = r.grade;
        if (r.comment) ev.comment = r.comment;
        if (r.total !== '') ev.totalScore = r.total;
        if (r.evaluator) ev.evaluator = r.evaluator;
        if (r.evaluatedAt) ev.evaluatedAt = r.evaluatedAt;
        if (r.period) ev.period = r.period;
        // 希望のみの再取込や空欄では、以前の「退職」の印を消さない。
        if (r.retiredMark || r.grade) ev.retiredMark = !!r.retiredMark;
      }
      if (r.period && (r.grade || r.total !== '')) ev.periodGrades = { ...(ev.periodGrades || {}), [r.period]: { grade: r.grade, total: r.total } };
      if (r.wish) {
        // 照会の回答などと違う希望で上書きするときは、前の備考・出典を履歴に移す（照会の回答と誤表示しない）
        if (r.wish !== ev.wish) {
          ev.wishHistory = C.wishHistoryWith(ev, at, '人事評価の一覧の取込で変更');
          ev.wishSource = { via: '人事評価の一覧', at, before: ev.wish || '' };
          delete ev.wishNote;
        }
        ev.wish = r.wish;
        out.wish += 1;
      }
      if (r.retireText) { ev.retireIntent = r.retireIntent; ev.retireText = r.retireText; if (r.retireIntent) out.retire += 1; }
      // 会計年度任用年数：システムの年目と違う場合は、選んだほうに合わせる（既定はシステム）。どちらに合わせたかを記録する
      const sysYear = r.years !== '' ? C.systemCycleYear(target, s.id, fy) : null;
      const differs = sysYear != null && sysYear !== r.years;
      const adopt = differs ? ((importState && importState.yearsChoice && importState.yearsChoice[r._row]) || 'system') : 'file';
      if (differs) {
        ev.yearsCheck = { file: r.years, system: sysYear, adopted: adopt, at };
        out.yearsDiff = (out.yearsDiff || []).concat([{ staffId: s.id, name: s.name, fy, file: r.years, system: sysYear, adopted: adopt }]);
      } else if (r.years !== '') delete ev.yearsCheck;
      if (r.years !== '' && adopt === 'file') {
        s.cycleYears = { ...(s.cycleYears || {}), [fy]: r.years };
        out.years += 1;
        for (const a of target.appointments) {
          if (a.staffId !== s.id || a.status === 'canceled' || !a.start || C.fiscalYearOf(a.start) !== fy) continue;
          if (Number(a.yearInService) !== r.years) a.yearInService = r.years;
          if (r.years >= 2) a.recruitMethod = 'reappoint';
        }
      }
      ev.importedFrom = '人事評価の一覧';
      ev.importedAt = at;
      (out.touched = out.touched || []).push(s.id);
    }
    return out;
  }
  if (kind === 'nensu') {
    const fy = (importState && importState.nensuFy) || currentFy();
    out.fy = fy;
    out.changedYears = 0;
    for (const r of records) {
      let s = C.findStaffForMeibo(target, r);
      if (!s) {
        s = { id: C.uid('st'), number: r.number || '', name: r.name, category: '会計年度任用職員', rosterDept: r.dept, rosterTitle: r.title, createdAt: new Date().toISOString() };
        target.staff.push(s);
        out.add += 1;
      } else {
        if (r.number && !s.number) s.number = r.number;
        out.update += 1;
      }
      s.cycleYears = { ...(s.cycleYears || {}), [fy]: r.years };
      for (const a of target.appointments) {
        if (a.staffId !== s.id || a.status === 'canceled' || !a.start || C.fiscalYearOf(a.start) !== fy) continue;
        if (Number(a.yearInService) !== r.years) { a.yearInService = r.years; out.changedYears += 1; }
        if (r.years >= 2) a.recruitMethod = 'reappoint';
      }
      (out.touched = out.touched || []).push(s.id);
    }
    return out;
  }
  let evalIndex = kind === 'evaluations' ? C.importStaffIndex(target) : null;
  // 名簿・職員台帳：番号・氏名・生年月日が食い違う行は台帳を上書きせず保留する
  let rosterIndex = kind === 'meibo' || kind === 'staff' ? C.importStaffIndex(target) : null;
  const duplicates = rosterIndex && duplicateRosterNumbers(records);
  const rosterMatch = (r) => {
    const m = matchRosterRow(target, r, rosterIndex, duplicates);
    if (m.conflict) out.skip.push({ row: r._row, identity: true, reason: rosterMismatchText(r, m) });
    m.keys = m.staff ? C.searchKey(m.staff.number) + '\n' + C.searchKey(m.staff.name) : '';
    return m;
  };
  // 追加した職員は索引に足し、番号・氏名が変わったときだけ作り直す（全件の作り直しを毎行しない）
  const rosterReindex = (m, st) => {
    if (m.staff) {
      if (m.keys !== C.searchKey(st.number) + '\n' + C.searchKey(st.name)) rosterIndex = C.importStaffIndex(target);
      return;
    }
    for (const [map, key] of [[rosterIndex.numbers, C.searchKey(st.number)], [rosterIndex.names, C.searchKey(st.name)]]) {
      if (key) map.set(key, (map.get(key) || []).concat([st]));
    }
  };
  for (const r of records) {
    if (kind === 'meibo') {
      const m = rosterMatch(r);
      if (m.conflict) continue;
      let s = m.staff;
      const fields = {
        number: r.number, name: r.name, kana: r.kana, gender: r.gender, birth: r.birth, hireDate: r.hireDate, retireDate: r.retireDate,
        category: r.category, jobType: r.jobType, rosterDeptCode: r.deptCode, rosterDept: r.dept, rosterTitle: r.title, rosterSection: r.section,
        grade: r.grade, step: r.step, inService: r.inService, postal: r.postal, address: r.address, phone: r.phone, mobile: r.mobile, email: r.email,
        emergencyName: r.emergencyName, emergencyRelation: r.emergencyRelation, emergencyPhone: r.emergencyPhone,
      };
      const vals = {};
      for (const [k, v] of Object.entries(fields)) if (v !== '' && v != null) vals[k] = v;
      vals.rosterImportedAt = new Date().toISOString();
      if (s) { Object.assign(s, vals); out.update += 1; }
      else { s = { id: C.uid('st'), createdAt: new Date().toISOString(), ...vals }; target.staff.push(s); out.add += 1; }
      rosterReindex(m, s);
      (out.touched = out.touched || []).push(s.id);
      continue;
    }
    if (kind === 'ninyoIchiran') {
      let s = C.findStaff(target, r.number, r.name);
      if (!s) {
        s = { id: C.uid('st'), number: r.number || '', name: r.name, kana: r.kana || '', gender: '', birth: '', createdAt: new Date().toISOString() };
        target.staff.push(s);
        out.newStaff += 1;
      } else {
        if (r.number && !s.number) s.number = r.number;
        if (r.kana && !s.kana) s.kana = r.kana;
      }
      const { number, name, kana, _row, _notes, ...fields } = r;
      const rec = { ...fields, staffId: s.id, fiscalYear: C.fiscalYearOf(r.start), status: '' };
      const existing = target.appointments.find((a) => a.staffId === s.id && a.start === r.start && a.status !== 'canceled');
      if (existing) { Object.assign(existing, rec); out.update += 1; }
      else { target.appointments.push({ id: C.uid('ap'), renewals: [], createdAt: new Date().toISOString(), ...rec }); out.add += 1; }
      continue;
    }
    if (kind === 'staff') {
      const m = rosterMatch(r);
      if (m.conflict) continue;
      const vals = {};
      for (const k of ['number', 'name', 'kana', 'gender', 'birth', 'phone', 'address', 'note']) if (r[k]) vals[k] = r[k];
      let st = m.staff;
      if (st) { Object.assign(st, vals); out.update += 1; }
      else { st = { id: C.uid('st'), createdAt: new Date().toISOString(), ...vals }; target.staff.push(st); out.add += 1; }
      rosterReindex(m, st);
      (out.touched = out.touched || []).push(st.id);
    } else if (kind === 'appointments') {
      const s = ensureStaff(r);
      if (!s) { out.skip.push({ row: r._row, reason: `職員「${r.name}」が台帳にありません` }); continue; }
      if (target.appointments.some((a) => a.staffId === s.id && a.start === r.start && a.end === r.end)) {
        out.skip.push({ row: r._row, reason: '同じ任期の任用が登録済み' }); continue;
      }
      target.appointments.push({
        id: C.uid('ap'), staffId: s.id, fiscalYear: C.fiscalYearOf(r.start), type: r.type, dept: r.dept || '', section: r.section || '',
        title: r.title || '', start: r.start, end: r.end, weeklyHours: r.weeklyHours, payType: r.payType, payAmount: r.payAmount,
        recruitMethod: r.recruitMethod, status: '', note: r.note || '', renewals: [], createdAt: new Date().toISOString(),
      });
      out.add += 1;
    } else if (kind === 'evaluations') {
      const match = C.matchImportStaff(target, r, evalIndex);
      if (match.conflict) { out.skip.push({ row: r._row, identity: true, reason: importMismatchText(r, match) }); continue; }
      const s = match.staff || ensureStaff(r);
      if (s && !match.staff) evalIndex = C.importStaffIndex(target);
      if (!s) { out.skip.push({ row: r._row, reason: `職員「${r.name}」が台帳にありません` }); continue; }
      const items = {};
      const [i1, i2] = target.settings.evalItems;
      if (i1 && r.ability) items[i1] = r.ability;
      if (i2 && r.performance) items[i2] = r.performance;
      const overall = r.overall || C.suggestOverall(items, target.settings.gradeScale);
      const rec = { staffId: s.id, fiscalYear: r.fiscalYear, items, overall, recommend: r.recommend, evaluator: r.evaluator || '', comment: r.comment || '', evaluatedAt: '' };
      const ev = target.evaluations.find((e) => e.staffId === s.id && Number(e.fiscalYear) === Number(r.fiscalYear));
      if (ev) { Object.assign(ev, rec); out.update += 1; } else { target.evaluations.push({ id: C.uid('ev'), ...rec }); out.add += 1; }
    }
  }
  return out;
}
function invalidateYearPreview() {
  if (!importState || !importState.result || importState.previewFy === currentFy()) return;
  importState.result = null;
  importState.nensuFy = null;
  importState.yearsChoice = {};
  importState.dupChoice = {};
  impEl('import-preview').innerHTML = '<p class="warn-text" role="alert">対象年度を変更したため、取込内容をもう一度確認してください。</p><button type="button" class="btn-secondary" id="btn-preview-year">現在の年度で再確認</button>';
  impEl('btn-preview-year').onclick = renderImportPreview;
}
function runImport() {
  invalidateYearPreview();
  if (!importState || !importState.result) return;
  const { kind, result } = importState;
  if (importState.snapshot !== lastRaw) {
    renderImportPreview();
    impEl('import-preview').insertAdjacentHTML('afterbegin', '<p role="alert" class="warn-text">登録データが変わりました。取込内容をもう一度確認してください。</p>');
    return;
  }
  // 「全員分の名簿」のチェックは、結果を表示すると消えるので先に読む
  const rosterFull = kind === 'meibo' && !!(impEl('import-roster-full') && impEl('import-roster-full').checked);
  const snap = JSON.stringify(DATA);
  const prevSaved = dataSaved;
  const selection = kind === 'evaluations' ? hyokaSelection(result.records, createStaffOn(kind)) : null;
  if (selection && !selection.recs.length) return;
  const res = planImport(kind, selection ? selection.recs : result.records, createStaffOn(kind), true);
  if (selection) res.skip.push(...selection.held);
  if (!res.add && !res.update && res.skip.some(x => x.identity || x.hold)) {
    renderImportPreview();
    return;
  }
  const presence = rosterFull ? rosterPresence(result.records) : null;
  const absent = rosterFull ? C.applyRosterPresence(DATA, presence.ids, todayISO(), presence.held) : [];
  const box = impEl('import-preview');
  if (!saveData({ quiet: true })) {
    // 保存できなかった：取込の前に戻す。貼り付け・ファイル・確認画面はそのままなので、もう一度押しても1回分だけ取り込む
    DATA = JSON.parse(snap);
    dataSaved = prevSaved;
    renderAll();
    box.querySelector('.import-save-error')?.remove();
    box.insertAdjacentHTML('afterbegin', `<p class="hire-save-fail import-save-error" role="alert">取り込めませんでした：${escapeHtml(saveFailText())}今回の取込は反映されていません。${staleTab ? '' : 'この画面を閉じずに保存先の空き容量を確認し、もう一度取り込んでください。'}</p>`);
    box.scrollIntoView({ block: 'start' });
    return;
  }
  initFiscalYearPicker();
  box.innerHTML = `<p class="success-text">取込が完了しました：新規 ${res.add}件／更新 ${res.update}件／スキップ ${res.skip.length + result.skipped.length}件${res.newStaff ? `／職員を自動追加 ${res.newStaff}人` : ''}</p>`;
  box.innerHTML += importMismatchHtml(res.skip, kind === 'meibo' || kind === 'staff');
  if (selection) {
    const skipped = selection.held.filter(x => !x.identity);
    if (skipped.length) box.innerHTML += '<details open><summary>取り込まなかった行</summary><ul>'+skipped.map(x => '<li>'+x.row+'行目　'+escapeHtml(x.reason)+'</li>').join('')+'</ul></details>';
    if (selection.merged) box.innerHTML += '<p class="hint">同じ内容の重複 '+selection.merged+'行をまとめました。</p>';
  }
  if (kind === 'jinjiNinyo') {
    const fy = currentFy();
    const touched = (res.touched || []).map(staffById).filter(Boolean);
    const gaps = touched.filter((st) => C.employmentTimeline(st).some((x) => x.continuous === false));
    const noAppt = touched.filter((st) => (st.employment || []).some((p) => p.start <= C.fiscalYearEnd(fy) && (!p.end || p.end >= C.fiscalYearStart(fy)))
      && !C.latestAppointmentsOfFy(DATA, fy).some((a) => a.staffId === st.id));
    box.innerHTML += `<h3>任期の継続の確認</h3>
      <p class="hint">途切れ（在職期間の間に空き）がある職員は、途切れた後から勤続を数えます。</p>
      ${tableHtml(['職員番号', '氏名', '在職期間'], gaps.map((st) => `<tr>${staffNumberCell(st.id)}<td>${nameLink(st.id)}</td><td>${C.employmentTimeline(st).map((x) => periodText(x, true)).join('<br>')}</td></tr>`), '途切れがある職員はいません。')}
      <h3>${C.fyLabel(fy)}に人事システムでは在職しているが、任用一覧に任用がない職員</h3>
      ${tableHtml(['職員番号', '氏名', '在職期間'], noAppt.map((st) => `<tr>${staffNumberCell(st.id)}<td>${nameLink(st.id)}</td><td>${C.employmentTimeline(st).map((x) => periodText(x, true)).join('<br>')}</td></tr>`), '該当する職員はいません。')}`;
  }
  if (kind === 'hyoka') {
    const yd = res.yearsDiff || [];
    if (yd.length) {
      box.innerHTML += `<div class="years-alert"><div class="years-alert-title">会計年度任用年数がシステムと違った職員（${yd.length}人）</div>
        ${tableHtml(['職員番号', '氏名', '年度', 'ファイル', 'システム', '合わせた先'], yd.map((x) => `<tr>${staffNumberCell(x.staffId)}<td>${nameLink(x.staffId)}</td><td>${fyShort(x.fy)}年度</td><td>${x.file}年目</td><td>${x.system}年目</td>
          <td>${x.adopted === 'system' ? `<span class="badge">システムに合わせた</span>（${x.system}年目のまま）` : `<span class="badge warn">ファイルに合わせた</span>（${x.system}年目 → ${x.file}年目）`}</td></tr>`))}
        <p class="muted">「年目・任用意向」タブの3年周期の欄にも表示されます。</p></div>`;
    }
    const heldUnreg = res.skip.filter((x) => x.hold === 'unregistered').length;
    if (heldUnreg || res.pendingRows || res.merged) {
      box.innerHTML += `<p class="warn-text" id="hyoka-hold-result">${heldUnreg ? `台帳に未登録で追加しなかった行 ${heldUnreg}件。` : ''}${res.pendingRows ? `同じ期の異なる回答で、選ばれず取り込まなかった行 ${res.pendingRows}行。` : ''}${res.merged ? `内容が完全に同じ重複 ${res.merged}行は1件にまとめました。` : ''}</p>`;
    }
    box.innerHTML += `<p class="muted">年目 ${res.years}人・再度の任用の希望 ${res.wish}人・退職の意向あり ${res.retire}人を取り込みました。「年目・任用意向」タブで確認できます（退職の意向がある職員は翌年度の見込みが「残らない見込み」になります）。</p>`;
  }
  if (kind === 'nensu') {
    box.innerHTML += `<p class="muted">${C.fyLabel(res.fy)}の年目として取り込み、${C.fyLabel(res.fy)}の任用の年目を${res.changedYears || 0}件更新しました。「年目・任用意向」タブ（画面上部で${C.fyLabel(res.fy)}を選択）で確認できます。</p>`;
  }
  if (rosterFull) {
    if (absent.length) {
      box.innerHTML += `<div class="years-alert"><div class="years-alert-title">名簿にいない在職中の職員が ${absent.length}人 います（退職している可能性）</div>
        <p>退職していれば「退職を登録」、在職中なら「在職中（名簿漏れ）」を押してください。任用一覧の「名簿にいない職員の確認」からも開けます。</p>
        <button type="button" class="btn-primary" id="btn-roster-check">名簿にいない職員を確認する</button></div>`;
      const b = box.querySelector('#btn-roster-check');
      if (b) b.onclick = () => { closeModalIfOpen(); setTimeout(openRosterMissing); };
      if (inlineFlow) showToast(`名簿にいない在職中の職員が${absent.length}人います。任用一覧の「名簿にいない職員の確認」で退職を確認してください。`);
    }
  }
  if (kind === 'meibo') {
    // 初めて使うときは過去の採用者も含まれるため、対象年度以降の採用日に限る（過去の任用は任用一覧の取込で登録）
    const hires = hiresWithoutAppointment(res.touched || []).filter((x) => x.hireDate >= C.fiscalYearStart(currentFy()));
    if (hires.length) {
      box.innerHTML += `<h3>任用が未登録の職員（名簿の採用日を含む任用がありません）</h3>
        <p class="hint">新規採用者は「任用を登録」から任用を登録してください。所属・職名・任用期間（採用日〜年度末）は名簿から入力済みで開きます。</p>${hiresTableHtml(hires)}`;
      bindHireButtons(box);
    }
  }
  if (inlineFlow && (kind === 'meibo' || kind === 'staff') && newHireAfterImport(box, res)) { importState = null; renderAll(); return; }
  impEl('import-file').value = '';
  importState = null;
  renderAll();
}
async function importApplicants(exam, file, input) {
  if (!file) return;
  try {
    const wb = await readWorkbook(file);
    const res = C.rowsToRecords(sheetRows(wb.Sheets[wb.SheetNames[0]]), 'applicants', DATA.settings);
    if (res.error) { alert(res.error); return; }
    let n = 0;
    for (const r of res.records) {
      const dup = DATA.applicants.some((a) => a.examId === exam.id && a.name.replace(/[\s　]/g, '') === r.name.replace(/[\s　]/g, '') && (a.birth || '') === (r.birth || ''));
      if (dup) continue;
      DATA.applicants.push({ id: C.uid('apl'), examId: exam.id, result: 'pending', scores: {}, name: r.name, kana: r.kana, gender: r.gender, birth: r.birth, phone: r.phone, address: r.address, note: r.note });
      n += 1;
    }
    saveData();
    showToast(`応募者を${n}人取り込みました。`);
  } catch (e) {
    alert(`読み込めませんでした：${e.message}`);
  } finally {
    input.value = '';
  }
}
/** 人事評価の一覧の入手先（注意書き） */
const HYOKA_SOURCE_NOTE = '<strong>注意：人事評価の一覧（「会計年度任用職員_評価一覧」のExcel）は、係長からもらってください。</strong>';
/**
 * 職員台帳・任用一覧から開く取込画面（「Excel取込」タブと同じ処理。選べる種類だけを絞る）
 * kinds: [[種類, 表示名, 説明]]
 */
const INLINE_IMPORTS = {
  staff: {
    title: '職員台帳に取り込む',
    kinds: [
      ['meibo', '職員名簿（人事システムの出力）', '採用があったとき・初めて使うとき。区分名が「会計年度任用職員」の行だけを職員台帳に取り込みます（番号・氏名・ﾌﾘｶﾞﾅ・性別・生年月日・採用日・所属・職名・住所・連絡先など）。'],
      ['staff', '職員台帳（汎用のExcel）', '職員番号・氏名・ふりがな・性別・生年月日などの列があるExcel。'],
    ],
  },
  appoint: {
    title: '任用を取り込む',
    kinds: [
      ['ninyoIchiran', '任用一覧（総務課の様式）', '年度ごとの任用一覧。台帳にない職員は自動で追加します。古い年度から順に取り込んでください。'],
      ['jinjiNinyo', '任用（人事システム：ﾆ 任用の検索結果）', '職員ごとの在職期間（区分・開始日・終了日・退職事由）。任期の継続（途切れ）と勤続の確認に使います。任用一覧の任用は変更しません。'],
      ['appointments', '任用（汎用のExcel）', '職員番号・氏名・所属・職名・区分・任期・報酬などの列があるExcel。'],
    ],
  },
  newhire: {
    title: '新規採用 ①職員の登録',
    pasteWhere: 'staff',
    kinds: [
      ['meibo', '職員名簿（人事システムの出力）', '人事システムの職員名簿を貼り付けるか、Excel・テキストで取り込みます。区分名が「会計年度任用職員」の行だけを職員台帳に登録し、名簿の所属・職名・採用日を ②任用の登録 に引き継ぎます。何人でもまとめて取り込めます。'],
      ['staff', '職員台帳（汎用のExcel）', '職員番号・氏名・ふりがな・性別・生年月日などの列があるExcel。'],
    ],
  },
  roster: {
    title: '職員名簿の取込',
    pasteWhere: 'staff',
    flow: 'roster',
    kinds: [
      ['meibo', '職員名簿（人事システムの出力）', '人事システムの職員名簿（全員分）を貼り付けるか、Excel・テキストで取り込みます。区分名が「会計年度任用職員」の行だけを職員台帳に登録・更新します。'],
      ['staff', '職員台帳（汎用のExcel）', '職員番号・氏名・ふりがな・性別・生年月日などの列があるExcel。'],
    ],
  },
  hyoka: {
    title: '人事評価の一覧を取り込む',
    paste: false,
    template: false,
    note: HYOKA_SOURCE_NOTE,
    kinds: [
      ['hyoka', '人事評価の一覧（会計年度任用職員_評価一覧）', '会計年度任用年数・再度の任用の希望・退職の意向・評語を取り込みます。見出しの名前で読むので、列の並びが変わっても読めます。取り込む前に、会計年度任用年数をシステムの年目と突き合わせます。'],
    ],
  },
};
function pasteBoxHtml(where) {
  const staff = where === 'staff';
  return `<div class="import-pastebox">
      <label for="import-text"><strong>${staff ? '人事システムの職員名簿をここに貼り付け' : '人事システムの検索結果をここに貼り付け'}</strong>（画面で全体を選んでコピー → ここをクリックして Ctrl＋V。貼り付けると自動で読み込みます）</label>
      <textarea id="import-text" rows="${staff ? 6 : 4}" spellcheck="false" placeholder="select * from meibo …&#10;番号&#9;区分cd&#9;区分名&#9;…&#9;氏名&#9;ﾌﾘｶﾞﾅ&#9;…"></textarea>
      <div class="row-actions">
        <button type="button" class="btn-secondary" id="btn-import-paste">読み込み直す</button>
        <button type="button" class="btn-secondary" id="btn-import-clear">貼り付けを消す</button>
        <span class="muted">1行目の「select * from …」はそのままで構いません。列の区切りはタブ（またはカンマ）で判別します。</span>
      </div>
    </div>`;
}
function openInlineImport(where) {
  const def = INLINE_IMPORTS[where];
  const staff = where === 'staff' || def.pasteWhere === 'staff';
  const paste = def.paste !== false ? pasteBoxHtml(def.pasteWhere || where) : '';
  const flow = def.flow || (where === 'newhire' ? 'newhire' : false);
  const fileForm = `
    <form class="grid-form" onsubmit="return false">
      <label>取り込む内容
        <select id="import-kind">${def.kinds.map(([k, l]) => `<option value="${k}">${escapeHtml(l)}</option>`).join('')}</select>
      </label>
      <label>${staff ? 'ファイルから取り込む場合（Excel・CSV・テキスト）' : 'ファイル（Excel・CSV・テキスト）'}<input type="file" id="import-file" accept=".xlsx,.xls,.csv,.txt,.tsv"></label>
      <label>シート<select id="import-sheet"></select></label>
      <label class="checkbox-label"><input type="checkbox" id="import-create-staff" checked> <span class="create-staff-text">台帳にない職員は自動で追加する</span></label>
    </form>
    <p class="hint" id="import-kind-hint"></p>`;
  openModal(def.title, `
    ${flow === 'roster' ? `<ol class="hire-flow roster-flow"><li class="now"><span class="hire-flow-no">1</span>職員名簿を貼り付け → 職員台帳に登録・更新</li><li><span class="hire-flow-no">2</span>任用が未登録の人がいれば、続けて任用を登録</li></ol>
      <p class="hint">人事システムの<strong>職員名簿（全員分）</strong>をまとめて取り込み、職員台帳を最新にします。取り込んだ職員のうち<strong>任用が未登録の人（新規採用者）がいれば、続けて ②任用の登録</strong>（所属・職名・採用日は名簿から入力済み）に進みます。いなければ取込だけで終わります。名簿にいない在職中の職員は「名簿にいない職員の確認」（退職の確認）に出ます。
      1人だけ新しく採用するときは、右上の<strong>「＋ 新規採用を登録」</strong>を使ってください。</p>` : ''}
    ${flow === 'newhire' ? `${hireFlowBar(1)}<p class="hint">新しく採用する人を職員台帳に登録します。<strong>人事システムの職員名簿を貼り付ける</strong>か、Excel・テキストで取り込んでください（複数人まとめてできます）。取り込むと、任用が未登録の人についてそのまま ②任用の登録 に進みます。
      </p><div class="row-actions"><button type="button" class="btn-secondary" id="btn-newhire-manual">1人だけ手で入力する</button>
      ${pendingHires().length ? '<button class="btn-primary" id="resume-hire">任用の登録を再開</button>' : ''}</div>` : ''}
    ${def.note ? `<div class="import-source-note">${def.note}</div>` : ''}
    ${staff ? paste + fileForm : fileForm + paste}
    <div class="row-actions">
      ${def.template === false ? '' : '<button type="button" class="btn-secondary" id="btn-import-template">取込用のひな形をダウンロード</button>'}
      <span class="muted">ほかの種類（年数確認データ・科目など）は「Excel取込」タブから取り込めます。</span>
    </div>
    <div id="import-preview"></div>`, { wide: true });
  if (importState) {
    document.querySelector('#panel-import #import-preview').innerHTML = '<p class="warn-text">別の取込画面を開いたため、ファイルを選び直すか、貼り付けた内容を読み込み直してください。</p>';
  }
  importRoot = document.getElementById('modal-body');
  importState = null;
  inlineFlow = flow;
  const resume = document.getElementById('resume-hire');
  if (resume) resume.onclick = showPending;
  if (flow === 'newhire') document.getElementById('btn-newhire-manual').onclick = () => { closeModal(); setTimeout(startNewHireManual); };
  const showHint = () => {
    const k = impEl('import-kind').value;
    impEl('import-kind-hint').textContent = (def.kinds.find((x) => x[0] === k) || [])[2] || '';
    syncCreateStaffUi(k);
  };
  showHint();
  impEl('import-file').onchange = onImportFile;
  if (paste) bindPasteBox();
  impEl('import-kind').onchange = () => { showHint(); renderImportPreview(); };
  impEl('import-sheet').onchange = renderImportPreview;
  impEl('import-create-staff').onchange = renderImportPreview;
  if (impEl('btn-import-template')) impEl('btn-import-template').onclick = downloadImportTemplate;
  if (staff) impEl('import-text').focus();
}
/** 貼り付け欄：貼り付けたら自動で読み込む */
function bindPasteBox() {
  const ta = impEl('import-text');
  ta.onpaste = () => setTimeout(() => { if (!ta.isConnected || ta !== impEl('import-text') || !ta.value) return; ta.scrollLeft = 0; ta.scrollTop = 0; onImportPaste(); }, 0);
  impEl('btn-import-paste').onclick = onImportPaste;
  // 読み込んだ後に貼り付け欄をキーボードなどで書き換えたら、前の読込結果では取り込めないようにする（貼り付けは上で読み込み直す）
  ta.oninput = () => {
    const file = impEl('import-file');
    if (!importState && !file.value) return;
    file.value = '';
    importState = null;
    impEl('import-preview').innerHTML = '<p class="warn-text import-stale" role="alert">貼り付け欄が変更されたため、前に読み込んだ内容では取り込めません。直し終えたら「読み込み直す」を押してください。</p>';
  };
  const clear = impEl('btn-import-clear');
  if (clear) clear.onclick = () => { ta.value = ''; importState = null; impEl('import-preview').innerHTML = ''; ta.focus(); };
}
/** 取込の途中の状態（選んだファイル・貼り付け・確認画面）を消す。バックアップの復元で別のデータに置き換えたときに使う（Excel取込タブと取込の画面の両方） */
function resetImportUi() {
  importState = null;
  for (const root of [document.getElementById('panel-import'), importRoot]) {
    if (!root) continue;
    const el = (id) => root.querySelector(`#${id}`);
    if (el('import-file')) el('import-file').value = '';
    if (el('import-text')) el('import-text').value = '';
    if (el('import-sheet')) el('import-sheet').innerHTML = '';
    if (el('import-preview')) el('import-preview').innerHTML = '';
  }
}
function downloadImportTemplate() {
  const kind = impEl('import-kind').value;
  if (kind === 'jinjiNinyo') {
    writeWorkbook('取込ひな形_任用（人事システム）.xlsx', [{ name: 'Sheet1', rows: [['職員番号', '氏名', '区分', '開始日', '終了日', '退職事由', '備考'],
      ['10001', '高田　花子', 'パート(月額)', '2024/04/01', '', '未入力', '']] }]);
    return;
  }
  if (kind === 'nensu') {
    writeWorkbook('取込ひな形_年数確認データ.xlsx', [{ name: 'Sheet1', rows: [['番号', '会計年度任用年数', '身分', '氏名', '所属名', '職名'],
      ['10001', 1, 'パート(月額)', '高田　花子', '総務部総務課', '事務補助員']] }]);
    return;
  }
  if (kind === 'meibo') {
    writeWorkbook('取込ひな形_職員名簿.xlsx', [{ name: 'Sheet1', rows: [
      ['番号', '区分名', '職種', '氏名', 'ﾌﾘｶﾞﾅ', '性別', '生年月日', '採用日', '退職日', '所属CD', '所属名', '職名', '係名', '在職', '郵便番号', '住所', '住所方書', '電話', '携帯', 'Mail', '緊急時氏名', '緊急時続柄', '緊急時電話'],
      ['10001', '会計年度任用職員', '事務', '高田　花子', 'ﾀｶﾀ ﾊﾅｺ', 0, '1985/05/10', `${C.fiscalYearStart(currentFy()).replace(/-/g, '/')}`, '', '1000', '総務課', '事務補助員', '職員係', 1, '', '', '', '', '', '', '', '', ''],
    ] }]);
    return;
  }
  if (kind === 'ninyoIchiran') {
    const rows = C.ninyoIchiranRows({ ...DATA, appointments: [] }, currentFy(), DATA.settings);
    rows.push(['○', 1, '10001', 'パート(月額)', '高田　花子', 'ﾀｶﾀ　ﾊﾅｺ', '1000', '総務課', '1', '', `${C.toWarekiShort(C.fiscalYearStart(currentFy()))}～${C.toWarekiShort(C.fiscalYearEnd(currentFy()))}`,
      '総務課', '事務補助員', 30, 10, 151400, '月額', 117212, '毎月21日', '有', '毎月21日', '共済(短期)', '-', '雇用保険', '-', '-', '']);
    writeWorkbook('取込ひな形_任用一覧.xlsx', [{ name: 'Sheet1', rows }]);
    return;
  }
  const samples = {
    staff: [['職員番号', '氏名', 'ふりがな', '性別', '生年月日', '連絡先', '住所', '備考'], ['1001', '高田 花子', 'たかた はなこ', '女', '1985/05/10', '', '', '']],
    appointments: [['職員番号', '氏名', '所属課', '係', '職名', '区分', '任期（自）', '任期（至）', '週勤務時間', '報酬区分', '報酬額', '採用方法', '備考'],
      ['1001', '高田 花子', '市民課', '窓口係', '事務補助員', 'パートタイム', '2026/04/01', '2027/03/31', 29, '時間額', 1050, '公募', '']],
    evaluations: [['職員番号', '氏名', '年度', '能力評価', '業績評価', '総合評価', '再度の任用', '評価者', '所見'],
      ['1001', '高田 花子', '令和8年度', 'A', 'B', 'A', '可', '市民課長', '']],
  };
  writeWorkbook(`取込ひな形_${C.IMPORT_SCHEMAS[kind].label}.xlsx`, [{ name: C.IMPORT_SCHEMAS[kind].label, rows: samples[kind] }]);
}

/* ------------------------------------------------------------
 * 給料表（給与改定）
 * ------------------------------------------------------------ */
function salaryTableNames() {
  const latest = (DATA.salaryTables || []).slice().sort((a, b) => (a.effective < b.effective ? 1 : -1))[0];
  return latest ? C.salaryTableSummary(latest.rows).map((t) => t.name) : [];
}
function renderSalaryTables() {
  const box = document.getElementById('salary-list');
  if (!box) return;
  const list = (DATA.salaryTables || []).slice().sort((a, b) => (a.effective < b.effective ? 1 : -1));
  const today = todayISO();
  const cur = C.salaryVersionAt(DATA, today);
  const linked = DATA.appointments.filter((a) => a.status !== 'canceled' && C.hasSalaryRef(a)).length;
  box.innerHTML = tableHtml(['適用日', '名称', '表', '行数', '取込日', ''],
    list.map((v) => `<tr class="${v === cur ? 'row-pass' : ''}"><td>${C.formatDateJa(v.effective)}${v === cur ? ' <span class="badge ok">現在適用中</span>' : v.effective > today ? ' <span class="badge">これから適用</span>' : ''}</td>
      <td>${escapeHtml(v.label || '')}</td><td><small>${C.salaryTableSummary(v.rows).map((t) => escapeHtml(t.name)).join('、')}</small></td><td class="num">${v.rows.length}</td>
      <td>${v.importedAt ? new Date(v.importedAt).toLocaleDateString('ja-JP') : ''}</td>
      <td><button class="btn-small" data-sal-view="${v.id}">中身を見る</button> <button class="btn-small btn-danger" data-sal-del="${v.id}">削除</button></td></tr>`),
    'まだ給料表を取り込んでいません。人事システムの給料表（表・級・号俸・給料月額）のExcelを取り込んでください。')
    + `<p class="muted">表・級・号を登録している任用：${linked}件</p>`;
  box.querySelectorAll('[data-sal-view]').forEach((b) => (b.onclick = () => viewSalaryTable(list.find((v) => v.id === b.dataset.salView))));
  box.querySelectorAll('[data-sal-del]').forEach((b) => (b.onclick = () => {
    const v = list.find((x) => x.id === b.dataset.salDel);
    if (!confirm(`${C.formatDateJa(v.effective)}適用の給料表を削除します。任用の基礎額は変わりません（表・級・号の登録も残ります）。よろしいですか？`)) return;
    DATA.salaryTables = DATA.salaryTables.filter((x) => x.id !== v.id);
    saveData();
    renderSalaryTables();
  }));
}
function viewSalaryTable(v) {
  const sum = C.salaryTableSummary(v.rows);
  openModal(`給料表：${C.formatDateJa(v.effective)}適用${v.label ? `（${v.label}）` : ''}`, `
    <div class="row-actions"><label>表 <select id="salv-table">${sum.map((t) => `<option>${escapeHtml(t.name)}</option>`).join('')}</select></label>
      <label>級 <select id="salv-grade"></select></label></div><div id="salv-body"></div>`, { wide: true });
  const tSel = document.getElementById('salv-table');
  const gSel = document.getElementById('salv-grade');
  const draw = () => {
    const rows = v.rows.filter((r) => r.name === tSel.value && String(r.grade) === gSel.value).sort((a, b) => a.step - b.step);
    document.getElementById('salv-body').innerHTML = tableHtml(['号', '給料月額'], rows.map((r) => `<tr><td>${r.step}号</td><td class="num">${yen(r.amount)}</td></tr>`));
  };
  const grades = () => {
    const t = sum.find((x) => x.name === tSel.value);
    gSel.innerHTML = t.grades.map((g) => `<option value="${g.grade}">${g.grade}級（${g.count}号）</option>`).join('');
    draw();
  };
  tSel.onchange = grades;
  gSel.onchange = draw;
  grades();
}
/** 給料表の取込：適用日を選び、反映される任用（基礎額・給料・報酬額の変更）を確認してから取り込む */
function openSalaryImport(rows, fileName) {
  const t = C.parseSalaryTable(rows);
  if (t.error) { alert(t.error); return; }
  const today = todayISO();
  const sum = C.salaryTableSummary(t.records);
  const defEff = C.fiscalYearStart(C.fiscalYearOf(today));
  const choices = {};
  openModal('給料表の取込（給与改定）', `
    <div class="import-summary">
      <div><strong>ファイル：</strong>${escapeHtml(fileName || '')}${t.label ? `（${escapeHtml(t.label)}）` : ''}</div>
      <div><strong>読み込んだ行：</strong>${t.records.length}行（${sum.map((s) => `${escapeHtml(s.name)} ${s.grades.length}級`).join('、')}）${t.skipped ? `／読めない行 ${t.skipped}行` : ''}</div>
    </div>
    <div class="grid-form">
      <label>適用日 <span class="req">必須</span><input type="date" id="sal-eff" value="${defEff}"><small>人事院勧告に伴う給与改定は、通常その年度の4月1日にさかのぼって適用されます（条例の附則で確認してください）。この日以後の任用に新しい額が反映されます。</small></label>
      <label>名称<input type="text" id="sal-label" value="${escapeHtml(t.label || '')}" placeholder="例：令和8年給与改定"></label>
    </div>
    <div id="sal-plan"></div>
    <div class="row-actions end"><button type="button" class="btn-secondary" id="sal-cancel">キャンセル</button><button type="button" class="btn-primary" id="sal-run">取り込んで新しい金額を反映する</button></div>`, { wide: true });
  const version = () => ({ id: C.uid('sal'), effective: document.getElementById('sal-eff').value, label: document.getElementById('sal-label').value.trim(), importedAt: new Date().toISOString(), source: fileName || '', rows: t.records });
  const row = (x) => `${staffNumberCell(x.appt.staffId)}<td>${nameLink(x.appt.staffId)}</td><td>${escapeHtml(x.appt.dept)}・${escapeHtml(x.appt.title)}</td><td>${C.KUBUN_LABEL[C.kubunOf(x.appt)]}</td>`;
  const draw = () => {
    const v = version();
    const box = document.getElementById('sal-plan');
    if (!C.parseISO(v.effective)) { box.innerHTML = '<p class="error-text">適用日を入力してください。</p>'; return; }
    const same = (DATA.salaryTables || []).find((x) => x.effective === v.effective);
    const p = C.planSalaryRevision(DATA, v, today, DATA.settings);
    const firstImport = !(DATA.salaryTables || []).some((x) => x.effective !== v.effective);
    // 「当てはめない」にした任用は、金額が変わる一覧から外す
    p.changes = p.changes.filter((x) => choices[x.appt.id] !== null);
    const diff = (a, b) => (a != null && b != null ? `${b - a >= 0 ? '+' : ''}${(b - a).toLocaleString('ja-JP')}` : '');
    box.innerHTML = `
      ${same ? `<p class="warn-text">${C.formatDateJa(v.effective)}適用の給料表はすでにあります。取り込むと置き換えます。</p>` : ''}
      <h3>新しい金額になる任用（${p.changes.length}件）</h3>
      ${tableHtml(['職員番号', '氏名', '所属・業務内容', '区分', '表・級・号', '基礎額', '給料・報酬額', '月額の差'],
        p.changes.map((x) => `<tr>${row(x)}<td>${escapeHtml(C.salaryRefLabel(x.ref))}${p.assigned.some((y) => y.appt === x.appt) ? ' <small class="muted">（基礎額から当てはめ）</small>' : ''}</td>
          <td class="num">${yen(x.oldBase)} → <strong>${yen(x.newBase)}</strong></td>
          <td class="num">${x.payManual ? `${yen(x.oldPay)} <small class="warn-text">手入力の額のため変えません（新しい算定額 ${yen(x.newPay)}）</small>` : `${yen(x.oldPay)} → <strong>${yen(x.newPay)}</strong>`}</td>
          <td class="num">${x.payManual ? '' : diff(x.oldPay, x.newPay)}</td></tr>`),
        '金額が変わる任用はありません。')}
      ${p.assigned.length ? `<h3>基礎額から表・級・号を当てはめる任用（${p.assigned.length}件）</h3>
        <p class="hint">${firstImport ? '<strong>初めての取込のため、今の基礎額と同じ額の級号を、取り込む給料表から探しています。</strong>今の基礎額が改定前の額の場合は、たまたま同じ額の別の号に当てはまることがあります。その場合は、先に<strong>改定前の給料表</strong>（適用日：前回の改定の適用日）を取り込んでから、改定後の給料表を取り込んでください。' : 'これまでの給料表で、今の基礎額と同じ額の級号を当てはめます。'}違う場合は選び直すか「当てはめない」にしてください。</p>
        ${tableHtml(['職員番号', '氏名', '所属・業務内容', '区分', '基礎額', '表・級・号'], p.assigned.map((x) => `<tr>${row(x)}<td class="num">${yen(x.appt.baseAmount)}</td>
          <td><select data-sal-assign="${x.appt.id}"><option value="keep">${escapeHtml(C.salaryRefLabel(x.ref))}</option><option value=""${choices[x.appt.id] === null ? ' selected' : ''}>当てはめない</option></select></td></tr>`))}` : ''}
      ${p.ambiguous.length ? `<h3>級号を選んでください（基礎額が複数の表・級・号に当てはまる：${p.ambiguous.length}件）</h3>
        ${tableHtml(['職員番号', '氏名', '所属・業務内容', '区分', '基礎額', '表・級・号'], p.ambiguous.map((x) => `<tr>${row(x)}<td class="num">${yen(x.appt.baseAmount)}</td>
          <td><select data-sal-pick="${x.appt.id}"><option value="">当てはめない</option>${x.cands.map((c, i) => `<option value="${i}"${choices[x.appt.id] && C.salaryRefLabel(choices[x.appt.id]) === C.salaryRefLabel(c) ? ' selected' : ''}>${escapeHtml(C.salaryRefLabel(c))}</option>`).join('')}</select></td></tr>`))}` : ''}
      ${p.unmatched.length ? `<details><summary>給料表に当てはまらない任用（${p.unmatched.length}件・金額は変えません）</summary>
        ${tableHtml(['職員番号', '氏名', '所属・業務内容', '区分', '理由'], p.unmatched.map((x) => `<tr>${row(x)}<td><small>${escapeHtml(x.reason)}</small></td></tr>`))}
        <p class="hint">基礎額が給料表の額でない任用（独自の単価など）は、そのままにします。給料表の額にする場合は、任用の入力画面で表・級・号を選んでください。</p></details>` : ''}
      ${p.unchanged.length ? `<p class="muted">金額が変わらない任用：${p.unchanged.length}件</p>` : ''}
      <p class="hint">適用日より前に終わった任用は変えません。適用日をまたぐ任用は、今日時点の額で反映します。変更した任用には「給与改定の履歴」（改定前後の額）を残します。</p>`;
    box.querySelectorAll('[data-sal-assign]').forEach((s) => (s.onchange = () => {
      if (s.value === 'keep') delete choices[s.dataset.salAssign]; else choices[s.dataset.salAssign] = null;
      draw();
    }));
    box.querySelectorAll('[data-sal-pick]').forEach((s) => (s.onchange = () => {
      const x = p.ambiguous.find((y) => y.appt.id === s.dataset.salPick);
      choices[x.appt.id] = s.value === '' ? null : x.cands[Number(s.value)];
      draw();
    }));
  };
  document.getElementById('sal-eff').onchange = draw;
  document.getElementById('sal-cancel').onclick = closeModal;
  document.getElementById('sal-run').onclick = () => {
    const v = version();
    if (!C.parseISO(v.effective)) { draw(); return; }
    const res = C.applySalaryRevision(DATA, v, today, DATA.settings, choices);
    saveData();
    renderSalaryTables();
    const changed = DATA.appointments.filter((a) => (a.payHistory || []).some((h) => h.at && h.effective === v.effective && h.at >= v.importedAt));
    document.getElementById('modal-body').innerHTML = `<p class="success-text">給料表（${C.formatDateJa(v.effective)}適用）を取り込み、${res.changed}件の任用を新しい金額にしました。${res.assignedCount ? `${res.assignedCount}件の任用に表・級・号を当てはめました。` : ''}</p>
      <div class="row-actions end">${changed.length ? '<button type="button" class="btn-secondary" id="sal-export">変更した任用（差額）をExcelに書き出す</button>' : ''}<button type="button" class="btn-primary" id="sal-close">閉じる</button></div>`;
    document.getElementById('sal-close').onclick = closeModal;
    const ex = document.getElementById('sal-export');
    if (ex) ex.onclick = () => exportSalaryChanges(changed, v);
  };
  draw();
}
function exportSalaryChanges(list, v) {
  const rows = [['職員番号', '氏名', '所属', '業務内容', '区分', '任用期間', '表・級・号', '改定前の基礎額', '改定後の基礎額', '改定前の給料・報酬額', '改定後の給料・報酬額', '月額の差']];
  for (const a of list) {
    const h = (a.payHistory || []).filter((x) => x.effective === v.effective).slice(-1)[0];
    const s = staffById(a.staffId) || {};
    rows.push([s.number || '', s.name || '', a.dept, a.title, C.KUBUN_LABEL[C.kubunOf(a)], `${C.toWarekiShort(a.start)}～${C.toWarekiShort(a.end)}`, C.salaryRefLabel(a),
      h.oldBase, h.newBase, h.oldPay, h.newPay, h.oldPay != null && h.newPay != null ? h.newPay - h.oldPay : '']);
  }
  writeWorkbook(`給与改定_${C.toWarekiShort(v.effective).replace(/\./g, '')}適用_${stamp()}.xlsx`, [{ name: '給与改定', rows }]);
}
async function startSalaryImportFile(file) {
  try {
    const wb = isTextFile(file.name) ? textWorkbook(C.decodeText(await readBytes(file))).wb : await readWorkbook(file);
    const name = wb.SheetNames.find((n) => wb.Sheets[n]['!ref'] && !C.parseSalaryTable(sheetRows(wb.Sheets[n])).error);
    if (!name) { alert('給料表（表・級・号俸・給料月額）のシートが見つかりません。'); return; }
    openSalaryImport(sheetRows(wb.Sheets[name]), file.name);
  } catch (e) {
    alert(`ファイルを読み込めませんでした：${e.message}`);
  }
}

/* ------------------------------------------------------------
 * 根拠法令
 * ------------------------------------------------------------ */
const LAWS = [
  {
    key: 'kyosai_kumiaiin',
    level: '国',
    title: '地方公務員等共済組合法（組合員の資格：常勤的非常勤職員）',
    uses: [
      '常勤の勤務時間以上勤務した日が必要日数（n≧20は18日、n＜20は18−(20−n)日）以上ある月が引き続き12月を超えた者は組合員（長期・短期・福祉） → フルタイムの「共済（短期）→共済」の切替日',
      '出典：共済組合の事務手引き p.8「四、組合員の資格」（紙の手引き）',
      '運用で確認済み（R8.10.29 総務課職員係）：休日は土日・祝日、資格の喪失は必要日数に届かない月を記録して数え直す、勤務開始月は開始日から月末までの勤務を要する日が必要日数以上なら数える、年末年始は勤務を要する日に含める、nが少ない月も式どおり',
    ],
    status: '原文未確認：紙の手引きの要約をもとに実装。条文（項番号・文言）は原文で確認してください。',
  },
  {
    key: 'sougou_taishoku_2',
    level: '一部事務組合',
    title: '岩手県市町村総合事務組合 市町村職員退職手当支給条例 第2条（支給対象職員）',
    uses: [
      '常勤の勤務時間で勤務した日が職員みなし日数以上ある月が引き続いて6月を超える非常勤職員は支給対象 → フルタイムの「雇用保険→退職手当」の切替日',
      '職員みなし日数は令和5年1月1日以降の月に適用（それより前は一律18日） → 「設定」で変更可',
      'その月の勤務日数がみなし日数に満たないことが客観的に明らかになった日をもって退職扱い → 「ホーム・手続き」の月ごとの判定',
      '上位根拠：【国】地方自治法第204条第2項・第3項',
      '運用で確認済み（R8.10.29 総務課職員係）：勤務開始月の扱い、年末年始の扱い、nが少ない月も式どおり',
      '出典：総合事務組合の退職手当事務手引き「2 支給対象職員（条例第2条）」（紙の手引き）',
    ],
    status: '原文未確認：紙の手引きの要約をもとに実装。条文（項番号・文言）は原文で確認してください。※市・県の条例ではなく一部事務組合の条例です。',
  },
  {
    key: 'chikouhou_22_2',
    level: '国',
    title: '地方公務員法 第22条の2（会計年度任用職員の採用の方法等）',
    url: 'https://laws.e-gov.go.jp/law/325AC0000000261',
    uses: [
      '会計年度任用職員の採用は競争試験又は選考による → 公募職種タブ（募集職種一覧で公募職種・勤務条件を案内。点数管理の「採用試験」タブは設定で表示）',
      '区分：第1項第1号（パートタイム：週勤務時間が常勤より短い）／第1項第2号（フルタイム：常勤と同一） → 任用の区分・勤務時間の点検',
      '任期は採用の日から同日の属する会計年度の末日までの範囲内で任命権者が定め、任期を明示する → 任期の点検・明示書',
      '勤務実績を考慮した上で、その範囲内で任期を更新できる → 「任期更新」',
      '条件付採用期間（期間は原文で確認し「設定」に入力） → 明示書の条件付採用期間',
    ],
    status: '原文未確認：Web検索結果の要約で内容を確認したのみ。項番号・文言は原文で確認してください。',
  },
  {
    key: 'rikuzentakata_kyuyo_jourei',
    level: '市',
    title: '陸前高田市会計年度任用職員の給与等に関する条例',
    url: '',
    uses: ['報酬・給料の額、報酬の区分（月額・日額・時間額） → 任用の報酬欄', 'フルタイム／パートタイムの処遇の違い'],
    status: '原文未確認：条例番号・条文は市の例規集で確認してください。',
  },
  {
    key: 'rikuzentakata_kyuyo_kisoku',
    level: '市',
    title: '陸前高田市会計年度任用職員の給与等に関する規則',
    url: '',
    uses: ['報酬の具体的な額・算定方法 → 任用の報酬欄'],
    status: '原文未確認：規則番号・条文は市の例規集で確認してください。',
  },
  {
    key: 'nenkyu_kitei',
    level: '市',
    title: '年次休暇の日数の規定（会計年度任用職員）※条例・規則名と条番号は未確認',
    url: '',
    docStatus: '担当者から規定の内容の提示あり（原文の名称・条番号は未確認）',
    uses: [
      '1週間の勤務日の日数が定められている職員は表の上欄（週の勤務日数）、週以外の期間で定められている職員は中欄（任用期間における勤務日の日数）、下欄の継続勤務年数ごとの日数 → 年休の判定',
      'ただし書：1週間の勤務日が4日以内で1週間の勤務時間が29時間以上の職員は「5日以上」の区分 → 年休の判定',
      '任用の日における継続勤務年数に1年未満の端数がある場合は1年とみなす → 継続勤務年数の算定',
    ],
    status: '',
  },
  {
    key: 'manual_gaiyou',
    level: '市',
    title: '総務課マニュアル「会計年度任用職員の概要」（令和3年3月29日作成・令和5年3月31日改定）',
    url: '',
    docStatus: '資料で確認済み（令和5年3月31日改定版）',
    uses: [
      '第Ⅰ章2・第Ⅱ章：フルタイム＝週38.75時間、パートタイム＝週38.75時間未満。週35時間以上のパートは勤務時間設定の考え方を説明できるように → 勤務時間の点検',
      '第Ⅲ章1・2：給料＝基礎額、月額報酬＝基礎額×週時間/38.75、日額＝基礎額/21、時間額＝基礎額/162.75（1円未満切捨て） → 給料・報酬額の点検・自動計算',
      '第Ⅲ章3：支給日（フル・月額パート＝当月21日、日額・時間額パート＝翌月21日） → 支給日の点検',
      '第Ⅳ章10：期末手当＝任用期間6か月以上かつ週15時間30分以上 → 期末手当の判定',
      '第Ⅴ章1：年次休暇（6月以上の任期の職員、週の勤務日数と継続勤務年数による表） → 年休の判定（任期6月未満は既定で付与しない）',
      '第Ⅶ章1・2：社会保険（週29時間以上＝共済短期＋厚生年金、フルは12月経過で共済組合）、雇用保険（週20時間以上かつ31日以上、フルは6月経過で退職手当） → 保険の判定（切替日の数え方は【国】地方公務員等共済組合法・総合事務組合 退職手当支給条例第2条による）',
      '第Ⅶ章4：健康診断・ストレスチェック（任用1年かつ週29時間以上） → 判定表示',
      '第Ⅶ章5：人事評価（任期・フル/パートにかかわらず対象。任用の優先権は与えない） → 人事評価タブ',
      '第Ⅷ章1：選考・任用のスケジュール、合格者の提出書類 → 公募職種タブ（募集職種一覧）・ホームの年間スケジュール',
      '第Ⅷ章2：再度の任用は人事評価の結果に基づき判断。公募によらない再度の任用は原則連続2回（最長3会計年度）まで → 次年度の任用案・上限の点検',
    ],
    status: '',
  },
  {
    key: 'moushiokuri',
    level: '市',
    title: '総務課職員係「申送事項」（会計年度任用職員関係事務）',
    url: '',
    docStatus: '資料で確認済み',
    uses: [
      '年間スケジュール（4月 資格得喪、10月 雇保→退手切替、1月 再度の任用の通知、3月 任用一覧の作成・任用起案 など） → ホームの年間スケジュール',
      '再度の任用は人事評価の結果（係長から）と本人の希望による → 人事評価の「本人の希望」',
      '任期満了退職者は合議がないため任用一覧で確認 → ホームの任期満了一覧',
      '年度内の任期の更新のみ辞令に現職が載る（翌年度は新たな任用） → 任期更新・再度の任用',
    ],
    status: '',
  },
];
function renderLaws() {
  document.getElementById('law-list').innerHTML = LAWS.map((l) => {
    const saved = DATA.legalTexts[l.key] || {};
    const verified = !!(saved.text && saved.checkedAt);
    return `<div class="law-item">
      <div class="law-head"><span class="level level-${l.level === '国' ? 'national' : l.level === '一部事務組合' ? 'union' : 'city'}">${l.level}</span><h3>${escapeHtml(l.title)}</h3>
        ${l.docStatus ? `<span class="badge ok">${escapeHtml(l.docStatus)}</span>` : verified ? `<span class="badge ok">原文確認済み（${escapeHtml(saved.checkedAt)}）</span>` : '<span class="badge warn">原文未確認</span>'}</div>
      ${verified || l.docStatus ? '' : `<p class="muted">${escapeHtml(l.status)}</p>`}
      ${l.docStatus ? '<p class="muted">金額（基礎額・上限など）はマニュアル作成時点（R5.4.1）の値のため、システムには組み込まず任用ごとに入力します。</p>' : ''}
      <p class="muted">このシステムでの使いどころ：</p><ul>${l.uses.map((u) => `<li>${escapeHtml(u)}</li>`).join('')}</ul>
      ${l.url ? `<p class="muted">出典：<a href="${l.url}" target="_blank" rel="noopener">${l.url}</a>（インターネット接続端末で閲覧）</p>` : ''}
      <details><summary>${l.docStatus ? '関係する記述・改定メモを残す' : '条文の本文を貼り付ける・確認する'}</summary>
        <div class="grid-form">
          <label class="full">条文（原文をそのまま貼り付け）<textarea rows="8" data-law-text="${l.key}">${escapeHtml(saved.text || '')}</textarea></label>
          <label>出典（例規集のURL・版など）<input type="text" data-law-src="${l.key}" value="${escapeHtml(saved.source || '')}"></label>
          <label>原文を確認した日<input type="date" data-law-date="${l.key}" value="${escapeHtml(saved.checkedAt || '')}"></label>
        </div>
        <button class="btn-secondary" data-law-save="${l.key}">保存</button>
      </details>
    </div>`;
  }).join('');
  document.querySelectorAll('[data-law-save]').forEach((b) => (b.onclick = () => {
    const k = b.dataset.lawSave;
    DATA.legalTexts[k] = {
      text: document.querySelector(`[data-law-text="${k}"]`).value,
      source: document.querySelector(`[data-law-src="${k}"]`).value.trim(),
      checkedAt: document.querySelector(`[data-law-date="${k}"]`).value,
    };
    saveData();
    showToast('条文を保存しました。');
  }));
}

/* ------------------------------------------------------------
 * 設定・バックアップ
 * ------------------------------------------------------------ */
function renderSettings() {
  const s = DATA.settings;
  document.getElementById('settings-form').innerHTML = `
    <label>団体名（明示書に表示）<input type="text" id="set-orgName" value="${escapeHtml(s.orgName)}"></label>
    <label>常勤職員の1週間当たりの勤務時間（時間）<input type="number" step="0.25" id="set-fullTimeWeeklyHours" value="${escapeHtml(s.fullTimeWeeklyHours)}">
      <small>フルタイム／パートタイムの判定に使用（【国】地方公務員法第22条の2第1項各号）。市の勤務時間の定めに合わせてください。</small></label>
    <label>公募によらない再度の任用の上限回数<input type="number" min="0" id="set-reappointLimit" value="${s.reappointLimit == null ? '' : escapeHtml(s.reappointLimit)}" placeholder="空欄＝判定しない">
      <small>市マニュアル第Ⅷ章2：原則連続2回（最長3会計年度）。</small></label>
    <label>勤務時間の説明が必要となるパートの週時間（以上）<input type="number" step="0.25" id="set-explainHoursFrom" value="${escapeHtml(s.explainHoursFrom)}">
      <small>市マニュアル第Ⅱ章2：週35時間以上38.75時間未満。</small></label>
    <label>日額報酬の除数<input type="number" step="0.01" id="set-dailyDivisor" value="${escapeHtml(s.dailyDivisor)}"><small>市マニュアル第Ⅲ章2：基礎額/21</small></label>
    <label>時間額報酬の除数<input type="number" step="0.01" id="set-hourlyDivisor" value="${escapeHtml(s.hourlyDivisor)}"><small>市マニュアル第Ⅲ章2：基礎額/162.75</small></label>
    <label>期末手当：任用期間（月以上）<input type="number" id="set-bonusMinMonths" value="${escapeHtml(s.bonusMinMonths)}"><small>市マニュアル第Ⅳ章10</small></label>
    <label>期末手当：週勤務時間（時間以上）<input type="number" step="0.25" id="set-bonusMinWeeklyHours" value="${escapeHtml(s.bonusMinWeeklyHours)}"><small>市マニュアル第Ⅳ章10：15時間30分</small></label>
    <label>社会保険（共済短期）：週時間（以上）<input type="number" step="0.25" id="set-socialInsHours" value="${escapeHtml(s.socialInsHours)}"><small>市マニュアル第Ⅶ章1</small></label>
    <label>雇用保険：週時間（以上）<input type="number" step="0.25" id="set-empInsHours" value="${escapeHtml(s.empInsHours)}"><small>市マニュアル第Ⅶ章2</small></label>
    <label>フル：退職手当への切替（必要日数以上の月が引き続いて何月を超えたら）<input type="number" id="set-taishuMonths" value="${escapeHtml(s.taishuMonths)}"><small>総合事務組合 退職手当支給条例第2条：6月</small></label>
    <label>フル：共済組合への切替（必要日数以上の月が引き続き何月を超えたら）<input type="number" id="set-kyosaiMonths" value="${escapeHtml(s.kyosaiMonths)}"><small>【国】地方公務員等共済組合法（事務手引き p.8）：12月</small></label>
    <label>職員みなし日数を適用する最初の月<input type="month" id="set-minashiFrom" value="${escapeHtml(s.minashiFrom || '2023-01')}"><small>n＜20の月は18−(20−n)日。それより前の月は一律18日（令和5年1月から）</small></label>
    <label class="checkbox-label"><input type="checkbox" id="set-yearEndExcluded"${s.yearEndExcluded ? ' checked' : ''}> 年末年始（12/29〜1/3）を勤務を要しない日に含める <small>資料に記載がないため既定は含めない</small></label>
    <label>健康診断・ストレスチェック：週時間（以上）<input type="number" step="0.25" id="set-healthCheckHours" value="${escapeHtml(s.healthCheckHours)}"><small>市マニュアル第Ⅶ章4</small></label>
    <label>条件付採用期間（月）<input type="number" min="0" id="set-probationMonths" value="${escapeHtml(s.probationMonths)}">
      <small>原文（【国】地方公務員法第22条の2）で確認のうえ設定。0で非表示。</small></label>
    <label>任期満了の警告（日前から）<input type="number" min="1" id="set-expiryAlertDays" value="${escapeHtml(s.expiryAlertDays)}"></label>
    <label>バックアップ警告（前回から何日で）<input type="number" min="1" id="set-backupReminderDays" value="${escapeHtml(s.backupReminderDays)}"></label>
    <label>評価段階（上位から、読点区切り）<input type="text" id="set-gradeScale" value="${escapeHtml(s.gradeScale.join('、'))}"></label>
    <label>参考として知らせない総合評価（読点区切り）<input type="text" id="set-reappointGrades" value="${escapeHtml(s.reappointGrades.join('、'))}"><small>再度の任用の可否は年目で判定します（3年目でなければ可）。ここにない評語の職員は、再度の任用の一覧に「参考：総合評価」と表示します</small></label>
    <label class="full">評価項目（読点区切り）<input type="text" id="set-evalItems" value="${escapeHtml(s.evalItems.join('、'))}">
      <small>Excel取込では1番目を「能力評価」列、2番目を「業績評価」列に対応付けます。</small></label>`;
}
function saveSettings() {
  const split = (id) => document.getElementById(id).value.split(/[、,，\s]+/).map((x) => x.trim()).filter(Boolean);
  const num = (id) => { const v = document.getElementById(id).value; return v === '' ? null : Number(v); };
  const gradeScale = split('set-gradeScale');
  const evalItems = split('set-evalItems');
  if (!gradeScale.length || !evalItems.length) { alert('評価段階と評価項目は1つ以上入力してください。'); return; }
  if (!(num('set-fullTimeWeeklyHours') > 0)) { alert('常勤職員の勤務時間を入力してください。'); return; }
  Object.assign(DATA.settings, {
    orgName: document.getElementById('set-orgName').value.trim(),
    fullTimeWeeklyHours: num('set-fullTimeWeeklyHours'),
    reappointLimit: num('set-reappointLimit'),
    explainHoursFrom: num('set-explainHoursFrom') ?? DATA.settings.explainHoursFrom,
    dailyDivisor: num('set-dailyDivisor') || DATA.settings.dailyDivisor,
    hourlyDivisor: num('set-hourlyDivisor') || DATA.settings.hourlyDivisor,
    bonusMinMonths: num('set-bonusMinMonths') ?? DATA.settings.bonusMinMonths,
    bonusMinWeeklyHours: num('set-bonusMinWeeklyHours') ?? DATA.settings.bonusMinWeeklyHours,
    socialInsHours: num('set-socialInsHours') ?? DATA.settings.socialInsHours,
    empInsHours: num('set-empInsHours') ?? DATA.settings.empInsHours,
    taishuMonths: num('set-taishuMonths') ?? DATA.settings.taishuMonths,
    kyosaiMonths: num('set-kyosaiMonths') ?? DATA.settings.kyosaiMonths,
    minashiFrom: document.getElementById('set-minashiFrom').value || DATA.settings.minashiFrom,
    yearEndExcluded: document.getElementById('set-yearEndExcluded').checked,
    healthCheckHours: num('set-healthCheckHours') ?? DATA.settings.healthCheckHours,
    probationMonths: num('set-probationMonths') || 0,
    expiryAlertDays: num('set-expiryAlertDays') || 60,
    backupReminderDays: num('set-backupReminderDays') || 7,
    gradeScale,
    reappointGrades: split('set-reappointGrades'),
    evalItems,
  });
  saveData();
  showToast('設定を保存しました。');
}
/* ------------------------------------------------------------
 * バックアップ：保存先フォルダを一度選んでおけば、ボタンを押すだけでそのフォルダに保存する。
 * （Edge・Chrome のフォルダへの書き込み機能を使う。使えない環境では、これまでどおりダウンロードとして保存）
 * 選んだフォルダはこのブラウザ内（IndexedDB）に覚えておく。フォルダの中身は外部に送らない。
 * ------------------------------------------------------------ */
const BACKUP_DB = 'kaikei_ninyo_backup';
const canUseBackupFolder = () => typeof window.showDirectoryPicker === 'function';
function backupDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(BACKUP_DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function backupKv(key, value) {
  const db = await backupDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('kv', value === undefined ? 'readonly' : 'readwrite');
    const st = tx.objectStore('kv');
    const req = value === undefined ? st.get(key) : value === null ? st.delete(key) : st.put(value, key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function getBackupFolder() {
  try { return (await backupKv('folder')) || null; } catch (e) { return null; }
}
/** 保存先フォルダを選ぶ（選んだフォルダを返す。やめたら null） */
async function chooseBackupFolder() {
  if (!canUseBackupFolder()) {
    alert('このブラウザでは保存先フォルダを選べません（Edge・Chrome で開いてください）。バックアップはダウンロードとして保存します。');
    return null;
  }
  try {
    const dir = await window.showDirectoryPicker({ id: 'kaikei-backup', mode: 'readwrite' });
    await backupKv('folder', dir);
    showToast(`バックアップの保存先を「${dir.name}」にしました。`);
    renderBackupFolder();
    return dir;
  } catch (e) {
    if (e && e.name === 'AbortError') return null;
    alert(`保存先フォルダを設定できませんでした：${e.message}\n（端末の設定でフォルダへの書き込みが制限されている場合があります。バックアップはダウンロードとして保存します）`);
    return null;
  }
}
async function clearBackupFolder() {
  try { await backupKv('folder', null); } catch (e) { /* 何もしない */ }
  renderBackupFolder();
  showToast('保存先フォルダの設定を解除しました（バックアップはダウンロードとして保存します）。');
}
/** フォルダへの書き込みの許可（ボタンを押したときだけ確認が出る） */
async function folderPermission(dir) {
  const opt = { mode: 'readwrite' };
  if ((await dir.queryPermission(opt)) === 'granted') return true;
  return (await dir.requestPermission(opt)) === 'granted';
}
function backupFileName() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `会計年度任用職員_バックアップ_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.json`;
}
/** バックアップ時の知らせ：この端末の下書きはJSONに含まれない（件数つき） */
function draftBackupToast() {
  const n = hireDraftCount();
  return n ? `　※この端末の任用の登録（②）の下書き${n}件はJSONバックアップに含まれません。画面上部の「任用の登録を再開」から未完了の登録を済ませてください。` : '';
}
let backupBusy = false;
async function doBackup() {
  if (backupBusy) return;
  if (modalGuard && modalGuard.autosave() === false) {
    alert('下書きを保存できません。入力画面を閉じず、保存状況を確認してください。');
    return;
  }
  const n = hireDraftCount();
  if (n && !confirm('任用の下書きが'+n+'件あります。JSONバックアップには含まれません。\n別の端末に引き継ぐには、キャンセルして「任用の登録を再開」から登録を済ませてください。\n\n登録済みのデータだけを保存しますか？')) return;
  backupBusy = true;
  try {
    const name = backupFileName();
    const json = () => JSON.stringify({ ...DATA, lastBackupAt: new Date().toISOString() }, null, 2);
    let dir = canUseBackupFolder() ? await getBackupFolder() : null;
    if (canUseBackupFolder() && !dir && !(await backupKv('asked').catch(() => true))) {
      // この端末で初めてのときは保存先フォルダを選んでもらう（やめた場合はダウンロード）
      await backupKv('asked', true).catch(() => {});
      if (confirm('バックアップの保存先フォルダを選びます（例：共有フォルダの「バックアップ」フォルダ）。\n一度選べば、次からはボタンを押すだけでそのフォルダに保存されます。\n\n［キャンセル］を押すと、今回はダウンロードフォルダに保存します。')) dir = await chooseBackupFolder();
    }
    if (dir) {
      try {
        if (!(await folderPermission(dir))) throw new Error('フォルダへの書き込みが許可されませんでした');
        const fh = await dir.getFileHandle(name, { create: true });
        const w = await fh.createWritable();
        await w.write(json());
        await w.close();
        DATA.lastBackupAt = new Date().toISOString();
        DATA.lastBackupFile = `${dir.name}\\${name}`;
        saveData();
        showToast(`バックアップを保存しました：「${dir.name}」フォルダ／${name}${draftBackupToast()}`);
        return;
      } catch (e) {
        alert(`保存先フォルダ「${dir.name}」に保存できませんでした：${e.message}\nフォルダが移動・削除されたか、共有フォルダにつながっていない可能性があります。今回はダウンロードとして保存します（「設定・バックアップ」で保存先を選び直せます）。`);
      }
    }
    DATA.lastBackupAt = new Date().toISOString();
    DATA.lastBackupFile = `ダウンロード\\${name}`;
    downloadBlob(name, new Blob([json()], { type: 'application/json' }));
    saveData();
    showToast(`バックアップをダウンロードしました。共有フォルダ等に保管してください。${draftBackupToast()}`);
  } finally {
    backupBusy = false;
  }
}
/** 保存先フォルダの最新のバックアップから復元する */
async function restoreFromFolder() {
  const dir = await getBackupFolder();
  if (!dir) { alert('保存先フォルダが設定されていません。'); return; }
  try {
    if (!(await folderPermission(dir))) throw new Error('フォルダの読み取りが許可されませんでした');
    let latest = null;
    for await (const [name, h] of dir.entries()) {
      if (h.kind === 'file' && /^会計年度任用職員_バックアップ_.*\.json$/.test(name) && (!latest || name > latest.name)) latest = { name, h };
    }
    if (!latest) { alert(`「${dir.name}」フォルダにバックアップファイルがありません。`); return; }
    const file = await latest.h.getFile();
    if (!confirm(`「${dir.name}」フォルダの最新のバックアップ（${latest.name}）から復元します。`)) return;
    doRestore(file);
  } catch (e) {
    alert(`復元できませんでした：${e.message}`);
  }
}
async function renderBackupFolder() {
  const box = document.getElementById('backup-folder');
  if (!box) return;
  if (!canUseBackupFolder()) {
    box.innerHTML = '<p class="muted">このブラウザでは保存先フォルダを選べないため、バックアップはダウンロードフォルダに保存されます（Edge・Chrome なら保存先フォルダを選べます）。</p>';
    return;
  }
  const dir = await getBackupFolder();
  box.innerHTML = dir
    ? `<p><strong>保存先フォルダ：</strong>「${escapeHtml(dir.name)}」 <small class="muted">（「バックアップを保存」を押すと、このフォルダに日時つきのファイル名で保存します。初回やブラウザを開き直した後は、書き込みの確認が出ることがあります）</small></p>
       <div class="row-actions"><button class="btn-secondary" id="btn-backup-folder">保存先を変える</button><button class="btn-secondary" id="btn-backup-restore-folder">保存先の最新のバックアップから復元</button><button class="btn-secondary" id="btn-backup-folder-clear">保存先の設定を解除</button></div>`
    : `<p><strong>保存先フォルダ：</strong>未設定 <small class="muted">（選んでおくと、ボタンを押すだけでそのフォルダに保存されます。未設定のときはダウンロードフォルダに保存）</small></p>
       <div class="row-actions"><button class="btn-secondary" id="btn-backup-folder">保存先フォルダを選ぶ</button></div>`;
  document.getElementById('btn-backup-folder').onclick = async () => { await chooseBackupFolder(); renderBackupFolder(); };
  const rf = document.getElementById('btn-backup-restore-folder');
  if (rf) rf.onclick = restoreFromFolder;
  const cl = document.getElementById('btn-backup-folder-clear');
  if (cl) cl.onclick = async () => { await clearBackupFolder(); renderBackupFolder(); };
}
function doRestore(file) {
  const reader = new FileReader();
  reader.onload = (e) => {
    try {
      const obj = JSON.parse(e.target.result);
      if (!obj || !Array.isArray(obj.staff) || !Array.isArray(obj.appointments)) throw new Error('このシステムのバックアップファイルではありません。');
      const d = C.normalizeData(obj);
      const msg = `バックアップ（職員${d.staff.length}人・任用${d.appointments.length}件・評価${d.evaluations.length}件・試験${d.exams.length}件）で、この端末のデータを置き換えます。よろしいですか？`;
      if (!confirm(msg)) return;
      // 保存に失敗した場合は、元のデータ・年度・選択をそのまま維持する。
      if (writeStore(d) !== 'ok') {
        alert(`復元できませんでした。${saveFailText()}\n現在のデータは変更していません。${staleTab ? '' : '保存先の空き容量を確認してから、同じバックアップを選び直してください。'}`);
        return;
      }
      DATA = d;
      dataSaved = true;
      reappointUnchecked.clear(); // 別のデータの選択は持ち越さない
      resetImportUi(); // 前のデータで読んだ取込の確認画面から取り込まないようにする
      initFiscalYearPicker();
      renderAll();
      showToast('バックアップから復元しました。');
    } catch (err) {
      alert(`復元できませんでした：${err.message}`);
    }
  };
  reader.onerror = () => alert('バックアップを読み込めませんでした。現在のデータは変更していません。ファイルを選び直してください。');
  reader.readAsText(file);
}
function exportAll() {
  const staffRows = [['職員番号', '氏名', 'ふりがな', '性別', '生年月日', '連絡先', '住所', '備考']];
  DATA.staff.forEach((s) => staffRows.push([s.number || '', s.name, s.kana || '', GENDER_LABEL[s.gender || ''], s.birth || '', s.phone || '', s.address || '', s.note || '']));
  const items = DATA.settings.evalItems;
  const evRows = [['職員番号', '氏名', '年度', ...items, '総合評価', '再度の任用の可否（年目）', '本人の希望', '退職の意向', '評価者', '評価日', '所見']];
  DATA.evaluations.forEach((e) => {
    const s = staffById(e.staffId) || {};
    evRows.push([s.number || '', s.name || '', C.fyLabel(Number(e.fiscalYear)), ...items.map((it) => (e.items || {})[it] || ''), e.overall || '', eligLabelFor(e.staffId, Number(e.fiscalYear)), e.wish ? C.WISH_LABEL[e.wish] : '未回答', e.retireIntent ? e.retireText || 'あり' : '', e.evaluator || '', e.evaluatedAt || '', e.comment || '']);
  });
  const exRows = [['試験名', '方法', '所属', '職名', '試験日', '応募者', 'ふりがな', '合計点', '結果']];
  DATA.exams.forEach((ex) => DATA.applicants.filter((a) => a.examId === ex.id).forEach((a) =>
    exRows.push([ex.name, C.EXAM_METHOD_LABEL[ex.method] || '', ex.dept || '', ex.title || '', ex.examDate || '', a.name, a.kana || '', C.applicantTotal(a, ex).total, C.RESULT_LABEL[a.result || 'pending']])));
  writeWorkbook(`会計年度任用職員_全データ_${stamp()}.xlsx`, [
    { name: '職員台帳', rows: staffRows },
    ...[...new Set(DATA.appointments.filter((a) => a.start).map((a) => C.fiscalYearOf(a.start)))].sort().map((fy) => ({ name: `任用一覧_${C.fyLabel(fy)}`, rows: C.ninyoIchiranRows(DATA, fy, DATA.settings) })),
    { name: '人事評価', rows: evRows },
    ...(examTabShown() || DATA.exams.length ? [{ name: '採用試験', rows: exRows }] : []),
  ]);
}

/* ------------------------------------------------------------
 * 年目・任用意向／公募職種／再度の任用／退職・残留
 * ------------------------------------------------------------ */
const STATUS_TONE = { stay: 'ok', stay_expected: 'ok', public: 'info', leave_expected: 'warn', leave: 'err', undecided: 'muted' };
function statusBadge(st) {
  return `<span class="badge st-${STATUS_TONE[st.code]}">${escapeHtml(C.CONTINUATION_LABEL[st.code])}</span>${st.detail ? `<br><small class="muted">${escapeHtml(st.detail)}</small>` : ''}`;
}
function fyShort(fy) { return C.toWarekiShort(C.fiscalYearStart(fy)).replace(/\.4\.1$/, ''); }
function miniStats(items) {
  return items.map(([label, value, tone]) => `<div class="mini-stat ${tone || ''}"><span class="mini-value">${value}</span><span class="mini-label">${label}</span></div>`).join('');
}
function sortByDept(list) {
  return list.slice().sort((x, y) => String(x.deptCode || '').localeCompare(String(y.deptCode || '')) || String(x.dept || '').localeCompare(String(y.dept || ''), 'ja')
    || String(staffName(x.staffId)).localeCompare(staffName(y.staffId), 'ja'));
}
/** 再度の任用の可否（年目で決まる：3年目は不可で公募） */
function eligCell(appt) {
  const e = C.reappointEligibility(DATA, appt, DATA.settings);
  return e.ok ? '<span class="badge ok">可</span>' : `<span class="badge warn">不可</span><br><small class="muted">${e.year}年目のため公募</small>`;
}
function eligLabelFor(staffId, fy) {
  const a = C.latestAppointmentsOfFy(DATA, fy).find((x) => x.staffId === staffId);
  return a ? C.reappointEligibility(DATA, a, DATA.settings).label : '';
}
/** 本人の希望の欄：希望する＝普通、希望しない＝少し目立たせる、未回答＝目立たせる */
function wishClass(w) { return w === 'yes' ? 'wish-yes' : w === 'no' ? 'wish-no' : 'wish-empty'; }
/** 可否・希望を評価レコードに保存（評語は変えない） */
/**
 * 本人の希望を手で変えるときの記録。照会の回答などの備考があれば引き継ぐかを確かめ、
 * 引き継がない備考と前の出典（照会の回答・人事評価の一覧）は履歴（wishHistory）に移す。wishNote が '' なら備考なし
 */
function manualWishPatch(ev, wish, keepNote) {
  const at = new Date().toISOString();
  const patch = { wish, wishSource: { via: '手入力', at, before: (ev && ev.wish) || '' } };
  if (!ev) return patch;
  const src = ev.wishSource;
  const from = src && src.via && src.via !== '手入力' ? src.via : src && src.noteFrom ? src.noteFrom : '';
  if (!ev.wishNote && !from) return patch;
  const keep = !!(wish && ev.wishNote && keepNote);
  patch.wishHistory = C.wishHistoryWith(ev, at, keep ? '手入力で変更（備考は引継ぎ）' : '手入力で変更');
  patch.wishNote = keep ? ev.wishNote : '';
  if (keep) patch.wishSource.noteFrom = from || '前の回答';
  return patch;
}
function upsertIntent(staffId, fy, patch, refresh) {
  const ev = C.evaluationFor(DATA, staffId, fy);
  const i = ev ? DATA.evaluations.indexOf(ev) : DATA.evaluations.length;
  DATA.evaluations[i] = { ...(ev || { id: C.uid('ev'), staffId, fiscalYear: fy, items: {}, overall: '', recommend: '', wish: '', evaluator: '', evaluatedAt: '', comment: '' }), ...patch };
  if (DATA.evaluations[i].wishNote === '') delete DATA.evaluations[i].wishNote;
  if (!saveDataQuick(refresh, { quiet: true })) {
    if (ev) DATA.evaluations[i] = ev;
    else DATA.evaluations.pop();
    renderIntent();
    alert(`希望を保存できませんでした。${saveFailText()}変更前の回答に戻しました。`);
  }
}

/* ---------- 年目・任用意向 ---------- */
function renderIntent() { return C.withStaffIndex(DATA, renderIntentBody); }
function renderIntentBody() {
  const fy = currentFy();
  const asOf = C.defaultAsOf(fy, todayISO());
  document.getElementById('intent-title').textContent = `${fyShort(fy)}年度の職員：年目・再度の任用の可否・本人の希望（${C.formatDateJa(asOf)}時点）`;
  const query = searchKey(document.getElementById('intent-search').value);
  const matching = query && new Set(DATA.staff.filter((st) => C.matchesStaff(st, query)).map((st) => st.id));
  const matchPerson = (a) => !matching || matching.has(a.staffId);
  const filter = document.getElementById('intent-filter').value;
  // 対象はフルタイム・パート（月額）だけ（日額・時間額は除く）。基準日に在職していない人（退職済み・採用前）は別に出す
  const fyAppts = C.latestAppointmentsOfFy(DATA, fy);
  const excluded = fyAppts.filter((a) => !C.isIntentTarget(a));
  const gone = sortByDept(fyAppts.filter(C.isIntentTarget)).map((a) => ({ a, svc: C.inServiceAt(DATA, a, asOf) })).filter((x) => !x.svc.ok && matchPerson(x.a));
  const goneBox = document.getElementById('intent-gone');
  if (goneBox) {
    goneBox.innerHTML = gone.length ? `<details class="gone-details"${query ? ' open' : ''}><summary>${C.formatDateJa(asOf)}に在職していない職員（退職済み・採用前）${gone.length}人：一覧・集計・照会・書き出しには含めません</summary>
      ${tableHtml(['職員番号', '氏名', '所属・業務内容', '任期', '理由'], gone.map(({ a, svc }) => `<tr class="row-muted">${staffNumberCell(a.staffId)}<td>${nameLink(a.staffId)}</td><td>${escapeHtml(a.dept)}<br><small class="muted">${escapeHtml(a.title)}</small></td><td>${C.toWarekiShort(a.start)}〜${C.toWarekiShort(a.end)}</td><td><span class="badge ${/採用前/.test(svc.reason) ? '' : 'warn'}">${escapeHtml(svc.reason)}</span></td></tr>`))}</details>` : '';
  }
  const all = sortByDept(fyAppts.filter((a) => C.isIntentTarget(a) && C.inServiceAt(DATA, a, asOf).ok)).map((a) => {
    const ev = C.evaluationFor(DATA, a.staffId, fy);
    return { a, ev, year: C.yearInServiceOf(DATA, a), pfy: C.publicRecruitFy(DATA, a, DATA.settings), st: C.continuationStatus(DATA, a, DATA.settings), elig: C.reappointEligibility(DATA, a, DATA.settings) };
  });
  const intentSummary = () => {
  const cnt = (f) => all.filter(f).length;
    document.getElementById('intent-summary').innerHTML = miniStats([
      ['対象の職員', `${all.length}人`],
      ['再度の任用 可', `${cnt((x) => x.elig.ok)}人`, 'ok'],
      ['不可（3年目・公募）', `${cnt((x) => !x.elig.ok)}人`, 'info'],
      ['希望する', `${cnt((x) => x.ev && x.ev.wish === 'yes')}人`],
      ['希望しない', `${cnt((x) => x.ev && x.ev.wish === 'no')}人`, cnt((x) => x.ev && x.ev.wish === 'no') ? 'warn' : ''],
      ['希望 未回答', `${cnt((x) => !x.ev || !x.ev.wish)}人`, cnt((x) => !x.ev || !x.ev.wish) ? 'err' : ''],
      ['退職の意向あり', `${cnt((x) => x.ev && x.ev.retireIntent)}人`, cnt((x) => x.ev && x.ev.retireIntent) ? 'warn' : ''],
      ...(cnt((x) => x.ev && x.ev.yearsCheck) ? [['年数の相違（評価一覧）', `${cnt((x) => x.ev && x.ev.yearsCheck)}人`, 'warn']] : []),
      ['3年目（公募の対象）', `${cnt((x) => x.pfy === fy + 1)}人`, 'info'],
    ]);
  };
  intentSummary();
  const exNote = document.getElementById('intent-excluded');
  if (exNote) {
    const by = {};
    excluded.forEach((a) => { const k = C.KUBUN_LABEL[C.kubunOf(a)]; by[k] = (by[k] || 0) + 1; });
    exNote.textContent = excluded.length ? `対象外：${Object.entries(by).map(([k, n]) => `${k} ${n}人`).join('・')}（この画面はフルタイム・パート（月額）だけが対象です）` : '';
  }
  const rows = all.filter((x) => matchPerson(x.a) && (filter === 'missing' ? !x.ev || !x.ev.wish : filter === 'third' ? x.pfy === fy + 1 : true));
  document.querySelector('#panel-intent [role="status"]').textContent = query ? `該当 ${rows.length + gone.length}件` : '';
  const sel = (sid, key, cur, labels) => `<select class="result-select intent-select${cur ? '' : ' empty'}" data-intent="${sid}" data-key="${key}">${Object.entries(labels).map(([v, l]) => `<option value="${v}"${(cur || '') === v ? ' selected' : ''}>${v === '' ? l || '未入力' : l}</option>`).join('')}</select>`;
  renderTableProgressive(document.getElementById('intent-table'),
    ['職員番号', '氏名', '所属・業務内容', '3年周期', '公募年度', '勤続', '人事評価', '再度の任用の可否', '本人の希望・退職の意向', `${fyShort(fy + 1)}年度の見込み`],
    rows.map(({ a, ev, year, pfy, st }) => `<tr class="${pfy === fy + 1 ? 'row-info' : ''}" data-intent-row="${a.staffId}">
      ${staffNumberCell(a.staffId)}<td data-sort="${escapeHtml((staffById(a.staffId) || {}).kana || staffName(a.staffId))}">${nameLink(a.staffId)}</td><td>${escapeHtml(a.dept)}<br><small class="muted">${escapeHtml(a.title)}・${C.KUBUN_LABEL[C.kubunOf(a)]}</small></td>
      <td>${cycleYearSelect(a.staffId, fy, year)}${cycleYearNote(a.staffId, fy, ev, year)}</td>
      <td>${pfy === fy + 1 ? `<span class="badge warn">${fyShort(pfy)}.4 公募</span>` : pfy ? `${fyShort(pfy)}.4` : '-'}</td>
      <td>${serviceCell(a)}</td>
      <td>${C.hasGrades(ev) ? `<strong>${escapeHtml(ev.overall || '—')}</strong> ` : '<span class="muted">未入力</span> '}<button class="btn-small" data-eval-open="${a.staffId}">${C.hasGrades(ev) ? '編集' : '入力'}</button></td>
      <td>${eligCell(a)}</td>
      <td>${sel(a.staffId, 'wish', ev && ev.wish, { '': '未回答', yes: '希望する', no: '希望しない' }).replace('class="result-select intent-select', `class="result-select intent-select ${wishClass(ev && ev.wish)}`)}${wishSourceHtml(ev)}${ev && ev.retireIntent ? `<div class="retire-flag"><span class="badge warn">退職の意向あり</span>${ev.retireText && !/^(有|あり|有り)$/.test(ev.retireText) ? `<small class="retire-text" title="${escapeHtml(ev.retireText)}">${escapeHtml(ev.retireText)}</small>` : ''}</div>` : ev && ev.retiredMark ? '<div class="retire-flag"><span class="badge warn" title="人事評価の一覧の評価欄が「退職」">評価「退職」</span></div>' : ''}</td>
      <td class="intent-status">${statusBadge(st)}</td></tr>`),
    { sortKey: 'intent', emptyText: all.length ? '該当する職員はいません。' : `${C.fyLabel(fy)}の任用がありません。` },
  );
  const box = document.getElementById('intent-table');
  // 選んだら、その行の見込みと上の人数だけ直す（表全体は描き直さない。数百人の表でもすぐ反映する）
  const onWish = (s, keepNote) => {
    const sid = s.dataset.intent;
    const ev = C.evaluationFor(DATA, sid, fy);
    if (s.dataset.key === 'wish' && ev?.wishNote && keepNote === undefined) {
      const next = s.value;
      s.value = ev.wish || '';
      openModal('希望を変更するときの備考', `<p>${escapeHtml(staffLabel(sid))}　→　${escapeHtml(C.WISH_LABEL[next] || '未回答')}</p>
        <p>前の備考「${escapeHtml(ev.wishNote)}」</p>
        <p>以前の回答と備考は履歴に残ります。${next ? '今回の回答にもこの備考を付けますか？' : '未回答に戻すと現在の備考は空欄になります。'}</p>
        <div class="row-actions"><button class="btn-primary" data-use-note="no">履歴だけに残す</button>
          ${next ? '<button class="btn-secondary" data-use-note="yes">備考を引き継ぐ</button>' : ''}
          <button class="btn-secondary" data-use-note="cancel">変更をやめる</button></div>`);
      document.querySelectorAll('#modal-body [data-use-note]').forEach(b => b.onclick = () => {
        const action = b.dataset.useNote;
        closeModal();
        if (action !== 'cancel') {
          s.value = next;
          onWish(s, action === 'yes');
        }
        if (s.isConnected) s.focus();
      });
      document.querySelector('#modal-body [data-use-note]').focus();
      return;
    }
    const patch = s.dataset.key === 'wish' ? manualWishPatch(ev, s.value, keepNote) : { [s.dataset.key]: s.value };
    upsertIntent(sid, fy, patch, () => {
      if (filter === 'missing' && patch.wish) {
        // 並べ替え後も表示順を保ち、回答した行の次の入力欄へ移る。
        const index = [...box.querySelectorAll('[data-key="wish"]')].indexOf(s);
        refreshStaleTab('intent');
        const remaining = box.querySelectorAll('[data-key="wish"]');
        const next = remaining[Math.min(index, remaining.length - 1)];
        (next || document.getElementById(query ? 'intent-search' : 'intent-filter')).focus();
        return;
      }
      const x = all.find((y) => y.a.staffId === sid);
      if (x) { x.ev = C.evaluationFor(DATA, sid, fy); x.st = C.continuationStatus(DATA, x.a, DATA.settings); }
      if (s.dataset.key === 'wish') { s.classList.remove('wish-yes', 'wish-no', 'wish-empty', 'empty'); s.classList.add(wishClass(s.value)); if (!s.value) s.classList.add('empty'); }
      const tr = s.closest('tr');
      const cell = tr && tr.querySelector('.intent-status');
      if (cell && x) cell.innerHTML = statusBadge(x.st);
      // 手で選び直したので「照会の回答」の表示を「手入力」に置き換える（Excelの出力と同じ内容）
      const ws = tr && tr.querySelector('.wish-source');
      const srcHtml = s.dataset.key === 'wish' ? wishSourceHtml(C.evaluationFor(DATA, sid, fy)) : null;
      if (srcHtml != null) { if (ws) ws.outerHTML = srcHtml; else if (srcHtml) s.insertAdjacentHTML('afterend', srcHtml); }
      intentSummary();
      staleTabs.delete('intent');
    });
  };
  const onCycle = (sel) => {
    const sid = sel.dataset.cycleStaff;
    const res = C.setCycleYear(DATA, sid, fy, Number(sel.value), null, DATA.settings);
    if (!res.changed) return;
    const y = window.scrollY;
    saveData(); // 今のタブ（年目・任用意向）だけ描き直す
    window.scrollTo(0, y);
    const upd = (res.updatedNext || []).map((x) => `${fyShort(x.fy)}年度 ${x.from}年目→${x.to}年目${x.method === 'public' ? '（公募）' : ''}`);
    const skip = (res.skippedNext || []).map((x) => `${fyShort(x.fy)}年度（${x.year}年目のまま）`);
    const next = (upd.length ? `　翌年度以降の任用も直しました：${upd.join('、')}。` : '')
      + (skip.length ? `　※手で入れた年目のため変えていません：${skip.join('、')}。任用一覧で確認してください。` : '');
    showToast(`${staffName(sid)}：${fyShort(fy)}年度の年目を ${res.from || '-'}年目 → ${res.to}年目 に直しました。${next}`);
  };
  // 表全体で1つの受け口（まだ表示していない行にも効く）
  box.onchange = (e) => {
    const t = e.target;
    if (t.matches('.intent-select')) onWish(t);
    else if (t.matches('[data-cycle-staff]')) onCycle(t);
  };
  box.onclick = (e) => {
    const b = e.target.closest('button[data-eval-open]');
    if (b && box.contains(b)) openEvalForm(b.dataset.evalOpen, fy);
  };
}
/** 本人の希望をどこから入れたか（照会の回答なら、その日付と所属の備考） */
function wishSourceHtml(ev) {
  const src = ev && ev.wish && ev.wishSource;
  if (!src || !src.via) return '';
  const note = ev.wishNote ? `<small class="wish-note" title="${escapeHtml(ev.wishNote)}">${src.via === '手入力' && src.noteFrom ? `備考（${escapeHtml(src.noteFrom)}から引継ぎ）` : '備考'}：${escapeHtml(ev.wishNote)}</small>` : '';
  if (src.via !== '照会の回答') return `<div class="wish-source"><small class="muted">${escapeHtml(C.wishSourceLabel({ ...ev, wishNote: '' }))}</small>${note}</div>`;
  const day = C.toWarekiShort(String(src.at || '').slice(0, 10));
  return `<div class="wish-source"><small class="muted" title="${escapeHtml(src.file || '')}">照会の回答（${escapeHtml(day)}取込）</small>${src.row ? `<small class="muted">採用：${escapeHtml(src.file)}（${escapeHtml(String(src.row))}行目）</small>` : ''}${note}</div>`;
}
/** 人事評価の一覧の会計年度任用年数がシステムと違ったときの記録（どちらに合わせたか） */
/** 3年周期の年目を選んで直すプルダウン */
function cycleYearSelect(staffId, fy, year) {
  const max = Math.max(Number(DATA.settings.reappointLimit || 2) + 1, year || 0);
  const opts = [];
  for (let y = 1; y <= max; y++) opts.push(`<option value="${y}"${y === year ? ' selected' : ''}>${y}年目</option>`);
  return `<select class="cycle-year-select${year > Number(DATA.settings.reappointLimit || 2) ? ' third' : ''}" data-cycle-staff="${staffId}" title="年目が違うときは選び直してください（その年度の任用の年目も直します）">${opts.join('')}</select>`;
}
/** 年目の注記：手で直した記録を優先し、なければ人事評価の一覧との突き合わせ結果 */
function cycleYearNote(staffId, fy, ev, year) {
  const st = staffById(staffId);
  const m = st && st.cycleYearsManual && st.cycleYearsManual[fy];
  if (m && Number(m.to) === Number(year)) {
    const fileTxt = ev && ev.yearsCheck ? `・評価一覧 ${ev.yearsCheck.file}年目` : '';
    return `<br><small class="years-note manual" title="「年目・任用意向」で手で直しました（${escapeHtml(C.formatDateJa(String(m.at).slice(0, 10)))}）">手で修正<br>（元 ${m.from || '-'}年目${fileTxt}）</small>`;
  }
  return yearsCheckHtml(ev, year);
}
function yearsCheckHtml(ev, year) {
  const c = ev && ev.yearsCheck;
  if (!c) return '';
  if (c.adopted === 'file') return `<br><small class="years-note file" title="人事評価の一覧の取込で、ファイルの年数に合わせました">評価一覧に合わせた<br>（元 ${c.system}年目）</small>`;
  return `<br><small class="years-note" title="人事評価の一覧では${c.file}年目でしたが、システムの年目（${c.system}年目）に合わせました">システムに合わせた<br>（評価一覧 ${c.file}年目）</small>`;
}
/** 照会一覧を、選んだフォルダの中に「再度の任用の希望_照会_…」フォルダを作って保存する（ZIPを使わない） */
async function saveShokaiToFolder(res) {
  let root;
  try {
    root = await window.showDirectoryPicker({ id: 'kaikei-shokai', mode: 'readwrite' });
  } catch (e) {
    if (e && e.name === 'AbortError') return;
    alert(`フォルダを選べませんでした：${e.message}\n「ZIPでダウンロード」を使ってください。`);
    return;
  }
  try {
    if (!(await folderPermission(root))) throw new Error('フォルダへの書き込みが許可されませんでした');
    const folderName = res.zipName.replace(/\.zip$/i, '');
    const base = await root.getDirectoryHandle(folderName, { create: true });
    for (const f of res.files) {
      const parts = f.path.split('/');
      let dir = base;
      for (const sub of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(sub, { create: true });
      const fh = await dir.getFileHandle(parts[parts.length - 1], { create: true });
      const w = await fh.createWritable();
      await w.write(new Blob([f.bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      await w.close();
    }
    const box = document.getElementById('shokai-saved');
    const rootLabel = root.name ? `「${root.name}」フォルダ` : '選んだフォルダ';
    if (box) box.innerHTML = `<p class="success-text">${escapeHtml(rootLabel)}の中の「${escapeHtml(folderName)}」に保存しました（全体 1ファイル・各課 ${res.depts.length}ファイル）。</p>`;
    showToast(`照会一覧を保存しました：${rootLabel}の「${folderName}」`);
  } catch (e) {
    alert(`保存できませんでした：${e.message}\n「ZIPでダウンロード」を使ってください。`);
  }
}
/** 本人の希望が未回答の職員の照会一覧（全体＋各課）をまとめたZIP */
function openShokaiZip() {
  const fy = currentFy();
  const today = C.defaultAsOf(fy, todayISO());
  const render = () => {
    const asOf = document.getElementById('shokai-asof').value || today;
    const res = C.buildShokaiFiles(DATA, fy, DATA.settings, asOf, sortByDept);
    const box = document.getElementById('shokai-preview');
    box.innerHTML = `
      <div class="import-summary">
        <div><strong>照会の対象：${res.rows.length}人</strong>（${res.depts.length}所属）　ZIPのファイル名：${escapeHtml(res.zipName)}</div>
        <div class="muted">中身（すべてExcel）：</div>
        <ul class="shokai-files">${res.files.map((f, i) => `<li>${f.kind === 'all' ? '<span class="badge ok">全体</span>' : '<span class="badge">各課</span>'} ${escapeHtml(f.path)} <button type="button" class="btn-small" data-shokai-dl="${i}" title="このファイルだけをダウンロード">ダウンロード</button></li>`).join('')}</ul>
      </div>
      ${tableHtml(['所属名', '人数', '照会対象の職員'], res.depts.map((d) => {
        const rs = res.rows.filter((r) => r.dept === d);
        return `<tr><td>${escapeHtml(d)}</td><td>${rs.length}人</td><td>${rs.map((r) => `${escapeHtml(r.cells[0])} ${escapeHtml(r.cells[3])}<small class="muted">（${r.cells[1]}年目${r.cells[11] === '〇' ? '・公募の対象' : ''}）</small>`).join('、')}</td></tr>`;
      }), '本人の希望が未回答の職員はいません。')}
      ${res.excluded.length ? `<details class="gone-details"${res.excluded.some((x) => ['retired', 'ended', 'notStarted', 'notHired', 'jinjiOut', 'retirePlanned'].includes(x.code)) ? ' open' : ''}><summary>未回答だが照会しない職員（${res.excluded.length}人）：退職済み・採用前・退職予定・翌年度登録済みなど</summary>
        ${tableHtml(['職員番号', '氏名', '所属', '理由'], res.excluded.map((x) => `<tr class="row-muted">${staffNumberCell(x.appt.staffId)}<td>${escapeHtml(staffName(x.appt.staffId))}</td><td>${escapeHtml(x.appt.dept || '')}</td><td><span class="badge ${/採用前/.test(x.reason) ? '' : 'warn'}">${escapeHtml(x.reason)}</span></td></tr>`))}</details>` : ''}`;
    box.querySelectorAll('[data-shokai-dl]').forEach((b) => (b.onclick = () => {
      const f = res.files[Number(b.dataset.shokaiDl)];
      const name = f.path.split('/').pop();
      downloadBlob(f.kind === 'all' ? name : `照会_${name}`, new Blob([f.bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    }));
    const btn = document.getElementById('btn-shokai-zip');
    btn.disabled = !res.rows.length;
    btn.onclick = () => {
      const zip = C.zipFiles(res.files.map((f) => ({ name: f.path, data: f.bytes })));
      downloadBlob(res.zipName, new Blob([zip], { type: 'application/zip' }));
      showToast(`照会一覧のZIPを作成しました（全体1・各課${res.depts.length}ファイル）。ZIPは「すべて展開」してから開いてください。`);
    };
    const fbtn = document.getElementById('btn-shokai-folder');
    if (fbtn) {
      fbtn.disabled = !res.rows.length;
      fbtn.onclick = () => saveShokaiToFolder(res);
    }
  };
  openModal('本人の希望が未回答の職員の照会一覧', `
    <p class="hint">「年目・任用意向」の対象（フルタイム・パート（月額））のうち、<strong>本人の希望（再度の任用）が未回答</strong>の職員について、所属の補佐あての照会に使う一覧を作ります。
      様式は総務課の「会計年度一覧」と同じ列です。<strong>「再任用の希望の有無」の欄は黄色の空欄</strong>（有・無から選べます）になっているので、所属で記入してもらってください。
      作るのは<strong>全体の一覧（所属別人数のシート付き）</strong>と、<strong>各課の一覧（「各課」フォルダ）</strong>で、すべてExcelです。<br>各課から回答が戻ってきたら、「年目・任用意向」タブの<strong>「照会の回答を取り込む」</strong>で、回答のExcelをまとめて（フォルダごと）取り込めます。</p>
    <div class="import-source-note"><strong>「フォルダに保存」がおすすめです。</strong>選んだフォルダの中に「${escapeHtml('再度の任用の希望_照会_…')}」フォルダを作って、Excelをそのまま保存します。
      ZIPでダウンロードした場合は、<strong>ZIPを右クリック →「すべて展開」してから</strong>開いてください（ZIPの中から直接開くと、Windowsのセキュリティで「このファイルへのアクセスがブロックされています」と止められることがあります）。</div>
    <form class="grid-form" onsubmit="return false">
      <label>基準日（ヘッダーの「○年○月○日現在」。この日に在職している人だけを照会します）<input type="date" id="shokai-asof" value="${today}"></label>
    </form>
    <div id="shokai-preview"></div>
    <div id="shokai-saved"></div>
    <div class="row-actions end modal-actions">
      <button type="button" class="${canUseBackupFolder() ? 'btn-secondary' : 'btn-primary'}" id="btn-shokai-zip">ZIPでダウンロード</button>
      ${canUseBackupFolder() ? '<button type="button" class="btn-primary" id="btn-shokai-folder">フォルダに保存（おすすめ）</button>' : ''}
    </div>`, { wide: true });
  document.getElementById('shokai-asof').onchange = render;
  render();
}
/* ---------- 照会の回答の取込（各課から戻ってきた照会一覧をまとめて） ---------- */
const REPLY_STATUS = {
  apply: ['取り込む', 'ok'],
  same: ['登録済みと同じ', ''],
  differs: ['登録済みと違う', 'warn'],
  noteDiffers: ['希望は同じ・備考が違う', 'warn'],
  conflict: ['ファイルどうしで食い違い', 'error'],
  blank: ['空欄（未記入）', 'warn'],
  unreadable: ['読めない', 'error'],
  notFound: ['台帳にいない', 'error'],
  noAppt: ['対象外', ''],
  mismatch: ['要確認（保留）', 'error'],
};
const wishBadge =(w, raw) => (w === 'yes' ? '<span class="badge ok">有（希望する）</span>' : w === 'no' ? '<span class="badge warn">無（希望しない）</span>' : `<span class="muted">${escapeHtml(raw || '空欄')}</span>`);
function openShokaiReplyImport(initialFiles) {
  const loaded = []; // { name, size, bytes, records, error }
  const pending = []; // 同じ名前で中身の違うファイル（差し替えるか確かめるまで使わない）：{ item }
  const notices = []; // 同じ内容のため読み込まなかったファイルのお知らせ
  const choices = {};
  let fy = currentFy();
  let plan = null;
  openModal('照会の回答を取り込む（再任用の希望の有無）', `
    <p class="hint">各課から戻ってきた照会一覧（Excel）の<strong>「再任用の希望の有無」</strong>（有・無）を、「年目・任用意向」の<strong>本人の希望</strong>に取り込みます。
      <strong>何ファイルでもまとめて取り込めます。</strong>回答のExcelを1つのフォルダに集めて「フォルダを選ぶ」か、ファイルをまとめて選ぶ（Ctrl＋A）か、ここにドラッグしてください。</p>
    <div class="reply-drop" id="reply-drop">
      <div><strong>回答のExcelをここにドラッグ</strong>（複数可）</div>
      <div class="row-actions center">
        <label class="btn-primary file-btn">フォルダを選ぶ<input type="file" id="reply-folder" webkitdirectory multiple hidden></label>
        <label class="btn-secondary file-btn">ファイルを選ぶ（複数可）<input type="file" id="reply-files" accept=".xlsx,.xlsm,.xls" multiple hidden></label>
        <button type="button" class="btn-small" id="reply-clear">選んだファイルを全部外す</button>
      </div>
      <div class="muted">ファイル名は変わっていても構いません（中の見出し「氏名」「再任用の希望の有無」で読みます）。全体の一覧と各課の一覧の両方を入れても、二重にはなりません。</div>
    </div>
    <form class="grid-form" onsubmit="return false"><label>取り込む年度（本人の希望を入れる年度）<select id="reply-fy">${[fy - 1, fy, fy + 1].map((y) => `<option value="${y}"${y === fy ? ' selected' : ''}>${C.fyLabel(y)}${y === fy ? '（画面上部で選んでいる年度）' : ''}</option>`).join('')}</select></label></form>
    <div id="reply-preview"></div>
    <div class="row-actions end modal-actions"><button type="button" class="btn-primary" id="reply-run" disabled>この内容で取り込む</button></div>`, { wide: true });
  const preview = document.getElementById('reply-preview');
  const runBtn = document.getElementById('reply-run');
  let reading = false;
  const controls = ['reply-fy', 'reply-clear', 'reply-files', 'reply-folder'].map(id => document.getElementById(id));
  const addFiles = async (list) => {
    if (reading) { showToast('読み込み中です。完了してからもう一度追加してください。'); return; }
    reading = true;
    controls.forEach(el => { el.disabled = true; });
    preview.inert = true;
    runBtn.disabled = true;
    runBtn.textContent = '回答を読み込み中…';
    try {
      await readFiles([...list]);
    } finally {
      reading = false;
      controls.forEach(el => { el.disabled = false; });
      preview.inert = false;
      if (preview.isConnected) render();
    }
  };
  const readFiles = async (list) => {
    const files = list.filter((f) => !/^~\$/.test(f.name));
    const skipped = [];
    notices.length = 0;
    for (const f of files) {
      const path = f.webkitRelativePath || f.name;
      if (!/\.(xlsx|xlsm|xls)$/i.test(f.name)) { if (/\.zip$/i.test(f.name)) skipped.push(`${f.name}（ZIPは「すべて展開」してから、展開したフォルダを選んでください）`); continue; }
      let item;
      try {
        // 大きさが同じでも中身が違えば別のファイル（直した原本など）。中身で見分ける
        const bytes = new Uint8Array(await f.arrayBuffer());
        const same = loaded.concat(pending.map(p => p.item)).find(x =>
          x.bytes && x.bytes.length === bytes.length && x.bytes.every((b, i) => b === bytes[i]));
        if (same) {
          notices.push(same.name === path ? `${path}：読み込み済みのファイルと中身が同じため、もう一度は読み込みませんでした。`
            : `${path}：「${same.name}」と中身が同じため、読み込みませんでした（同じファイルの写しのようです）。`);
          continue;
        }
        const wb = XLSX.read(bytes, { type: 'array', cellDates: true });
        const records = [];
        let sheets = 0;
        for (const n of wb.SheetNames) {
          const res = C.parseShokaiReply(sheetRows(wb.Sheets[n]));
          if (res) { sheets += 1; records.push(...res.records); }
        }
        item = { name: path, size: f.size, bytes, records, error: sheets ? '' : '見出し「氏名」「再任用の希望の有無」が見つかりません（照会の回答ではないようです）' };
      } catch (e) {
        item = { name: path, size: f.size, records: [], error: `読み込めません：${e.message}` };
      }
      // 同じ名前で中身が違う：黙って入れ替えず、差し替えるかを確かめる
      if (loaded.some((x) => x.name === path)) {
        const pi = pending.findIndex((p) => p.item.name === path);
        if (pi >= 0) pending.splice(pi, 1);
        pending.push({ item });
        continue;
      }
      loaded.push(item);
    }
    if (skipped.length) showToast(`取り込めないファイル：${skipped.join('、')}`);
    if (notices.length) showToast(notices.length === 1 ? notices[0] : `中身が同じファイル ${notices.length}件 は読み込みませんでした。`);
  };
  // そのファイルの回答があった職員について選んだ内容を消す（外す・差し替えたときに、古い選択を持ち越さない）
  const forgetChoices = (fileName) => {
    if (!plan) return;
    for (const e of plan.entries) if (e.staffId && e.answers.some((x) => x.file === fileName)) delete choices[e.staffId];
  };
  const replaceFile = (i, yes) => {
    const p = pending.splice(i, 1)[0];
    if (!p) return;
    if (yes) {
      const idx = loaded.findIndex((x) => x.name === p.item.name);
      if (idx >= 0) { forgetChoices(p.item.name); loaded.splice(idx, 1); }
      loaded.push(p.item);
    }
    render();
  };
  const syncRun = (n) => {
    runBtn.disabled = !n || pending.length > 0;
    runBtn.textContent = pending.length ? '先に、ファイルを差し替えるかを選んでください' : n ? `この内容で取り込む（${n}人）` : '取り込む回答がありません';
  };
  const render = () => {
    const noticeHtml = notices.length ? `<div class="reply-notices" id="reply-dup-note">${notices.map((n) => `<p class="hint">${escapeHtml(n)}</p>`).join('')}</div>` : '';
    if (!loaded.length) { plan = null; preview.innerHTML = noticeHtml; runBtn.disabled = true; return; }
    const asOf = C.defaultAsOf(fy, todayISO());
    plan = C.planShokaiReplies(DATA, fy, loaded.filter((x) => !x.error), DATA.settings, asOf);
    // 確認が必要な行を先に、あとは所属の順
    const rank = (e) => (['mismatch', 'conflict', 'unreadable', 'notFound', 'differs', 'noteDiffers'].includes(e.status) ? 0 : ['blank'].includes(e.status) ? 2 : ['same', 'noAppt'].includes(e.status) ? 3 : 1);
    const es = sortByDeptEntries(plan.entries).map((e, i) => [e, i]).sort((x, y) => rank(x[0]) - rank(y[0]) || x[1] - y[1]).map((x) => x[0]);
    const cnt = (s) => es.filter((e) => e.status === s).length;
    // 人数は実際の取込と同じ判定で数える（選び直したときも同じ）
    const counts = C.countShokaiChoices(plan.entries, choices);
    const byStaff = new Map(plan.entries.filter((e) => e.staffId).map((e) => [e.staffId, e]));
    const fileLabel = (x) => `${x.file.split('/').pop()}（${x.row}行目）`;
    const wishWord = (w) => (w === 'yes' ? '有' : w === 'no' ? '無' : '');
    // 食い違い：ファイルごとの回答と、どれを採るか（採らない回答は別の記録に残す）
    const answersHtml = (e) => {
      const d = C.shokaiReplyDecision(e, choices[e.staffId]);
      return e.answers.filter((x) => x.wish).map((x) => {
        const mark = !d ? `<span class="badge">${e.status === 'conflict' ? '未選択' : '今のまま（取り込まない）'}</span>`
            : d.answer === x ? '<span class="badge ok">採用</span>'
              : d.rejected.includes(x) ? '<span class="badge">不採用（別に記録）</span>' : '<span class="badge">採用と同じ備考</span>';
        return `<li data-reply-answer="${escapeHtml(x.id)}" class="${d && d.answer === x ? 'chosen-file' : ''}">${mark} ${escapeHtml(fileLabel(x))}：${wishWord(x.wish)}${x.note ? `／備考：${escapeHtml(x.note)}` : ''}</li>`;
      }).join('');
    };
    const missDepts = {};
    plan.missing.forEach((a) => { (missDepts[a.dept || '（所属なし）'] = missDepts[a.dept || '（所属なし）'] || []).push(a); });
    loaded.sort((x, y) => x.name.localeCompare(y.name, 'ja'));
    const fileRows = loaded.map((f, i) => {
      const filled = f.records.filter((r) => r.wish).length;
      return `<tr class="${f.error ? 'row-warning' : ''}"><td>${escapeHtml(f.name)}</td><td>${f.error ? `<span class="error-text">${escapeHtml(f.error)}</span>` : `${f.records.length}人（記入あり ${filled}人・空欄 ${f.records.length - filled}人）`}</td>
        <td><button type="button" class="btn-small" data-reply-remove="${i}">外す</button></td></tr>`;
    });
    const opt = (val, v, label) => `<option value="${val}"${v === val ? ' selected' : ''}>${label}</option>`;
    const choiceCell = (e) => {
      if (e.status === 'differs') {
        const v = choices[e.staffId] || 'reply';
        return `<select class="reply-choice${v !== 'keep' ? ' chosen-file' : ''}" data-reply-choice="${e.staffId}">${opt('reply', v, `回答に合わせる（${C.WISH_LABEL[e.wish]}）`)}${opt('keep', v, `今のまま（${C.WISH_LABEL[e.current]}）`)}</select>`;
      }
      if (e.status === 'noteDiffers') {
        const v = choices[e.staffId] || 'keep';
        return `<select class="reply-choice${v !== 'keep' ? ' chosen-file' : ''}" data-reply-choice="${e.staffId}">${opt('keep', v, `今のまま（備考：${escapeHtml(e.currentNote || 'なし')}）`)}${opt('reply', v, `備考を回答に更新：${escapeHtml(e.note || '（備考なし）')}`)}</select>`;
      }
      if (e.status === 'conflict') {
        const v = choices[e.staffId] || '';
        return `<select class="reply-choice${v ? ' chosen-file' : ''}" data-reply-choice="${e.staffId}"><option value=""${v ? '' : ' selected'}>取り込まない（どのファイルの回答を採るか選んでください）</option>
          ${e.answers.filter((x) => x.wish).map((x) => `<option value="${escapeHtml(x.id)}"${v === x.id ? ' selected' : ''}>${escapeHtml(fileLabel(x))}の回答：${wishWord(x.wish)}${e.noteConflict ? "／" + escapeHtml(x.note || "備考なし") : ""}</option>`).join('')}</select>`;
      }
      return `<span class="badge ${REPLY_STATUS[e.status][1]}">${REPLY_STATUS[e.status][0]}</span>`;
    };
    const reasonOf = (e) => (e.status === 'notFound' ? '職員番号・氏名で職員台帳に見つかりません'
      : e.status === 'noAppt' ? `${C.fyLabel(fy)}のフルタイム・パート（月額）の任用がありません`
        : e.status === 'unreadable' ? `「${escapeHtml(e.answers.map((x) => x.wishRaw).filter(Boolean).join('・'))}」を有・無として読めません`
          : ['differs', 'noteDiffers'].includes(e.status) ? `登録済み：${C.WISH_LABEL[e.current]}${(() => { const l = C.wishSourceLabel(C.evaluationFor(DATA, e.staffId, fy)); return l ? `（${escapeHtml(l)}）` : ''; })()}${e.currentNote ? `／備考：${escapeHtml(e.currentNote)}` : ''}` : '');
    const reasonHtml = (e) => {
      if (e.status === 'conflict') {
        return `<div class="reply-reason"><small>${e.noteConflict ? "希望は同じですが、備考が違います。" : ""}採用するファイルを選ぶまで、この職員は取り込みません。</small><ul class="reply-answers" data-reply-answers="${e.staffId}">${answersHtml(e)}</ul></div>`;
      }
      if (e.status === 'mismatch') {
        const src = e.source;
        return `<div class="reply-reason reply-mismatch" data-reply-mismatch="${escapeHtml(e.key)}"><small>${escapeHtml(e.mismatch)}<br>
          原本：${escapeHtml(fileLabel({ file: src.file, row: src.row }))}　職員番号「${escapeHtml(src.number || '（空欄）')}」・氏名「${escapeHtml(src.name || '（空欄）')}」<br>
          台帳：${e.candidates.length ? e.candidates.map((c) => `職員番号「${escapeHtml(c.number || '（なし）')}」・氏名「${escapeHtml(c.name)}」`).join('<br>') : '該当する職員がいません'}<br>
          <strong>自動では取り込みません。</strong>原本（回答のExcel）の職員番号・氏名を直して保存し、もう一度選んでください（同じ名前のファイルは差し替えるかを確かめます）。</small></div>`;
      }
      const r = reasonOf(e);
      return r ? `<div class="reply-reason"><small>${r}</small></div>` : '';
    };
    const nCheck = cnt('differs') + cnt('noteDiffers') + cnt('conflict') + cnt('unreadable') + cnt('notFound') + cnt('mismatch');
    const nErr = cnt('conflict') + cnt('unreadable') + cnt('notFound') + cnt('mismatch');
    // 同じ名前で中身の違うファイル：差し替えるかを選ぶまで取り込めない
    const replaceHtml = pending.length ? `<div class="reply-replace" id="reply-replace"><p class="warn-text"><strong>同じ名前で中身の違うファイルがあります。</strong>差し替えると、前のファイルの読み取り結果と、そのファイルに回答があった職員について選んだ内容は使いません。</p>
      <ul>${pending.map((p, i) => {
        const old = loaded.find((x) => x.name === p.item.name);
        const desc = (f) => (!f ? '—' : f.error ? escapeHtml(f.error) : `${f.records.length}人（記入あり ${f.records.filter((r) => r.wish).length}人）`);
        return `<li>${escapeHtml(p.item.name)}　前：${desc(old)}／新：${desc(p.item)}
          <button type="button" class="btn-small btn-primary" data-reply-replace="${i}">新しいファイルに差し替える</button>
          <button type="button" class="btn-small" data-reply-keep="${i}">前のファイルのまま</button></li>`;
      }).join('')}</ul></div>` : '';
    preview.innerHTML = `${noticeHtml}${replaceHtml}
      <details class="reply-files"${loaded.some((f) => f.error) ? ' open' : ''}><summary>読み込んだファイル：${loaded.length}ファイル${loaded.some((f) => f.error) ? `（<span class="error-text">読めないファイル ${loaded.filter((f) => f.error).length}件</span>）` : ''}　（ファイルごとの人数・外す）</summary>
      ${tableHtml(['ファイル', '読み取った行', ''], fileRows)}</details>
      <div class="mini-stats" id="reply-stats">${miniStats([
        ['取り込む', `<span data-reply-count="applied">${counts.applied}</span>人`, 'ok'],
        ['うち希望する（有）', `<span data-reply-count="yes">${counts.yes}</span>人`],
        ['うち希望しない（無）', `<span data-reply-count="no">${counts.no}</span>人`, 'warn'],
        ['確認が必要', `${nCheck}人`, nErr ? 'err' : ''],
        ['空欄（未記入）', `${cnt('blank')}人`, cnt('blank') ? 'warn' : ''],
        ['まだ回答がない', `${plan.missing.length}人`, plan.missing.length ? 'err' : ''],
      ])}</div>
      ${cnt('mismatch') ? `<p class="warn-text" id="reply-mismatch-note">職員番号と氏名が職員台帳と食い違う、またはどの職員か決まらない回答が ${cnt('mismatch')}件 あります。この回答は取り込みません。原本の記入と台帳の両方を下の表で確かめ、原本を直してから取り込み直してください。</p>` : ''}
      ${tableHtml(['所属名', '氏名', '回答', '備考（所属の記入）', '取込・確認すること'], es.map((e) => `<tr class="${['mismatch', 'conflict', 'unreadable', 'notFound'].includes(e.status) ? 'row-warning' : ['differs', 'noteDiffers'].includes(e.status) ? 'row-years-diff' : ['same', 'noAppt'].includes(e.status) ? 'row-muted' : ''}">
        <td>${escapeHtml(e.dept || '')}</td><td>${e.staffId ? nameLink(e.staffId) : escapeHtml(e.name)}<br><small class="muted">${escapeHtml(e.number || staffById(e.staffId)?.number || '')}</small></td>
        <td>${e.status === 'conflict' ? '<span class="badge error">食い違い</span>' : wishBadge(e.status === 'mismatch' ? e.answers[0].wish : e.wish, e.answers.map((x) => x.wishRaw).filter(Boolean)[0])}</td>
        <td>${e.status === 'conflict' ? (e.note ? `${e.retireWord ? '<span class="badge warn">退職の記入</span> ' : ''}<small class="muted">ファイルごとの備考は右の欄</small>` : '')
          : e.note ? `${e.retireWord ? '<span class="badge warn">退職の記入</span> ' : ''}${escapeHtml(e.note)}` : ''}</td>
        <td>${choiceCell(e)}${reasonHtml(e)}</td></tr>`), '回答の行がありません。')}
      ${es.some((e) => e.retireWord) ? '<p class="warn-text">備考に退職について書かれている職員がいます。退職が決まっていれば、右上の「退職を登録」から登録してください（ここでは本人の希望だけを取り込みます）。</p>' : ''}
      ${plan.missing.length ? `<details class="gone-details" open><summary>まだ回答がない職員：${plan.missing.length}人（${Object.keys(missDepts).length}所属）　照会の対象で、どのファイルにも「有・無」の記入がありません</summary>
        ${tableHtml(['所属名', '人数', '職員'], Object.entries(missDepts).map(([d, as]) => `<tr><td>${escapeHtml(d)}</td><td>${as.length}人</td><td>${as.map((a) => escapeHtml(staffLabel(a.staffId))).join('、')}</td></tr>`))}</details>` : '<p class="success-text">照会の対象の職員は、全員分の回答がそろっています。</p>'}`;
    syncRun(counts.applied);
    preview.querySelectorAll('[data-reply-remove]').forEach((b) => (b.onclick = () => {
      const f = loaded.splice(Number(b.dataset.replyRemove), 1)[0];
      if (f) {
        forgetChoices(f.name);
        const pi = pending.findIndex(p => p.item.name === f.name);
        if (pi >= 0) pending.splice(pi, 1);
      }
      render();
    }));
    preview.querySelectorAll('[data-reply-replace]').forEach((b) => (b.onclick = () => replaceFile(Number(b.dataset.replyReplace), true)));
    preview.querySelectorAll('[data-reply-keep]').forEach((b) => (b.onclick = () => replaceFile(Number(b.dataset.replyKeep), false)));
    // 選んでも画面を描き直さない（スクロール位置がそのまま）。人数（総数と有無）と、採るファイルの表示だけ直す
    preview.querySelectorAll('[data-reply-choice]').forEach((s) => (s.onchange = () => {
      const id = s.dataset.replyChoice;
      if (s.value) choices[id] = s.value; else delete choices[id];
      const e = byStaff.get(id);
      s.classList.toggle('chosen-file', !!s.value && s.value !== 'keep');
      const ul = e && preview.querySelector(`[data-reply-answers="${id}"]`);
      if (ul) ul.innerHTML = answersHtml(e);
      const c = C.countShokaiChoices(plan.entries, choices);
      preview.querySelectorAll('[data-reply-count]').forEach((el) => { el.textContent = String(c[el.dataset.replyCount]); });
      syncRun(c.applied);
    }));
  };
  document.getElementById('reply-fy').onchange = (e) => {
    fy = Number(e.target.value);
    Object.keys(choices).forEach(k => delete choices[k]);
    render();
  };
  document.getElementById('reply-folder').onchange = (e) => { addFiles(e.target.files); e.target.value = ''; };
  document.getElementById('reply-files').onchange = (e) => { addFiles(e.target.files); e.target.value = ''; };
  document.getElementById('reply-clear').onclick = () => { loaded.length = 0; pending.length = 0; notices.length = 0; Object.keys(choices).forEach((k) => delete choices[k]); render(); };
  const drop = document.getElementById('reply-drop');
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); addFiles(e.dataTransfer.files); };
  runBtn.onclick = () => {
    if (reading || !plan || pending.length) return;
    const oldErr = document.getElementById('reply-save-error');
    if (oldErr) oldErr.remove();
    // 保存できなかったら全部取り消すため、変える前の本人の回答の記録を控える（新しく作った記録は末尾に足される）
    const evCount = DATA.evaluations.length;
    const affected = new Set(plan.entries.filter(e => C.shokaiReplyDecision(e, choices[e.staffId])).map(e => e.staffId));
    const before = DATA.evaluations.filter(ev => Number(ev.fiscalYear) === fy && affected.has(ev.staffId)).map(ev => [ev, { ...ev }]);
    const res = C.applyShokaiReplies(DATA, fy, plan.entries, choices, new Date().toISOString());
    if (!saveDataQuick(undefined, { quiet: true })) {
      DATA.evaluations.splice(evCount);
      for (const [ev, old] of before) {
        Object.keys(ev).forEach((k) => { if (!(k in old)) delete ev[k]; });
        Object.assign(ev, old);
      }
      // ファイル・選んだ内容・表示はそのまま。失敗だけを知らせ、もう一度押せるようにする
      preview.insertAdjacentHTML('afterbegin', `<div class="import-summary" id="reply-save-error" role="alert"><p class="error-text">${escapeHtml(saveFailText())}本人の希望は取り込んでいません（登録は元のままです）。</p>
        <p>読み込んだファイルと選んだ内容はそのままです。保存できる状態にしてから、もう一度「この内容で取り込む」を押してください。</p></div>`);
      document.getElementById('reply-save-error').scrollIntoView({ block: 'nearest' });
      return;
    }
    const left = C.shokaiTargets(DATA, fy, DATA.settings, C.defaultAsOf(fy, todayISO())).targets.length;
    preview.innerHTML = `<div class="import-summary"><p class="success-text">本人の希望を ${res.applied}人 取り込みました（希望する ${res.yes}人・希望しない ${res.no}人）${res.skipped ? `。選ばなかった ${res.skipped}人 は取り込んでいません` : ''}。</p>
      <p>${left ? `本人の希望がまだ未回答の職員は <strong>${left}人</strong> です。` : '本人の希望が未回答の職員はいなくなりました。'}「年目・任用意向」タブで確認できます（希望しない職員は、翌年度の見込みが「残らない見込み」になります）。</p>
      ${left ? '<div class="row-actions"><button type="button" class="btn-secondary" id="reply-reshokai">未回答の職員の照会一覧をもう一度作る</button></div>' : ''}</div>`;
    runBtn.disabled = true;
    runBtn.textContent = '取り込みました';
    loaded.length = 0;
    plan = null;
    Object.keys(choices).forEach((k) => delete choices[k]);
    const re = document.getElementById('reply-reshokai');
    if (re) re.onclick = () => { closeModal(); setTimeout(openShokaiZip); };
    showToast(`照会の回答を取り込みました（${res.applied}人）`);
  };
  if (initialFiles && initialFiles.length) addFiles(initialFiles);
}
/** 回答の一覧を所属の順（任用一覧と同じ並び）に並べる */
function sortByDeptEntries(entries) {
  const order = new Map();
  sortByDept(entries.filter((e) => e.appt).map((e) => e.appt)).forEach((a, i) => order.set(a.id, i));
  const big = 1e9;
  return entries.slice().sort((x, y) => (x.appt ? order.get(x.appt.id) : big) - (y.appt ? order.get(y.appt.id) : big) || String(x.dept || '').localeCompare(String(y.dept || ''), 'ja'));
}
function exportIntent() {
  const fy = currentFy();
  const asOf = C.defaultAsOf(fy, todayISO());
  const rows = [[`${C.formatDateJa(asOf)}時点（退職済み・採用前の職員は含めない）`], ['職員番号', '氏名', '所属', '業務内容', '区分', '3年周期', '公募年度', '勤続', '総合評価', '再度の任用の可否', '本人の希望', '希望の入力元', '希望の備考', '退職の意向', '翌年度の見込み']];
  for (const a of sortByDept(C.latestAppointmentsOfFy(DATA, fy).filter((x) => C.isIntentTarget(x) && C.inServiceAt(DATA, x, asOf).ok))) {
    const s = staffById(a.staffId) || {};
    const ev = C.evaluationFor(DATA, a.staffId, fy);
    const pfy = C.publicRecruitFy(DATA, a, DATA.settings);
    const sy = C.continuousServiceYears(DATA, a);
    rows.push([s.number || '', s.name || '', a.dept, a.title, C.KUBUN_LABEL[C.kubunOf(a)], `${C.yearInServiceOf(DATA, a)}年目`, pfy ? `${fyShort(pfy)}.4` : '',
      sy === 0 ? '初年' : `${sy}年`, ev ? ev.overall || '' : '', C.reappointEligibility(DATA, a, DATA.settings).label, ev && ev.wish ? C.WISH_LABEL[ev.wish] : '未回答', C.wishSourceLabel(ev), ev && ev.wish && ev.wishNote ? ev.wishNote : '',
      ev && ev.retireIntent ? `あり${ev.retireText && !/^(有|あり|有り)$/.test(ev.retireText) ? `（${ev.retireText}）` : ''}` : '',
      C.continuationStatus(DATA, a, DATA.settings).label]);
  }
  writeWorkbook(`年目・任用意向_${C.fyLabel(fy)}_${C.toWarekiShort(asOf)}時点_${stamp()}.xlsx`, [{ name: '年目・任用意向', rows }]);
}

/* ---------- 公募職種 ---------- */
const DECISION_LABEL = { public: '公募する', none: '公募しない（職の廃止・統合など）', '': '未定' };
function recruitItems(fy) {
  const nextFy = fy + 1;
  const auto = C.recruitNeeds(DATA, fy, DATA.settings).map(({ appt, status }) => {
    const key = `${nextFy}:${appt.id}`;
    const dec = DATA.recruitDecisions[key] || {};
    return {
      kind: 'auto', key, appt, status, dept: appt.dept, deptCode: appt.deptCode, title: appt.title, kubun: C.kubunOf(appt),
      hours: C.hoursOf(appt) != null ? C.hoursOf(appt) : appt.hoursText || '', baseAmount: appt.baseAmount, count: 1,
      decision: dec.decision != null ? dec.decision : 'public', note: dec.note || '',
    };
  });
  const manual = DATA.recruitPositions.filter((r) => Number(r.fy) === nextFy).map((r) => ({
    kind: 'manual', key: r.id, pos: r, dept: r.dept, deptCode: r.deptCode, title: r.title, kubun: r.kubun, hours: r.weeklyHours, baseAmount: r.baseAmount,
    count: Number(r.count) || 1, decision: r.decision != null ? r.decision : 'public', note: r.note || '',
  }));
  return { nextFy, auto, manual };
}
function recruitGroups(items) {
  const map = new Map();
  for (const it of items.filter((x) => x.decision === 'public')) {
    const k = `${it.dept}|${it.title}|${it.kubun}`;
    const g = map.get(k) || { dept: it.dept, deptCode: it.deptCode, title: it.title, kubun: it.kubun, count: 0, hours: new Set(), sources: [] };
    g.count += it.count;
    if (it.hours !== '' && it.hours != null) g.hours.add(it.hours);
    g.sources.push(it);
    map.set(k, g);
  }
  return [...map.values()].sort((a, b) => String(a.deptCode || '').localeCompare(String(b.deptCode || '')) || String(a.dept).localeCompare(String(b.dept), 'ja'));
}
/** 公募職種のまとめ（職種・人数・採用試験）。判断を変えたときはここだけ描き直す */
function renderRecruitSummary(nextFy, auto, manual) {
  const groups = recruitGroups(auto.concat(manual));
  const undecided = auto.concat(manual).filter((x) => x.decision === '').length;
  document.getElementById('recruit-summary').innerHTML = (undecided ? `<p class="warn-text">判断が「未定」の職が${undecided}件あります。</p>` : '') + tableHtml(
    ['所属', '業務内容', '区分', '時間/週', '募集人数', '内訳', ...(examTabShown() ? ['採用試験'] : [])],
    groups.map((g, i) => {
      const examName = `${C.fyLabel(nextFy)} ${g.dept} ${g.title} 採用選考`;
      const exists = DATA.exams.find((e) => e.name === examName);
      return `<tr><td>${escapeHtml(g.dept)}</td><td>${escapeHtml(g.title)}</td><td>${C.KUBUN_LABEL[g.kubun] || ''}</td><td>${[...g.hours].map(escapeHtml).join('・')}</td>
        <td><strong>${g.count}人</strong></td>
        <td><small>${g.sources.map((s) => (s.kind === 'auto' ? `${escapeHtml(staffLabel(s.appt.staffId))}の後任` : `新規・増員${s.count}人`)).join('、')}</small></td>
        ${!examTabShown() ? '' : `<td>${exists ? `<button class="btn-small" data-goto-exam="${exists.id}">作成済み（開く）</button>` : `<button class="btn-small" data-make-exam="${i}">採用試験を作成</button>`}</td>`}</tr>`;
    }),
    '公募する職はありません。',
  );
  const panel = document.getElementById('recruit-summary');
  panel.querySelectorAll('[data-make-exam]').forEach((b) => (b.onclick = () => {
    const g = groups[Number(b.dataset.makeExam)];
    const exam = {
      id: C.uid('ex'), name: `${C.fyLabel(nextFy)} ${g.dept} ${g.title} 採用選考`, method: 'selection', dept: g.dept, title: g.title,
      type: g.kubun === 'full' ? 'full' : 'part', positions: g.count, stages: ['書類', '面接'], status: 'open', note: '公募職種の整理から作成',
    };
    DATA.exams.push(exam);
    selectedExamId = exam.id;
    saveData();
    window.activateTab('exam');
    showToast('採用試験を作成しました。募集期間・試験日を入力してください。');
  }));
  panel.querySelectorAll('[data-goto-exam]').forEach((b) => (b.onclick = () => { selectedExamId = b.dataset.gotoExam; renderExams(); window.activateTab('exam'); }));
}
function renderRecruit() { C.withStaffIndex(DATA, renderRecruitBody); filterStaffRows('recruit'); }
function renderRecruitBody() {
  const fy = currentFy();
  const { nextFy, auto, manual } = recruitItems(fy);
  document.getElementById('recruit-title').textContent = `${fyShort(nextFy)}年度に公募する職種の整理（${fyShort(fy)}年度の職員から）`;
  const decSel = (key, cur, kind) => `<select class="result-select" data-dec="${key}" data-kind="${kind}">${Object.entries(DECISION_LABEL).map(([v, l]) => `<option value="${v}"${cur === v ? ' selected' : ''}>${l}</option>`).join('')}</select>`;
  document.getElementById('recruit-needs').innerHTML = tableHtml(
    ['所属', '業務内容', '区分', '時間/週', '基礎額', '職員番号', '現職者', '理由', '判断'],
    sortByDept(auto.map((x) => ({ ...x, staffId: x.appt.staffId }))).map((x) => `<tr class="${x.decision === '' ? 'row-warning' : x.decision === 'none' ? 'row-muted' : ''}">
      <td>${escapeHtml(x.dept)}</td><td>${escapeHtml(x.title)}</td><td>${C.KUBUN_LABEL[x.kubun]}</td><td>${escapeHtml(x.hours)}</td>
      <td class="num">${x.baseAmount ? Number(x.baseAmount).toLocaleString('ja-JP') : ''}</td>
      ${staffNumberCell(x.appt.staffId)}<td>${nameLink(x.appt.staffId)}</td><td>${statusBadge(x.status)}</td><td>${decSel(x.key, x.decision, 'auto')}</td></tr>`),
    '現職者が残らない・公募となる職はありません（「年目・任用意向」「退職・残留」の入力に応じて挙がります）。',
  );
  document.getElementById('recruit-manual').innerHTML = tableHtml(
    ['所属', '業務内容', '区分', '時間/週', '人数', '基礎額', '備考', '判断', ''],
    manual.map((x) => `<tr class="${x.decision === '' ? 'row-warning' : x.decision === 'none' ? 'row-muted' : ''}">
      <td>${escapeHtml(x.dept)}</td><td>${escapeHtml(x.title)}</td><td>${C.KUBUN_LABEL[x.kubun] || ''}</td><td>${escapeHtml(x.hours)}</td><td>${x.count}人</td>
      <td class="num">${x.baseAmount ? Number(x.baseAmount).toLocaleString('ja-JP') : ''}</td><td>${escapeHtml(x.note)}</td><td>${decSel(x.key, x.decision, 'manual')}</td>
      <td class="actions"><button class="btn-small" data-rp-edit="${x.key}">編集</button><button class="btn-danger" data-rp-del="${x.key}">削除</button></td></tr>`),
    '新規・増員の職はありません。「新規・増員の職を追加」から登録します。',
  );
  renderRecruitSummary(nextFy, auto, manual);
  const panel = document.getElementById('panel-recruit');
  panel.querySelectorAll('[data-dec]').forEach((s) => (s.onchange = () => {
    if (s.dataset.kind === 'auto') DATA.recruitDecisions[s.dataset.dec] = { ...(DATA.recruitDecisions[s.dataset.dec] || {}), decision: s.value };
    else DATA.recruitPositions.find((r) => r.id === s.dataset.dec).decision = s.value;
    // その行の色と、下のまとめ（職種・人数）だけ直す（表全体は描き直さない）
    saveDataQuick(() => {
      const tr = s.closest('tr');
      if (tr) { tr.classList.toggle('row-warning', s.value === ''); tr.classList.toggle('row-muted', s.value === 'none'); }
      const it = recruitItems(fy);
      renderRecruitSummary(it.nextFy, it.auto, it.manual);
      staleTabs.delete('recruit');
    });
  }));
  panel.querySelectorAll('[data-rp-edit]').forEach((b) => (b.onclick = () => openRecruitForm(DATA.recruitPositions.find((r) => r.id === b.dataset.rpEdit))));
  panel.querySelectorAll('[data-rp-del]').forEach((b) => (b.onclick = () => {
    if (!confirm('この職を削除しますか？')) return;
    DATA.recruitPositions = DATA.recruitPositions.filter((r) => r.id !== b.dataset.rpDel);
    saveData();
  }));
}
function openRecruitForm(pos) {
  const nextFy = currentFy() + 1;
  openForm(pos ? '新規・増員の職を編集' : `${fyShort(nextFy)}年度の新規・増員の職を追加`, [
    { key: 'deptCode', label: '所属CD' },
    { key: 'dept', label: '所属名', required: true },
    { key: 'title', label: '業務内容', required: true },
    { key: 'kubun', label: '区分', type: 'select', options: Object.entries(C.KUBUN_LABEL) },
    { key: 'weeklyHours', label: '勤務時間/週', placeholder: '例：30、随時' },
    { key: 'count', label: '募集人数', type: 'number', required: true },
    { key: 'baseAmount', label: '基礎額（円）', type: 'number' },
    { key: 'decision', label: '判断', type: 'select', options: Object.entries(DECISION_LABEL) },
    { key: 'note', label: '備考（任用希望調査の回答など）', type: 'textarea', full: true },
  ], pos || { kubun: 'part_monthly', count: 1, decision: 'public' }, (v) => {
    if (pos) Object.assign(pos, v);
    else DATA.recruitPositions.push({ id: C.uid('rp'), fy: nextFy, ...v });
    saveData();
    return undefined;
  }, { wide: true });
}
/* ---------- 募集職種一覧（総務課の様式「01_募集職種一覧」） ---------- */
/**
 * 公募職種で「公募する」にした職から、申込区分・担当課・職種・職務内容・募集人数・任用区分・応募要件・備考の一覧を作る。
 * 職務内容・応募要件は職種ごとに覚えて翌年度も使い、並び順・載せる行・書き直した内容は年度ごとに保存する。
 */
const BOSHU_FIELDS = [
  ['deptLabel', '担当課', 3], ['title', '職種', 2], ['duty', '職務内容', 3], ['count', '募集人数', 0],
  ['kubunLabel', '任用区分', 2], ['requirement', '応募要件（資格の有無等）', 3], ['remark', '備考（R資料のみ・HPには出さない）', 3],
];
function boshuItems(fy) {
  const { nextFy, auto, manual } = recruitItems(fy);
  return { nextFy, items: auto.concat(manual).map((x) => ({ ...x, workplace: x.appt ? x.appt.workplace : '' })) };
}
function openBoshuList() {
  const fy = currentFy();
  const { nextFy, items } = boshuItems(fy);
  if (!DATA.boshu || typeof DATA.boshu !== 'object') DATA.boshu = { profiles: {}, years: {} };
  const store = DATA.boshu;
  let rows = C.withStaffIndex(DATA, () => C.boshuRows(DATA, items, DATA.settings, store.years[nextFy], store.profiles));
  const fileName = `01_募集職種一覧_${fyShort(nextFy)}.xlsx`;
  const title = `募集職種一覧（${fyShort(nextFy)}年度）`;
  if (!rows.length) {
    openModal(title, `<p class="hint">「公募する」にした職がありません。公募職種の表で、判断を「公募する」にしてから作成してください（新規・増員の職は「新規・増員の職を追加」から）。</p>`);
    return;
  }
  openModal(title, `
    <p class="hint">公募職種で<strong>「公募する」にした職</strong>を、担当課・職種・任用区分・週の時間ごとにまとめた一覧です。総務課の様式「01_募集職種一覧」と同じ列で、Excelは<strong>「${escapeHtml(fyShort(nextFy))}資料」</strong>（備考あり）と<strong>「HP」</strong>（HPに載せる行だけ・備考の列なし）の2枚にします。
      <strong>職務内容・応募要件</strong>は職種ごとに覚えて翌年度も入ります。申込区分（Ａ－１など）は一覧に入れる行の並びから自動で付けます。</p>
    <div class="import-source-note">備考には現職者の氏名が入ります（内部資料用）。<strong>HP用のシートには備考の列を出しません。</strong></div>
    <div id="boshu-summary" class="muted"></div>
    <div class="table-wrap boshu-wrap"><table class="boshu-table"><thead><tr><th>申込区分</th><th>一覧</th><th>HP</th>${BOSHU_FIELDS.map(([, l]) => `<th>${escapeHtml(l)}</th>`).join('')}<th>並び</th></tr></thead><tbody id="boshu-body"></tbody></table></div>
    <div class="row-actions end modal-actions">
      <button type="button" class="btn-secondary" id="boshu-reset">並び順・書き直しを自動の内容に戻す</button>
      <button type="button" class="btn-secondary" id="boshu-save">保存</button>
      <button type="button" class="btn-primary" id="boshu-excel">保存してExcelを作成</button>
    </div>`, { wide: true });
  const body = document.getElementById('boshu-body');
  const cell = (r, i, [f, , lines]) => (f === 'count'
    ? `<td><input type="text" class="boshu-in boshu-count" data-i="${i}" data-f="count" value="${escapeHtml(r.count)}" inputmode="numeric"></td>`
    : `<td><textarea class="boshu-in" data-i="${i}" data-f="${f}" rows="${lines}">${escapeHtml(r[f])}</textarea></td>`);
  const render = () => {
    C.boshuAssignCodes(rows);
    body.innerHTML = rows.map((r, i) => `<tr class="${r.include ? '' : 'row-muted'}">
      <td class="center"><strong class="boshu-code">${escapeHtml(r.code || '—')}</strong></td>
      <td class="center"><input type="checkbox" data-i="${i}" data-f="include"${r.include ? ' checked' : ''} title="一覧に入れる"></td>
      <td class="center"><input type="checkbox" data-i="${i}" data-f="hp"${r.hp ? ' checked' : ''}${r.include ? '' : ' disabled'} title="HP用のシートにも載せる"></td>
      ${BOSHU_FIELDS.map((fd) => cell(r, i, fd)).join('')}
      <td class="center"><button type="button" class="btn-small" data-up="${i}"${i ? '' : ' disabled'} title="上へ">↑</button><button type="button" class="btn-small" data-down="${i}"${i < rows.length - 1 ? '' : ' disabled'} title="下へ">↓</button></td></tr>`).join('');
    const inc = rows.filter((r) => r.include);
    const total = inc.reduce((n, r) => n + (Number(r.count) || 0), 0);
    document.getElementById('boshu-summary').textContent = `一覧に入れる ${inc.length}職種・${total}人（HPに載せる ${inc.filter((r) => r.hp).length}職種）／全${rows.length}職種`;
  };
  render();
  body.addEventListener('input', (e) => {
    const t = e.target;
    if (!t.classList.contains('boshu-in')) return;
    rows[Number(t.dataset.i)][t.dataset.f] = t.value;
  });
  body.addEventListener('change', (e) => {
    const t = e.target;
    if (t.type !== 'checkbox') return;
    rows[Number(t.dataset.i)][t.dataset.f] = t.checked;
    render();
  });
  body.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-up], button[data-down]');
    if (!b) return;
    const i = Number(b.dataset.up != null ? b.dataset.up : b.dataset.down);
    const j = b.dataset.up != null ? i - 1 : i + 1;
    if (j < 0 || j >= rows.length) return;
    [rows[i], rows[j]] = [rows[j], rows[i]];
    render();
  });
  // 保存：職務内容・応募要件は職種ごと、ほかの書き直し・並び順・載せる行は年度ごと（自動の内容と同じものは保存しない）
  const save = () => {
    // 保存に失敗したら、メモリ上の書き換えも元に戻す（画面の入力はそのまま残るので再試行できる）
    const before = JSON.stringify({ y: store.years[nextFy], p: store.profiles });
    const y = { order: rows.map((r) => r.key), rows: {} };
    for (const r of rows) {
      const o = {};
      if (!r.include) o.include = false;
      if (!r.hp) o.hp = false;
      for (const f of ['deptLabel', 'title', 'count', 'kubunLabel', 'remark']) if (String(r[f]) !== String(r.auto[f])) o[f] = r[f];
      if (Object.keys(o).length) y.rows[r.key] = o;
      store.profiles[r.profileKey] = { duty: r.duty, requirement: r.requirement };
    }
    store.years[nextFy] = y;
    if (saveData()) return true;
    const b = JSON.parse(before);
    if (b.y === undefined) delete store.years[nextFy]; else store.years[nextFy] = b.y;
    store.profiles = b.p;
    return false;
  };
  document.getElementById('boshu-save').onclick = () => { if (save()) showToast('募集職種一覧の内容を保存しました。'); };
  document.getElementById('boshu-excel').onclick = () => {
    const ok = save();
    downloadBlob(fileName, new Blob([C.buildBoshuXlsx(rows, nextFy)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    showToast(ok ? `${fileName} を作成しました（${fyShort(nextFy)}資料・HP）。` : `${fileName} は作成しましたが、画面の内容は保存されていません。原因を解消してから「保存」を押してください。`);
  };
  document.getElementById('boshu-reset').onclick = () => {
    if (!confirm('並び順・載せる行・書き直した担当課・職種・人数・任用区分・備考を、自動の内容に戻しますか？（職務内容・応募要件はそのままです）')) return;
    delete store.years[nextFy];
    const keep = rows.map((r) => [r.profileKey, { duty: r.duty, requirement: r.requirement }]);
    keep.forEach(([k, v]) => { store.profiles[k] = v; });
    rows = C.withStaffIndex(DATA, () => C.boshuRows(DATA, items, DATA.settings, undefined, store.profiles));
    render();
  };
}
function exportRecruit() {
  const fy = currentFy();
  const { nextFy, auto, manual } = recruitItems(fy);
  const rows = [['所属CD', '所属', '業務内容', '区分', '勤務時間/週', '募集人数', '内訳']];
  for (const g of recruitGroups(auto.concat(manual))) {
    rows.push([g.deptCode || '', g.dept, g.title, C.KUBUN_LABEL[g.kubun] || '', [...g.hours].join('・'), g.count,
      g.sources.map((s) => (s.kind === 'auto' ? `${staffName(s.appt.staffId)}の後任（${s.status.label}）` : `新規・増員${s.count}人${s.note ? `：${s.note}` : ''}`)).join('／')]);
  }
  const detail = [['区分', '所属', '業務内容', '現職者', '理由', '判断', '備考']];
  for (const x of auto) detail.push(['自動', x.dept, x.title, staffName(x.appt.staffId), `${x.status.label}${x.status.detail ? `（${x.status.detail}）` : ''}`, DECISION_LABEL[x.decision], x.note]);
  for (const x of manual) detail.push(['新規・増員', x.dept, x.title, '', `${x.count}人`, DECISION_LABEL[x.decision], x.note]);
  writeWorkbook(`${fyShort(nextFy)}年度_公募職種一覧_${stamp()}.xlsx`, [{ name: '公募職種一覧', rows }, { name: '内訳', rows: detail }]);
}

/* ---------- 再度の任用 ---------- */
let reappointPlans = [];
// 選択を外した人（翌年度:職員ID）。描き直し・バックアップの後も外したまま。別のデータを復元・消去したら空にする
const reappointUnchecked = new Set();
let reappointBusy = false;
function renderReappoint() { C.withStaffIndex(DATA, renderReappointBody); filterStaffRows('reappoint'); }
function renderReappointBody() {
  const fy = currentFy();
  const nextFy = fy + 1;
  document.getElementById('reappoint-title').textContent = `${fyShort(nextFy)}年度の再度の任用の一覧（${fyShort(fy)}年度の職員から）`;
  reappointPlans = C.buildNextYearPlan(DATA, fy, DATA.settings);
  const registered = sortByDept(DATA.appointments.filter((a) => a.status !== 'canceled' && a.start && C.fiscalYearOf(a.start) === nextFy && a.recruitMethod === 'reappoint'));
  const todo = reappointPlans.filter((p) => p.recommend && !p.already);
  const excluded = reappointPlans.filter((p) => !p.recommend && !p.already && !p.reviewReason);
  const review = reappointPlans.filter(p => p.reviewReason && !p.already);
  const conflicts = new Map(reappointPlans.filter(p => p.reviewReason).map(p => [p.staffId, p.reviewReason]));
  const reviewCount = review.length + registered.filter(a => conflicts.has(a.staffId)).length;
  const reviewBox = document.getElementById('reappoint-review');
  reviewBox.hidden = !review.length;
  reviewBox.innerHTML = review.length ? `<h3><span class="badge warn">要確認 ${review.length}人</span>　退職情報と本人の希望が一致しません</h3>
    <p class="hint">この職員は一括登録に含まれません。「人事評価を確認」から原本と本人の希望を確認し、誤りがある場合は修正してください。</p>` +
    tableHtml(['職員番号', '氏名', '所属', '要確認の理由', '確認先'], review.map(p => `<tr class="row-warning">${staffNumberCell(p.staffId)}
      <td>${nameLink(p.staffId)}</td><td>${escapeHtml(p.base.dept)}</td><td>${escapeHtml(p.reviewReason)}</td>
      <td><button type="button" class="btn-small" data-review-eval="${escapeHtml(p.staffId)}">人事評価を確認</button></td></tr>`)) : '';
  document.getElementById('reappoint-summary').innerHTML = miniStats([
    [`${fyShort(fy)}年度の職員`, `${reappointPlans.length}人`],
    ['再度の任用の対象（未登録）', `${todo.length}人`, todo.length ? 'ok' : ''],
    [`${fyShort(nextFy)}年度に登録済み`, `${registered.length}人`, 'ok'],
    ['対象外', `${excluded.length}人`],
    ...(reviewCount ? [['要確認（退職情報と希望）', `${reviewCount}人`, 'warn']] : []),
  ]);
  const ev = (p) => p.evaluation;
  document.getElementById('reappoint-list').innerHTML = tableHtml(
    ['登録', '職員番号', '氏名', '所属', '業務内容', '区分', `${fyShort(nextFy)}年度`, '人事評価', '可否', '本人の希望', '状態', '注意'],
    todo.map((p) => `<tr>
      <td><input type="checkbox" data-plan-id="${p.draft.id}" data-plan-staff="${escapeHtml(p.staffId)}"${reappointUnchecked.has(C.reappointCheckKey(nextFy, p.staffId)) ? '' : ' checked'}></td>
      ${staffNumberCell(p.staffId)}<td>${nameLink(p.staffId)}</td><td>${escapeHtml(p.base.dept)}</td><td>${escapeHtml(p.base.title)}</td><td>${C.KUBUN_LABEL[C.kubunOf(p.base)]}</td>
      <td>${p.draft.yearInService}年目</td><td>${escapeHtml((ev(p) && ev(p).overall) || '—')}</td><td>可</td><td>希望する</td>
      <td><span class="badge warn">未登録</span></td><td><small class="muted">${p.reasons.map(escapeHtml).join('<br>')}</small>
        <button class="btn-small" data-plan-open="${p.draft.id}" title="引き継いだ内容をフォームで確認・修正してから登録します">内容を見て登録</button></td></tr>`)
      .concat(registered.map((a) => {
        const e = C.evaluationFor(DATA, a.staffId, fy);
        return `<tr><td></td>${staffNumberCell(a.staffId)}<td>${nameLink(a.staffId)}</td><td>${escapeHtml(a.dept)}</td><td>${escapeHtml(a.title)}</td><td>${C.KUBUN_LABEL[C.kubunOf(a)]}</td>
          <td>${C.yearInServiceOf(DATA, a)}年目</td><td>${escapeHtml((e && e.overall) || '—')}</td><td>${eligLabelFor(a.staffId, fy) || '—'}</td>
          <td>${C.WISH_LABEL[(e && e.wish) || '']}</td><td><span class="badge ok">登録済み</span></td><td>${conflicts.has(a.staffId) ?
            `<span class="badge warn">要確認</span> ${escapeHtml(conflicts.get(a.staffId))} <button class="btn-small" data-review-eval="${escapeHtml(a.staffId)}">人事評価を確認</button><br>` : ''}${reappointCheckHtml(a)}</td></tr>`;
      })),
    '再度の任用の対象はいません。「年目・任用意向」で本人の希望を入力してください（3年目でなければ再度の任用は可）。',
  );
  document.getElementById('reappoint-excluded').innerHTML = tableHtml(
    ['職員番号', '氏名', '所属', '業務内容', `${fyShort(nextFy)}年度`, '理由'],
    excluded.map((p) => `<tr class="row-warning">${staffNumberCell(p.staffId)}<td>${nameLink(p.staffId)}</td><td>${escapeHtml(p.base.dept)}</td><td>${escapeHtml(p.base.title)}</td>
      <td>${p.draft.yearInService}年目${p.overLimit ? ' <span class="badge warn">公募</span>' : ''}</td><td><small>${p.reasons.map(escapeHtml).join('<br>')}</small></td></tr>`),
    '対象外・確認が必要な職員はいません。',
  );
  document.querySelectorAll('#panel-reappoint [data-review-eval]').forEach(b => {
    b.onclick = () => openEvalForm(b.dataset.reviewEval, fy);
  });
  bindReappointButtons();
}
/** 登録済みの再度の任用：要確認の件数と編集ボタン */
function reappointCheckHtml(a) {
  const issues = C.validateAppointment(a, DATA, DATA.settings).filter((i) => i.level === 'error' || i.level === 'warn');
  return `${issues.length ? `<span class="badge warn" title="${escapeHtml(issues.map((i) => i.msg).join('\n'))}">要確認 ${issues.length}</span> ` : ''}<button class="btn-small" data-reappoint-edit="${a.id}">編集</button>`;
}
function bindReappointButtons() {
  const list = document.getElementById('reappoint-list');
  list.onchange = (e) => {
    const c = e.target.closest('[data-plan-staff]');
    if (!c) return;
    const key = C.reappointCheckKey(currentFy() + 1, c.dataset.planStaff);
    if (c.checked) reappointUnchecked.delete(key); else reappointUnchecked.add(key);
  };
  document.querySelectorAll('#reappoint-list [data-plan-open]').forEach((b) => (b.onclick = () => {
    const p = reappointPlans.find((x) => x.draft.id === b.dataset.planOpen);
    if (!p) return;
    const { id, renewals, status, ...draft } = p.draft;
    openAppointForm(null, draft);
  }));
  document.querySelectorAll('#reappoint-list [data-reappoint-edit]').forEach((b) => (b.onclick = () => openAppointForm(DATA.appointments.find((a) => a.id === b.dataset.reappointEdit))));
}
const REAPPOINT_CONFIRM_MAX = 10; // これ以下の人数は確認のダイアログ（confirm）に全員の番号・氏名を出す。超えたら一覧の画面で確認
function registerReappoint() {
  if (reappointBusy) return;
  const nextFy = currentFy() + 1;
  // 表示中（絞り込みで隠れていない）の行の職員だけを登録する。選択は外した記録（reappointUnchecked）で決める
  const shown = new Set([...document.querySelectorAll('#reappoint-list tr:not([hidden]) [data-plan-staff]')].map((c) => c.dataset.planStaff));
  const { picked, hidden } = C.reappointSelection(reappointPlans, nextFy, reappointUnchecked, shown);
  const hiddenText = hidden.length ? `絞り込みで隠れている選択中の${hidden.length}人は登録しません。` : '';
  if (!picked.length) { alert(`登録する職員にチェックを入れてください。${hiddenText}`); return; }
  const who = (p) => { const s = staffById(p.staffId) || {}; return `${s.number || '（番号なし）'} ${s.name || ''}`; };
  const missing = picked.filter(p => !String(p.evaluation?.overall || '').trim());
  const warning = missing.length ? `登録予定${picked.length}人のうち、評語未入力が${missing.length}人います。\n${missing.slice(0,8).map(p => staffLabel(p.staffId) + '（' + p.base.dept + '）').join('、')}${missing.length > 8 ? ' ほか' + (missing.length - 8) + '人' : ''}\n見直すときはキャンセルし、対象者のチェックを外すか、人事評価を入力してください。` : '';
  const head = `${picked.length}人を${C.fyLabel(nextFy)}の任用（再度の任用）として登録します。`;
  if (picked.length <= REAPPOINT_CONFIRM_MAX) {
    const msg = [head, `登録する職員（${picked.length}人）：\n${picked.map(who).join('\n')}`, hiddenText, warning, 'このまま登録しますか？'].filter(Boolean).join('\n\n');
    if (confirm(msg)) commitReappoint(picked, nextFy);
    return;
  }
  openModal(`再度の任用の登録の確認（${picked.length}人）`, `<p><strong>${escapeHtml(head)}</strong>${hiddenText ? `<br>${escapeHtml(hiddenText)}` : ''}</p>
    ${warning ? `<p class="error-text">${escapeHtml(warning).replace(/\n/g, '<br>')}</p>` : ''}
    <div class="reappoint-confirm-list">${tableHtml(['', '職員番号', '氏名', '所属', '業務内容'], picked.map((p, i) => {
      const s = staffById(p.staffId) || {};
      return `<tr><td>${i + 1}</td><td>${escapeHtml(s.number || '—')}</td><td>${escapeHtml(s.name || '')}</td><td>${escapeHtml(p.base.dept)}</td><td>${escapeHtml(p.base.title)}</td></tr>`;
    }))}</div>
    <div class="row-actions end modal-actions"><button type="button" class="btn-secondary" id="reappoint-confirm-cancel">キャンセル（選び直す）</button>
      <button type="button" class="btn-primary" id="reappoint-confirm-ok">${picked.length}人を登録する</button></div>`, { wide: true });
  document.getElementById('reappoint-confirm-cancel').onclick = closeModal;
  document.getElementById('reappoint-confirm-ok').onclick = () => { closeModal(); commitReappoint(picked, nextFy); };
}
/** 再度の任用をまとめて登録する。保存できなければ追加を取り消し、選択はそのまま（もう一度押せば再試行。登録は1回分だけ） */
function commitReappoint(picked, nextFy) {
  if (reappointBusy) return;
  reappointBusy = true;
  try {
    // 確認中に条件が変わった場合も、対象外の人を登録しない。
    const eligible = new Set(C.buildNextYearPlan(DATA, nextFy - 1, DATA.settings).filter(p => p.recommend).map(p => p.staffId));
    if (picked.some(p => !eligible.has(p.staffId))) {
      renderReappoint();
      alert('登録対象が変わったため、登録していません。要確認の理由と選択内容を確認してください。');
      return;
    }
    // 同じ任用を重ねて追加しない
    const has = new Set(DATA.appointments.map((a) => a.id));
    const add = picked.filter((p) => !has.has(p.draft.id));
    if (!add.length) { alert('選んだ職員は、すでに翌年度の任用が登録されています。'); return; }
    const added = new Set(add.map((p) => p.draft));
    for (const p of add) DATA.appointments.push(p.draft);
    if (!saveDataQuick('reappoint', { quiet: true })) {
      for (let i = DATA.appointments.length - 1; i >= 0; i--) if (added.has(DATA.appointments[i])) DATA.appointments.splice(i, 1);
      alert(`登録できませんでした：${saveFailText()}\n\n${add.length}人の任用は登録していません（取り消してあります）。選択はそのままです。原因を解消してから、もう一度「表示中の選択者を翌年度に登録」を押してください（登録されるのは1回分だけです）。`);
      return;
    }
    initFiscalYearPicker();
    const needCheck = add.filter((p) => C.validateAppointment(p.draft, DATA, DATA.settings).some((i) => i.level === 'error' || i.level === 'warn')).length;
    const skipped = picked.length - add.length;
    showToast(`${add.length}人を${C.fyLabel(nextFy)}に登録しました。${skipped ? `${skipped}人は登録済みのため加えていません。` : ''}${needCheck ? `要確認が${needCheck}人あります（一覧の「編集」で確認）。` : ''}`);
  } finally {
    reappointBusy = false;
  }
}
function exportReappoint() {
  const fy = currentFy();
  const nextFy = fy + 1;
  const rows = [['職員番号', '氏名', '所属', '業務内容', '区分', `${C.fyLabel(nextFy)}の年目`, '総合評価', '可否', '本人の希望', '状態']];
  const plans = C.buildNextYearPlan(DATA, fy, DATA.settings);
  for (const p of plans.filter((x) => x.recommend && !x.already)) {
    const s = staffById(p.staffId) || {};
    rows.push([s.number || '', s.name || '', p.base.dept, p.base.title, C.KUBUN_LABEL[C.kubunOf(p.base)], `${p.draft.yearInService}年目`, (p.evaluation && p.evaluation.overall) || '', '可', '希望する', '未登録']);
  }
  for (const a of DATA.appointments.filter((x) => x.status !== 'canceled' && x.start && C.fiscalYearOf(x.start) === nextFy && x.recruitMethod === 'reappoint')) {
    const s = staffById(a.staffId) || {};
    const e = C.evaluationFor(DATA, a.staffId, fy);
    rows.push([s.number || '', s.name || '', a.dept, a.title, C.KUBUN_LABEL[C.kubunOf(a)], `${C.yearInServiceOf(DATA, a)}年目`, (e && e.overall) || '',
      eligLabelFor(a.staffId, fy), C.WISH_LABEL[(e && e.wish) || ''], '登録済み']);
  }
  const sheets = [{ name: '再度の任用', rows }];
  const checks = plans.filter(p => p.reviewReason);
  if (checks.length) sheets.push({ name: '要確認', rows: [['職員番号', '氏名', '所属', '理由', '翌年度の任用'], ...checks.map(p => {
    const s = staffById(p.staffId) || {};
    return [s.number || '', s.name || '', p.base.dept, p.reviewReason, p.already ? '登録済み・要確認' : '一括登録対象外'];
  })] });
  writeWorkbook(`${fyShort(nextFy)}年度_再度の任用の一覧_${stamp()}.xlsx`, sheets);
}

/* ---------- 退職・残留 ---------- */
function renderRetire() { C.withStaffIndex(DATA, renderRetireBody); filterStaffRows('retire'); }
function renderRetireBody() {
  const fy = currentFy();
  const nextFy = fy + 1;
  document.getElementById('retire-title').textContent = `${fyShort(fy)}年度の職員の退職・残留（${fyShort(nextFy)}年度に残るか）`;
  const filter = document.getElementById('retire-filter').value;
  const across = filter === 'home-procs';
  const todoRows = across ? C.retireTodoList(DATA, todayISO()) : [];
  document.getElementById('retire-summary').hidden = across;
  document.getElementById('retire-scope').textContent = across
    ? '上部のお知らせと同じ未処理分です。Excelには検索前の未処理分を出力します。'
    : '絞り込んでも集計・Excel出力の範囲は変わりません。';
  if (across) document.getElementById('retire-title').textContent = `退職手続きの残り（年度横断・${todoRows.length}件）`;
  const { latest, past } = across ? { latest: [], past: [] } : C.retireAppointmentsOfFy(DATA, fy);
  const all = sortByDept(latest).map((a) => ({ a, st: C.continuationStatus(DATA, a, DATA.settings) }));
  // 見込みの人数は職員ごとの最後の任用だけで数える（過去の任用は重ねて数えない）
  const cnt = (code) => all.filter((x) => x.st.code === code).length;
  document.getElementById('retire-summary').innerHTML = miniStats([
    ['残る（登録済み）', `${cnt('stay')}人`, 'ok'],
    ['残る見込み', `${cnt('stay_expected')}人`, 'ok'],
    ['公募の対象', `${cnt('public')}人`, 'info'],
    ['残らない見込み', `${cnt('leave_expected')}人`, cnt('leave_expected') ? 'warn' : ''],
    ['残らない（退職登録済み）', `${cnt('leave')}人`, cnt('leave') ? 'err' : ''],
    ['未定', `${cnt('undecided')}人`, cnt('undecided') ? 'warn' : ''],
  ]);
  // 同じ年度の退職登録済みの過去の任用は、その職員の最後の任用の行のすぐ下に任用ごとに出す
  const pastBy = new Map();
  for (const a of past) { if (!pastBy.has(a.staffId)) pastBy.set(a.staffId, []); pastBy.get(a.staffId).push(a); }
  const byRishoku = (a) => {
    if (filter === 'procs') return !!C.retirementTodo(a);
    if (filter === 'send') return a.rishokuWish === 'yes' && !a.retireProcs?.rishoku;
    return C.retirementProgress(a).pending;
  };
  const rows = [];
  for (const x of all) {
    const { a, st } = x;
    const byProc = filter === 'send' || filter === 'pending' || filter === 'procs';
    if (byProc ? a.retireType && byRishoku(a) : filter !== 'past' && (!filter || st.code === filter)) rows.push(x);
    for (const p of pastBy.get(a.staffId) || []) {
      if (!filter || filter === 'past' || (byProc && byRishoku(p))) rows.push({ a: p, past: true });
    }
  }
  for (const { appt } of todoRows) rows.push({ a: appt, st: C.continuationStatus(DATA, appt, DATA.settings) });
  document.getElementById('retire-table').innerHTML = tableHtml(
    ['職員番号', '氏名', '所属', '退職', '次の操作', '退職手続き', '離職票', across ? '対象年度の一覧' : `${fyShort(nextFy)}年度の見込み`, '任期', '業務内容', '区分', '3年周期'],
    rows.map(({ a, st, past: isPast }) => {
      const progress = C.retirementProgress(a);
      const todo = C.retirementTodo(a);
      // 退職登録済みなら（翌年度の任用がある人・過去の任用も）この任用の退職の編集へ。翌年度の任用は変えない
      const remaining = todo ? C.RETIRE_PROCS.filter((p) => p.key !== 'rishoku' && !a.retireProcs?.[p.key]).map((p) => p.label) : [];
      const targetLabel = todo && C.RETIRE_PROCS.find((p) => p.key === todo.focus)?.label;
      const linkText = !todo ? '退職の編集' : todo.focus === 'rishokuWish' ? '希望を確認' :
        todo.focus === 'rishoku' ? '送付を記録' : `${targetLabel}を確認`;
      const action = a.retireType
        ? `<button class="btn-small${todo ? ' retire-link' : ''}" data-retire="${escapeHtml(a.id)}"${todo ? ` data-focus="${todo.focus}"` : ''} title="${escapeHtml(staffLabel(a.staffId))}（${C.toWarekiShort(a.start)}～${C.toWarekiShort(a.end)}）の退職の編集を開きます${todo ? `（${escapeHtml(todo.text)}）` : ''}">${linkText}${todo ? ' →' : ''}</button>`
        : st.code === 'stay' ? '' : `<button class="btn-small" data-retire="${escapeHtml(a.id)}">退職を登録</button>`;
      const rowClass = isPast ? 'row-past' : st.code === 'leave' ? 'row-error' : st.code === 'leave_expected' || st.code === 'undecided' ? 'row-warning' : '';
      return `<tr class="${rowClass}">
        ${staffNumberCell(a.staffId)}<td>${nameLink(a.staffId)}${isPast ? '<br><span class="badge">過去の任用</span>' : ''}</td>
        <td class="retire-dept">${escapeHtml(a.dept)}</td>
        <td>${a.retireType ? `${C.RETIRE_LABEL[a.retireType]}<br><small>${C.toWarekiShort(a.retireDate)}</small>` : '—'}</td>
        <td>${action}</td>
        <td>${a.retireType ? `<span class="badge ${progress.complete ? 'ok' : 'warn'}">${C.retirementProgressText(a)}</span>` : '—'}
          ${remaining.length ? `<div class="retire-todo">未済　${escapeHtml(remaining.join('・'))}</div>` : ''}</td>
        <td>${a.retireType ? progress.status : '—'}</td>
        <td>${across ? `<button type="button" class="btn-small" data-retire-fy="${C.fiscalYearOf(a.start)}">${C.fyLabel(C.fiscalYearOf(a.start))}の未処理を見る</button>` : isPast ? '<small class="muted">最新の任用で集計</small>' : statusBadge(st)}</td>
        <td>${C.toWarekiShort(a.start)}～${C.toWarekiShort(a.end)}${a.originalEnd ? `<br><small class="muted">当初 ～${C.toWarekiShort(a.originalEnd)}</small>` : ''}</td>
        <td>${escapeHtml(a.title)}</td><td>${C.KUBUN_LABEL[C.kubunOf(a)]}</td><td>${C.yearInServiceOf(DATA, a)}年目</td></tr>`;
    }),
    across ? '未処理の退職手続きはありません。' : all.length ? '該当する職員はいません。' : `${C.fyLabel(fy)}の任用がありません。`,
  );
  document.getElementById('retire-table').onclick = (e) => {
    const year = e.target.closest('[data-retire-fy]');
    if (year) {
      const selector = document.getElementById('global-fy');
      selector.value = year.dataset.retireFy;
      document.getElementById('retire-filter').value = 'procs';
      selector.dispatchEvent(new Event('change'));
      return;
    }
    const b = e.target.closest('[data-retire]');
    if (!b) return;
    const a = DATA.appointments.find((x) => x.id === b.dataset.retire);
    if (a) openRetireForm(a, { focus: b.dataset.focus });
  };
}
function openRetireForm(appt, opts = {}) {
  const fullEnd = appt.originalEnd || appt.end;
  const wasRegistered = !!appt.retireType;
  const pre = appt.retireType ? {} : (opts.preset || {});
  const values = {
    retireType: appt.retireType || pre.retireType || 'expiry',
    retireDate: appt.retireDate || pre.retireDate || fullEnd,
    rishokuWish: appt.rishokuWish || '',
    retireNote: appt.retireNote || pre.retireNote || '',
  };
  const saved = appt.retireProcs || {};
  const procHtml = C.RETIRE_PROCS.map(({ key, label }) =>
    `<label class="checkbox-label"><input type="checkbox" data-proc="${key}"${saved[key] ? ' checked' : ''}> ${label}</label>`).join('');
  openForm(`${wasRegistered ? '退職の編集' : '退職の登録'}：${staffLabel(appt.staffId)}　${appt.dept}・${appt.title}（${C.toWarekiShort(appt.start)}～${C.toWarekiShort(fullEnd)}）`, [
    { key: 'retireType', label: '退職事由', type: 'select', options: Object.entries(C.RETIRE_LABEL) },
    { key: 'retireDate', label: '退職日（任期の最終日）', type: 'date', required: true, hint: '任期満了は任期の終了日。年度途中の退職は、任期の終了日をこの日に変更します' },
    { key: 'rishokuWish', label: '離職票の送付希望', type: 'select', options: [['', '未確認'], ['yes', '希望する'], ['no', '希望しない']], hint: '希望者のみ送付します。未確認の間は送付対象に含めません。' },
    { key: 'retireNote', label: '備考', type: 'textarea', full: true },
  ], values, (v) => {
    if (v.retireDate < appt.start || v.retireDate > fullEnd) return `<p class="error-text">退職日は任期（${appt.start}～${fullEnd}）の範囲で入力してください。</p>`;
    // 旧版のチェック履歴も保持する。隠れた欄でも、この画面で明示的に変えたもの（送付済みを外したなど）はその値にする
    const shown = {};
    document.querySelectorAll('#proc-area [data-proc]:enabled').forEach((c) => { shown[c.dataset.proc] = c.checked; });
    const procs = C.mergeRetireProcs(saved, shown, touched);
    // 任期の終わりが変わるときは、同じ職員の別の任用と重ならないか先に確かめる（重なれば何も変えない）
    if (v.retireDate !== appt.end) {
      const overlaps = retireOverlapList(appt, v.retireDate);
      if (overlaps.length) return retireOverlapHtml(overlaps, `退職日を${C.toWarekiShort(v.retireDate)}にする`);
    }
    const undo = snapshotRetire(appt);
    if (v.retireDate < fullEnd) { appt.originalEnd = fullEnd; appt.end = v.retireDate; } else { appt.end = fullEnd; delete appt.originalEnd; }
    Object.assign(appt, { retireType: v.retireType, retireDate: v.retireDate, retireNote: v.retireNote, rishokuWish: v.rishokuWish, retireProcs: procs });
    const rst = staffById(appt.staffId);
    if (rst && rst.rosterMissing) delete rst.rosterMissing;
    if (!saveDataQuick(undefined, { quiet: true })) { undo(); return retireSaveFailHtml('保存する'); }
    showToast(`${wasRegistered ? '退職の登録を更新しました' : '退職を登録しました'}（${staffName(appt.staffId)}・${C.toWarekiShort(v.retireDate)}）。`);
    if (opts.onSaved) setTimeout(() => opts.onSaved(appt));
    return undefined;
  }, { wide: true, after:`<div id="proc-area" class="proc-list"><h4>退職手続き</h4>${procHtml}
    ${saved.rishoku && values.rishokuWish !== 'yes' ? '<small class="muted">保存済みの記録に離職票の送付チェックがあります。本人の希望は別に確認してください。</small>' : ''}</div>
    ${appt.retireType ? '<button type="button" class="btn-danger" id="retire-clear">退職の登録を取り消す</button>' : ''}` });
  const wish = document.getElementById('f-rishokuWish');
  const send = document.querySelector('#proc-area [data-proc="rishoku"]');
  const syncSend = () => {
    send.disabled = wish.value !== 'yes';
    send.closest('label').classList.toggle('hidden', send.disabled);
  };
  wish.onchange = syncSend;
  syncSend();
  // この画面で手で変えたチェック（希望を変えて欄が隠れても、その値で保存する）
  const touched = {};
  document.getElementById('proc-area').addEventListener('change', (e) => {
    const c = e.target.closest('[data-proc]');
    if (c) touched[c.dataset.proc] = c.checked;
  });
  document.getElementById('f-retireType').addEventListener('change', (e) => {
    if (e.target.value === 'expiry') document.getElementById('f-retireDate').value = fullEnd;
  });
  const clear = document.getElementById('retire-clear');
  if (clear) clear.onclick = () => {
    // 任期を元に戻すと別の任用と重なるときは取り消さない
    const overlaps = fullEnd !== appt.end ? retireOverlapList(appt, fullEnd) : [];
    if (overlaps.length) {
      const box = document.getElementById('modal-errors');
      box.innerHTML = retireOverlapHtml(overlaps, '退職の登録を取り消す');
      box.querySelector('[role="alert"]')?.scrollIntoView({ block: 'center' });
      return;
    }
    if (!confirm('退職の登録を取り消し、任期を元に戻しますか？')) return;
    const undo = snapshotRetire(appt);
    appt.end = fullEnd;
    for (const k of ['originalEnd', 'retireType', 'retireDate', 'retireNote', 'rishokuWish', 'retireProcs']) delete appt[k];
    if (!saveDataQuick(undefined, { quiet: true })) {
      undo();
      const box = document.getElementById('modal-errors');
      box.innerHTML = retireSaveFailHtml('退職の登録を取り消す');
      box.querySelector('[role="alert"]')?.scrollIntoView({ block: 'center' });
      return;
    }
    closeModal();
    showToast(`退職の登録を取り消しました（${staffName(appt.staffId)}）。`);
  };
  // 重なっている任用の編集画面へ直接移る
  document.getElementById('modal-errors').addEventListener('click', (e) => {
    const b = e.target.closest('[data-retire-overlap]');
    if (!b) return;
    const other = DATA.appointments.find((x) => x.id === b.dataset.retireOverlap);
    if (!other) return;
    closeModal();
    setTimeout(() => openAppointForm(other));
  });
  // 一覧から開いたときは該当欄に移る
  const target = opts.focus === 'rishokuWish' ? wish : opts.focus ? document.querySelector(`#proc-area [data-proc="${opts.focus}"]:enabled`) : null;
  if (target) {
    const wrap = target.closest('label');
    if (wrap) {
      wrap.classList.add('focus-target');
      target.addEventListener('blur', () => wrap.classList.remove('focus-target'), { once: true });
    }
    target.focus();
    target.scrollIntoView({ block: 'center' });
  }
}
/** 任期を appt.start～end にしたとき重なる、同じ職員の別の任用（取消済は除く） */
function retireOverlapList(appt, end) {
  return DATA.appointments.filter((o) => o.id !== appt.id && o.staffId === appt.staffId && o.status !== 'canceled'
    && o.start && o.end && !(o.end < appt.start || o.start > end));
}
/** 別の任用と重なるため止めたときの知らせ（重なる所属・期間と、その任用の編集へ移るボタン） */
function retireOverlapHtml(list, actionLabel) {
  const rows = list.map((o) => `<li>${escapeHtml(o.dept || '（所属なし）')}${o.title ? `・${escapeHtml(o.title)}` : ''}　${C.toWarekiShort(o.start)}～${C.toWarekiShort(o.end)}
    <button type="button" class="btn-small" data-retire-overlap="${escapeHtml(o.id)}">この任用を編集</button></li>`).join('');
  return `<div class="error-text" role="alert"><strong>${escapeHtml(actionLabel)}と、下記の任用と期間が重なります。変更は保存していません。</strong>
    <ul>${rows}</ul>重なる任用の任期を先に直すか、退職日を見直してください。</div>`;
}
/** 退職の登録・編集・取消の前の状態を控え、保存に失敗したら完全に戻す関数を返す（任用の退職の項目と、名簿にいない印） */
function snapshotRetire(appt) {
  const keys = ['end', 'originalEnd', 'retireType', 'retireDate', 'retireNote', 'rishokuWish', 'retireProcs'];
  const before = keys.map((k) => [k, Object.prototype.hasOwnProperty.call(appt, k), appt[k]]);
  const st = staffById(appt.staffId);
  const roster = st && Object.prototype.hasOwnProperty.call(st, 'rosterMissing') ? st.rosterMissing : undefined;
  return () => {
    for (const [k, had, v] of before) { if (had) appt[k] = v; else delete appt[k]; }
    if (st && roster !== undefined) st.rosterMissing = roster;
  };
}
/** 退職の保存に失敗したときの知らせ（画面は閉じず、入力はそのまま。もう一度押せば再試行） */
function retireSaveFailHtml(retryLabel) {
  return `<div class="error-text" role="alert"><strong>保存できませんでした：${escapeHtml(saveFailText())}</strong><br>
    この変更は<strong>反映していません</strong>（元に戻してあります）。入力はこの画面に残っています。原因を解消してから、もう一度「${escapeHtml(retryLabel)}」を押してください（同じ内容が2重に登録されることはありません）。</div>`;
}
function closeModalIfOpen() { if (!document.getElementById('modal').classList.contains('hidden')) closeModal(); }
/** 退職日の既定値：今日（任期の範囲に収める） */
function retireDefaultDate(appt) {
  const t = todayISO();
  const end = appt.originalEnd || appt.end;
  return t < appt.start ? appt.start : t > end ? end : t;
}
/** 名簿にいない在職中の職員の確認：退職を登録するか、在職中（名簿漏れ）にする */
function openRosterMissing() {
  const render = () => {
    const list = C.rosterMissingList(DATA, todayISO());
    document.getElementById('modal-body').innerHTML = `
      <p class="hint">最新の職員名簿（人事システム）を全員分取り込んだとき、名簿に載っていなかった在職中の職員です。<strong>退職者は名簿から消える</strong>ため、退職していれば「退職を登録」してください。在職中なのに名簿に載っていなかった人は「在職中（名簿漏れ）」にすると、この一覧から外れます（次に全員分の名簿を取り込んだときに、もう一度確かめます）。</p>
      ${tableHtml(['氏名', '所属・業務内容', '任期', '名簿にいないと分かった日', ''], list.map(({ staff, appt }) => `<tr>
        <td>${nameLink(staff.id)}${staff.number ? `<br><small class="muted">${escapeHtml(staff.number)}</small>` : ''}</td>
        <td>${escapeHtml(appt.dept || '')}<br><small class="muted">${escapeHtml(appt.title || '')}・${C.KUBUN_LABEL[C.kubunOf(appt)]}</small></td>
        <td>${C.toWarekiShort(appt.start)}〜${C.toWarekiShort(appt.end)}</td>
        <td>${C.formatDateJa(staff.rosterMissing.at)}${staff.rosterSeenAt ? `<br><small class="muted">前に名簿で確認：${C.toWarekiShort(staff.rosterSeenAt)}</small>` : ''}</td>
        <td class="actions"><button class="btn-primary btn-small" data-rm-retire="${appt.id}">退職を登録</button> <button class="btn-small" data-rm-ok="${staff.id}">在職中（名簿漏れ）</button></td></tr>`),
      '名簿にいない在職中の職員はいません。')}
      <div class="row-actions end modal-actions"><button type="button" class="btn-primary" id="btn-rm-close">閉じる</button></div>`;
    const body = document.getElementById('modal-body');
    body.querySelectorAll('[data-rm-retire]').forEach((b) => (b.onclick = () => {
      const a = DATA.appointments.find((x) => x.id === b.dataset.rmRetire);
      closeModal();
      setTimeout(() => openRetireForm(a, { preset: { retireType: 'resign', retireDate: retireDefaultDate(a), retireNote: '職員名簿に載っていなかったため確認' }, onSaved: () => openRosterMissing() }));
    }));
    body.querySelectorAll('[data-rm-ok]').forEach((b) => (b.onclick = () => {
      const st = staffById(b.dataset.rmOk);
      if (st && st.rosterMissing) st.rosterMissing.confirmed = todayISO();
      saveData();
      render();
    }));
    document.getElementById('btn-rm-close').onclick = closeModal;
  };
  openModal('名簿にいない職員の確認（退職の確認）', '', { wide: true });
  render();
}
/** 随時の退職の登録：在職中の職員を探して選ぶ */
function openRetirePicker() {
  const t = todayISO();
  const list = sortByDept(DATA.appointments.filter((a) => a.status !== 'canceled' && a.start && !a.retireType && (C.inServiceAt(DATA, a, t).ok || a.start > t)));
  openModal('退職を登録', `
    <p class="hint">退職する職員を選んでください（在職中・採用予定の職員が出ます）。退職日・退職事由を入れると、任期の終了日が退職日になり、一覧・照会・書き出しから外れます。任期満了の退職は「退職・残留」タブでも登録できます。</p>
    <input type="search" id="retire-pick-q" placeholder="氏名・職員番号・所属で検索" class="retire-pick-q">
    <div id="retire-pick-list"></div>`, { wide: true });
  const draw = () => {
    const q = searchKey(document.getElementById('retire-pick-q').value);
    const rows = list.filter((a) => { const st = staffById(a.staffId) || {}; return !q || [st.name, st.kana, st.number, a.dept, a.title].some((x) => searchKey(x).includes(q)); });
    const box = document.getElementById('retire-pick-list');
    box.innerHTML = tableHtml(['氏名', '所属・業務内容', '任期', ''], rows.slice(0, 200).map((a) => {
      const st = staffById(a.staffId) || {};
      return `<tr><td>${escapeHtml(st.name || '')}${st.number ? `<br><small class="muted">${escapeHtml(st.number)}</small>` : ''}${st.rosterMissing && !st.rosterMissing.confirmed ? '<br><span class="badge warn">名簿にいない</span>' : ''}</td>
        <td>${escapeHtml(a.dept || '')}<br><small class="muted">${escapeHtml(a.title || '')}・${C.KUBUN_LABEL[C.kubunOf(a)]}</small></td>
        <td>${C.toWarekiShort(a.start)}〜${C.toWarekiShort(a.end)}${a.start > t ? '<br><small class="muted">採用予定</small>' : ''}</td>
        <td><button class="btn-primary btn-small" data-pick-retire="${a.id}">退職を登録</button></td></tr>`;
    }), '該当する職員がいません。');
    box.querySelectorAll('[data-pick-retire]').forEach((b) => (b.onclick = () => {
      const a = DATA.appointments.find((x) => x.id === b.dataset.pickRetire);
      closeModal();
      setTimeout(() => openRetireForm(a, { preset: { retireType: 'resign', retireDate: retireDefaultDate(a) } }));
    }));
  };
  document.getElementById('retire-pick-q').oninput = draw;
  draw();
  document.getElementById('retire-pick-q').focus();
}
function exportRetire() {
  const fy = currentFy();
  const rows = [['職員番号', '氏名', '所属', '業務内容', '区分', '任期（自）', '任期（至）', '3年周期', '翌年度の見込み', '詳細', '退職事由', '退職日', '手続き完了', '離職票']];
  const { latest, past } = C.retireAppointmentsOfFy(DATA, fy);
  const pastBy = new Map();
  for (const a of past) { if (!pastBy.has(a.staffId)) pastBy.set(a.staffId, []); pastBy.get(a.staffId).push(a); }
  // 列の順は変えない。過去の任用（同じ年度に退職・再採用）は最新の任用の次の行に出し、見込みの列に「過去の任用」と添える
  const row = (a, isPast) => {
    const s = staffById(a.staffId) || {};
    const st = isPast ? { label: '過去の任用', detail: '同じ年度に再採用（見込みは最新の任用の行）' } : C.continuationStatus(DATA, a, DATA.settings);
    const progress = C.retirementProgress(a);
    rows.push([s.number || '', s.name || '', a.dept, a.title, C.KUBUN_LABEL[C.kubunOf(a)], a.start, a.end, `${C.yearInServiceOf(DATA, a)}年目`, st.label, st.detail,
      a.retireType ? C.RETIRE_LABEL[a.retireType] : '', a.retireDate || '', a.retireType ? C.retirementProgressText(a) : '', a.retireType ? progress.status : '']);
  };
  if (document.getElementById('retire-filter').value === 'home-procs') {
    rows[0].push('対象年度');
    for (const { appt } of C.retireTodoList(DATA, todayISO())) {
      row(appt, false);
      rows[rows.length - 1].push(C.fyLabel(C.fiscalYearOf(appt.start)));
    }
    writeWorkbook(`未処理の退職手続き_年度横断_${stamp()}.xlsx`, [{name: '未処理の退職手続き', rows}]);
    return;
  }
  for (const a of sortByDept(latest)) {
    row(a, false);
    for (const p of pastBy.get(a.staffId) || []) row(p, true);
  }
  writeWorkbook(`退職・残留_${C.fyLabel(fy)}_${stamp()}.xlsx`, [{ name: '退職・残留', rows }]);
}

/* ------------------------------------------------------------
 * 年度替わり事務（総務課の通知ごとのチェックリスト）
 * 対象年度の職員を翌年度4月1日に任用するまでの通知と取りまとめ。年度を開くと自動で作られる。
 * ------------------------------------------------------------ */
const YE_STATE = {
  done: ['完了', 'st-ok'], overdue: ['遅れ', 'st-err'], soon: ['7日以内', 'st-warn'], later: ['予定', 'st-muted'],
};
const TAB_LABEL = { recruit: '公募職種', intent: '年目・任用意向', exam: '採用試験', reappoint: '再度の任用', retire: '退職・残留', appoint: '任用一覧' };
const RESP_LABEL = { '': '未', done: '済', na: '該当なし' };
let yeOpen = null; // 開いている通知
/** チェックリストがなければ作って保存する（描画中に呼ぶため saveData は使わない） */
function ensureYearEndSaved(targetFy) {
  if (!C.ensureYearEnd(DATA, targetFy)) return;
  writeStore(); // 失敗しても次の保存時に書き込まれる（別のタブが書き換えていたら上書きしない）
}
function yeDate(iso) { return iso ? C.toWarekiShort(iso) : ''; }
function yeBar(done, total) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return `<span class="ye-bar"><span style="width:${pct}%"></span></span>`;
}
function yeTrackerHtml(n, tr, which) {
  if (!tr) return '';
  const isRetire = !!tr.items;
  const showIns = !!tr.ins;
  const rows = tr.rows.map((r) => {
    if (isRetire) {
      return `<tr class="${r.done ? 'row-muted' : ''}">${staffNumberCell(r.key)}<td>${r.key && staffById(r.key) ? nameLink(r.key) : escapeHtml(r.label)}</td><td>${escapeHtml(r.sub || '')}</td>
        ${showIns ? `<td><small>${escapeHtml((r.ins && r.ins.soc) || '未記入')}／${escapeHtml((r.ins && r.ins.emp) || '未記入')}</small></td>` : ''}
        ${tr.items.map((it, i) => `<td class="center">${r.na[i] ? '<small class="muted">対象外</small>' : `<input type="checkbox" data-ye-ret="${n.key}|${tr.store}|${escapeHtml(r.key)}|${i}"${r.rec[i] ? ' checked' : ''} aria-label="${escapeHtml(it)}">`}</td>`).join('')}
        <td>${r.done ? '<span class="badge st-ok">済</span>' : ''}</td></tr>`;
    }
    const seg = Object.entries(RESP_LABEL).map(([v, l]) =>
      `<button class="ye-seg${(r.rec.s || '') === v ? ' on' : ''} ye-seg-${v || 'none'}" data-ye-resp="${n.key}|${escapeHtml(r.key)}|${v}">${l}</button>`).join('');
    return `<tr class="${r.done ? 'row-muted' : ''}"><td>${escapeHtml(r.label)}</td><td><span class="ye-segs">${seg}</span></td><td>${r.rec.at ? yeDate(r.rec.at) : ''}</td></tr>`;
  });
  const head = isRetire ? ['職員番号', '氏名', '所属', ...(showIns ? ['社保／雇保'] : []), ...tr.items, ''] : ['課', tr.label, '受付日'];
  const left = tr.total - tr.done;
  return `<div class="ye-tracker">
    <div class="ye-tracker-head"><strong>${escapeHtml(tr.label)}の状況</strong> <span class="badge ${left ? 'st-warn' : 'st-ok'}">${tr.done}/${tr.total}${isRetire ? '人' : '課'}</span>
      ${!isRetire && left ? `<button class="btn-small" data-ye-remind="${n.key}">${tr.label}が未の課を一覧で出す（督促用）</button>` : ''}
      ${!isRetire ? `<button class="btn-small" data-ye-adddept="${n.key}">課を追加</button>` : ''}</div>
    ${tableHtml(head, rows, isRetire ? (tr.type === 'newHire' ? '4月1日の新規採用者（3月31日まで任用のなかった職員）はいません（翌年度の任用の登録から挙がります）。' : '3月31日で任期満了・退職となる職員はいません（「退職・残留」の入力から挙がります）。') : '対象の課がありません（任用・意向・公募職種の入力から自動で挙がります。「課を追加」でも追加できます）。')}
  </div>`;
}
function renderYearEnd() { C.withStaffIndex(DATA, renderYearEndBody); filterStaffRows('yearend'); }
function renderYearEndBody() {
  const fy = currentFy();
  const target = fy + 1;
  ensureYearEndSaved(target);
  const list = DATA.yearEnd[target];
  const t = todayISO();
  const view = C.yearEndView(DATA, target, t, DATA.settings);
  document.getElementById('yearend-title').textContent =
    `${fyShort(target)}年度任用に係る年度替わり事務（${fyShort(fy)}.11〜${fyShort(target)}.4）`;
  document.getElementById('yearend-created').innerHTML = `このチェックリストは${C.formatDateJa(list.createdAt) || ''}に自動で作成しました。
    <label class="ye-budget">当初予算の議決日 <input type="date" id="ye-budget" value="${escapeHtml(list.budgetDate || '')}"></label>
    <small class="muted">（任用の起案日・特定財源の職員への通知は議決後）</small>`;

  const allSteps = view.flatMap((n) => n.steps);
  const cnt = (k) => allSteps.filter((s) => s.state === k).length;
  document.getElementById('yearend-summary').innerHTML = miniStats([
    ['通知', `${view.length}件`],
    ['完了した通知', `${view.filter((n) => n.state === 'done').length}件`, 'ok'],
    ['作業 完了', `${cnt('done')}/${allSteps.length}`, 'ok'],
    ['遅れている作業', `${cnt('overdue')}件`, cnt('overdue') ? 'err' : ''],
    ['7日以内の作業', `${cnt('soon')}件`, cnt('soon') ? 'warn' : ''],
  ]);

  // 一覧（通知ごとの進み具合と次にやること）
  document.getElementById('yearend-overview').innerHTML = tableHtml(
    ['通知', '通知日', '期限', '進み具合', '回答', '次にやること', ''],
    view.map((n) => {
      const [label, cls] = YE_STATE[n.state];
      const trs = [n.tracker, n.tracker2].filter(Boolean);
      return `<tr class="ye-row ye-r-${n.state}${yeOpen === n.key ? ' row-selected' : ''}" data-ye-open="${n.key}">
        <td><strong>${escapeHtml(n.title)}</strong></td>
        <td>${yeDate(n.dates.notice)}</td>
        <td>${yeDate(n.dates.due)}${n.dates.due2 ? `<br>${yeDate(n.dates.due2)}` : ''}</td>
        <td class="ye-prog">${yeBar(n.done, n.total)} <small>${n.done}/${n.total}</small></td>
        <td>${trs.map((tr) => `<span class="badge ${tr.done === tr.total ? 'st-ok' : 'st-warn'}">${escapeHtml(tr.label)} ${tr.done}/${tr.total}</span>`).join('<br>') || '<span class="muted">-</span>'}</td>
        <td>${n.next ? `<span class="badge ${cls}">${label}</span> ${yeDate(n.next.date)} ${escapeHtml(n.next.label.replace(/（.*$/, ''))}` : '<span class="badge st-ok">完了</span>'}</td>
        <td><button class="btn-small">開く</button></td></tr>`;
    }),
  );

  // 通知ごとの詳細
  document.getElementById('yearend-list').innerHTML = view.map((n) => {
    const [label, cls] = YE_STATE[n.state];
    const steps = n.steps.map((s, i) => `<li class="ye-step ye-s-${s.state}${n.next && n.next.key === s.key ? ' ye-next' : ''}">
        <label><input type="checkbox" data-ye-step="${n.key}|${s.key}"${s.doneAt ? ' checked' : ''}>
        <span class="ye-step-no">${i + 1}</span><span class="ye-step-label">${escapeHtml(s.label)}</span></label>
        <span class="ye-step-date">${s.doneAt ? `<span class="ok-text">✓ ${yeDate(s.doneAt)} 済</span>` : `${s.date ? `${yeDate(s.date)}まで` : s.key === 'giketsu' ? '議決日 未入力' : '日付未定'}${s.state === 'overdue' ? ' <span class="badge st-err">遅れ</span>' : s.state === 'soon' ? ' <span class="badge st-warn">7日以内</span>' : ''}`}</span>
        ${n.next && n.next.key === s.key ? '<span class="badge st-info">次にやること</span>' : ''}
        ${s.tab ? `<button class="btn-small" data-goto="${s.tab}">${TAB_LABEL[s.tab]}を開く</button>` : ''}</li>`).join('');
    return `<div class="ye-notice ye-n-${n.state}" id="ye-${n.key}"${yeOpen && yeOpen !== n.key ? ' hidden' : ''}>
      <div class="ye-head">
        <h3>${escapeHtml(n.title)}</h3><span class="badge ${cls}">${n.state === 'done' ? '完了' : label}</span>
        <span class="ye-prog">${yeBar(n.done, n.total)} <small>作業 ${n.done}/${n.total}</small></span>
      </div>
      <div class="ye-dates">
        <label>${escapeHtml(n.noticeLabel)} <input type="date" data-ye-date="${n.key}|notice" value="${escapeHtml(n.dates.notice || '')}"></label>
        <label>${escapeHtml(n.dueLabel)} <input type="date" data-ye-date="${n.key}|due" value="${escapeHtml(n.dates.due || '')}"></label>
        ${n.due2Label ? `<label>${escapeHtml(n.due2Label)} <input type="date" data-ye-date="${n.key}|due2" value="${escapeHtml(n.dates.due2 || '')}"></label>` : ''}
      </div>
      <details class="ye-points"><summary>通知の主な内容</summary><ul>${n.points.map((x) => `<li>${escapeHtml(x)}</li>`).join('')}</ul><div class="ye-src">出典：${escapeHtml(n.source)}</div></details>
      <div class="ye-body${[n.tracker, n.tracker2].some((tr) => tr && tr.ins) ? ' ye-body-wide' : ''}">
        <ol class="ye-steps">${steps}</ol>
        <div class="ye-trackers">${yeTrackerHtml(n, n.tracker, 'resp')}${yeTrackerHtml(n, n.tracker2, 'retire')}</div>
      </div>
      <input type="text" class="ye-memo" data-ye-memo="${n.key}" placeholder="メモ（決裁番号・送信日・特記事項など）" value="${escapeHtml(n.memo)}">
    </div>`;
  }).join('');
  document.getElementById('yearend-showall').classList.toggle('hidden', !yeOpen);

  const rec = (key) => list.notices[key];
  const root = document.getElementById('panel-yearend');
  root.querySelectorAll('[data-ye-open]').forEach((tr) => (tr.onclick = () => {
    yeOpen = tr.dataset.yeOpen;
    renderYearEnd();
    document.getElementById(`ye-${yeOpen}`).scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
  document.getElementById('yearend-showall').onclick = () => { yeOpen = null; renderYearEnd(); };
  // 議決日を入れたら「予算議決の確認」を済にする
  document.getElementById('ye-budget').onchange = (e) => {
    list.budgetDate = e.target.value;
    for (const n of C.YEAR_END_NOTICES) {
      if (!n.steps.some((x) => x.key === 'giketsu')) continue;
      const r = list.notices[n.key];
      if (e.target.value) { if (!r.steps.giketsu) r.steps.giketsu = e.target.value; } else r.steps.giketsu = '';
    }
    saveDataQuick('yearend');
  };
  root.querySelectorAll('[data-ye-step]').forEach((el) => (el.onchange = () => {
    const [k, s] = el.dataset.yeStep.split('|');
    rec(k).steps[s] = el.checked ? t : '';
    saveDataQuick(() => {}); // チェックはすぐ保存し、件数などは操作が落ち着いてから描き直す
  }));
  root.querySelectorAll('[data-ye-date]').forEach((el) => (el.onchange = () => {
    const [k, f] = el.dataset.yeDate.split('|');
    rec(k).dates[f] = el.value;
    saveDataQuick('yearend');
  }));
  root.querySelectorAll('[data-ye-memo]').forEach((el) => (el.onchange = () => { rec(el.dataset.yeMemo).memo = el.value; saveDataQuick('yearend'); }));
  // 回答の受付：全部そろったら受付の作業を完了にする
  const autoStep = (key) => {
    const n = C.yearEndView(DATA, target, t, DATA.settings).find((x) => x.key === key);
    const trs = [n.tracker, n.tracker2].filter(Boolean);
    for (const step of new Set(trs.map((tr) => tr.step))) {
      const mine = trs.filter((tr) => tr.step === step);
      if (mine.every((tr) => tr.total && tr.done === tr.total) && !rec(key).steps[step]) rec(key).steps[step] = t;
    }
  };
  root.querySelectorAll('[data-ye-resp]').forEach((el) => (el.onclick = () => {
    const [k, dept, v] = el.dataset.yeResp.split('|');
    rec(k).responses[dept] = { s: v, at: v ? t : '' };
    autoStep(k);
    saveDataQuick(() => {});
  }));
  root.querySelectorAll('[data-ye-ret]').forEach((el) => (el.onchange = () => {
    const [k, store, sid, i] = el.dataset.yeRet.split('|');
    const s = staffById(sid);
    const a = DATA.appointments.find((x) => x.staffId === sid && x.start && C.fiscalYearOf(x.start) === (store === 'hire' ? target : fy));
    if (store === 'hire' && a) {
      // 新規採用者の資格取得は任用に記録（「ホーム・手続き」の資格取得手続きと同じ記録）
      saveShutokuCheck(a, C.SHUTOKU_ITEMS[Number(i)], el.checked, 'yearend', () => autoStep(k));
      return;
    }
    if (!rec(k)[store]) rec(k)[store] = {};
    const r = rec(k)[store][sid] = { label: s ? s.name : '', sub: a ? a.dept : '', ...(rec(k)[store][sid] || {}) };
    r[i] = el.checked;
    autoStep(k);
    saveDataQuick(() => {});
  }));
  root.querySelectorAll('[data-ye-remind]').forEach((b) => (b.onclick = () => {
    const n = C.yearEndView(DATA, target, t, DATA.settings).find((x) => x.key === b.dataset.yeRemind);
    const left = n.tracker.rows.filter((r) => !r.done).map((r) => r.label);
    openModal(`${n.title}：${n.tracker.label}が未の課（${left.length}課）`, `<p class="hint">督促のメッセージの宛先にコピーして使ってください。</p>
      <textarea class="ye-remind" rows="${Math.min(12, left.length + 1)}" readonly>${escapeHtml(left.join('\n'))}</textarea>
      <div class="row-actions end"><button class="btn-primary" id="ye-remind-close">閉じる</button></div>`);
    document.querySelector('.ye-remind').select();
    document.getElementById('ye-remind-close').onclick = closeModal;
  }));
  root.querySelectorAll('[data-ye-adddept]').forEach((b) => (b.onclick = () => {
    const k = b.dataset.yeAdddept;
    openForm('回答を受け付ける課を追加', [{ key: 'dept', label: '課（所属名）', required: true, full: true }], {}, (v) => {
      if (!rec(k).responses[v.dept]) rec(k).responses[v.dept] = { s: '', at: '' };
      saveData();
      return undefined;
    });
  }));
  root.querySelectorAll('.ye-notice [data-goto]').forEach((b) => (b.onclick = () => window.activateTab(b.dataset.goto)));
}
function resetYearEndDates() {
  const target = currentFy() + 1;
  if (!confirm('通知日・期限を、令和8年度任用の通知の日程から計算し直します。チェックと回答の状況はそのまま残ります。よろしいですか？')) return;
  ensureYearEndSaved(target);
  for (const n of C.YEAR_END_NOTICES) DATA.yearEnd[target].notices[n.key].dates = C.yearEndNoticeDates(target, n);
  saveData();
  showToast('日程を計算し直しました。');
}
function exportYearEnd() {
  const target = currentFy() + 1;
  const view = C.yearEndView(DATA, target, todayISO(), DATA.settings);
  const rows = [['通知', '作業', '目安日', '状態', '完了日']];
  const resp = [['通知', '相手', '状況', '受付日']];
  for (const n of view) {
    n.steps.forEach((s) => rows.push([n.title, s.label, yeDate(s.date), YE_STATE[s.state][0], yeDate(s.doneAt)]));
    for (const tr of [n.tracker, n.tracker2].filter(Boolean)) {
      tr.rows.forEach((r) => resp.push(tr.items
        ? [`${n.title}：${tr.label}`, `${r.label}（${r.sub}）`, tr.items.map((it, i) => `${r.na[i] ? '－' : r.rec[i] ? '☑' : '☐'}${it}`).join(' '), '']
        : [`${n.title}：${tr.label}`, r.label, RESP_LABEL[r.rec.s || ''], yeDate(r.rec.at)]));
    }
  }
  writeWorkbook(`${C.fyLabel(target)}任用_年度替わり事務_${stamp()}.xlsx`, [{ name: '作業', rows }, { name: '回答の状況', rows: resp }]);
}

/* ------------------------------------------------------------
 * 科目管理（会計・款項目）
 * ------------------------------------------------------------ */
const KAMOKU_LABEL = Object.fromEntries(C.KAMOKU_FIELDS);
let kamokuImport = null; // 取込確認中のデータ { records, skipped, fy, fileName }
function kamokuLabel(k) { return `${C.kamokuKey(k)} ${k.name || ''}`.trim(); }
function errCell(v) { return /エラー/.test(v || '') ? `<span class="badge warn">${escapeHtml(v)}</span>` : escapeHtml(v); }
/** 任用一覧の「科目」欄 */
function kamokuCell(a) {
  if (!C.kamokuApplies(a)) return '<span class="muted">対象外</span>';
  if (!a.budgetCode && !a.account) return a.status === 'canceled' ? '<span class="muted">-</span>' : '<span class="badge warn">科目未登録</span>';
  const k = C.kamokuOfAppointment(DATA, a);
  if (k) return `${escapeHtml(C.kamokuKey(k))}<br><small>${escapeHtml(k.account)}／${escapeHtml(k.name)}</small>`;
  return `${escapeHtml(a.budgetCode)}${a.account ? `<br><small>${escapeHtml(a.account)}</small>` : ''}${a.budgetCode ? '<br><span class="badge warn">科目一覧にない</span>' : ''}`;
}
/** 任用の入力画面の科目の選択肢（同じ所属CDの科目を先に並べる） */
function kamokuOptions(fy, deptCode) {
  const list = C.kamokuOfFy(DATA, fy).slice().sort((a, b) => (String(b.deptCode) === String(deptCode || '')) - (String(a.deptCode) === String(deptCode || ''))
    || String(a.deptCode).localeCompare(String(b.deptCode)) || String(a.code).localeCompare(String(b.code)));
  return [['', list.length ? '（選ばない・手入力）' : `${C.fyLabel(fy)}の科目が未登録です（科目管理で登録）`],
    ...list.map((k) => [k.id, `${kamokuLabel(k)}（${k.account}／${k.dept}）`])];
}
function renderKamoku() {
  const fy = currentFy();
  const q = document.getElementById('kamoku-search').value.trim();
  const all = C.kamokuOfFy(DATA, fy).slice().sort((a, b) => String(a.deptCode).localeCompare(String(b.deptCode)) || String(a.code).localeCompare(String(b.code)));
  const rows = all.filter((k) => !q || C.KAMOKU_FIELDS.some(([f]) => String(k[f] || '').includes(q)));
  const used = new Map(all.map((k) => [k.id, C.appointmentsOfKamoku(DATA, k).length]));
  const targets = DATA.appointments.filter((a) => a.status !== 'canceled' && a.start && C.fiscalYearOf(a.start) === fy && C.kamokuApplies(a));
  const unmatched = targets.filter((a) => a.budgetCode && !C.kamokuOfAppointment(DATA, a));
  const missing = targets.filter((a) => !a.budgetCode);
  document.getElementById('kamoku-title').textContent = `${fyShort(fy)}年度の科目（会計・款項目）`;
  document.getElementById('kamoku-summary').innerHTML = miniStats([
    ['登録している科目', `${all.length}件`],
    ['年度途中に追加', `${all.filter((k) => k.source === 'manual').length}件`],
    ['任用で使っている科目', `${[...used.values()].filter((n) => n).length}件`, 'ok'],
    ['科目一覧にない予算科目の任用', `${unmatched.length}件`, unmatched.length ? 'warn' : ''],
    ['科目が未登録の任用', `${missing.length}件`, missing.length ? 'warn' : ''],
    ['エラーのある科目', `${all.filter((k) => C.KAMOKU_FIELDS.some(([f]) => /エラー/.test(k[f] || ''))).length}件`],
  ]);
  document.getElementById('kamoku-table').innerHTML = tableHtml(
    ['ID', '所属（課）＋款項目コード', '所属名', '会計', '款項目名', '実調部門', '定員部門', '任用', ''],
    rows.map((k) => {
      const sub = [k.subDept, k.subAccount, k.subKamoku].some((v, i) => v && v !== [k.deptCode, k.accountCode, k.display][i]);
      return `<tr>
      <td>${escapeHtml(k.srcId)}</td>
      <td><strong>${escapeHtml(C.kamokuKey(k))}</strong>${k.display ? `<br><small class="muted">款項目表示 ${escapeHtml(k.display)}</small>` : ''}</td>
      <td>${escapeHtml(k.dept)}</td>
      <td>${escapeHtml(k.accountCode)} ${escapeHtml(k.account)}</td>
      <td>${escapeHtml(k.name)}${sub ? `<br><small class="muted">サブ：${escapeHtml(k.subDept)}／${escapeHtml(k.subAccount)}／${escapeHtml(k.subKamoku)}</small>` : ''}
        ${k.source === 'manual' ? `<br><span class="badge st-info">年度途中に追加 ${yeDate(k.createdAt)}</span>` : ''}</td>
      <td>${escapeHtml(k.jicchoCode)} ${errCell(k.jicchoName)}</td><td>${escapeHtml(k.teiinCode)} ${errCell(k.teiinName)}</td>
      <td>${used.get(k.id) ? `<button class="btn-small" data-km-show="${k.id}">${used.get(k.id)}件を見る</button>` : '<span class="muted">-</span>'}</td>
      <td class="actions"><button class="btn-small" data-km-edit="${k.id}">編集</button><button class="btn-danger" data-km-del="${k.id}">削除</button></td></tr>`;
    }),
    all.length ? '該当する科目はありません。' : `${C.fyLabel(fy)}の科目が登録されていません。年度始めに「Excelから取り込む」で科目の一覧を取り込むか、「前年度からコピー」してください。`,
  );
  document.getElementById('kamoku-staff-search').closest('.person-search').hidden = !missing.length && !unmatched.length;
  document.getElementById('kamoku-unmatched').innerHTML = (missing.length ? `<h3>科目が未登録の任用（${missing.length}件）</h3>
    <p class="hint">フルタイム・月額パートの任用で、予算科目が入っていません。「任用を編集」で科目を選んでください。</p>
    ${tableHtml(['職員番号', '氏名', '所属', '業務内容', '区分', ''], missing.map((a) => `<tr>${staffNumberCell(a.staffId)}<td>${nameLink(a.staffId)}</td><td>${escapeHtml(a.dept)}</td><td>${escapeHtml(a.title)}</td>
      <td>${C.KUBUN_LABEL[C.kubunOf(a)]}</td><td class="actions"><button class="btn-small" data-km-appt="${a.id}">任用を編集</button></td></tr>`))}` : '') + (unmatched.length ? `<h3>科目一覧にない予算科目の任用（${unmatched.length}件）</h3>
    <p class="hint">任用の「予算科目」が、この年度の科目一覧の「所属（課）＋款項目コード」と一致しません。科目を追加するか、任用の科目を選び直してください。</p>
    ${tableHtml(['職員番号', '氏名', '所属', '業務内容', '会計', '予算科目', ''], unmatched.map((a) => `<tr>${staffNumberCell(a.staffId)}<td>${nameLink(a.staffId)}</td><td>${escapeHtml(a.dept)}</td><td>${escapeHtml(a.title)}</td>
      <td>${escapeHtml(a.account)}</td><td>${escapeHtml(a.budgetCode)}</td>
      <td class="actions"><button class="btn-small" data-km-appt="${a.id}">任用を編集</button><button class="btn-small" data-km-from="${a.id}">この科目を追加</button></td></tr>`))}` : '');
  filterStaffRows('kamoku-staff');
  const root = document.getElementById('panel-kamoku');
  const find = (id) => DATA.kamoku.find((k) => k.id === id);
  root.querySelectorAll('[data-km-edit]').forEach((b) => (b.onclick = () => openKamokuForm(find(b.dataset.kmEdit))));
  root.querySelectorAll('[data-km-del]').forEach((b) => (b.onclick = () => {
    const k = find(b.dataset.kmDel);
    const n = C.appointmentsOfKamoku(DATA, k).length;
    if (!confirm(`科目「${kamokuLabel(k)}」を削除しますか？${n ? `\nこの科目を使っている任用が${n}件あります（任用の予算科目はそのまま残ります）。` : ''}`)) return;
    DATA.kamoku = DATA.kamoku.filter((x) => x !== k);
    saveData();
  }));
  root.querySelectorAll('[data-km-show]').forEach((b) => (b.onclick = () => {
    document.getElementById('appoint-search').value = C.kamokuKey(find(b.dataset.kmShow));
    window.activateTab('appoint');
    renderAppointments();
  }));
  root.querySelectorAll('[data-km-appt]').forEach((b) => (b.onclick = () => openAppointForm(DATA.appointments.find((a) => a.id === b.dataset.kmAppt))));
  root.querySelectorAll('[data-km-from]').forEach((b) => (b.onclick = () => {
    const a = DATA.appointments.find((x) => x.id === b.dataset.kmFrom);
    const code = (C.normBudget(a.budgetCode).match(/(\d{6,})$/) || [])[1] || a.budgetCode;
    openKamokuForm(null, { deptCode: a.deptCode, dept: a.dept, account: a.account, code });
  }));
  renderKamokuImport();
}
function openKamokuForm(k, preset = {}) {
  const fy = currentFy();
  const fields = C.KAMOKU_FIELDS.map(([key, label]) => ({ key, label: key === 'srcId' ? 'ID（アップロード一覧のID。なければ空欄）' : label,
    required: key === 'deptCode' || key === 'code' || key === 'name', placeholder: key === 'code' ? '例：20106000115' : key === 'display' ? '例：02-01-06-115' : '' }));
  openForm(k ? '科目を編集' : `${fyShort(fy)}年度の科目を追加`, fields, k || preset, (v) => {
    const dup = C.kamokuOfFy(DATA, k ? k.fy : fy).find((x) => x !== k && C.normBudget(C.kamokuKey(x)) === C.normBudget(C.kamokuKey(v)));
    if (dup) return '<p class="error-text">同じ所属（課）＋款項目コードの科目がすでにあります。</p>';
    if (k) Object.assign(k, v, { updatedAt: todayISO() });
    else DATA.kamoku.push({ id: C.uid('km'), fy, ...v, source: 'manual', createdAt: todayISO() });
    saveData();
    showToast(k ? '科目を更新しました。' : '科目を追加しました。');
    return undefined;
  }, { wide: true });
}
/** Excelの行から取込確認を始める（科目管理タブ・Excel取込タブの両方から使う） */
function startKamokuImport(rows, fileName) {
  const res = C.parseKamoku(rows);
  kamokuImport = { ...res, fy: currentFy(), fileName };
  window.activateTab('kamoku');
  renderKamokuImport();
  document.getElementById('kamoku-preview').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function renderKamokuImport() {
  const box = document.getElementById('kamoku-preview');
  if (!kamokuImport) { box.innerHTML = ''; return; }
  const ki = kamokuImport;
  if (ki.error) {
    box.innerHTML = `<div class="import-summary"><p class="error-text">${escapeHtml(ki.error)}</p><button class="btn-secondary" id="km-cancel">閉じる</button></div>`;
    document.getElementById('km-cancel').onclick = () => { kamokuImport = null; renderKamokuImport(); };
    return;
  }
  const baseFy = C.fiscalYearOf(todayISO());
  const years = [...new Set([baseFy - 1, baseFy, baseFy + 1, currentFy(), ki.fy])].sort((a, b) => a - b);
  const plan = C.importKamoku(DATA, ki.fy, ki.records, false);
  box.innerHTML = `<div class="import-summary">
    <h3>取込内容の確認（${escapeHtml(ki.fileName || '')}）</h3>
    <div class="nensu-fy"><label><strong>何年度の科目として取り込むか</strong>
      <select id="km-fy">${years.map((y) => `<option value="${y}"${y === ki.fy ? ' selected' : ''}>${C.fyLabel(y)}（${y}）${y === baseFy ? '・今年度' : y === baseFy + 1 ? '・翌年度' : ''}</option>`).join('')}</select></label></div>
    <div><strong>見出し行：</strong>${ki.headerRow + 1}行目／<strong>結果（見込み）：</strong>新規 ${plan.add}件／更新 ${plan.update}件${ki.skipped.length ? `／取り込まない行 ${ki.skipped.length}件` : ''}</div>
    <small class="muted">同じID（IDがなければ同じ所属（課）＋款項目コード）の科目は上書きします。一覧にない科目は消しません。R列（変・複）は取り込みません。</small>
    ${ki.skipped.length ? `<details><summary>取り込まない行</summary><ul>${ki.skipped.map((x) => `<li>${x.row}行目：${escapeHtml(x.reason)}</li>`).join('')}</ul></details>` : ''}
    ${tableHtml(['行', 'ID', '所属（課）＋款項目コード', '所属名', '会計', '款項目名', '実調部門', '定員部門'], ki.records.slice(0, 200).map((r) =>
      `<tr><td>${r._row}</td><td>${escapeHtml(r.srcId)}</td><td><strong>${escapeHtml(C.kamokuKey(r))}</strong>${r.display ? `<br><small class="muted">${escapeHtml(r.display)}</small>` : ''}</td><td>${escapeHtml(r.dept)}</td><td>${escapeHtml(r.accountCode)} ${escapeHtml(r.account)}</td>
      <td>${escapeHtml(r.name)}</td><td>${escapeHtml(r.jicchoCode)} ${errCell(r.jicchoName)}</td><td>${escapeHtml(r.teiinCode)} ${errCell(r.teiinName)}</td></tr>`), '取り込む科目がありません。')}
    <div class="row-actions"><button class="btn-secondary" id="km-cancel">やめる</button>
      <button class="btn-primary" id="km-run"${ki.records.length ? '' : ' disabled'}>${C.fyLabel(ki.fy)}の科目として取り込む</button></div></div>`;
  document.getElementById('km-fy').onchange = (e) => { ki.fy = Number(e.target.value); renderKamokuImport(); };
  document.getElementById('km-cancel').onclick = () => { kamokuImport = null; renderKamokuImport(); };
  document.getElementById('km-run').onclick = () => {
    const r = C.importKamoku(DATA, ki.fy, ki.records, true);
    kamokuImport = null;
    if (ki.fy !== currentFy()) {
      const sel = document.getElementById('global-fy');
      if (![...sel.options].some((o) => Number(o.value) === ki.fy)) sel.insertAdjacentHTML('beforeend', `<option value="${ki.fy}">${C.fyLabel(ki.fy)}（${ki.fy}）</option>`);
      sel.value = String(ki.fy);
      saveUi({ fy: sel.value });
    }
    saveData();
    showToast(`${C.fyLabel(ki.fy)}の科目を取り込みました（新規${r.add}件・更新${r.update}件）。`);
  };
}
function copyKamokuFromPrev() {
  const fy = currentFy();
  const n = C.kamokuOfFy(DATA, fy - 1).length;
  if (!n) { alert(`${C.fyLabel(fy - 1)}の科目が登録されていません。`); return; }
  if (!confirm(`${C.fyLabel(fy - 1)}の科目（${n}件）を${C.fyLabel(fy)}にコピーします。すでにある科目はコピーしません。よろしいですか？`)) return;
  const added = C.copyKamoku(DATA, fy - 1, fy);
  saveData();
  showToast(`${added}件の科目をコピーしました。`);
}
function exportKamoku() {
  const fy = currentFy();
  const rows = [['ID', '所属', '所属名', '財務', '', '会計', '会計名', '款項目コード', '款項目表示', '款項目名', 'サブ所属', 'サブ会計', 'サブ科目', '実調部門cd', '実調部門名', '定員部門cd', '定員部門名', '所属（課）＋款項目コード', '登録', '任用件数']];
  C.kamokuOfFy(DATA, fy).forEach((k) => rows.push([k.srcId, k.deptCode, k.dept, k.zaimuCode, k.zaimuName, k.accountCode, k.account, k.code, k.display, k.name,
    k.subDept, k.subAccount, k.subKamoku, k.jicchoCode, k.jicchoName, k.teiinCode, k.teiinName, C.kamokuKey(k), k.source === 'manual' ? `年度途中に追加（${k.createdAt || ''}）` : '取込', C.appointmentsOfKamoku(DATA, k).length]));
  writeWorkbook(`${C.fyLabel(fy)}科目一覧_${stamp()}.xlsx`, [{ name: '科目', rows }]);
}

/* ------------------------------------------------------------
 * 常勤的非常勤職員の判定（月ごとの勤務日数）
 * ------------------------------------------------------------ */
function ymLabel(ym) { const [y, m] = String(ym).split('-').map(Number); return `${C.toWarekiShort(`${y}-${String(m).padStart(2, '0')}-01`).replace(/\.1$/, '')}`; }
/** 切替日の数え方の説明（勤務開始月を数えたか・数え直したか） */
function switchExplain(sw) {
  if (!sw) return '';
  const first = sw.firstCounted
    ? `勤務開始月（${ymLabel(sw.first)}）は勤務を要する日${sw.firstWorked}日≧必要${sw.firstRequired}日のため数える`
    : `勤務開始月（${ymLabel(sw.first)}）は勤務を要する日${sw.firstWorked}日＜必要${sw.firstRequired}日のため数えず、翌月から数える`;
  const restart = sw.restartAfter ? `。${ymLabel(sw.restartAfter)}は要件を満たさなかったため、${ymLabel(sw.countFrom)}から数え直し` : '';
  return `${first}${restart}`;
}
/** 職員の「要件を満たさなかった月」を記録する */
function openUnmetForm(staffId, preset = {}) {
  const s = staffById(staffId);
  openForm(`${staffLabel(staffId)}：要件を満たさなかった月を記録`, [
    { key: 'month', label: '月', type: 'month', required: true },
    { key: 'note', label: 'メモ（欠勤の理由・退職扱い日など）', full: true },
  ], preset, (v) => {
    s.unmetMonths = (s.unmetMonths || []).filter((u) => (u.month || u) !== v.month).concat([{ month: v.month, note: v.note, recordedAt: todayISO() }])
      .sort((a, b) => a.month.localeCompare(b.month));
    saveData();
    showToast('記録しました。切替日を計算し直しました。');
    setTimeout(() => openStaffDetail(staffId));
    return undefined;
  });
}
/** 経歴画面の「常勤的非常勤の判定」欄 */
function joukinSectionHtml(s) {
  const full = DATA.appointments.filter((a) => a.staffId === s.id && a.status !== 'canceled' && a.type === 'full').sort((a, b) => b.start.localeCompare(a.start))[0];
  const unmet = s.unmetMonths || [];
  if (!full && !unmet.length) return '';
  const sw = full ? C.fullTimeSwitchDates(DATA, full, DATA.settings) : null;
  return `<h4>常勤的非常勤の判定（フルタイム）</h4>
    ${sw ? `<dl class="kv compact">
      <dt>フルタイム継続開始日</dt><dd>${wareki(sw.serviceStart)}${sw.estimated ? '（年目から推定）' : ''}</dd>
      <dt>数え方</dt><dd>${escapeHtml(switchExplain(sw))}</dd>
      <dt>雇用保険→退職手当</dt><dd><strong>${wareki(sw.taishu)}</strong> <small class="muted">必要日数以上の月が引き続いて${DATA.settings.taishuMonths}月を超えた日</small></dd>
      <dt>共済（短期）→共済</dt><dd><strong>${wareki(sw.kyosai)}</strong> <small class="muted">必要日数以上の月が引き続き${DATA.settings.kyosaiMonths}月を超えた日</small></dd>
    </dl>` : ''}
    <p class="muted">勤務を要する日（土日・祝日を除く）はすべて常勤の勤務時間で勤務したものとして計算します。欠勤などで必要日数に届かなかった月は記録してください（その翌月から数え直します）。</p>
    ${tableHtml(['要件を満たさなかった月', 'メモ', ''], unmet.map((u) => `<tr><td>${ymLabel(u.month || u)}</td><td>${escapeHtml(u.note || '')}</td>
      <td class="actions"><button class="btn-danger" data-unmet-del="${escapeHtml(u.month || u)}">削除</button></td></tr>`), '記録はありません。')}
    <button class="btn-secondary" id="btn-unmet-add">要件を満たさなかった月を記録</button>`;
}
function bindJoukinSection(s) {
  const add = document.getElementById('btn-unmet-add');
  if (add) add.onclick = () => openUnmetForm(s.id);
  document.querySelectorAll('[data-unmet-del]').forEach((b) => (b.onclick = () => {
    if (!confirm('この記録を削除しますか？')) return;
    s.unmetMonths = (s.unmetMonths || []).filter((u) => (u.month || u) !== b.dataset.unmetDel);
    saveData();
    openStaffDetail(s.id);
  }));
}
/** 状況・手続きタブの「月ごとの勤務日数の判定」 */
function renderJoukinCalc() {
  const box = document.getElementById('joukin-calc');
  if (!box.dataset.ready) {
    const now = todayISO().slice(0, 7);
    box.innerHTML = `<div class="grid-form joukin-form">
        <label>月<input type="month" id="jk-month" value="${now}"></label>
        <label class="full">勤務しなかった日（常勤の勤務時間に満たなかった日）<input type="text" id="jk-absent" placeholder="日にちをカンマ区切りで（例：3,7,17）"></label>
        <label>職員（記録する場合）<select id="jk-staff">${staffOptions().map(([v, l]) => `<option value="${escapeHtml(v)}">${escapeHtml(l)}</option>`).join('')}</select></label>
      </div><div id="jk-result"></div>`;
    box.dataset.ready = '1';
    ['jk-month', 'jk-absent'].forEach((id) => document.getElementById(id).addEventListener('input', renderJoukinCalc));
  }
  const ym = document.getElementById('jk-month').value;
  if (!/^\d{4}-\d{2}$/.test(ym)) { document.getElementById('jk-result').innerHTML = ''; return; }
  const [y, m] = ym.split('-').map(Number);
  const s = DATA.settings;
  const days = C.workableDays(y, m, s);
  const req = C.requiredDays(days.length, y, m, s);
  const absent = [...new Set(document.getElementById('jk-absent').value.normalize('NFKC').split(/[^\d]+/).filter(Boolean).map(Number))]
    .filter((d) => d >= 1 && d <= 31).map((d) => `${ym}-${String(d).padStart(2, '0')}`);
  const absentWork = absent.filter((d) => days.includes(d));
  const worked = days.length - absentWork.length;
  const ret = C.retirementDate(y, m, absent, s);
  const holidays = [...C.holidaysOf(y)].filter((d) => d.startsWith(ym)).map((d) => Number(d.slice(8)));
  const minashi = days.length < 20 && ym >= String(s.minashiFrom || '2023-01');
  document.getElementById('jk-result').innerHTML = `<dl class="kv compact">
      <dt>勤務を要する日数（n）</dt><dd><strong>${days.length}日</strong> <small class="muted">土日${holidays.length ? `・祝日（${holidays.join('・')}日）` : ''}${s.yearEndExcluded ? '・年末年始' : ''}を除く</small></dd>
      <dt>必要日数</dt><dd><strong>${req}日</strong> <small class="muted">${days.length >= 20 ? 'n≧20のため18日' : minashi ? `職員みなし日数：18−(20−${days.length})` : '令和5年1月より前の月のため18日'}</small></dd>
      <dt>勤務した日数</dt><dd><strong>${worked}日</strong>${absentWork.length ? ` <small class="muted">（勤務しなかった日：${absentWork.map((d) => Number(d.slice(8))).join('・')}日）</small>` : ''}</dd>
      <dt>判定</dt><dd>${ret ? `<span class="badge st-err">要件を満たさない</span> <strong>${C.formatDateJa(ret)}</strong>に勤務日数が必要日数に満たないことが明らかになる（退職手当ではこの日をもって退職扱い）` : '<span class="badge st-ok">要件を満たす</span>'}</dd>
    </dl>
    ${ret ? '<button class="btn-secondary" id="jk-record">選んだ職員のこの月を「要件を満たさなかった月」として記録</button>' : ''}`;
  const rec = document.getElementById('jk-record');
  if (rec) rec.onclick = () => {
    const sid = document.getElementById('jk-staff').value;
    if (!sid) { alert('職員を選んでください。'); return; }
    openUnmetForm(sid, { month: ym, note: `退職扱い日 ${C.formatDateJa(ret)}（勤務しなかった日：${absentWork.map((d) => Number(d.slice(8))).join('・')}日）` });
  };
}

/* ------------------------------------------------------------
 * 初期化
 * ------------------------------------------------------------ */
/**
 * 描き直し。見えているもの（画面上部と今のタブ）だけ描き直し、ほかのタブは開いたときに描き直す。
 * 入力の画面（モーダル）が開いている間は今のタブも待ち、閉じたときに描き直す（保存のたびに15画面を描き直さない）
 */
/** 採用試験（点数管理）タブを表示するか（設定・バックアップの「メニューの表示」） */
function examTabShown() { return !!(DATA && DATA.settings && DATA.settings.showExamTab); }
function applyExamTabVisibility() {
  const on = examTabShown();
  const btn = document.querySelector('.tab-btn[data-tab="exam"]');
  if (btn) btn.hidden = !on;
  const label = document.getElementById('evalexam-label');
  if (label) label.textContent = on ? '評価・採用' : '評価';
  const card = document.getElementById('home-exams-card');
  if (card) card.hidden = !on;
  const box = document.getElementById('set-showExamTab');
  if (box) box.checked = on;
  if (!on && activeTab() === 'exam') window.activateTab('home');
}
function renderAll() {
  Object.keys(TAB_RENDERERS).forEach((t) => staleTabs.add(t));
  headerStale = false;
  applyExamTabVisibility();
  renderFyChips();
  renderBackupBanner();
  renderGuide();
  renderSwitchBanner();
  renderTodoBanner();
  if (document.getElementById('modal').classList.contains('hidden')) refreshStaleTab(activeTab());
  scheduleWarm();
}
function init() {
  loadData();
  // 別のタブが保存したら、このタブは古い内容なので保存させない（知らせを出す）
  // 入力直後に画面を読み込み直す・閉じる・別のタブへ移るときも、入力中の②の最新の内容を下書きに残す
  const flushHireDraft = () => { if (modalGuard && modalGuard.autosave) { try { modalGuard.autosave(); } catch (e) { /* 残せなくても画面は閉じる */ } } };
  window.addEventListener('pagehide', flushHireDraft);
  window.addEventListener('beforeunload', flushHireDraft);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flushHireDraft(); });
  window.addEventListener('storage', (e) => { if (e.key === STORAGE_KEY && e.newValue !== lastRaw) markStale(); });
  document.querySelectorAll('[data-person-filter]').forEach((input) => {
    input.oninput = () => filterStaffRows(input.dataset.personFilter, true);
  });
  document.getElementById('intent-search').oninput = renderIntent;
  initDeptSort();
  initTabs();
  initGuide();
  initTodoBanner();
  initFiscalYearPicker();
  document.getElementById('global-fy').addEventListener('change', (e) => {
    saveUi({ fy: e.target.value });
    invalidateYearPreview();
    const filter = document.getElementById('retire-filter');
    if (filter.value === 'home-procs') filter.value = 'procs';
    renderFyChips();
    renderAll();
  });
  document.getElementById('modal-close').onclick = closeModal;
  // 画面を閉じる・読み込み直すときも、入力中の②を下書きに残す
  window.addEventListener('pagehide', () => { if (modalGuard) { try { modalGuard.autosave(); } catch (e) { /* 残せなくても閉じる */ } } });
  document.getElementById('modal').addEventListener('mousedown', (e) => { if (e.target.id === 'modal') closeModal(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

  document.addEventListener('click', (e) => {
    const link = e.target.closest('.name-link');
    if (!link) return;
    e.preventDefault();
    if (!document.getElementById('modal').classList.contains('hidden') && !closeModal()) return; // 入力中なら閉じる前の確認を出す
    openStaffDetail(link.dataset.staff);
  });
  document.getElementById('staff-fy-only').onchange = renderStaff;
  document.getElementById('btn-staff-add').onclick = () => openStaffForm(null);
  document.getElementById('btn-staff-import').onclick = () => openInlineImport('staff');
  document.getElementById('btn-newhire-global').onclick = startNewHire;
  document.getElementById('btn-retire-global').onclick = openRetirePicker;
  document.getElementById('home-shutoku-done').onchange = renderShutokuList;
  document.getElementById('staff-search').oninput = renderStaff;

  document.getElementById('btn-appoint-add').onclick = () => openAppointForm(null);
  document.getElementById('btn-appoint-import').onclick = () => openInlineImport('appoint');
  document.getElementById('btn-appoint-next').onclick = () => window.activateTab('reappoint');
  document.getElementById('appoint-asof-today').onclick = () => { document.getElementById('appoint-asof').value = ''; renderAppointments(); };
  // 数字の連続入力をまとめ、検索解除は待たせない。入力中のかな変換は確定時に反映。
  let appointSearchTimer = null;
  const scheduleAppointmentSearch = (event) => {
    clearTimeout(appointSearchTimer);
    if (event.isComposing) return;
    if (!event.target.value) renderAppointments();
    else appointSearchTimer = setTimeout(renderAppointments, 45);
  };
  const appointSearch = document.getElementById('appoint-search');
  appointSearch.addEventListener('input', scheduleAppointmentSearch);
  appointSearch.addEventListener('compositionend', scheduleAppointmentSearch);
  ['appoint-status-filter', 'appoint-kubun-filter', 'appoint-asof', 'appoint-issue-only'].forEach((id) => {
    document.getElementById(id).addEventListener('change', renderAppointments);
  });
  document.getElementById('btn-appoint-export').onclick = openAppointExport;

  document.getElementById('eval-missing-only').onchange = renderEvaluations;
  document.getElementById('btn-eval-export').onclick = () => {
    const fy = currentFy();
    const items = DATA.settings.evalItems;
    const rows = [['職員番号', '氏名', '年度', ...items, '総合評価', '再度の任用の可否（年目）', '本人の希望', '退職の意向', '評価者', '評価日', '所見']];
    DATA.evaluations.filter((e) => Number(e.fiscalYear) === fy).forEach((e) => {
      const s = staffById(e.staffId) || {};
      rows.push([s.number || '', s.name || '', C.fyLabel(fy), ...items.map((it) => (e.items || {})[it] || ''), e.overall || '', eligLabelFor(e.staffId, fy), e.wish ? C.WISH_LABEL[e.wish] : '未回答', e.retireIntent ? e.retireText || 'あり' : '', e.evaluator || '', e.evaluatedAt || '', e.comment || '']);
    });
    writeWorkbook(`人事評価_${C.fyLabel(fy)}_${stamp()}.xlsx`, [{ name: '人事評価', rows }]);
  };

  document.getElementById('btn-exam-add').onclick = () => openExamForm(null);
  document.getElementById('intent-filter').onchange = renderIntent;
  document.getElementById('btn-intent-export').onclick = exportIntent;
  document.getElementById('btn-intent-import').onclick = () => openInlineImport('hyoka');
  document.getElementById('btn-intent-reply').onclick = () => openShokaiReplyImport();
  document.getElementById('btn-intent-shokai').onclick = openShokaiZip;
  document.getElementById('btn-recruit-add').onclick = () => openRecruitForm(null);
  document.getElementById('btn-recruit-export').onclick = exportRecruit;
  document.getElementById('btn-recruit-boshu').onclick = openBoshuList;
  document.getElementById('btn-reappoint-register').onclick = registerReappoint;
  document.getElementById('btn-reappoint-export').onclick = exportReappoint;
  document.getElementById('retire-filter').onchange = renderRetire;
  document.getElementById('btn-retire-export').onclick = exportRetire;
  document.getElementById('btn-yearend-reset').onclick = resetYearEndDates;
  let kamokuSearchTimer = null;
  document.getElementById('kamoku-search').oninput = () => { clearTimeout(kamokuSearchTimer); kamokuSearchTimer = setTimeout(renderKamoku, 200); };
  document.getElementById('btn-kamoku-add').onclick = () => openKamokuForm(null);
  document.getElementById('btn-kamoku-copy').onclick = copyKamokuFromPrev;
  document.getElementById('btn-kamoku-export').onclick = exportKamoku;
  document.getElementById('kamoku-file').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const wb = await readWorkbook(file);
      // 見出しのあるシートを探す
      const name = wb.SheetNames.find((n) => !C.parseKamoku(sheetRows(wb.Sheets[n])).error) || wb.SheetNames[0];
      startKamokuImport(sheetRows(wb.Sheets[name]), file.name);
    } catch (err) {
      alert(`ファイルを読み込めませんでした：${err.message}`);
    }
  };
  document.getElementById('btn-yearend-export').onclick = exportYearEnd;

  document.getElementById('import-file').onchange = onImportFile;
  bindPasteBox();
  document.getElementById('import-kind').onchange = renderImportPreview;
  document.getElementById('import-sheet').onchange = renderImportPreview;
  document.getElementById('import-create-staff').onchange = renderImportPreview;
  syncCreateStaffUi(document.getElementById('import-kind').value);
  document.getElementById('btn-import-template').onclick = downloadImportTemplate;

  document.getElementById('btn-backup').onclick = doBackup;
  document.getElementById('btn-header-backup').onclick = doBackup;
  document.getElementById('salary-file').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) startSalaryImportFile(f); };
  renderBackupFolder();
  // Ctrl＋S でバックアップ（ブラウザの「名前を付けて保存」の代わり）
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's') { e.preventDefault(); doBackup(); }
  });
  document.getElementById('restore-file').onchange = (e) => { if (e.target.files[0]) doRestore(e.target.files[0]); e.target.value = ''; };
  document.getElementById('btn-export-all').onclick = exportAll;
  document.getElementById('btn-settings-save').onclick = saveSettings;
  document.getElementById('set-showExamTab').onchange = (e) => {
    DATA.settings.showExamTab = e.target.checked;
    if (!saveData()) { DATA.settings.showExamTab = !e.target.checked; e.target.checked = !e.target.checked; applyExamTabVisibility(); return; }
    showToast(e.target.checked ? '「採用試験」タブを表示しました（評価のグループ）。' : '「採用試験」タブを表示しないようにしました（データは残っています）。');
  };
  document.getElementById('btn-clear-all').onclick = () => {
    if (!confirm('この端末に保存されているデータをすべて消去します。バックアップは保存しましたか？')) return;
    if (!confirm('本当に消去しますか？元に戻せません。')) return;
    DATA = C.emptyData();
    reappointUnchecked.clear();
    saveData();
    renderSettings();
    showToast('データを消去しました。');
  };

  window.addEventListener('afterprint', () => { document.getElementById('print-area').innerHTML = ''; });

  renderSettings();
  renderAll();
}

document.addEventListener('DOMContentLoaded', lockTab);
