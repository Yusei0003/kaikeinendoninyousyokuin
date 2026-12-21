'use strict';

/* ============================================================
 * 会計年度任用職員 一元管理システム — 計算・判定ロジック
 * 画面（app.js）から独立させ、Node.js でもテストできるようにしている。
 *
 * 根拠法令の区分
 *   【国】地方公務員法 第22条の2（会計年度任用職員の採用の方法等）
 *   【市】陸前高田市会計年度任用職員の給与等に関する条例・規則
 *   【市】総務課マニュアル「会計年度任用職員の概要」（R3.3.29作成・R5.3.31改定）
 *         以下「市マニュアル」。章番号はこのマニュアルのもの。
 *   【市】総務課職員係「申送事項」（年間スケジュール・手続き）
 * 法令の条文原文は取得できていないため、判定の閾値はすべて設定値として
 * 外出しし、「根拠法令」タブで条文を貼り付けて確認する。
 * ============================================================ */

(function (root) {
  const APPOINT_TYPE_LABEL = {
    part: 'パートタイム（第22条の2第1項第1号）',
    full: 'フルタイム（第22条の2第1項第2号）',
  };
  const APPOINT_TYPE_SHORT = { part: 'パート', full: 'フル' };
  const RECRUIT_LABEL = { public: '公募', reappoint: '再度の任用（公募によらない）' };
  const PAY_TYPE_LABEL = { monthly: '月額', daily: '日額', hourly: '時間額' };
  const EXAM_METHOD_LABEL = { competitive: '競争試験', selection: '選考' };
  const RESULT_LABEL = { pending: '未判定', pass: '合格', fail: '不合格', decline: '辞退' };
  const RECOMMEND_LABEL = { yes: '再度の任用可', hold: '要検討', no: '再度の任用不可', '': '未入力' };
  const WISH_LABEL = { yes: '希望する', no: '希望しない', '': '未確認' };
  // 旧版の「作成・送付」済みから本人の希望は推定しない。
  const RETIRE_PROCS = [
    { key: 'jinji', label: '人事sys' },
    { key: 'rireki', label: '履歴シス' },
    { key: 'soshitsu', label: '雇用・社保' },
    { key: 'rishoku', label: '離職票の送付' },
  ];
  function retirementProgress(a) {
    const checks = a.retireProcs || {};
    const requested = a.rishokuWish === 'yes';
    const pending = !requested && a.rishokuWish !== 'no';
    const tasks = RETIRE_PROCS.filter((p) => p.key !== 'rishoku' || requested);
    const done = tasks.filter((p) => checks[p.key]).length;
    const status = pending ? '希望未確認' : requested ? (checks.rishoku ? '送付済み' : '希望あり・未送付') : '希望なし';
    return { done, total: tasks.length, status, pending, complete: !pending && done === tasks.length };
  }
  /** 退職手続きの件数の表示（画面・Excel）。希望未確認は基本3項目が済んでも完了に見せない */
  function retirementProgressText(a) {
    const p = retirementProgress(a);
    if (!p.pending) return `${p.done}/${p.total}`;
    return p.done === p.total ? '基本3件済・希望確認待ち' : `基本${p.done}/${p.total}済・希望確認待ち`;
  }
  /**
   * 退職登録済みの任用で直すところ（なければ null）。
   * focus：退職の編集画面で移る欄（'rishokuWish'＝離職票の送付希望／手続きのキー）、text：短い案内
   */
  function retirementTodo(a) {
    if (!a || !a.retireType) return null;
    const checks = a.retireProcs || {};
    const items = [];
    if (retirementProgress(a).pending) items.push({ focus: 'rishokuWish', text: '離職票の希望を確認' });
    else if (a.rishokuWish === 'yes' && !checks.rishoku) items.push({ focus: 'rishoku', text: '離職票を送付（希望あり）' });
    const left = RETIRE_PROCS.filter((p) => p.key !== 'rishoku' && !checks[p.key]);
    if (left.length) items.push({ focus: left[0].key, text: `未済：${left.map((p) => p.label).join('・')}` });
    return items.length ? { focus: items[0].focus, text: items.map((x) => x.text).join('／') } : null;
  }
  /**
   * 画面上部の知らせ：退職手続きが残っている退職者（退職日が1年前以降、または未入力。取消の任用は除く）。
   * 退職日が近い・過ぎている順。items：この人に要る手続き（離職票は本人が希望したときだけ）と済みかどうか
   */
  function retireTodoList(data, today) {
    const from = addDaysISO(today, -365);
    return (data.appointments || [])
      .filter((a) => a.status !== 'canceled' && a.retireType && (!parseISO(a.retireDate) || a.retireDate >= from) && retirementTodo(a))
      .map((a) => {
        const checks = a.retireProcs || {};
        const p = retirementProgress(a);
        const items = RETIRE_PROCS.filter((x) => x.key !== 'rishoku' || a.rishokuWish === 'yes').map((x) => ({ key: x.key, label: x.label, done: !!checks[x.key] }));
        const date = parseISO(a.retireDate) ? a.retireDate : '';
        return { appt: a, items, wishPending: p.pending, left: items.filter((x) => !x.done).length + (p.pending ? 1 : 0),
          date, passed: !!date && date < today, daysLeft: date ? Math.round((parseISO(date) - parseISO(today)) / 86400000) : null };
      })
      .sort((x, y) => (x.date || '9999') < (y.date || '9999') ? -1 : (x.date || '9999') > (y.date || '9999') ? 1 : 0);
  }
  /**
   * 退職手続きのチェックの保存値：保存済み（旧版の項目を含む）に、表示中の欄、この画面で明示的に変えた欄（隠した欄も）の順に重ねる。
   * 希望だけ変えたときは保存済みの実績を残し、送付済みを外してから希望しないにしたときは外したままにする。
   */
  function mergeRetireProcs(saved, shown, touched) {
    return { ...(saved || {}), ...(shown || {}), ...(touched || {}) };
  }

  const RETIRE_LABEL = { expiry: '任期満了', resign: '自己都合退職', other: 'その他の退職' };

  const DEFAULT_SETTINGS = {
    // 常勤職員の1週間当たりの通常の勤務時間（市マニュアル第Ⅰ章2：週38.75時間）
    fullTimeWeeklyHours: 38.75,
    // 公募によらない再度の任用の上限回数（市マニュアル第Ⅷ章2：原則連続2回・最長3会計年度）
    reappointLimit: 2,
    // 採用試験（試験・選考の点数管理）タブを表示するか。総務課は点数の取りまとめをしないため、既定は表示しない
    showExamTab: false,
    // この時間以上・フル未満のパートは勤務時間設定の説明が必要（市マニュアル第Ⅱ章2：週35時間以上）
    explainHoursFrom: 35,
    // 報酬の算定式の除数（市マニュアル第Ⅲ章2）
    dailyDivisor: 21,
    hourlyDivisor: 162.75,
    // 期末手当の支給要件（市マニュアル第Ⅳ章10：任用期間6か月以上かつ週15時間30分以上）
    bonusMinMonths: 6,
    bonusMinWeeklyHours: 15.5,
    // 社会保険（市マニュアル第Ⅶ章1：週29時間以上は共済組合（短期）及び厚生年金）
    socialInsHours: 29,
    // 雇用保険（市マニュアル第Ⅶ章2：週20時間以上かつ31日以上の雇用見込み）
    empInsHours: 20,
    // フルタイムの切替時期：必要日数以上勤務した月が引き続きこの月数を超えたとき
    // 退職手当は6月超（岩手県市町村総合事務組合 市町村職員退職手当支給条例第2条）、
    // 共済組合は12月超（【国】地方公務員等共済組合法。共済組合の事務手引き p.8）
    taishuMonths: 6,
    kyosaiMonths: 12,
    // 職員みなし日数（n＜20の月は18−(20−n)日）を適用する最初の月。それより前の月は一律18日
    minashiFrom: '2023-01',
    // 年末年始（12/29〜1/3）を勤務を要しない日に含めるか（資料に記載がないため既定は含めない）
    yearEndExcluded: false,
    // 健康診断・ストレスチェック（市マニュアル第Ⅶ章4：任用1年かつ週29時間以上）
    healthCheckHours: 29,
    // 年休：週4日以内でも週この時間以上なら「5日以上」の区分（年次休暇の規定のただし書）
    leaveFullColumnHours: 29,
    // 年休：表で付与するのは任期がこの月数以上の職員（市マニュアル第Ⅴ章1：6月以上の任期の職員）
    leaveMinTermMonths: 6,
    // 任期満了の何日前から一覧に警告表示するか
    expiryAlertDays: 60,
    // 評価段階（上位から）
    gradeScale: ['S', 'A', 'B', 'C', 'D'],
    // 次年度の再度の任用案で「推薦」とする総合評価
    reappointGrades: ['S', 'A', 'B'],
    // 評価項目（能力評価・業績評価に加えて任意に追加できる）
    evalItems: ['能力評価', '業績評価'],
    // 条件付採用期間（月）。原文確認のうえ設定する。
    probationMonths: 1,
    // 前回バックアップから何日経過したら警告するか
    backupReminderDays: 7,
    orgName: '陸前高田市',
  };

  /* ------------------------------------------------------------
   * 日付
   * ------------------------------------------------------------ */
  function toISO(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
  // 同じ日付の文字列を何度も読むので、読んだ結果（時刻の数値）を覚えておく。返すのは毎回新しい Date（呼び出し側が変更しても影響しない）
  const isoCache = new Map();
  function parseISO(s) {
    if (!s || typeof s !== 'string') return null;
    const hit = isoCache.get(s);
    if (hit !== undefined) return hit === null ? null : new Date(hit);
    let dt = null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
      const [y, m, d] = s.split('-').map(Number);
      dt = new Date(y, m - 1, d);
      if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) dt = null;
    }
    if (isoCache.size > 20000) isoCache.clear();
    isoCache.set(s, dt ? dt.getTime() : null);
    return dt;
  }
  function diffDays(a, b) {
    const MS = 24 * 60 * 60 * 1000;
    return Math.round((parseISO(b) - parseISO(a)) / MS);
  }
  function addDaysISO(s, n) {
    const d = parseISO(s);
    d.setDate(d.getDate() + n);
    return toISO(d);
  }
  /** 月を加算。月末を超える場合はその月の末日に丸める。 */
  function addMonthsISO(s, n) {
    const d = parseISO(s);
    const day = d.getDate();
    const r = new Date(d.getFullYear(), d.getMonth() + n, 1);
    const last = new Date(r.getFullYear(), r.getMonth() + 1, 0).getDate();
    r.setDate(Math.min(day, last));
    return toISO(r);
  }
  /** 会計年度（4月始まり） */
  function fiscalYearOf(s) {
    const d = parseISO(s);
    return d.getMonth() + 1 >= 4 ? d.getFullYear() : d.getFullYear() - 1;
  }
  function fiscalYearStart(fy) { return `${fy}-04-01`; }
  function fiscalYearEnd(fy) { return `${fy + 1}-03-31`; }

  /** 和暦表記（令和のみ対応。それ以前は西暦表記） */
  function warekiYear(y) {
    if (y >= 2019) return y === 2019 ? '令和元' : `令和${y - 2018}`;
    return `${y}`;
  }
  function fyLabel(fy) { return `${warekiYear(fy)}年度`; }
  /** 元号（令和：2019/5/1〜、平成：1989/1/8〜、昭和：1926/12/25〜） */
  function eraOf(d) {
    const iso = toISO(d);
    const y = d.getFullYear();
    if (iso >= '2019-05-01') return { name: '令和', code: 'R', year: y - 2018 };
    if (iso >= '1989-01-08') return { name: '平成', code: 'H', year: y - 1988 };
    if (iso >= '1926-12-25') return { name: '昭和', code: 'S', year: y - 1925 };
    return null;
  }
  function formatDateJa(s) {
    const d = parseISO(s);
    if (!d) return '';
    const e = eraOf(d);
    const md = `${d.getMonth() + 1}月${d.getDate()}日`;
    if (!e) return `${d.getFullYear()}年${md}`;
    return `${e.name}${e.year === 1 ? '元' : e.year}年${md}`;
  }

  function uid(prefix) {
    return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  }

  /* ------------------------------------------------------------
   * データ
   * ------------------------------------------------------------ */
  function emptyData() {
    return {
      version: 1,
      staff: [],
      appointments: [],
      evaluations: [],
      exams: [],
      applicants: [],
      recruitPositions: [],
      kamoku: [],
      salaryTables: [],
      recruitDecisions: {},
      legalTexts: {},
      yearEnd: {},
      switchDone: {},
      boshu: { profiles: {}, years: {} },
      settings: JSON.parse(JSON.stringify(DEFAULT_SETTINGS)),
      lastBackupAt: null,
    };
  }
  /** 読み込んだデータ（古い版・一部欠損を含む）を現在の形に揃える */
  function normalizeData(raw) {
    const base = emptyData();
    if (!raw || typeof raw !== 'object') return base;
    const out = { ...base, ...raw };
    if (!raw.recruitDecisions || typeof raw.recruitDecisions !== 'object') out.recruitDecisions = {};
    for (const k of ['staff', 'appointments', 'evaluations', 'exams', 'applicants', 'recruitPositions', 'kamoku', 'salaryTables']) {
      if (!Array.isArray(out[k])) out[k] = [];
    }
    // 会計年度任用職員以外（区分名が入っていて別の区分）の職員は扱わない
    const others = new Set(out.staff.filter((s) => s.category && !isMeiboTarget(s.category)).map((s) => s.id));
    if (others.size) {
      out.staff = out.staff.filter((s) => !others.has(s.id));
      out.appointments = out.appointments.filter((a) => !others.has(a.staffId));
      out.evaluations = out.evaluations.filter((e) => !others.has(e.staffId));
    }
    out.settings = { ...base.settings, ...(raw.settings || {}) };
    out.legalTexts = { ...(raw.legalTexts || {}) };
    if (!raw.yearEnd || typeof raw.yearEnd !== 'object') out.yearEnd = {};
    if (!raw.switchDone || typeof raw.switchDone !== 'object') out.switchDone = {};
    if (!raw.boshu || typeof raw.boshu !== 'object') out.boshu = { profiles: {}, years: {} };
    else out.boshu = { profiles: { ...(raw.boshu.profiles || {}) }, years: { ...(raw.boshu.years || {}) } };
    return out;
  }

  /* ------------------------------------------------------------
   * 任用の判定
   * ------------------------------------------------------------ */
  function appointmentsOfStaff(data, staffId) {
    const idx = scopedStaffIndex(data);
    if (idx) return (idx.get(staffId) || []).slice();
    return data.appointments
      .filter((a) => a.staffId === staffId)
      .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  }
  /*
   * 職員ごとの任用の索引：画面を描く・一覧を作るなど、データを変えない計算の間だけ使う（終わったら捨てる）。
   * 任用が多いと「その職員の任用を探す」を何千回も繰り返すため。計算の途中で任用の数が変わったら使わない。
   */
  let staffIndexScope = null;
  function scopedStaffIndex(data) {
    const sc = staffIndexScope;
    return sc && sc.data === data && sc.apps === data.appointments && sc.len === data.appointments.length ? sc.byStaff : null;
  }
  function scopedStaffOfId(data) {
    const sc = staffIndexScope;
    return scopedStaffIndex(data) ? sc.staffOfId : null;
  }
  function withStaffIndex(data, fn) {
    if (!data || !Array.isArray(data.appointments) || (staffIndexScope && staffIndexScope.data === data)) return fn();
    const byStaff = new Map();
    const staffOfId = new Map(); // 任用ID → 職員ID
    for (const a of data.appointments) {
      let l = byStaff.get(a.staffId);
      if (!l) byStaff.set(a.staffId, (l = []));
      l.push(a);
      staffOfId.set(a.id, a.staffId);
    }
    for (const l of byStaff.values()) l.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
    const prev = staffIndexScope;
    staffIndexScope = { data, apps: data.appointments, len: data.appointments.length, byStaff, staffOfId };
    try { return fn(); } finally { staffIndexScope = prev; }
  }
  /**
   * 1件だけ差し替えた仮のデータ（tmp：data の任用から rec と同じIDを除いて rec を足したもの）の索引を、
   * data の索引から作る（その職員の分だけ作り直す）。data の索引がなければ、そのまま計算する。
   */
  function withDerivedIndex(data, tmp, rec, fn) {
    const base = scopedStaffIndex(data);
    if (!base) return fn();
    const ofId = scopedStaffOfId(data);
    // 写しは作らず、変わった職員の分だけを上に重ねる（ほかの職員は data の索引をそのまま使う）
    const over = new Map();
    // 同じIDの任用が別の職員の下にあれば（職員を変えた編集）、そこから外す
    const was = ofId.get(rec.id);
    if (was != null && was !== rec.staffId) over.set(was, (base.get(was) || []).filter((a) => a.id !== rec.id));
    over.set(rec.staffId, (base.get(rec.staffId) || []).filter((a) => a.id !== rec.id).concat([rec])
      .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0)));
    const byStaff = { get: (sid) => (over.has(sid) ? over.get(sid) : base.get(sid)) };
    const staffOfId = { get: (id) => (id === rec.id ? rec.staffId : ofId.get(id)) };
    const prev = staffIndexScope;
    staffIndexScope = { data: tmp, apps: tmp.appointments, len: tmp.appointments.length, byStaff, staffOfId };
    try { return fn(); } finally { staffIndexScope = prev; }
  }

  /** 条件付採用期間の終了日（原文確認前の設定値ベース） */
  function probationEnd(appt, settings) {
    const months = Number(settings.probationMonths);
    if (!appt.start || !months) return '';
    return addDaysISO(addMonthsISO(appt.start, months), -1);
  }

  /**
   * 任用の時点で「公募によらない再度の任用」が何回連続しているかを数える。
   * 同じ職員の任用を年度順に並べ、直近の「公募」以降の再度の任用を数える。
   * 任用一覧の「会計年度（何年目）」が入っている任用はその値を正とする（年目−1回）。
   * 同一年度内の任期の更新は再度の任用に数えない。
   */
  function staffOf(data, id) { return (data.staff || []).find((s) => s.id === id) || null; }
  /** 年数確認データで取り込んだ「会計年度任用年数」（職員ごと・年度ごと） */
  function cycleYearFromStaff(data, a) {
    const st = staffOf(data, a.staffId);
    if (!st || !st.cycleYears || !parseISO(a.start)) return 0;
    return Number(st.cycleYears[fiscalYearOf(a.start)]) || 0;
  }
  /** 任用に明示された3年周期の年目（任用の入力 → 年数確認データの順） */
  function explicitCycleYear(data, a) {
    return Number(a.yearInService) > 0 ? Number(a.yearInService) : cycleYearFromStaff(data, a);
  }
  function consecutiveReappointCount(data, staffId, uptoAppt) {
    const list = appointmentsOfStaff(data, staffId).filter((a) => a.status !== 'canceled' && (!uptoAppt || a.id !== uptoAppt.id));
    if (uptoAppt) list.push(uptoAppt);
    list.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
    let count = 0;
    let lastFy = null;
    for (const a of list) {
      const fy = a.fiscalYear != null && a.fiscalYear !== '' ? Number(a.fiscalYear) : fiscalYearOf(a.start);
      const ey = explicitCycleYear(data, a);
      if (ey > 0) count = ey - 1;
      else if (a.recruitMethod === 'public') count = 0;
      else if (a.recruitMethod === 'reappoint' && fy !== lastFy) count += 1;
      lastFy = fy;
      if (uptoAppt && a.id === uptoAppt.id) break;
    }
    return count;
  }
  /**
   * 公募が必要になる会計年度。
   * 採用月にかかわらず採用した年度を1年目と数え、毎年4月の再度の任用（更新）は連続2回まで。
   * 例：R5.11採用・R5.4採用とも R5①・R6②・R7③ → R8.4に公募が必要。
   */
  function publicRecruitFy(data, appt, settings) {
    const limit = settings.reappointLimit;
    if (limit == null || limit === '' || !parseISO(appt.start)) return null;
    return fiscalYearOf(appt.start) + Number(limit) + 2 - yearInServiceOf(data, appt);
  }
  /** 公募から数えて何年目（会計年度）の任用か */
  function yearInServiceOf(data, appt) {
    const ey = explicitCycleYear(data, appt);
    if (ey > 0) return ey;
    if (!appt.staffId) return 1;
    return consecutiveReappointCount(data, appt.staffId, appt) + 1;
  }

  /* ------------------------------------------------------------
   * 任用一覧の区分・給与・保険の判定（市マニュアル）
   * ------------------------------------------------------------ */
  const KUBUN_LABEL = { full: 'フル', part_monthly: 'パート(月額)', part_daily: 'パート(日額)', part_hourly: 'パート(時間額)' };
  function kubunOf(a) { return a.type === 'full' ? 'full' : `part_${a.payType || 'monthly'}`; }
  function applyKubun(rec, kubun) {
    if (kubun === 'full') { rec.type = 'full'; rec.payType = 'monthly'; }
    else { rec.type = 'part'; rec.payType = String(kubun).replace('part_', '') || 'monthly'; }
    return rec;
  }
  /** 「年目・任用意向」の対象：フルタイム・パート（月額）だけ（日額・時間額は対象外） */
  const INTENT_KUBUN = ['full', 'part_monthly'];
  function isIntentTarget(a) { return INTENT_KUBUN.includes(kubunOf(a)); }
  function hoursOf(a) { const h = Number(a.weeklyHours); return a.weeklyHours !== '' && a.weeklyHours != null && h > 0 ? h : null; }

  /** 任用期間の月数（端数切捨て）。例：4/1〜3/31＝12、4/1〜9/30＝6 */
  function termMonths(a) {
    if (!parseISO(a.start) || !parseISO(a.end)) return null;
    const s = parseISO(a.start);
    const e = parseISO(addDaysISO(a.end, 1));
    let m = (e.getFullYear() - s.getFullYear()) * 12 + (e.getMonth() - s.getMonth());
    if (e.getDate() < s.getDate()) m -= 1;
    return m;
  }

  /** 給料・報酬額の算定（市マニュアル第Ⅲ章。1円未満切捨て） */
  function calcPay(a, settings) {
    const base = Number(a.baseAmount);
    if (!(base > 0)) return null;
    const fl = (x) => Math.floor(x + 1e-9);
    if (a.type === 'full') return fl(base);
    if (a.payType === 'monthly') { const h = hoursOf(a); return h ? fl((base * h) / Number(settings.fullTimeWeeklyHours)) : null; }
    if (a.payType === 'daily') return fl(base / Number(settings.dailyDivisor));
    if (a.payType === 'hourly') return fl(base / Number(settings.hourlyDivisor));
    return null;
  }
  /** 給料・報酬の支給日（市マニュアル第Ⅲ章3） */
  function expectedPayDay(a) {
    return a.type === 'full' || a.payType === 'monthly' ? '毎月21日' : '翌月21日';
  }
  /** 期末手当の支給の有無（市マニュアル第Ⅳ章10）。判定できなければ null */
  function bonusEligibility(a, settings) {
    const h = hoursOf(a);
    const m = termMonths(a);
    if (m == null) return null;
    if (m < Number(settings.bonusMinMonths)) return '無';
    if (h == null) return null;
    return h >= Number(settings.bonusMinWeeklyHours) ? '有' : '無';
  }

  /**
   * 勤続（継続勤務）の開始日。公募で採用し直しても、任用が切れ目なく続いていれば通算する。
   * （公募の判断に使う3年周期の年目 yearInServiceOf とは別に数える）
   *  - 同じ職員の任用を、前の任期の翌日に始まるものを切れ目なしとしてさかのぼる。
   *  - さかのぼった中に「勤続開始日」の入力（overrideKey）があればそれを使う。
   *  - さかのぼった先がその職員の最初の任用（それより前の履歴がない）で、職員名簿の採用日（最初に採用された日）が
   *    それより前なら、採用日から通算する（source: 'roster'）。途中で途切れていれば「勤続開始日」を入力する。
   *  - 採用日もない場合、最も古い任用が4月1日開始なら、その3年周期の年目の分だけ4月1日にさかのぼって推定する。
   * fullOnly：フルタイムの任用だけをたどる（退手・共済の切替用。名簿の採用日はフルかどうか分からないため使わない）
   * 戻り値：{ date, estimated, manual, source: 'manual'|'history'|'roster'|'estimate' }
   */
  function serviceStartOf(data, appt, fullOnly) {
    if (!parseISO(appt.start)) return null;
    const key = fullOnly ? 'fullTimeStart' : 'serviceStart';
    const list = appointmentsOfStaff(data, appt.staffId)
      .filter((a) => a.status !== 'canceled' && a.id !== appt.id && (!fullOnly || a.type === 'full'));
    let cur = appt;
    for (;;) {
      if (parseISO(cur[key])) return { date: cur[key], estimated: false, manual: true, source: 'manual' };
      const dayBefore = addDaysISO(cur.start, -1);
      const prev = list.find((a) => a.end === dayBefore);
      if (!prev) break;
      cur = prev;
    }
    // 人事システムの任用（在職期間）があれば、それで切れ目なく続く期間の開始日を使う
    const emp = employmentChainStart(staffOf(data, appt.staffId), appt.start, fullOnly);
    if (emp) return { date: emp, estimated: false, manual: false, source: 'jinji' };
    if (!fullOnly) {
      const staff = (data.staff || []).find((x) => x.id === appt.staffId);
      const earlier = appointmentsOfStaff(data, appt.staffId).some((a) => a.status !== 'canceled' && a.id !== cur.id && a.start < cur.start);
      if (staff && parseISO(staff.hireDate) && staff.hireDate < cur.start && !earlier) {
        return { date: staff.hireDate, estimated: false, manual: false, source: 'roster' };
      }
    }
    // フルタイムの継続：直前に（フル以外の）任用が切れ目なくあれば、フルタイムはこの任用から（年目からは推定しない）
    if (fullOnly && appointmentsOfStaff(data, appt.staffId).some((a) => a.status !== 'canceled' && a.id !== cur.id && a.end === addDaysISO(cur.start, -1))) {
      return { date: cur.start, estimated: false, manual: false, source: 'history' };
    }
    const y = yearInServiceOf(data, cur);
    if (y > 1 && cur.start.slice(5) === '04-01') {
      return { date: fiscalYearStart(fiscalYearOf(cur.start) - (y - 1)), estimated: true, manual: false, source: 'estimate' };
    }
    return { date: cur.start, estimated: false, manual: false, source: 'history' };
  }
  /* ------------------------------------------------------------
   * 人事システムの任用（在職期間）：人事sys→ﾆ 任用 の検索結果
   * 1行＝1つの在職期間（区分が変わると別の行）。終了日が空欄なら継続中。
   * ------------------------------------------------------------ */
  function kubunFromText(v) {
    const t = String(v == null ? '' : v).normalize('NFKC');
    if (/フル/.test(t)) return 'full';
    if (/時間/.test(t)) return 'part_hourly';
    if (/日額/.test(t)) return 'part_daily';
    if (/月額|パート/.test(t)) return 'part_monthly';
    return '';
  }
  function sortedPeriods(staff, fullOnly) {
    return ((staff && staff.employment) || [])
      .filter((p) => parseISO(p.start) && (!fullOnly || p.kubun === 'full'))
      .slice().sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  }
  /** iso を含む在職期間から、前の期間の終了日の翌日に始まる期間を切れ目なくさかのぼった開始日 */
  function employmentChainStart(staff, iso, fullOnly) {
    const ps = sortedPeriods(staff, fullOnly);
    let cur = ps.find((p) => p.start <= iso && (!p.end || iso <= p.end));
    if (!cur) return null;
    for (;;) {
      const prev = ps.find((p) => p.end && addDaysISO(p.end, 1) === cur.start);
      if (!prev) break;
      cur = prev;
    }
    return cur.start;
  }
  /** 在職期間の一覧に、前の期間とのつながり（連続／空き日数）を付ける */
  function employmentTimeline(staff) {
    const ps = sortedPeriods(staff, false);
    return ps.map((p, i) => {
      const prev = ps[i - 1];
      const gap = prev && prev.end ? diffDays(prev.end, p.start) - 1 : null;
      return { ...p, gapDays: prev ? gap : null, continuous: prev ? gap === 0 : null };
    });
  }
  /** 人事システムの任用の行を取込用レコードに変換する */
  function parseJinjiNinyo(rows) {
    let headerRow = -1;
    const map = {};
    const tests = [
      ['number', (h) => h === '職員番号' || h === '番号'],
      ['name', (h) => h === '氏名'],
      ['kubun', (h) => h === '区分'],
      ['start', (h) => h === '開始日'],
      ['end', (h) => h === '終了日'],
      ['reason', (h) => h === '退職事由'],
      ['note', (h) => h === '備考'],
    ];
    for (let r = 0; r < Math.min(rows.length, 10); r++) {
      const hs = (rows[r] || []).map((h) => String(h == null ? '' : h).normalize('NFKC').replace(/\s/g, ''));
      if (!hs.includes('開始日') || !hs.includes('氏名')) continue;
      headerRow = r;
      hs.forEach((h, i) => { const hit = tests.find(([f, t]) => map[f] === undefined && t(h)); if (hit) map[hit[0]] = i; });
      break;
    }
    if (headerRow < 0) return { records: [], skipped: [], error: '「職員番号」「氏名」「区分」「開始日」「終了日」の見出しがある行が見つかりません。人事システムの任用の検索結果か確認してください。' };
    const get = (row, f) => (map[f] === undefined ? '' : row[map[f]]);
    const records = [];
    const skipped = [];
    for (let r = headerRow + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      if (!row.some((c) => c != null && c !== '')) continue;
      const name = cellText(get(row, 'name'));
      const start = excelValueToISO(get(row, 'start'));
      if (!name) { skipped.push({ row: r + 1, reason: '氏名が空欄' }); continue; }
      if (!start) { skipped.push({ row: r + 1, reason: '開始日が読み取れません' }); continue; }
      const reason = cellText(get(row, 'reason'));
      records.push({
        _row: r + 1,
        number: cellText(get(row, 'number')),
        name,
        kubunText: cellText(get(row, 'kubun')),
        kubun: kubunFromText(get(row, 'kubun')),
        start,
        end: excelValueToISO(get(row, 'end')),
        reason: reason === '未入力' ? '' : reason,
        note: cellText(get(row, 'note')),
      });
    }
    return { records, skipped, headerRow, map };
  }

  /* ------------------------------------------------------------
   * 年数確認データ（3年周期の何年目か）：番号・会計年度任用年数・身分・氏名・所属名・職名
   * ------------------------------------------------------------ */
  function parseNensu(rows) {
    let headerRow = -1;
    const map = {};
    const tests = [
      ['number', (h) => h === '番号' || h === '職員番号'],
      ['years', (h) => h.startsWith('会計年度任用年数') || h === '任用年数' || h === '年数'],
      ['kubun', (h) => h === '身分' || h === '区分'],
      ['name', (h) => h === '氏名'],
      ['dept', (h) => h === '所属名' || h === '所属'],
      ['title', (h) => h === '職名'],
    ];
    for (let r = 0; r < Math.min(rows.length, 10); r++) {
      const hs = (rows[r] || []).map((h) => String(h == null ? '' : h).normalize('NFKC').replace(/\s/g, ''));
      if (!hs.includes('氏名') || !hs.some((h) => h.includes('任用年数') || h === '年数')) continue;
      headerRow = r;
      hs.forEach((h, i) => { const hit = tests.find(([f, t]) => map[f] === undefined && t(h)); if (hit) map[hit[0]] = i; });
      break;
    }
    if (headerRow < 0) return { records: [], skipped: [], error: '「番号」「会計年度任用年数」「氏名」の見出しがある行が見つかりません。年数確認データか確認してください。' };
    const get = (row, f) => (map[f] === undefined ? '' : row[map[f]]);
    const records = [];
    const skipped = [];
    for (let r = headerRow + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      if (!row.some((c) => c != null && c !== '')) continue;
      const name = cellText(get(row, 'name'));
      const years = Number(String(get(row, 'years')).normalize('NFKC').replace(/[^0-9]/g, ''));
      if (!name) { skipped.push({ row: r + 1, reason: '氏名が空欄' }); continue; }
      if (!(years > 0)) { skipped.push({ row: r + 1, reason: '会計年度任用年数が読み取れません' }); continue; }
      records.push({
        _row: r + 1, number: cellText(get(row, 'number')), name, years,
        kubunText: cellText(get(row, 'kubun')), dept: cellText(get(row, 'dept')), title: cellText(get(row, 'title')),
      });
    }
    return { records, skipped, headerRow, map };
  }

  /** フルタイムとして継続して勤務している開始日（退手・共済の切替の起算日） */
  function fullTimeServiceStart(data, appt) {
    if (appt.type !== 'full') return null;
    return serviceStartOf(data, appt, true);
  }
  /* ------------------------------------------------------------
   * 常勤的非常勤職員の判定（共済組合員資格・退職手当）
   * 月ごとに「勤務を要する日数 n」（土日・祝日を除く）から必要日数（みなし日数）を求め、
   * 常勤の勤務時間以上勤務した日が必要日数以上ある月が引き続き何か月あるかで判定する。
   *   A 共済組合員資格：【国】地方公務員等共済組合法（共済組合の事務手引き p.8）… 引き続き12月を超えた者
   *   B 退職手当：岩手県市町村総合事務組合 市町村職員退職手当支給条例第2条 … 引き続いて6月を超える者
   * ------------------------------------------------------------ */
  function nthMonday(y, m, nth) {
    const first = new Date(y, m - 1, 1).getDay();
    return toISO(new Date(y, m - 1, 1 + ((8 - first) % 7) + 7 * (nth - 1)));
  }
  function shubunDay(y) {
    return Math.floor(23.2488 + 0.242194 * (y - 1980) - Math.floor((y - 1980) / 4));
  }
  const holidayCache = {};
  /** 国民の祝日・振替休日・国民の休日（その年の分）。特例の年（2020・2021年の移動など）は扱わない */
  function holidaysOf(y) {
    if (holidayCache[y]) return holidayCache[y];
    const p = (m, d) => toISO(new Date(y, m - 1, d));
    const base = [p(1, 1), nthMonday(y, 1, 2), p(2, 11), p(3, shunbunDay(y)), p(4, 29), p(5, 3), p(5, 4), p(5, 5),
      nthMonday(y, 7, 3), p(8, 11), nthMonday(y, 9, 3), p(9, shubunDay(y)), nthMonday(y, 10, 2), p(11, 3), p(11, 23)];
    if (y >= 2020) base.push(p(2, 23));
    else if (y <= 2018) base.push(p(12, 23));
    const set = new Set(base);
    // 振替休日：日曜の祝日の後の最初の平日（祝日でない日）
    for (const h of base) {
      if (parseISO(h).getDay() !== 0) continue;
      let n = addDaysISO(h, 1);
      while (set.has(n)) n = addDaysISO(n, 1);
      set.add(n);
    }
    // 国民の休日：前日と翌日が祝日の平日
    for (const h of [...set]) {
      const mid = addDaysISO(h, 1);
      if (!set.has(mid) && set.has(addDaysISO(h, 2)) && parseISO(mid).getDay() !== 0) set.add(mid);
    }
    holidayCache[y] = set;
    return set;
  }
  function isHoliday(iso) { return holidaysOf(parseISO(iso).getFullYear()).has(iso); }
  /** 勤務を要する日（土日・祝日を除く。設定により年末年始12/29〜1/3も除く） */
  function isWorkableDay(iso, settings = DEFAULT_SETTINGS) {
    const d = parseISO(iso);
    const dow = d.getDay();
    if (dow === 0 || dow === 6 || isHoliday(iso)) return false;
    if (settings.yearEndExcluded) {
      const m = d.getMonth() + 1;
      const day = d.getDate();
      if ((m === 12 && day >= 29) || (m === 1 && day <= 3)) return false;
    }
    return true;
  }
  /** その月の勤務を要する日（fromISO 以降に限ることもできる） */
  // 月ごとの勤務を要する日は、年・月・年末年始の設定だけで決まるので、1回計算したら覚えておく（同じ月を何千回も数えない）
  const workableDaysCache = new Map();
  function workableDays(y, m, settings, fromISO) {
    const key = `${y}-${m}-${(settings || DEFAULT_SETTINGS).yearEndExcluded ? 1 : 0}`;
    let all = workableDaysCache.get(key);
    if (!all) {
      all = [];
      for (let d = new Date(y, m - 1, 1); d.getMonth() === m - 1; d.setDate(d.getDate() + 1)) {
        const iso = toISO(d);
        if (isWorkableDay(iso, settings)) all.push(iso);
      }
      workableDaysCache.set(key, all);
    }
    return fromISO ? all.filter((iso) => iso >= fromISO) : all.slice();
  }
  /**
   * 必要日数（退職手当では「職員みなし日数」）：n≧20なら18日、n＜20なら18−(20−n)。
   * みなし日数は令和5年1月1日以降の月に適用し、それより前の月は一律18日。
   */
  function requiredDays(n, y, m, settings = DEFAULT_SETTINGS) {
    const from = String(settings.minashiFrom || '2023-01').slice(0, 7);
    const ym = `${y}-${String(m).padStart(2, '0')}`;
    if (n >= 20 || ym < from) return 18;
    return 18 - (20 - n);
  }
  /** 月の判定：勤務を要する日数・必要日数 */
  function monthRequirement(y, m, settings) {
    const n = workableDays(y, m, settings).length;
    return { n, required: requiredDays(n, y, m, settings) };
  }
  /**
   * 退職扱いの日：その月の勤務日数が必要日数に満たないことが客観的に明らかになった日。
   * absent：勤務しなかった（常勤の勤務時間に満たなかった）日のISO日付。満たせる場合は null。
   */
  function retirementDate(y, m, absent, settings) {
    const days = workableDays(y, m, settings);
    const req = requiredDays(days.length, y, m, settings);
    const off = new Set(absent || []);
    let done = 0;
    for (let i = 0; i < days.length; i++) {
      if (!off.has(days[i])) done++;
      if (done + (days.length - (i + 1)) < req) return days[i];
    }
    return null;
  }
  function ymAdd(ym, k) {
    const [y, m] = ym.split('-').map(Number);
    const d = new Date(y, m - 1 + k, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }
  /**
   * 連続の起算月：勤務開始月は、開始日から月末までの勤務を要する日数が必要日数以上なら数え、
   * 足りなければ翌月から数える（勤務を要する日はすべて常勤の勤務時間で勤務したものとみなす）。
   * 職員台帳の「要件を満たさなかった月」があれば、その翌月から数え直す。
   */
  function qualifyingStart(data, appt, startISO, settings) {
    const d = parseISO(startISO);
    const y = d.getFullYear();
    const m = d.getMonth() + 1;
    const { n, required } = monthRequirement(y, m, settings);
    const worked = workableDays(y, m, settings, startISO).length;
    const first = `${y}-${String(m).padStart(2, '0')}`;
    const counted = worked >= required;
    let ym = counted ? first : ymAdd(first, 1);
    const staff = (data.staff || []).find((s) => s.id === appt.staffId) || {};
    const unmet = (staff.unmetMonths || []).map((u) => String(u.month || u).slice(0, 7)).filter((u) => u >= ym).sort();
    const restart = unmet.length ? unmet[unmet.length - 1] : '';
    if (restart) ym = ymAdd(restart, 1);
    return { first, firstCounted: counted, firstWorked: worked, firstN: n, firstRequired: required, countFrom: ym, restartAfter: restart };
  }
  /** 引き続きN月を超えた日：起算月からN月の翌月1日 */
  function exceedDate(countFrom, months) {
    return `${ymAdd(countFrom, Number(months))}-01`;
  }

  /**
   * フルタイムの雇用保険→退職手当、共済組合（短期）→共済組合の切替日。
   * 必要日数以上勤務した月が引き続き6月（退手）・12月（共済）を超えた日＝起算月から6月・12月の翌月1日。
   * 例：R8.4.1採用 → 退手R8.10.1・共済R9.4.1。R8.1.15採用（1月は勤務日が足りない）→ 2月から数えて退手R8.8.1・共済R9.2.1。
   */
  function fullTimeSwitchDates(data, appt, settings) {
    const ss = fullTimeServiceStart(data, appt, settings);
    if (!ss) return null;
    const q = qualifyingStart(data, appt, ss.date, settings);
    return {
      serviceStart: ss.date,
      estimated: ss.estimated,
      ...q,
      taishu: exceedDate(q.countFrom, settings.taishuMonths),
      kyosai: exceedDate(q.countFrom, settings.kyosaiMonths),
    };
  }
  /** 切替の手続きを始める日：切替日の前月10日（例：7/1切替 → 6/10から） */
  function switchNoticeFrom(date) {
    const d = parseISO(date);
    return toISO(new Date(d.getFullYear(), d.getMonth() - 1, 10));
  }
  const SWITCH_LABEL = {
    kyosai: { before: '共済（短期）', after: '共済', basis: '【国】地方公務員等共済組合法（必要日数以上の月が引き続き12月を超えた日）' },
    taishu: { before: '雇用保険', after: '退職手当', basis: '【一部事務組合】市町村職員退職手当支給条例第2条（必要日数以上の月が引き続いて6月を超えた日）' },
  };
  /**
   * 手続きを始める時期に来ている切替（共済（短期）→共済、雇用保険→退手）。
   * 切替日の前月10日から表示し、「手続き済み」にするまで出し続ける（切替日を過ぎたら overdue）。
   * 同じ職員・同じ切替は1件にまとめる。
   */
  function switchAlerts(data, today, settings) {
    const out = new Map();
    const done = data.switchDone || {};
    for (const a of data.appointments) {
      if (a.status === 'canceled' || !a.start || a.type !== 'full') continue;
      const sw = fullTimeSwitchDates(data, a, settings);
      if (!sw) continue;
      for (const kind of ['kyosai', 'taishu']) {
        const date = sw[kind];
        // その任用の期間中（任期満了の翌日まで）に来る切替だけ
        if (date <= a.start || date > addDaysISO(a.end, 1)) continue;
        const key = `${a.staffId}|${kind}|${date}`;
        const from = switchNoticeFrom(date);
        if (today < from || out.has(key) || done[key]) continue;
        // 切替日から60日を過ぎたものは出さない
        if (diffDays(date, today) > 60) continue;
        // 切替日以降に始まる任用で、すでに切替後（共済・退手）になっていれば済んでいる
        const after = kind === 'kyosai' ? (x) => x.socialIns === '共済' : (x) => x.empIns === '退手';
        if (data.appointments.some((x) => x.staffId === a.staffId && x.status !== 'canceled' && x.start >= date && after(x))) continue;
        out.set(key, { key, kind, date, from, staffId: a.staffId, appt: a, ...SWITCH_LABEL[kind],
          daysLeft: diffDays(today, date), overdue: today >= date, estimated: sw.estimated });
      }
    }
    return [...out.values()].sort((x, y) => x.date.localeCompare(y.date));
  }
  /** 任用開始日時点の社会保険の目安（市マニュアル第Ⅶ章1）。sure=false は要件確認が必要 */
  function suggestSocialIns(data, appt, settings) {
    if (appt.type === 'full') {
      const sw = fullTimeSwitchDates(data, appt, settings);
      return { value: sw && sw.kyosai <= appt.start ? '共済' : '共済(短期)', sure: true };
    }
    const h = hoursOf(appt);
    if (h == null) return null;
    if (h >= Number(settings.socialInsHours)) return { value: '共済(短期)', sure: true };
    if (h >= 20) return { value: '共済(短期)', sure: false, note: '週20時間以上29時間未満：賃金月額8.8万円以上・雇用期間1年以上見込み・学生でない の要件を確認' };
    return { value: '無', sure: true };
  }
  /** 任用開始日時点の雇用保険／退職手当の目安（市マニュアル第Ⅶ章2） */
  function suggestEmpIns(data, appt, settings) {
    if (appt.type === 'full') {
      const sw = fullTimeSwitchDates(data, appt, settings);
      return { value: sw && sw.taishu <= appt.start ? '退手' : '雇用保険', sure: true };
    }
    const h = hoursOf(appt);
    if (h == null) return null;
    const days = parseISO(appt.start) && parseISO(appt.end) ? diffDays(appt.start, appt.end) + 1 : 0;
    return { value: h >= Number(settings.empInsHours) && days >= 31 ? '雇用保険' : '無', sure: true };
  }
  /**
   * 継続勤務年数（年休の表の行）：勤続開始日から任用の日までの年数。
   * 1年未満の端数は1年とみなす（年次休暇の規定）。勤続開始日当日の任用は「任用の日」（0）。
   * 例：R5.4.1から勤続 → R6.4.1は1年、R8.4.1は3年。R5.11.1から勤続 → R6.4.1は5か月の端数で1年。
   * 公募をまたいでも切れ目がなければ通算する。
   */
  function continuousServiceYears(data, appt) {
    const ss = serviceStartOf(data, appt, false);
    if (!ss) return null;
    const s0 = parseISO(ss.date);
    const s1 = parseISO(appt.start);
    if (s1 <= s0) return 0;
    let y = s1.getFullYear() - s0.getFullYear();
    if (s1.getMonth() < s0.getMonth() || (s1.getMonth() === s0.getMonth() && s1.getDate() < s0.getDate())) y -= 1;
    // 満y年の応当日より後なら端数あり → 1年とみなして切り上げ
    const anniversary = addMonthsISO(ss.date, y * 12);
    return anniversary < appt.start ? y + 1 : y;
  }
  // 年次休暇の日数表（市マニュアル第Ⅴ章1）。行：継続勤務年数0〜6以上、列：週5日以上・4日・3日・2日・1日
  const ANNUAL_LEAVE_TABLE = [
    [10, 7, 5, 3, 1],
    [11, 8, 6, 4, 2],
    [12, 9, 6, 4, 2],
    [14, 10, 8, 5, 2],
    [16, 12, 9, 6, 3],
    [18, 13, 10, 6, 3],
    [20, 15, 11, 7, 3],
  ];
  /** 年休の表の列（週の勤務日数、なければ任用期間の勤務日数から）。判定できなければ null、対象外は -1 */
  function annualLeaveColumn(appt, settings) {
    const wd = Number(appt.weeklyDays) || (appt.type === 'full' ? 5 : 0);
    // 月額パートで勤務日数が空欄：週29時間以上ならただし書で「5日以上」、29時間未満は勤務日数がないと決められない
    if (!wd && appt.type === 'part' && (appt.payType || 'monthly') === 'monthly' && !Number(appt.annualWorkDays)) {
      const h = hoursOf(appt);
      return h != null && h >= Number((settings || {}).leaveFullColumnHours || 29) ? 0 : null;
    }
    if (wd) {
      if (wd >= 5) return 0;
      // ただし書：週の勤務日が4日以内でも、週の勤務時間が29時間以上なら「5日以上」の区分
      const h = hoursOf(appt);
      if (h != null && h >= Number((settings || {}).leaveFullColumnHours || 29)) return 0;
      return 5 - Math.floor(wd);
    }
    const ad = Number(appt.annualWorkDays);
    if (!ad) return null;
    if (ad >= 217) return 0;
    if (ad >= 169) return 1;
    if (ad >= 121) return 2;
    if (ad >= 73) return 3;
    if (ad >= 48) return 4;
    return -1;
  }
  const LEAVE_GRANT_LABEL = {
    '': '自動（任期6月未満・時間額パートは付与しない、それ以外は付与する）',
    grant: '付与する（任期6月未満・時間額パートでも表で判定）',
    none: '付与しない',
  };
  /** 年休の表の列が決められない理由 */
  function leaveColumnMissingReason(appt, settings) {
    if (appt.type === 'part' && (appt.payType || 'monthly') === 'monthly') {
      const h = hoursOf(appt);
      const th = Number((settings || {}).leaveFullColumnHours || 29);
      return h == null ? `月額パートは週の勤務時間を入れてください（${th}時間未満なら「1週間の勤務日数」も）`
        : `週${h}時間（${th}時間未満）の月額パートは「1週間の勤務日数」を入れてください（例：週4日なら表の4日の欄）`;
    }
    return '週の勤務日数（または任用期間の勤務日数）が未入力';
  }
  /**
   * 年次休暇の付与の判定。前年度からの繰越分は含まない。
   *  - 任用ごとの「年休の付与」（leaveGrant）：自動／付与する／付与しない。
   *    自動では、任期6月未満（市マニュアル第Ⅴ章1：表は6月以上の任期の職員）と時間額パートは付与しない
   *    （必要な人は「付与する」にするか日数を手入力）、それ以外は付与する。
   *  - 日数は表（市マニュアル第Ⅴ章1）の、週の勤務日数（フルは5日。月額パートは週29時間以上なら5日以上の欄、
   *    29時間未満は勤務日数の入力が必要）または任用期間の勤務日数の欄
   *    ×継続勤務年数の行。
   * 戻り値：{ granted, days, reason }。days は付与しないとき 0、判定できないとき null。
   */
  function annualLeaveInfo(data, appt, settings) {
    const mode = appt.leaveGrant || '';
    if (mode === 'none') return { granted: false, days: 0, reason: '「付与しない」に設定' };
    if (mode === '' && appt.type === 'part' && appt.payType === 'hourly') {
      return { granted: false, days: 0, reason: '時間額パートのため付与しない（必要な場合は手入力）', defaultNone: true };
    }
    if (!parseISO(appt.start)) return { granted: true, days: null, reason: '任用期間が未入力' };
    // 任期6月未満は表の対象外（市マニュアル第Ⅴ章1：表は6月以上の任期の職員）。必要なら「付与する」か日数を手入力
    const minM = Number((settings || {}).leaveMinTermMonths ?? 6);
    const tm = termMonths(appt);
    if (mode === '' && tm != null && tm < minM) {
      return { granted: false, days: 0, reason: `任期が${tm}か月（${minM}月未満）のため付与しない（市マニュアル第Ⅴ章1：表は${minM}月以上の任期の職員）`, defaultNone: true, shortTerm: true };
    }
    const col = annualLeaveColumn(appt, settings);
    if (col == null) return { granted: true, days: null, reason: leaveColumnMissingReason(appt, settings), needDays: true };
    if (col < 0) return { granted: true, days: 0, reason: '任用期間の勤務日数が48日未満' };
    const years = Math.min(continuousServiceYears(data, appt) || 0, 6);
    return { granted: true, days: ANNUAL_LEAVE_TABLE[years][col], reason: '' };
  }
  function annualLeaveDays(data, appt, settings) {
    return annualLeaveInfo(data, appt, settings).days;
  }
  /** 健康診断・ストレスチェックの対象（市マニュアル第Ⅶ章4） */
  function healthCheckRequired(appt, settings) {
    const h = hoursOf(appt);
    const m = termMonths(appt);
    return h != null && m != null && m >= 12 && h >= Number(settings.healthCheckHours);
  }
  function normInsText(v) {
    return String(v == null ? '' : v).normalize('NFKC').replace(/\s/g, '');
  }

  /**
   * 任用1件を検査し、問題点の一覧を返す。
   * level: 'error'（登録不可）／'warn'（要確認）
   */
  function validateAppointment(appt, data, settings) {
    const issues = [];
    const err = (msg, basis) => issues.push({ level: 'error', msg, basis });
    const warn = (msg, basis) => issues.push({ level: 'warn', msg, basis });
    const LAW = '【国】地方公務員法第22条の2';
    const MAN = (ch) => `【市】市マニュアル${ch}`;

    if (!appt.staffId) err('職員が選択されていません。');
    if (appt.retireType && appt.end !== appt.retireDate) {
      err('退職日と任期の終了日が一致しません。「退職の確認」から退職日を確認して保存してください。');
    }
    const s = parseISO(appt.start);
    const e = parseISO(appt.end);
    if (!s) err('任期の開始日が正しくありません。');
    if (!e) err('任期の終了日が正しくありません。');
    if (s && e) {
      if (e < s) err('任期の終了日が開始日より前になっています。');
      const fy = fiscalYearOf(appt.start);
      if (appt.end > fiscalYearEnd(fy)) {
        err(`任期が会計年度（${fyLabel(fy)}：${fiscalYearEnd(fy)}まで）を超えています。任期は採用の日の属する会計年度の末日までの範囲で定めます。`, LAW);
      }
      if (appt.fiscalYear != null && appt.fiscalYear !== '' && Number(appt.fiscalYear) !== fy) {
        err(`年度欄（${fyLabel(Number(appt.fiscalYear))}）と任期の開始日の年度（${fyLabel(fy)}）が一致しません。`);
      }
    }

    const hours = hoursOf(appt);
    const fullHours = Number(settings.fullTimeWeeklyHours);
    const hoursRequired = appt.type === 'full' || appt.payType === 'monthly';
    if (hours == null) {
      if (hoursRequired) err('1週間当たりの勤務時間を入力してください（フル・月額パートは必須）。');
    } else if (fullHours > 0) {
      if (appt.type === 'full' && hours !== fullHours) {
        err(`フルタイムは1週間当たりの勤務時間が常勤職員と同一（週${fullHours}時間）である必要があります。`, `${LAW}／${MAN('第Ⅰ章2')}`);
      }
      if (appt.type === 'part' && hours >= fullHours) {
        err(`パートタイムは1週間当たりの勤務時間が常勤職員（週${fullHours}時間）より短い必要があります。`, `${LAW}／${MAN('第Ⅰ章2')}`);
      }
      if (appt.type === 'part' && hours >= Number(settings.explainHoursFrom) && hours < fullHours) {
        warn(`週${hours}時間のパートタイムです（週${settings.explainHoursFrom}時間以上${fullHours}時間未満）。勤務時間設定の考え方を説明できるようにしておいてください。`, MAN('第Ⅱ章2'));
      }
    }

    if (hasSalaryRef(appt) && parseISO(appt.start)) {
      const asOf = salaryAsOf(appt, toISO(new Date()));
      const amt = salaryAmount(data, appt, asOf);
      const v = salaryVersionAt(data, asOf);
      if (v && amt == null) warn(`給料表（${toWarekiShort(v.effective)}適用）に「${salaryRefLabel(appt)}」がありません。表・級・号を確認してください。`);
      else if (amt != null && amt !== Number(appt.baseAmount)) {
        warn(`基礎額（${appt.baseAmount === '' || appt.baseAmount == null ? '空欄' : `${Number(appt.baseAmount).toLocaleString('ja-JP')}円`}）が給料表（${toWarekiShort(v.effective)}適用）の${salaryRefLabel(appt)}の額（${amt.toLocaleString('ja-JP')}円）と一致しません。`);
      }
    }
    if (!(Number(appt.payAmount) > 0)) {
      warn('給料・報酬額が未入力です。', '【市】陸前高田市会計年度任用職員の給与等に関する条例・規則');
    } else {
      const calc = calcPay(appt, settings);
      if (calc != null && calc !== Number(appt.payAmount)) {
        warn(`給料・報酬額が算定式による額（${calc.toLocaleString('ja-JP')}円）と一致しません（入力：${Number(appt.payAmount).toLocaleString('ja-JP')}円）。`,
          `${MAN('第Ⅲ章1・2')}（月額＝基礎額×週時間/${fullHours}、日額＝基礎額/${settings.dailyDivisor}、時間額＝基礎額/${settings.hourlyDivisor}、1円未満切捨て）`);
      }
    }
    if (appt.payDay && normInsText(appt.payDay) !== expectedPayDay(appt)) {
      warn(`給料・報酬の支給日は「${expectedPayDay(appt)}」です（入力：${appt.payDay}）。`, MAN('第Ⅲ章3'));
    }
    if (appt.bonus) {
      const b = bonusEligibility(appt, settings);
      if (b && b !== normInsText(appt.bonus)) {
        warn(`期末手当は「${b}」と判定されます（入力：${appt.bonus}）。要件：任用期間${settings.bonusMinMonths}か月以上かつ週${settings.bonusMinWeeklyHours}時間以上。`, MAN('第Ⅳ章10'));
      }
    }
    if (appt.socialIns && appt.staffId) {
      const sug = suggestSocialIns(data, appt, settings);
      if (sug && sug.sure && sug.value !== normInsText(appt.socialIns)) {
        warn(`社会保険は「${sug.value}」と判定されます（入力：${appt.socialIns}）。`, MAN('第Ⅶ章1'));
      }
    }
    if (appt.empIns && appt.staffId) {
      const sug = suggestEmpIns(data, appt, settings);
      if (sug && sug.value !== normInsText(appt.empIns)) {
        warn(`雇用保険／退職手当は「${sug.value}」と判定されます（入力：${appt.empIns}）。`, MAN('第Ⅶ章2'));
      }
    }
    if (appt.staffId && appt.status !== 'canceled') {
      const li = annualLeaveInfo(data, appt, settings);
      if (li.needDays && /月額パート/.test(li.reason)) warn(`年休の日数を決められません：${li.reason}。`, `${MAN('第Ⅴ章1')}／年次休暇の規定（週29時間以上のただし書）`);
    }
    if (appt.annualLeave !== '' && appt.annualLeave != null && appt.staffId) {
      const info = annualLeaveInfo(data, appt, settings);
      const days = info.days;
      // 任期6月未満：以前の判定（任期にかかわらず付与）で入った日数が残っていないか
      if (info.shortTerm && Number(appt.annualLeave) > 0 && Number(appt.annualLeave) === ANNUAL_LEAVE_TABLE[Math.min(continuousServiceYears(data, appt) || 0, 6)][annualLeaveColumn(appt, settings) ?? 0]) {
        warn(`${info.reason}。年休が${appt.annualLeave}日入っています（以前の判定で入った日数かもしれません）。付与する場合は「年休の付与」を「付与する」にしてください。`, MAN('第Ⅴ章1'));
      } else if (!info.granted && !info.defaultNone && Number(appt.annualLeave) > 0) {
        warn(`年休の付与が「付与しない」に設定されていますが、年休が${appt.annualLeave}日入力されています。`, MAN('第Ⅴ章1'));
      } else if (info.granted && days != null && days !== Number(appt.annualLeave)) {
        warn(`年休は${days}日と判定されます（入力：${appt.annualLeave}日。前年度からの繰越分は含めません）。`, `${MAN('第Ⅴ章1')}／年次休暇の規定（週29時間以上のただし書、継続勤務年数の端数は1年）`);
      }
    }
    const rosterSt = staffOf(data, appt.staffId);
    if (rosterSt && rosterSt.rosterMissing && !rosterSt.rosterMissing.confirmed && appt.status !== 'canceled' && !appt.retireType
      && parseISO(appt.end) && appt.end >= rosterSt.rosterMissing.at && appt.start <= rosterSt.rosterMissing.at) {
      warn(`最新の職員名簿（${toWarekiShort(rosterSt.rosterMissing.at)}に取込）に載っていません。退職していれば「退職を登録」、在職中なら「在職中（名簿漏れ）」にしてください。`, '人事システムの職員名簿');
    }
    if (rosterSt && appt.status !== 'canceled') {
      if (parseISO(rosterSt.retireDate) && parseISO(appt.end) && rosterSt.retireDate >= appt.start && rosterSt.retireDate < appt.end && !appt.retireType) {
        warn(`人事システムの名簿では退職日が${toWarekiShort(rosterSt.retireDate)}ですが、任用は${toWarekiShort(appt.end)}までになっています。「退職・残留」で退職を登録してください（一覧や照会に残ってしまいます）。`, '人事システムの職員名簿');
      }
      if (parseISO(rosterSt.retireDate) && rosterSt.retireDate < appt.start) {
        warn(`人事システムの名簿では${toWarekiShort(rosterSt.retireDate)}に退職していますが、その後に任用（${toWarekiShort(appt.start)}〜）があります。任用か名簿を確認してください。`, '人事システムの職員名簿');
      }
      if (parseISO(rosterSt.hireDate) && rosterSt.hireDate > appt.start && !appointmentsOfStaff(data, appt.staffId).some((b) => b.id !== appt.id && b.status !== 'canceled' && b.start < appt.start)) {
        warn(`人事システムの名簿の採用日（${toWarekiShort(rosterSt.hireDate)}）より前に任用が始まっています（${toWarekiShort(appt.start)}）。任用の開始日か名簿を確認してください。`, '人事システムの職員名簿');
      }
    }
    const empStaff = staffOf(data, appt.staffId);
    if (s && empStaff && (empStaff.employment || []).length) {
      const inside = empStaff.employment.some((p) => p.start <= appt.start && (!p.end || appt.start <= p.end));
      if (!inside) warn('任期の開始日が、人事システムの任用（在職期間）のどの期間にも含まれていません。人事システムの任用の登録・退職の入力を確認してください。', '人事システムの任用');
    }
    if (/保育士/.test(appt.title || '') && normInsText(appt.hoikushiCheck) !== '済') {
      warn('保育士の任用です。保育士特定登録取消者管理システムの確認が「済」になっていません。', '任用一覧の確認項目');
    }

    // 同一職員の任期の重複
    if (appt.staffId && s && e) {
      for (const other of data.appointments) {
        if (other.id === appt.id || other.staffId !== appt.staffId || other.status === 'canceled') continue;
        if (!(other.end < appt.start || other.start > appt.end)) {
          err(`同じ職員の別の任用（${other.start}〜${other.end}／${other.dept || ''} ${other.title || ''}）と任期が重なっています。`);
        }
      }
    }

    // 公募によらない再度の任用の回数
    const limit = settings.reappointLimit;
    if (appt.staffId && appt.recruitMethod === 'reappoint' && limit != null && limit !== '' && s) {
      const n = consecutiveReappointCount(data, appt.staffId, appt);
      if (n > Number(limit)) {
        warn(`${n + 1}年目の任用です。公募によらない再度の任用（毎年4月の更新）は連続${limit}回・最長${Number(limit) + 1}会計年度までのため、原則として公募が必要です。`, MAN('第Ⅷ章2'));
      }
    }
    return issues;
  }

  /** 任期の更新（同一会計年度内での任期の延長）の検査 */
  function validateRenewal(appt, newEnd) {
    const issues = [];
    if (appt.retireType) return [{ level: 'error', msg: '退職登録済みの任用です。「退職・残留」で退職日と任期を確認してください。' }];
    if (!parseISO(newEnd)) {
      issues.push({ level: 'error', msg: '更新後の終了日が正しくありません。' });
      return issues;
    }
    if (newEnd <= appt.end) issues.push({ level: 'error', msg: '更新後の終了日は現在の終了日より後にしてください。' });
    const fy = fiscalYearOf(appt.start);
    if (newEnd > fiscalYearEnd(fy)) {
      issues.push({
        level: 'error',
        msg: `更新後も任期は${fyLabel(fy)}の末日（${fiscalYearEnd(fy)}）までです。次年度は「再度の任用」として新たに任用してください。`,
        basis: '【国】地方公務員法第22条の2',
      });
    }
    return issues;
  }

  /** 基準日時点の任用の状態 */
  function appointmentStatus(appt, todayISO) {
    if (appt.status === 'canceled') return 'canceled';
    if (todayISO < appt.start) return 'planned';
    if (todayISO > appt.end) return 'ended';
    return 'active';
  }
  const STATUS_LABEL = { planned: '任用予定', active: '在職中', ended: '任期満了', canceled: '取消' };

  /** 任期満了が近い在職中の任用 */
  function expiringAppointments(data, todayISO, days) {
    return data.appointments
      .filter((a) => appointmentStatus(a, todayISO) === 'active')
      .map((a) => ({ appt: a, daysLeft: diffDays(todayISO, a.end) }))
      .filter((x) => x.daysLeft <= days)
      .sort((a, b) => a.daysLeft - b.daysLeft);
  }

  /* ------------------------------------------------------------
   * 経歴（職員ごとの任用の変遷）
   * ------------------------------------------------------------ */
  /**
   * 職員の経歴を古い順に返す。前の任用からの変更点（所属・職名・区分・勤務時間・報酬・途切れ・公募）を付ける。
   * 戻り値：{ rows:[{ appt, fy, cycleYear, serviceYears, changes:[{kind,text}] }], summary }
   */
  function careerOf(data, staffId, settings, todayISO) {
    const list = appointmentsOfStaff(data, staffId).filter((a) => a.status !== 'canceled' && parseISO(a.start));
    const rows = [];
    let prev = null;
    const num = (v) => (v === '' || v == null ? null : Number(v));
    for (const a of list) {
      const changes = [];
      if (!prev) {
        changes.push({ kind: 'first', text: '初めての任用' });
      } else {
        const gapDays = diffDays(prev.end, a.start) - 1;
        if (gapDays > 0) changes.push({ kind: 'gap', text: `前の任期（${toWarekiShort(prev.end)}まで）から${gapDays}日空いている → 勤続は数え直し` });
        if ((prev.dept || '') !== (a.dept || '')) changes.push({ kind: 'dept', text: `所属：${prev.dept || '—'} → ${a.dept || '—'}` });
        if ((prev.title || '') !== (a.title || '')) changes.push({ kind: 'title', text: `職名：${prev.title || '—'} → ${a.title || '—'}` });
        if (kubunOf(prev) !== kubunOf(a)) changes.push({ kind: 'kubun', text: `区分：${KUBUN_LABEL[kubunOf(prev)]} → ${KUBUN_LABEL[kubunOf(a)]}` });
        if (hoursOf(prev) !== hoursOf(a)) changes.push({ kind: 'hours', text: `勤務時間/週：${hoursOf(prev) ?? (prev.hoursText || '—')} → ${hoursOf(a) ?? (a.hoursText || '—')}` });
        if (num(prev.payAmount) !== num(a.payAmount)) {
          changes.push({ kind: 'pay', text: `給料・報酬：${num(prev.payAmount) == null ? '—' : num(prev.payAmount).toLocaleString('ja-JP')} → ${num(a.payAmount) == null ? '—' : num(a.payAmount).toLocaleString('ja-JP')}円` });
        }
      }
      if (a.recruitMethod === 'public' && prev) changes.push({ kind: 'public', text: '公募により採用（3年周期の1年目に戻る）' });
      for (const r of a.renewals || []) changes.push({ kind: 'renew', text: `${toWarekiShort(r.date)} 任期更新：終了日 ${toWarekiShort(r.oldEnd)} → ${toWarekiShort(r.newEnd)}` });
      rows.push({
        appt: a,
        fy: fiscalYearOf(a.start),
        cycleYear: yearInServiceOf(data, a),
        serviceYears: continuousServiceYears(data, a),
        publicFy: publicRecruitFy(data, a, settings),
        changes,
      });
      prev = a;
    }
    const last = list[list.length - 1] || null;
    const current = todayISO ? list.find((a) => a.start <= todayISO && todayISO <= a.end) || null : null;
    const ss = last ? serviceStartOf(data, last, false) : null;
    const staff = (data.staff || []).find((x) => x.id === staffId);
    const empFirst = sortedPeriods(staff, false)[0];
    const firstAppt = [list.length ? list[0].start : null, empFirst ? empFirst.start : null].filter(Boolean).sort()[0] || null;
    const hire = staff && parseISO(staff.hireDate) ? staff.hireDate : null;
    // 任用一覧に任用がなくても、人事システムの在職期間・年数確認データから勤続と年目を出す
    let ssAlt = null;
    let syAlt = null;
    if (!last && todayISO && staff) {
      const pseudo = { id: '_', staffId, start: todayISO, end: todayISO };
      const e = employmentChainStart(staff, todayISO, false);
      if (e) { ssAlt = { date: e, estimated: false, source: 'jinji' }; syAlt = continuousServiceYears(data, pseudo); }
    }
    const cycleFys = Object.keys((staff && staff.cycleYears) || {}).map(Number).sort((a, b) => b - a);
    const cycleAlt = !last && cycleFys.length ? { year: Number(staff.cycleYears[cycleFys[0]]), fy: cycleFys[0] } : null;
    return {
      rows,
      summary: {
        firstStart: hire && (!firstAppt || hire < firstAppt) ? hire : firstAppt,
        firstStartSource: hire && (!firstAppt || hire <= firstAppt) ? 'roster' : empFirst && empFirst.start === firstAppt ? 'jinji' : 'history',
        serviceSource: ss ? ss.source : ssAlt ? ssAlt.source : null,
        serviceStart: ss ? ss.date : ssAlt ? ssAlt.date : null,
        serviceEstimated: ss ? ss.estimated : false,
        serviceYears: last ? continuousServiceYears(data, last) : syAlt,
        fiscalYears: [...new Set(list.map((a) => fiscalYearOf(a.start)))].length,
        current,
        last,
        cycleYear: last ? yearInServiceOf(data, last) : cycleAlt ? cycleAlt.year : null,
        publicFy: last ? publicRecruitFy(data, last, settings)
          : cycleAlt && settings.reappointLimit != null && settings.reappointLimit !== '' ? cycleAlt.fy + Number(settings.reappointLimit) + 2 - cycleAlt.year : null,
        deptChanges: rows.filter((r) => r.changes.some((c) => c.kind === 'dept')).length,
        titleChanges: rows.filter((r) => r.changes.some((c) => c.kind === 'title')).length,
      },
    };
  }

  /** 年度ごとの集計（年度別サマリー用） */
  function fiscalYearSummary(data, fy) {
    const list = data.appointments.filter((a) => a.status !== 'canceled' && a.start && fiscalYearOf(a.start) === Number(fy));
    const staffIds = [...new Set(list.map((a) => a.staffId))];
    const byKubun = {};
    for (const a of list) byKubun[kubunOf(a)] = (byKubun[kubunOf(a)] || 0) + 1;
    const nextIds = new Set(data.appointments.filter((a) => a.status !== 'canceled' && a.start && fiscalYearOf(a.start) === Number(fy) + 1).map((a) => a.staffId));
    const evaluated = staffIds.filter((id) => data.evaluations.some((e) => e.staffId === id && Number(e.fiscalYear) === Number(fy))).length;
    return {
      fy: Number(fy),
      appointments: list.length,
      staff: staffIds.length,
      byKubun,
      publicCount: list.filter((a) => a.recruitMethod === 'public').length,
      reappointCount: list.filter((a) => a.recruitMethod === 'reappoint').length,
      continuing: staffIds.filter((id) => nextIds.has(id)).length,
      evaluated,
    };
  }
  function fiscalYearsInData(data) {
    return [...new Set(data.appointments.filter((a) => a.start).map((a) => fiscalYearOf(a.start)))].sort((a, b) => a - b);
  }

  /* ------------------------------------------------------------
   * 人事評価
   * ------------------------------------------------------------ */
  function evaluationFor(data, staffId, fy) {
    return data.evaluations.find((e) => e.staffId === staffId && Number(e.fiscalYear) === Number(fy)) || null;
  }

  /** 評語（評価項目・総合評価）が入力されているか。可否・希望だけの記録は評価未入力とみなす */
  function hasGrades(ev) {
    return !!(ev && (ev.overall || Object.values(ev.items || {}).some(Boolean)));
  }
  // 評価の訂正で本人の回答・退職の印・年数や取込元を消さない。
  function clearEvaluationGrades(ev) {
    const out = { ...ev, items: {}, overall: '', evaluator: '', evaluatedAt: '', comment: '', recommend: '' };
    for (const key of ['periodGrades', 'totalScore', 'period']) delete out[key];
    return out;
  }
  /** 評価項目の結果から総合評価の目安を出す（段階の平均を四捨五入） */
  function suggestOverall(itemGrades, gradeScale) {
    const idx = Object.values(itemGrades || {})
      .map((g) => gradeScale.indexOf(g))
      .filter((i) => i >= 0);
    if (!idx.length) return '';
    const avg = idx.reduce((a, b) => a + b, 0) / idx.length;
    return gradeScale[Math.round(avg)];
  }

  /** 年度内に在職した任用のうち、人事評価が未入力のもの */
  function missingEvaluations(data, fy) {
    const seen = new Set();
    const out = [];
    for (const a of data.appointments) {
      if (a.status === 'canceled') continue;
      if (fiscalYearOf(a.start) !== Number(fy)) continue;
      if (seen.has(a.staffId)) continue;
      seen.add(a.staffId);
      if (!hasGrades(evaluationFor(data, a.staffId, fy))) out.push(a);
    }
    return out;
  }

  /* ------------------------------------------------------------
   * 次年度の再度の任用案
   * ------------------------------------------------------------ */
  /**
   * fy 年度に任用のある職員について、翌年度の任用案を作る（保存はしない）。
   * 同一職員に複数の任用がある場合は最も遅く終わるものを基にする。
   */
  /* ------------------------------------------------------------
   * 給料表（給与改定）
   * 人事システムの給料表（表・級・号俸・給料月額）を適用日つきで取り込み、
   * 任用の「表・級・号」から基礎額を出す。給与改定（人事院勧告に伴う改定）の給料表を取り込むと、
   * 適用日以後の任用の基礎額・給料・報酬額が新しい額になる。
   * data.salaryTables = [{ id, effective, label, importedAt, rows: [{ code, name, grade, step, amount }] }]
   * ------------------------------------------------------------ */
  const salaryKey = (name, grade, step) => `${String(name == null ? '' : name).normalize('NFKC').replace(/\s/g, '')}|${Number(grade)}|${Number(step)}`;
  function hasSalaryRef(a) {
    return !!(a && a.salaryTable && Number(a.salaryGrade) >= 0 && a.salaryGrade !== '' && a.salaryGrade != null && Number(a.salaryStep) > 0);
  }
  function salaryRefLabel(a) {
    return hasSalaryRef(a) ? `${a.salaryTable} ${a.salaryGrade}級${a.salaryStep}号` : '';
  }
  /** 給料表の行データを読む（見出し：表・級・号俸・給料月額。表名は「表」の右の見出しのない列） */
  function parseSalaryTable(rows) {
    let headerRow = -1;
    let map = {};
    for (let r = 0; r < Math.min(rows.length, 10); r++) {
      const hs = (rows[r] || []).map((h) => String(h == null ? '' : h).normalize('NFKC').replace(/\s/g, ''));
      const gi = hs.indexOf('級');
      const si = hs.findIndex((h) => h === '号俸' || h === '号給' || h === '号');
      const ai = hs.findIndex((h) => h === '給料月額' || h === '月額' || h === '金額' || h === '給料');
      if (gi < 0 || si < 0 || ai < 0) continue;
      headerRow = r;
      const ti = hs.findIndex((h) => h === '表' || h === '表コード' || h === '給料表');
      const ni = hs.findIndex((h) => h === '表名' || h === '給料表名');
      map = { code: ti, name: ni >= 0 ? ni : (ti >= 0 && hs[ti + 1] === '' ? ti + 1 : -1), grade: gi, step: si, amount: ai };
      break;
    }
    if (headerRow < 0) return { records: [], error: '「級」「号俸」「給料月額」の見出しがある行が見つかりません。給料表のファイルか確認してください。' };
    const label = rows.slice(0, headerRow).map((r) => (r || []).filter((c) => c != null && c !== '').join(' ')).filter(Boolean).join(' ').trim();
    const records = [];
    const seen = new Map();
    let skipped = 0;
    for (let r = headerRow + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const num = (i) => (i < 0 ? NaN : Number(String(row[i] == null ? '' : row[i]).normalize('NFKC').replace(/[,円\s]/g, '')));
      const grade = num(map.grade);
      const step = num(map.step);
      const amount = num(map.amount);
      const code = map.code >= 0 ? String(row[map.code] == null ? '' : row[map.code]).trim() : '';
      const name = (map.name >= 0 ? String(row[map.name] == null ? '' : row[map.name]).trim() : '') || (code ? `表${code}` : '');
      if (!name || !Number.isFinite(grade) || !Number.isFinite(step) || !(amount > 0)) { if (row.some((c) => c != null && c !== '')) skipped += 1; continue; }
      const rec = { code, name, grade, step, amount };
      const k = salaryKey(name, grade, step);
      if (seen.has(k)) records[seen.get(k)] = rec; else { seen.set(k, records.length); records.push(rec); }
    }
    if (!records.length) return { records: [], error: '給料表の行がありません。' };
    return { records, label, headerRow, skipped };
  }
  /** 表ごとの級と号の範囲（取込確認・表示用） */
  function salaryTableSummary(rows) {
    const out = new Map();
    for (const r of rows) {
      if (!out.has(r.name)) out.set(r.name, { name: r.name, code: r.code, count: 0, grades: new Map() });
      const t = out.get(r.name);
      t.count += 1;
      const g = t.grades.get(r.grade) || { grade: r.grade, min: Infinity, max: -Infinity, count: 0 };
      g.min = Math.min(g.min, r.step); g.max = Math.max(g.max, r.step); g.count += 1;
      t.grades.set(r.grade, g);
    }
    return [...out.values()].map((t) => ({ ...t, grades: [...t.grades.values()].sort((a, b) => a.grade - b.grade) }))
      .sort((a, b) => (Number(a.code) || 999) - (Number(b.code) || 999));
  }
  const salaryIndexCache = new WeakMap();
  function salaryIndex(version) {
    if (!salaryIndexCache.has(version)) salaryIndexCache.set(version, new Map(version.rows.map((r) => [salaryKey(r.name, r.grade, r.step), r.amount])));
    return salaryIndexCache.get(version);
  }
  /** その日に適用される給料表（適用日がその日以前で最も新しいもの） */
  function salaryVersionAt(data, iso) {
    return (data.salaryTables || []).filter((v) => v.effective <= iso).sort((a, b) => (a.effective < b.effective ? 1 : -1))[0] || null;
  }
  /** 任用の基礎額を決める基準日：任用期間の中で今日に最も近い日（これからの任用は開始日、終わった任用は終了日） */
  function salaryAsOf(a, todayISO) {
    if (!a.start) return todayISO;
    if (todayISO < a.start) return a.start;
    if (a.end && todayISO > a.end) return a.end;
    return todayISO;
  }
  /** 表・級・号の給料月額（基準日に適用される給料表から）。見つからなければ null */
  function salaryAmount(data, ref, iso) {
    const v = salaryVersionAt(data, iso);
    if (!v || !hasSalaryRef(ref)) return null;
    const amt = salaryIndex(v).get(salaryKey(ref.salaryTable, ref.salaryGrade, ref.salaryStep));
    return amt == null ? null : amt;
  }
  /** 給料表の中で、その額になる表・級・号（候補） */
  function matchSalary(version, amount) {
    if (!version || !(Number(amount) > 0)) return [];
    return version.rows.filter((r) => r.amount === Number(amount))
      .sort((a, b) => (Number(a.code) || 999) - (Number(b.code) || 999) || a.grade - b.grade || a.step - b.step)
      .map((r) => ({ salaryTable: r.name, salaryGrade: r.grade, salaryStep: r.step }));
  }
  /**
   * 給料表を取り込んだときの影響（取り込む前に確認する）。
   * 適用日以後に基準日がある任用について：
   *  - 表・級・号がある任用 → 新しい給料表の額にする
   *  - 表・級・号がない任用 → これまでの給料表（なければ新しい給料表）から基礎額で級号を当てはめる
   * 給料・報酬額は、算定式どおりだった任用だけ新しい基礎額で計算し直す（手入力の額は変えずに知らせる）。
   */
  function planSalaryRevision(data, version, todayISO, settings) {
    const others = (data.salaryTables || []).filter((v) => v.effective !== version.effective);
    const before = { ...data, salaryTables: others };
    const after = { ...data, salaryTables: others.concat([version]) };
    const changes = []; const assigned = []; const ambiguous = []; const unmatched = []; const unchanged = [];
    for (const a of data.appointments) {
      if (a.status === 'canceled' || !a.start) continue;
      const asOf = salaryAsOf(a, todayISO);
      if (asOf < version.effective) continue;
      if (salaryVersionAt(after, asOf) !== version) continue; // さらに新しい給料表が適用される任用
      let ref = hasSalaryRef(a) ? { salaryTable: a.salaryTable, salaryGrade: a.salaryGrade, salaryStep: a.salaryStep } : null;
      let cands = [];
      if (!ref) {
        if (!(Number(a.baseAmount) > 0)) continue;
        cands = matchSalary(salaryVersionAt(before, asOf) || version, a.baseAmount);
        if (!cands.length) { unmatched.push({ appt: a, reason: `基礎額 ${Number(a.baseAmount).toLocaleString('ja-JP')}円が給料表にありません` }); continue; }
        if (cands.length > 1) { ambiguous.push({ appt: a, cands }); continue; }
        ref = cands[0];
        assigned.push({ appt: a, ref });
      }
      const item = salaryChange(after, a, ref, asOf, settings);
      if (item.newBase == null) { unmatched.push({ appt: a, reason: `${salaryRefLabel(ref)}が新しい給料表にありません` }); continue; }
      if (item.newBase !== Number(a.baseAmount) || (item.newPay != null && item.newPay !== Number(a.payAmount) && !item.payManual)) changes.push(item);
      else unchanged.push(item);
    }
    return { changes, assigned, ambiguous, unmatched, unchanged };
  }
  function salaryChange(data, a, ref, asOf, settings) {
    const newBase = salaryAmount(data, ref, asOf);
    const oldBase = Number(a.baseAmount) > 0 ? Number(a.baseAmount) : null;
    const oldCalc = calcPay(a, settings);
    const oldPay = Number(a.payAmount) > 0 ? Number(a.payAmount) : null;
    const payManual = oldPay != null && oldCalc != null ? oldPay !== oldCalc : oldPay != null && oldCalc == null;
    const newPay = newBase == null ? null : calcPay({ ...a, baseAmount: newBase }, settings);
    return { appt: a, ref, asOf, oldBase, newBase, oldPay, newPay, payManual };
  }
  /** 給料表を登録し、確認した内容で任用の基礎額・給料・報酬額を更新する（choices：当てはめを選んだ任用 { apptId: ref|null }） */
  function applySalaryRevision(data, version, todayISO, settings, choices = {}) {
    data.salaryTables = (data.salaryTables || []).filter((v) => v.effective !== version.effective).concat([version])
      .sort((a, b) => (a.effective < b.effective ? -1 : 1));
    const plan = planSalaryRevision(data, version, todayISO, settings);
    // 当てはめを選び直した任用（null＝当てはめない）
    const assignedIds = new Set(plan.assigned.map((x) => x.appt.id));
    const overridden = plan.assigned.filter((x) => choices[x.appt.id] !== undefined);
    const picked = plan.ambiguous.filter((x) => choices[x.appt.id]).map((x) => ({ appt: x.appt, ref: choices[x.appt.id] }))
      .concat(overridden.filter((x) => choices[x.appt.id]).map((x) => ({ appt: x.appt, ref: choices[x.appt.id] })));
    const items = plan.changes.concat(plan.unchanged).filter((x) => !(assignedIds.has(x.appt.id) && choices[x.appt.id] !== undefined))
      .concat(picked.map((x) => salaryChange(data, x.appt, x.ref, salaryAsOf(x.appt, todayISO), settings)).filter((x) => x.newBase != null));
    const at = new Date().toISOString();
    let changed = 0;
    for (const it of items) {
      const a = it.appt;
      Object.assign(a, { salaryTable: it.ref.salaryTable, salaryGrade: it.ref.salaryGrade, salaryStep: it.ref.salaryStep });
      const payChange = !it.payManual && it.newPay != null && it.newPay !== Number(a.payAmount);
      if (it.newBase === Number(a.baseAmount) && !payChange) continue;
      a.payHistory = (a.payHistory || []).concat([{ effective: version.effective, label: version.label || '', oldBase: it.oldBase, newBase: it.newBase, oldPay: it.oldPay, newPay: payChange ? it.newPay : it.oldPay, at }]);
      a.baseAmount = it.newBase;
      if (payChange) a.payAmount = it.newPay;
      changed += 1;
    }
    return { plan, changed, assignedCount: plan.assigned.length - overridden.length + picked.length };
  }

  /* ------------------------------------------------------------
   * 任用の入力を楽にする：前回の任用の引き継ぎ・判定値の自動入力
   * ------------------------------------------------------------ */
  // 前回の任用から引き継ぐ項目（年度ごとに確認する伺い・保険・切替時期・備考などは引き継がない）
  const CARRY_FIELDS = ['deptCode', 'dept', 'workplace', 'title', 'account', 'budgetCode', 'type', 'payType', 'weeklyHours', 'hoursText',
    'weeklyDays', 'annualWorkDays', 'salaryTable', 'salaryGrade', 'salaryStep', 'baseAmount', 'payAmount', 'payDay', 'bonus', 'commuteDay', 'leaveGrant', 'serviceStart', 'fullTimeStart'];
  /** 判定で決まる項目（任用の入力欄に自動で入れる） */
  const AUTO_FIELDS = ['payAmount', 'payDay', 'commuteDay', 'bonus', 'annualLeave', 'socialIns', 'empIns', 'kyosaiSwitch', 'taishuSwitch'];
  /** 職員の直近の任用（取消を除く）。beforeISO を渡すと、その日より前に始まった任用に限る */
  function previousAppointment(data, staffId, beforeISO, excludeId) {
    return data.appointments
      .filter((a) => a.staffId === staffId && a.status !== 'canceled' && a.start && a.id !== excludeId && (!beforeISO || a.start < beforeISO))
      .sort((a, b) => (a.start < b.start ? 1 : a.start > b.start ? -1 : 0))[0] || null;
  }
  /** 給料表の表・級・号があれば、新しい任用の開始日に適用される給料表の額にする（給与改定の反映）。報酬額は算定式どおりだった場合だけ計算し直す */
  function refreshBaseFromTable(data, draft, base, start, settings) {
    if (!hasSalaryRef(draft)) return;
    const amt = salaryAmount(data, draft, start);
    if (amt == null || amt === Number(draft.baseAmount)) return;
    const wasCalc = calcPay(base, settings) === Number(base.payAmount);
    draft.baseAmount = amt;
    if (wasCalc) { const p = calcPay(draft, settings); if (p != null) draft.payAmount = p; }
  }
  /**
   * 前回の任用を引き継いだ任用案を作る。
   * opts: { start, end, recruitMethod }（recruitMethod を省くと、上限を超える年度は公募・それ以外は再度の任用）
   * 返り値：{ base, draft, continuous, gapDays, overLimit } または null（前回の任用がない＝新規採用）
   */
  function carryOverAppointment(data, staffId, opts, settings) {
    const start = opts.start;
    if (!staffId || !parseISO(start)) return null;
    const base = previousAppointment(data, staffId, start, opts.excludeId);
    if (!base) return null;
    const targetFy = fiscalYearOf(start);
    const sameFy = targetFy === fiscalYearOf(base.start);
    const draft = { staffId, start, end: opts.end && parseISO(opts.end) ? opts.end : fiscalYearEnd(targetFy), fiscalYear: targetFy };
    for (const f of CARRY_FIELDS) if (base[f] !== undefined && base[f] !== null && base[f] !== '') draft[f] = base[f];
    // 任期が短いための「付与しない」は引き継がない
    if (draft.leaveGrant === 'none') delete draft.leaveGrant;
    const baseYear = yearInServiceOf(data, base);
    let year = sameFy ? baseYear : baseYear + 1;
    const limit = settings.reappointLimit;
    const overLimit = !sameFy && limit != null && limit !== '' && year > Number(limit) + 1;
    const method = opts.recruitMethod || (overLimit ? 'public' : 'reappoint');
    if (method === 'public') year = 1;
    draft.recruitMethod = method;
    draft.yearInService = year;
    refreshBaseFromTable(data, draft, base, start, settings);
    const gapDays = base.end ? diffDays(base.end, start) : null;
    return { base, draft, continuous: gapDays === 1, gapDays, overLimit };
  }
  /**
   * 任用の判定値（市マニュアル）：給料・報酬額、支給日、期末手当、年休、社会保険、雇保／退手、切替時期。
   * 値が決められないものは null。年休を付与しない場合は annualLeave を '' にする。
   */
  function appointmentAutoValues(data, rec, settings) {
    const tmp = { ...data, appointments: data.appointments.filter((a) => a.id !== rec.id).concat([rec]) };
    return withDerivedIndex(data, tmp, rec, () => appointmentAutoValuesOn(tmp, rec, settings));
  }
  function appointmentAutoValuesOn(tmp, rec, settings) {
    const md = (iso) => { const d = parseISO(iso); return d ? `${d.getMonth() + 1}/${d.getDate()}` : ''; };
    const out = { payAmount: calcPay(rec, settings), payDay: expectedPayDay(rec) || null, bonus: bonusEligibility(rec, settings) || null };
    out.commuteDay = out.payDay;
    out.socialIns = null; out.empIns = null; out.kyosaiSwitch = null; out.taishuSwitch = null; out.annualLeave = null;
    if (rec.staffId && parseISO(rec.start)) {
      const soc = suggestSocialIns(tmp, rec, settings);
      const emp = suggestEmpIns(tmp, rec, settings);
      out.socialIns = soc ? soc.value || null : null;
      out.empIns = emp ? emp.value || null : null;
      const sw = fullTimeSwitchDates(tmp, rec, settings);
      out.kyosaiSwitch = sw ? md(sw.kyosai) : '';
      out.taishuSwitch = sw ? md(sw.taishu) : '';
      const leave = annualLeaveInfo(tmp, rec, settings);
      if (leave && !leave.granted) out.annualLeave = leave.defaultNone ? null : '';
      else {
        const days = annualLeaveDays(tmp, rec, settings);
        out.annualLeave = days == null ? null : days;
      }
    }
    return out;
  }
  /** 空欄の判定項目に判定値を入れる（入力済みの値は変えない） */
  function fillAutoValues(data, rec, settings) {
    const v = appointmentAutoValues(data, rec, settings);
    for (const f of AUTO_FIELDS) {
      if ((rec[f] === '' || rec[f] == null) && v[f] != null && v[f] !== '') rec[f] = v[f];
    }
    return rec;
  }

  function buildNextYearPlan(data, fy, settings) {
    const nextFy = Number(fy) + 1;
    const latestByStaff = new Map();
    for (const a of data.appointments) {
      if (a.status === 'canceled' || fiscalYearOf(a.start) !== Number(fy)) continue;
      const cur = latestByStaff.get(a.staffId);
      if (!cur || a.end > cur.end) latestByStaff.set(a.staffId, a);
    }
    const plans = [];
    for (const [staffId, base] of latestByStaff) {
      const already = data.appointments.some(
        (a) => a.staffId === staffId && a.status !== 'canceled' && fiscalYearOf(a.start) === nextFy,
      );
      const ev = evaluationFor(data, staffId, fy);
      // 前年度の任用内容を引き継ぎ（伺い・保険・切替時期・備考は年度ごとに確認するため引き継がない）、
      // 社会保険・雇保／退手・切替時期・支給日・期末手当・年休は翌年度の判定値を入れる
      const carry = carryOverAppointment(data, staffId, { start: fiscalYearStart(nextFy), end: fiscalYearEnd(nextFy), recruitMethod: 'reappoint' }, settings);
      const draft = { ...carry.draft, id: uid('ap'), status: '', ukagai: false, renewals: [] };
      // 年度内に別の任用（所属替えなど）がある場合も、その年度の最後の任用を引き継ぐ
      if (carry.base.id !== base.id) {
        for (const f of CARRY_FIELDS) if (base[f] !== undefined && base[f] !== null && base[f] !== '') draft[f] = base[f]; else delete draft[f];
        if (draft.leaveGrant === 'none') delete draft.leaveGrant;
        draft.yearInService = yearInServiceOf(data, base) + 1;
        refreshBaseFromTable(data, draft, base, draft.start, settings);
      }
      fillAutoValues(data, draft, settings);
      const reasons = [];
      let recommend = true;
      if (already) { recommend = false; reasons.push(`${fyLabel(nextFy)}の任用が登録済み`); }
      if (base.retireType) { recommend = false; reasons.push(`退職登録済み（${RETIRE_LABEL[base.retireType] || base.retireType}）`); }
      const rst = staffOf(data, staffId) || {};
      if (!base.retireType && parseISO(base.end) && base.end < fiscalYearEnd(fy)) { recommend = false; reasons.push(`任期が${toWarekiShort(base.end)}で終了（年度途中で退職）`); }
      if (isRetiredStaff(rst) && parseISO(rst.retireDate) && rst.retireDate <= fiscalYearEnd(fy)) { recommend = false; reasons.push(`人事システムの退職日 ${toWarekiShort(rst.retireDate)}`); }
      // 再度の任用は、人事評価の結果に基づく可否と本人の希望による（市マニュアル第Ⅷ章2・申送事項）
      if (ev && ev.retiredMark) { recommend = false; reasons.push('人事評価の一覧で「退職」'); }
      const reviewReason = ev && ev.wish === 'yes' && (ev.retiredMark || ev.retireIntent)
        ? `${ev.retiredMark ? '人事評価の一覧は「退職」' : '退職の意向あり'}、本人の希望は「希望する」` : '';
      if (ev && ev.retireIntent) { recommend = false; reasons.push('退職の意向あり'); }
      if (!ev || !ev.wish) { recommend = false; reasons.push('本人の希望が未確認'); }
      else if (ev.wish === 'no') { recommend = false; reasons.push('本人が再度の任用を希望していない'); }
      if (!hasGrades(ev)) reasons.push(`${fyLabel(fy)}の人事評価（評語）が未入力`);
      else if (ev.overall && !settings.reappointGrades.includes(ev.overall)) {
        // 再度の任用の可否は年目で決めるため、評語は参考として知らせるだけ
        reasons.push(`参考：総合評価 ${ev.overall}`);
      }
      const n = draft.yearInService - 1;
      const limit = settings.reappointLimit;
      const overLimit = limit != null && limit !== '' && n > Number(limit);
      if (overLimit) { recommend = false; reasons.push(`${fyLabel(nextFy)}は${draft.yearInService}年目となり、公募によらない再度の任用（毎年4月の更新）の上限（連続${limit}回・${Number(limit) + 1}会計年度）を超える → ${toWarekiShort(fiscalYearStart(nextFy))}に公募が必要`); }
      plans.push({ staffId, base, draft, evaluation: ev, recommend, reasons, reviewReason, already, reappointCount: n, overLimit });
    }
    return plans;
  }
  /** 再度の任用の選択を外した記録のキー（draft.id は描き直すたびに変わるため、翌年度と職員IDで覚える） */
  function reappointCheckKey(nextFy, staffId) { return `${Number(nextFy)}:${staffId}`; }
  /**
   * 再度の任用の一括登録で登録する人。対象（可・未登録）のうち、外した人（unchecked）を除き、
   * 表示中（shownStaffIds）の人を picked、絞り込みで隠れて選択中の人を hidden（登録しない）に分ける
   */
  function reappointSelection(plans, nextFy, unchecked, shownStaffIds) {
    const picked = [];
    const hidden = [];
    for (const p of plans) {
      if (!p.recommend || p.already || (unchecked && unchecked.has(reappointCheckKey(nextFy, p.staffId)))) continue;
      (shownStaffIds.has(p.staffId) ? picked : hidden).push(p);
    }
    return { picked, hidden };
  }

  /* ------------------------------------------------------------
   * 残る人・残らない人（退職・残留の管理）
   * ------------------------------------------------------------ */
  /** 年度内の職員ごとの最後の任用 */
  function latestAppointmentsOfFy(data, fy) {
    const map = new Map();
    for (const a of data.appointments) {
      if (a.status === 'canceled' || !a.start || fiscalYearOf(a.start) !== Number(fy)) continue;
      const cur = map.get(a.staffId);
      if (!cur || a.end > cur.end) map.set(a.staffId, a);
    }
    return [...map.values()];
  }
  /**
   * 退職・残留の一覧の任用：latest＝職員ごとの最後の任用（見込みの集計はこれだけ）、
   * past＝同じ年度の取消でない退職登録済みの過去の任用（年度途中で退職して同じ年度に再採用など）
   */
  function retireAppointmentsOfFy(data, fy) {
    const latest = latestAppointmentsOfFy(data, fy);
    const ids = new Set(latest.map((a) => a.id));
    const past = data.appointments.filter((a) => a.retireType && a.status !== 'canceled' && a.start && fiscalYearOf(a.start) === Number(fy) && !ids.has(a.id))
      .sort((x, y) => String(x.start).localeCompare(String(y.start)));
    return { latest, past };
  }
  const CONTINUATION_LABEL = {
    stay: '残る（翌年度の任用登録済み）',
    stay_expected: '残る見込み（再度の任用）',
    public: '公募の対象（本人の応募は可）',
    leave_expected: '残らない見込み',
    leave: '残らない（退職登録済み）',
    undecided: '未定（本人の希望が未回答）',
  };
  /**
   * fy 年度の職員が翌年度に残るかどうか。
   * 優先順：翌年度の任用登録 → 退職登録 → 退職の意向・希望しない → 3年目（公募） → 希望する（3年目でなければ再度の任用は可） → 未定
   */
  /**
   * 再度の任用の可否：3年周期の年目で決める（公募によらない再度の任用は連続2回まで＝3年目は不可で公募）。
   * 返り値：{ ok, year, maxYear, label, reason }
   */
  function reappointEligibility(data, appt, settings) {
    const limit = settings.reappointLimit;
    const maxYear = limit == null || limit === '' ? Infinity : Number(limit) + 1;
    const year = yearInServiceOf(data, appt);
    const ok = year < maxYear;
    return { ok, year, maxYear, label: ok ? '可' : '不可', reason: ok ? `${year}年目` : `${year}年目のため公募（再度の任用は不可）` };
  }
  function continuationStatus(data, appt, settings) {
    const fy = fiscalYearOf(appt.start);
    const nextFy = fy + 1;
    const next = data.appointments.filter((a) => a.staffId === appt.staffId && a.status !== 'canceled' && a.start && fiscalYearOf(a.start) === nextFy);
    const mk = (code, detail) => ({ code, label: CONTINUATION_LABEL[code], detail: detail || '' });
    if (next.length) return mk('stay', next.some((a) => a.recruitMethod === 'public') ? '公募で採用' : '再度の任用');
    if (appt.retireType) return mk('leave', `${RETIRE_LABEL[appt.retireType] || ''}${appt.retireDate ? `（${toWarekiShort(appt.retireDate)}）` : ''}`);
    const ev = evaluationFor(data, appt.staffId, fy);
    if (ev && ev.retireIntent) return mk('leave_expected', '退職の意向あり');
    if (ev && ev.retiredMark) return mk('leave_expected', '人事評価の一覧で「退職」');
    if (ev && ev.wish === 'no') return mk('leave_expected', '本人が希望しない');
    if (publicRecruitFy(data, appt, settings) === nextFy) return mk('public', `${yearInServiceOf(data, appt)}年目のため${toWarekiShort(fiscalYearStart(nextFy))}は公募`);
    // 3年目でなければ再度の任用は可。本人が希望すれば残る見込み
    if (ev && ev.wish === 'yes') return mk('stay_expected');
    return mk('undecided');
  }
  /**
   * 翌年度に公募が必要となる見込みの職（現職者が残らない・残らない見込み・3年目）。
   * 新規・増員の職（recruitPositions）は含まない。
   */
  function recruitNeeds(data, fy, settings) {
    return latestAppointmentsOfFy(data, fy)
      .map((a) => ({ appt: a, status: continuationStatus(data, a, settings) }))
      .filter((x) => ['leave', 'leave_expected', 'public'].includes(x.status.code));
  }

  /* ------------------------------------------------------------
   * 採用試験
   * ------------------------------------------------------------ */
  function applicantTotal(applicant, exam) {
    const stages = exam.stages || [];
    let total = 0;
    let complete = stages.length > 0;
    for (const st of stages) {
      const v = applicant.scores ? applicant.scores[st] : undefined;
      if (v === undefined || v === null || v === '' || isNaN(Number(v))) { complete = false; continue; }
      total += Number(v);
    }
    return { total, complete };
  }
  /** 合計点の降順で順位を付ける（同点は同順位） */
  function rankApplicants(applicants, exam) {
    const rows = applicants
      .filter((a) => a.examId === exam.id && a.result !== 'decline')
      .map((a) => ({ a, ...applicantTotal(a, exam) }))
      .sort((x, y) => y.total - x.total);
    let prev = null;
    let rank = 0;
    rows.forEach((r, i) => {
      if (prev === null || r.total !== prev) rank = i + 1;
      r.rank = rank;
      prev = r.total;
    });
    return rows;
  }

  /* ------------------------------------------------------------
   * Excel取込（見出し名の揺れを吸収して列を対応付ける）
   * ------------------------------------------------------------ */
  const IMPORT_SCHEMAS = {
    staff: {
      label: '職員台帳',
      fields: {
        number: ['職員番号', '番号', '個人番号', '職員コード', 'no'],
        name: ['氏名', '名前', '職員氏名'],
        kana: ['ふりがな', 'フリガナ', 'カナ', '氏名カナ', 'よみ'],
        gender: ['性別'],
        birth: ['生年月日', '誕生日'],
        phone: ['電話番号', '連絡先', '電話'],
        address: ['住所'],
        note: ['備考'],
      },
      required: ['name'],
    },
    appointments: {
      label: '任用',
      fields: {
        number: ['職員番号', '番号', '個人番号', '職員コード'],
        name: ['氏名', '名前', '職員氏名'],
        dept: ['所属', '所属課', '所属名', '課名'],
        section: ['係', '係名'],
        title: ['職名', '職種', '業務'],
        type: ['区分', '勤務形態', 'フルパート', '任用区分'],
        start: ['任期開始', '任用開始日', '開始日', '任期（自）', '任期自', '採用日'],
        end: ['任期終了', '任用終了日', '終了日', '任期（至）', '任期至'],
        weeklyHours: ['週勤務時間', '週所定労働時間', '1週間の勤務時間', '勤務時間（週）', '週時間'],
        payType: ['報酬区分', '報酬形態', '給与区分'],
        payAmount: ['報酬額', '報酬', '給料', '給料月額', '報酬月額', '時給', '日額'],
        recruitMethod: ['採用方法', '任用方法', '公募区分'],
        note: ['備考'],
      },
      required: ['name', 'start', 'end'],
    },
    evaluations: {
      label: '人事評価',
      fields: {
        number: ['職員番号', '番号', '個人番号', '職員コード'],
        name: ['氏名', '名前', '職員氏名'],
        fiscalYear: ['年度', '評価年度'],
        evaluator: ['評価者', '一次評価者'],
        ability: ['能力評価', '能力'],
        performance: ['業績評価', '業績'],
        overall: ['総合評価', '総合', '評語'],
        recommend: ['再度の任用', '次年度任用', '所見（任用）'],
        comment: ['所見', 'コメント', '評価コメント'],
      },
      required: ['name', 'fiscalYear'],
    },
    applicants: {
      label: '応募者',
      fields: {
        name: ['氏名', '名前', '応募者氏名'],
        kana: ['ふりがな', 'フリガナ', 'カナ'],
        gender: ['性別'],
        birth: ['生年月日'],
        phone: ['電話番号', '連絡先', '電話'],
        address: ['住所'],
        note: ['備考'],
      },
      required: ['name'],
    },
  };

  function normalizeHeader(h) {
    return String(h == null ? '' : h)
      .normalize('NFKC')
      .replace(/[\s　]/g, '')
      .replace(/[（）()]/g, (c) => ({ '（': '(', '）': ')' }[c] || c))
      .toLowerCase();
  }
  /** 見出し行を探して、フィールド→列番号の対応表を返す（先頭10行を走査） */
  function detectColumns(rows, schemaKey) {
    const schema = IMPORT_SCHEMAS[schemaKey];
    let best = { headerRow: -1, map: {}, score: 0 };
    const limit = Math.min(rows.length, 10);
    for (let r = 0; r < limit; r++) {
      const cells = (rows[r] || []).map(normalizeHeader);
      const map = {};
      let score = 0;
      for (const [field, aliases] of Object.entries(schema.fields)) {
        const normAliases = aliases.map(normalizeHeader);
        // 完全一致を優先し、なければ前方一致
        let idx = cells.findIndex((c) => c && normAliases.includes(c));
        if (idx < 0) idx = cells.findIndex((c) => c && normAliases.some((a) => c.startsWith(a)));
        if (idx >= 0 && !Object.values(map).includes(idx)) { map[field] = idx; score += 1; }
      }
      if (score > best.score) best = { headerRow: r, map, score };
    }
    return best;
  }

  function excelValueToISO(v) {
    if (v == null || v === '') return '';
    if (v instanceof Date) return toISO(v);
    if (typeof v === 'number') {
      // Excelのシリアル値（1900年日付系）
      const d = new Date(Math.round((v - 25569) * 86400 * 1000));
      return toISO(new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    }
    const s = String(v).trim();
    let m = s.match(/^(\d{4})[\/\-.年](\d{1,2})[\/\-.月](\d{1,2})日?$/);
    if (m) return toISO(new Date(+m[1], +m[2] - 1, +m[3]));
    m = s.match(/^(R|令和)\s*(\d{1,2}|元)[\/\-.年](\d{1,2})[\/\-.月](\d{1,2})日?$/);
    if (m) {
      const y = 2018 + (m[2] === '元' ? 1 : Number(m[2]));
      return toISO(new Date(y, +m[3] - 1, +m[4]));
    }
    m = s.match(/^(H|平成)\s*(\d{1,2}|元)[\/\-.年](\d{1,2})[\/\-.月](\d{1,2})日?$/);
    if (m) {
      const y = 1988 + (m[2] === '元' ? 1 : Number(m[2]));
      return toISO(new Date(y, +m[3] - 1, +m[4]));
    }
    m = s.match(/^(S|昭和)\s*(\d{1,2}|元)[\/\-.年](\d{1,2})[\/\-.月](\d{1,2})日?$/);
    if (m) {
      const y = 1925 + (m[2] === '元' ? 1 : Number(m[2]));
      return toISO(new Date(y, +m[3] - 1, +m[4]));
    }
    return '';
  }
  /** 「令和8年度」「R8」「2026」などを西暦の年度に */
  function parseFiscalYear(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number') return v > 1900 ? v : 2018 + v;
    const s = String(v).trim();
    let m = s.match(/(\d{4})/);
    if (m) return Number(m[1]);
    m = s.match(/(?:R|令和)\s*(\d{1,2}|元)/);
    if (m) return 2018 + (m[1] === '元' ? 1 : Number(m[1]));
    return null;
  }
  function parseGender(v) {
    const s = String(v == null ? '' : v).trim();
    if (['男', '男性', 'M', 'm', '1'].includes(s)) return 'M';
    if (['女', '女性', 'F', 'f', '2', '0'].includes(s)) return 'F';
    return '';
  }
  function parseAppointType(v, hours, settings) {
    const s = String(v == null ? '' : v);
    if (/フル|2号|第2号/.test(s)) return 'full';
    if (/パート|1号|第1号/.test(s)) return 'part';
    if (Number(hours) > 0 && Number(hours) === Number(settings.fullTimeWeeklyHours)) return 'full';
    return 'part';
  }
  function parsePayType(v) {
    const s = String(v == null ? '' : v);
    if (/日/.test(s)) return 'daily';
    if (/時/.test(s)) return 'hourly';
    return 'monthly';
  }
  function parseRecruit(v) {
    const s = String(v == null ? '' : v);
    if (/再度|再任|更新|継続/.test(s)) return 'reappoint';
    return 'public';
  }
  function parseRecommend(v) {
    const s = String(v == null ? '' : v);
    if (!s) return '';
    if (/不可|否|×/.test(s)) return 'no';
    if (/検討|保留|△/.test(s)) return 'hold';
    if (/可|適|○|〇/.test(s)) return 'yes';
    return '';
  }
  function toNumber(v) {
    if (v == null || v === '') return '';
    const n = Number(String(v).replace(/[,，円\s]/g, ''));
    return isNaN(n) ? '' : n;
  }
  /* ------------------------------------------------------------
   * テキスト（人事システムの検索結果をテキストで保存・コピーしたもの）
   * タブ区切り（人事システムの出力）を基本に、カンマ区切り（CSV）にも対応する。
   * Excelで読むと「H12-03-17」のような和暦や、先頭の0が変わることがあるが、
   * テキストは書かれたとおりの文字で読む。
   * ------------------------------------------------------------ */
  /** バイト列を文字列にする（UTF-8で読めなければShift_JIS） */
  function decodeText(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let text;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(u8);
    } catch (e) {
      text = new TextDecoder('shift_jis').decode(u8);
    }
    return text.replace(/^\uFEFF/, '');
  }
  /** CSVの1行を列に分ける（"…" で囲まれた値・"" のエスケープに対応） */
  function splitCsvLine(line) {
    const out = [];
    let cur = '';
    let q = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (q) {
        if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch;
      } else if (ch === '"' && cur === '') q = true;
      else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch;
    }
    out.push(cur);
    return out;
  }
  /**
   * テキストを行・列の配列にする。
   * 区切り：タブがあればタブ、なければカンマ。どちらもなければ error を返す
   * （空欄の列があると、空白区切りでは列の位置がずれて正しく読めないため）。
   */
  function parseDelimitedText(text) {
    const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
    if (!lines.length) return { rows: [], delimiter: '', error: 'テキストが空です。' };
    let delimiter = '';
    if (lines.some((l) => l.includes('\t'))) delimiter = 'tab';
    else if (lines.some((l) => l.includes(','))) delimiter = 'comma';
    if (!delimiter) {
      return { rows: [], delimiter: '', error: '列の区切り（タブまたはカンマ）が見つかりません。人事システムからタブ区切りのテキストで保存したファイルか、画面からコピーした内容をそのまま貼り付けてください（空白区切りは、空欄の列があると列がずれるため読み込めません）。' };
    }
    const rows = lines.map((l) => (delimiter === 'tab' ? l.split('\t') : splitCsvLine(l)).map((c) => c.trim()));
    return { rows, delimiter, error: '' };
  }

  function cellText(v) {
    if (v == null) return '';
    if (v instanceof Date) return toISO(v);
    return String(v).trim();
  }

  /**
   * シートの行データ（2次元配列）を取込用レコードに変換する。
   * 戻り値：{ records, skipped, map, headerRow }
   */
  function rowsToRecords(rows, schemaKey, settings) {
    const schema = IMPORT_SCHEMAS[schemaKey];
    const det = detectColumns(rows, schemaKey);
    const missing = schema.required.filter((f) => det.map[f] === undefined);
    if (det.headerRow < 0 || missing.length) {
      return {
        records: [],
        skipped: [],
        map: det.map,
        headerRow: det.headerRow,
        error: `見出し行に必要な列が見つかりません：${missing.map((f) => schema.fields[f][0]).join('、')}`,
      };
    }
    const records = [];
    const skipped = [];
    for (let r = det.headerRow + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const get = (f) => (det.map[f] === undefined ? '' : row[det.map[f]]);
      if (!cellText(get('name'))) { if (row.some((c) => c != null && c !== '')) skipped.push({ row: r + 1, reason: '氏名が空欄' }); continue; }
      const rec = {};
      for (const f of Object.keys(schema.fields)) rec[f] = get(f);
      // 型の整形
      rec.name = cellText(rec.name).replace(/\s+/g, ' ');
      if ('number' in rec) rec.number = cellText(rec.number);
      if ('kana' in rec) rec.kana = cellText(rec.kana);
      if ('gender' in rec) rec.gender = parseGender(rec.gender);
      if ('birth' in rec) rec.birth = excelValueToISO(rec.birth);
      for (const f of ['phone', 'address', 'note', 'dept', 'section', 'title', 'evaluator', 'comment']) {
        if (f in rec) rec[f] = cellText(rec[f]);
      }
      if (schemaKey === 'appointments') {
        rec.start = excelValueToISO(rec.start);
        rec.end = excelValueToISO(rec.end);
        rec.weeklyHours = toNumber(rec.weeklyHours);
        rec.type = parseAppointType(rec.type, rec.weeklyHours, settings);
        rec.payType = parsePayType(rec.payType);
        rec.payAmount = toNumber(rec.payAmount);
        rec.recruitMethod = parseRecruit(rec.recruitMethod);
        if (!rec.start || !rec.end) { skipped.push({ row: r + 1, reason: '任期の日付が読み取れません' }); continue; }
      }
      if (schemaKey === 'evaluations') {
        rec.fiscalYear = parseFiscalYear(rec.fiscalYear);
        rec.recommend = parseRecommend(rec.recommend);
        for (const f of ['ability', 'performance', 'overall']) rec[f] = cellText(rec[f]).toUpperCase();
        if (!rec.fiscalYear) { skipped.push({ row: r + 1, reason: '年度が読み取れません' }); continue; }
      }
      rec._row = r + 1;
      records.push(rec);
    }
    return { records, skipped, map: det.map, headerRow: det.headerRow };
  }

  /* ------------------------------------------------------------
   * 総務課「任用一覧」Excel（1行＝1任用）の読込・書出し
   * ------------------------------------------------------------ */
  /** 'R8.4.1' → '2026-04-01'（R/H/令和/平成、区切りは . / 年月日） */
  function parseWarekiShort(v) {
    return excelValueToISO(typeof v === 'string' ? v.normalize('NFKC').replace(/\s/g, '') : v);
  }
  function toWarekiShort(iso) {
    const d = parseISO(iso);
    if (!d) return '';
    const e = eraOf(d);
    const md = `${d.getMonth() + 1}.${d.getDate()}`;
    return e ? `${e.code}${e.year}.${md}` : `${d.getFullYear()}.${md}`;
  }
  /** 'R8.4.1～R9.3.31' → ['2026-04-01','2027-03-31'] */
  function parsePeriod(v) {
    if (v == null || v === '') return null;
    const s = String(v).normalize('NFKC').replace(/\s/g, '');
    const parts = s.split(/[~〜～―]|から|-(?=[RHS令平昭])/).filter(Boolean);
    if (parts.length < 2) return null;
    const a = parseWarekiShort(parts[0].replace(/まで$/, ''));
    const b = parseWarekiShort(parts[parts.length - 1].replace(/まで$/, ''));
    return a && b ? [a, b] : null;
  }
  /** 切替時期のセル：Excelで「4/1」と入力されると年付きの日付になるため、月/日の文字にする */
  function switchCellText(v) {
    if (v == null) return '';
    if (v instanceof Date) return `${v.getMonth() + 1}/${v.getDate()}`;
    const s = String(v).trim();
    return s === '-' || s === '－' ? '' : s;
  }
  function dashToEmpty(v) {
    const s = cellText(v);
    return s === '-' || s === '－' || s === 'ー' ? '' : s;
  }

  const ICHIRAN_COLUMNS = [
    // [フィールド, 見出しの判定（NFKC・空白除去後）]
    ['ukagai', (h) => h.startsWith('任用伺')],
    ['yearInService', (h) => h === '会計年度'],
    ['number', (h) => h === '職員番号'],
    ['kubun', (h) => h === '区分'],
    ['name', (h) => h === '氏名'],
    ['kana', (h) => h === 'フリガナ' || h === 'ふりがな'],
    ['deptCode', (h) => h === '所属CD' || h === '所属コード'],
    ['dept', (h) => h === '所属名' || h === '所属'],
    ['account', (h) => h === '会計'],
    ['budgetCode', (h) => h === '予算科目'],
    ['period', (h) => h === '任用期間'],
    ['workplace', (h) => h === '就業場所'],
    ['title', (h) => h === '業務内容'],
    ['weeklyHours', (h) => h.startsWith('勤務時間')],
    ['annualLeave', (h) => h.startsWith('年休')],
    ['baseAmount', (h) => h === '基礎額'],
    ['payTypeText', (h) => h === '給料・報酬'],
    ['payDay', (h) => h === '給料・報酬支給日'],
    ['bonus', (h) => h.startsWith('期末手当')],
    ['commuteDay', (h) => h === '通勤手当支給日'],
    ['socialIns', (h) => h.endsWith('社会保険')],
    ['kyosaiSwitch', (h) => h.includes('共済切替')],
    ['empIns', (h) => h.endsWith('雇保/退手')],
    ['taishuSwitch', (h) => h.includes('退手切替')],
    ['hoikushiCheck', (h) => h.includes('保育士特定登録')],
    ['note', (h) => h === '備考'],
  ];
  const ICHIRAN_HEADERS = ['任用\n伺い', '会計\n年度', '職員\n番号', '区分', '氏名', 'ﾌﾘｶﾞﾅ', '所属\nCD', '所属名', '会計', '予算科目', '任用期間',
    '就業\n場所', '業務内容', '勤務\n時間/週', '年休\n（日数）', '基礎額', '給料・報酬', '', '給料・報酬\n支給日', '期末手当\n支給の有無',
    '通勤手当\n支給日', '{FY}\n社会保険', '健保→共済\n切替時期', '{FY}\n雇保/退手', '雇保→退手\n切替時期', '保育士特定登録取消者管理システム', '備考'];

  function ichiranHeaderKey(h) { return String(h == null ? '' : h).normalize('NFKC').replace(/\s/g, ''); }

  /** 見出し行を探して列の対応を返す。「給料・報酬」の右隣の見出しなし列を金額とする。 */
  function detectIchiranColumns(rows) {
    for (let r = 0; r < Math.min(rows.length, 10); r++) {
      const hs = (rows[r] || []).map(ichiranHeaderKey);
      if (!hs.includes('氏名') || !(hs.includes('任用期間') || hs.includes('区分'))) continue;
      const map = {};
      hs.forEach((h, i) => {
        if (!h) return;
        const hit = ICHIRAN_COLUMNS.find(([f, test]) => map[f] === undefined && test(h));
        if (hit) map[hit[0]] = i;
      });
      if (map.payTypeText !== undefined && !hs[map.payTypeText + 1]) map.payAmount = map.payTypeText + 1;
      const fyHeader = hs.find((h) => /社会保険$/.test(h));
      const fy = fyHeader ? fiscalYearOf(parseWarekiShort(fyHeader.replace(/社会保険$/, '')) || '') : null;
      return { headerRow: r, map, fy: Number.isFinite(fy) ? fy : null };
    }
    return { headerRow: -1, map: {}, fy: null };
  }

  function parseKubun(kubunText, payTypeText) {
    const s = String(kubunText || '').normalize('NFKC');
    if (/フル/.test(s)) return 'full';
    const t = `${s}${String(payTypeText || '')}`;
    if (/時間/.test(t)) return 'part_hourly';
    if (/日額/.test(t)) return 'part_daily';
    if (/月額/.test(t) || /パート/.test(s)) return 'part_monthly';
    return '';
  }

  /**
   * 任用一覧の行データ（2次元配列）を取込用レコードに変換する。
   * defaultFy：任用期間が空欄の行に使う年度（見出しの「R8.4.1 社会保険」から読めればそちらを優先）
   */
  function parseNinyoIchiran(rows, defaultFy) {
    const det = detectIchiranColumns(rows);
    if (det.headerRow < 0) {
      return { records: [], skipped: [], error: '「氏名」「任用期間」（または「区分」）の見出しがある行が見つかりません。任用一覧の様式か確認してください。' };
    }
    const fy = det.fy || defaultFy;
    const records = [];
    const skipped = [];
    const get = (row, f) => (det.map[f] === undefined ? '' : row[det.map[f]]);
    for (let r = det.headerRow + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const name = cellText(get(row, 'name'));
      if (!name) { if (row.some((c) => c != null && c !== '')) skipped.push({ row: r + 1, reason: '氏名が空欄' }); continue; }
      const notes = [];
      const kubun = parseKubun(get(row, 'kubun'), get(row, 'payTypeText'));
      if (!kubun) notes.push('区分を読み取れないため「パート(月額)」として登録');
      let period = parsePeriod(get(row, 'period'));
      if (!period) {
        if (!fy) { skipped.push({ row: r + 1, reason: '任用期間が空欄で、年度も判定できません' }); continue; }
        period = [fiscalYearStart(fy), fiscalYearEnd(fy)];
        notes.push(`任用期間が空欄のため${fyLabel(fy)}の1年間として登録（要確認）`);
      }
      const hoursRaw = get(row, 'weeklyHours');
      const hoursNum = toNumber(hoursRaw);
      const yis = toNumber(get(row, 'yearInService'));
      const rec = applyKubun({
        number: cellText(get(row, 'number')),
        name,
        kana: cellText(get(row, 'kana')),
        ukagai: /[○〇◯済]/.test(cellText(get(row, 'ukagai'))),
        yearInService: yis === '' ? '' : yis,
        deptCode: cellText(get(row, 'deptCode')),
        dept: cellText(get(row, 'dept')),
        account: cellText(get(row, 'account')),
        budgetCode: cellText(get(row, 'budgetCode')),
        start: period[0],
        end: period[1],
        workplace: cellText(get(row, 'workplace')),
        title: cellText(get(row, 'title')),
        weeklyHours: hoursNum,
        hoursText: hoursNum === '' ? dashToEmpty(hoursRaw) : '',
        annualLeave: toNumber(dashToEmpty(get(row, 'annualLeave'))),
        baseAmount: toNumber(get(row, 'baseAmount')),
        payAmount: toNumber(get(row, 'payAmount')),
        payDay: dashToEmpty(get(row, 'payDay')),
        bonus: dashToEmpty(get(row, 'bonus')),
        commuteDay: dashToEmpty(get(row, 'commuteDay')),
        socialIns: normInsText(dashToEmpty(get(row, 'socialIns'))),
        kyosaiSwitch: switchCellText(get(row, 'kyosaiSwitch')),
        empIns: normInsText(dashToEmpty(get(row, 'empIns'))),
        taishuSwitch: switchCellText(get(row, 'taishuSwitch')),
        hoikushiCheck: cellText(get(row, 'hoikushiCheck')),
        note: cellText(get(row, 'note')),
        recruitMethod: Number(yis) >= 2 ? 'reappoint' : 'public',
      }, kubun || 'part_monthly');
      rec._row = r + 1;
      rec._notes = notes;
      records.push(rec);
    }
    return { records, skipped, map: det.map, headerRow: det.headerRow, fy };
  }

  /** 任用一覧の様式（同じ列構成）で書き出す行データ */
  function ninyoIchiranRows(data, fy, settings, opts = {}) {
    const header = ICHIRAN_HEADERS.map((h) => h.replace('{FY}', toWarekiShort(fiscalYearStart(Number(fy)))));
    const list = data.appointments
      .filter((a) => a.status !== 'canceled' && a.start && fiscalYearOf(a.start) === Number(fy))
      // opts.asOf：その日に在職している人だけ（退職済み・採用前を除く）
      .filter((a) => !opts.asOf || inServiceAt(data, a, opts.asOf).ok)
      .sort((a, b) => String(a.deptCode || '').localeCompare(String(b.deptCode || '')) || String(a.dept || '').localeCompare(String(b.dept || ''), 'ja'));
    const rows = [header];
    for (const a of list) {
      const s = data.staff.find((x) => x.id === a.staffId) || {};
      const sw = fullTimeSwitchDates(data, a, settings);
      const md = (iso) => { const d = parseISO(iso); return d ? `${d.getMonth() + 1}/${d.getDate()}` : ''; };
      rows.push([
        a.ukagai ? '○' : '',
        yearInServiceOf(data, a),
        s.number || '',
        KUBUN_LABEL[kubunOf(a)],
        s.name || '',
        s.kana || '',
        a.deptCode || '',
        a.dept || '',
        a.account || '',
        a.budgetCode || '',
        `${toWarekiShort(a.start)}～${toWarekiShort(a.end)}`,
        a.workplace || '',
        a.title || '',
        hoursOf(a) != null ? hoursOf(a) : a.hoursText || '',
        a.annualLeave === '' || a.annualLeave == null ? (annualLeaveDays(data, a, settings) || '-') : a.annualLeave,
        a.baseAmount === '' || a.baseAmount == null ? '' : a.baseAmount,
        PAY_TYPE_LABEL[a.payType] || '',
        a.payAmount === '' || a.payAmount == null ? '' : a.payAmount,
        a.payDay || expectedPayDay(a),
        a.bonus || bonusEligibility(a, settings) || '',
        a.commuteDay || expectedPayDay(a),
        a.socialIns || '',
        a.kyosaiSwitch || (sw ? md(sw.kyosai) : '-'),
        a.empIns || '',
        a.taishuSwitch || (sw ? md(sw.taishu) : '-'),
        a.hoikushiCheck || '-',
        a.note || '',
      ]);
    }
    return rows;
  }

  /* ------------------------------------------------------------
   * 人事システムの職員名簿（番号・区分名・氏名・ﾌﾘｶﾞﾅ・性別・生年月日・採用日…）
   * 採用があったとき・初めて使うときに取り込み、職員台帳の基本情報を埋める。
   * PASS・内線等・財務・労務などの業務に不要な列は読み込まない。
   * ------------------------------------------------------------ */
  const MEIBO_COLUMNS = [
    ['number', (h) => h === '番号' || h === '職員番号'],
    ['category', (h) => h === '区分名'],
    ['status', (h) => h === '身分'],
    ['jobType', (h) => h === '職種'],
    ['name', (h) => h === '氏名'],
    ['kana', (h) => h === 'フリガナ' || h === 'ふりがな'],
    ['gender', (h) => h === '性別'],
    ['birth', (h) => h === '生年月日'],
    ['hireDate', (h) => h === '採用日' || h === '採用年月日'],
    ['retireDate', (h) => h === '退職日'],
    ['deptCode', (h) => h === '所属CD'],
    ['dept', (h) => h === '所属名'],
    ['title', (h) => h === '職名'],
    ['section', (h) => h === '係名'],
    ['sideJob', (h) => h === '兼職'],
    ['grade', (h) => h === '級'],
    ['step', (h) => h === '号'],
    ['inService', (h) => h === '在職'],
    ['postal', (h) => h === '郵便番号'],
    ['address1', (h) => h === '住所'],
    ['address2', (h) => h === '住所方書'],
    ['phone', (h) => h === '電話'],
    ['mobile', (h) => h === '携帯'],
    ['email', (h) => h === 'MAIL' || h === 'メール'],
    ['emergencyName', (h) => h === '緊急時氏名'],
    ['emergencyRelation', (h) => h === '緊急時続柄'],
    ['emergencyPhone', (h) => h === '緊急時電話'],
  ];
  function meiboHeaderKey(h) { return String(h == null ? '' : h).normalize('NFKC').replace(/\s/g, '').toUpperCase(); }
  /** 名簿の性別：1＝男性、0または2＝女性（人事システムの出力） */
  function parseMeiboGender(v) {
    const s = String(v == null ? '' : v).normalize('NFKC').trim();
    if (s === '1' || /男/.test(s)) return 'M';
    if (s === '0' || s === '2' || /女/.test(s)) return 'F';
    return '';
  }
  /**
   * 名簿の行データを取込用レコードに変換する。
   * このアプリは会計年度任用職員の管理用のため、C列（区分名）が「会計年度任用職員」の行だけを読む。
   * それ以外の行（正職員など）は、氏名を含め一切の値を読まずに件数だけ数える。
   */
  const MEIBO_TARGET_CATEGORY = '会計年度任用職員';
  function isMeiboTarget(v) {
    return String(v == null ? '' : v).normalize('NFKC').replace(/\s/g, '') === MEIBO_TARGET_CATEGORY;
  }
  function parseMeibo(rows) {
    let headerRow = -1;
    const map = {};
    for (let r = 0; r < Math.min(rows.length, 10); r++) {
      const hs = (rows[r] || []).map(meiboHeaderKey);
      if (!hs.includes('氏名') || !(hs.includes('採用日') || hs.includes('生年月日'))) continue;
      headerRow = r;
      hs.forEach((h, i) => {
        const hit = MEIBO_COLUMNS.find(([f, test]) => map[f] === undefined && test(h));
        if (hit) map[hit[0]] = i;
      });
      break;
    }
    if (headerRow < 0) return { records: [], skipped: [], excludedCount: 0, error: '「氏名」と「採用日」（または「生年月日」）の見出しがある行が見つかりません。職員名簿の形式か確認してください。' };
    // 区分名の列（見出しがなければC列）
    if (map.category === undefined) map.category = 2;
    const get = (row, f) => (map[f] === undefined ? '' : row[map[f]]);
    const records = [];
    const skipped = [];
    let excludedCount = 0;
    for (let r = headerRow + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      if (!row.some((c) => c != null && c !== '')) continue;
      const category = cellText(get(row, 'category'));
      if (!isMeiboTarget(category)) { excludedCount += 1; continue; }
      const name = cellText(get(row, 'name'));
      if (!name) { skipped.push({ row: r + 1, reason: '氏名が空欄' }); continue; }
      const addr = [cellText(get(row, 'address1')), cellText(get(row, 'address2'))].filter(Boolean).join('　');
      const inService = cellText(get(row, 'inService'));
      records.push({
        _row: r + 1,
        number: cellText(get(row, 'number')),
        name,
        kana: cellText(get(row, 'kana')),
        gender: parseMeiboGender(get(row, 'gender')),
        birth: excelValueToISO(get(row, 'birth')),
        hireDate: excelValueToISO(get(row, 'hireDate')),
        retireDate: excelValueToISO(get(row, 'retireDate')),
        category: MEIBO_TARGET_CATEGORY,
        jobType: cellText(get(row, 'jobType')),
        deptCode: cellText(get(row, 'deptCode')),
        dept: cellText(get(row, 'dept')),
        title: cellText(get(row, 'title')),
        section: cellText(get(row, 'section')),
        grade: cellText(get(row, 'grade')),
        step: cellText(get(row, 'step')),
        inService: inService === '' ? '' : inService === '1' ? '在職' : '非在職',
        postal: cellText(get(row, 'postal')),
        address: addr,
        phone: cellText(get(row, 'phone')),
        mobile: cellText(get(row, 'mobile')),
        email: cellText(get(row, 'email')),
        emergencyName: cellText(get(row, 'emergencyName')),
        emergencyRelation: cellText(get(row, 'emergencyRelation')),
        emergencyPhone: cellText(get(row, 'emergencyPhone')),
      });
    }
    return { records, skipped, excludedCount, headerRow, map };
  }
  /* ------------------------------------------------------------
   * 人事評価の一覧（人事システムの「会計年度任用職員_評価一覧」）
   * 列の並びは年ごとに変わることがあるため、見出しの名前で列を探す（順番には頼らない）。
   * 取り出す情報：会計年度任用年数（3年周期の年目）・再度の任用の希望・退職の意向・評語・合計点・評価コメント・評価者
   * ------------------------------------------------------------ */
  const HYOKA_COLUMNS = [
    ['number', '職員番号', (h) => h === '職員番号' || h === '番号'],
    ['kubun', '身分', (h) => h === '身分' || h === '区分'],
    ['name', '氏名', (h) => h === '氏名'],
    ['kana', 'フリガナ', (h) => h === 'フリガナ' || h === 'ふりがな' || h === 'カナ'],
    ['dept', '所属名', (h) => h === '所属名' || h === '所属'],
    ['title', '職名', (h) => h === '職名'],
    ['fy', '年度', (h) => h === '年度' || h === '評価年度'],
    ['period', '期', (h) => h === '期' || h === '評価期間'],
    ['total', '合計', (h) => h === '合計' || h === '合計点'],
    ['grade', '評価', (h) => h === '評価' || h === '評語'],
    ['overall', '総合評価', (h) => h === '総合評価' || h === '所見' || h === '総合所見'],
    ['years', '会計年度任用年数', (h) => h.startsWith('会計年度任用年数') || h === '任用年数'],
    ['wish', '再度の任用の希望', (h) => (h.includes('再度の任用') || h.includes('再任用')) && h.includes('希望')],
    ['retire', '退職の意向', (h) => h.includes('退職') && h.includes('意向')],
    ['evalDate', '評価年月日', (h) => h === '評価年月日' || h === '評価日'],
    ['ev1Title', '一次評価者職', (h) => h === '一次評価者職'],
    ['ev1Name', '一次評価者氏名', (h) => h === '一次評価者氏名' || h === '一次評価者'],
    ['ev2Title', '二次評価者職', (h) => h === '二次評価者職'],
    ['ev2Name', '二次評価者氏名', (h) => h === '二次評価者氏名' || h === '二次評価者'],
  ];
  /**
   * システムに登録されている、その年度の3年周期の年目（人事評価の一覧の会計年度任用年数と突き合わせる）。
   * その年度の任用があれば任用の年目（入力値・年数確認データ・任用履歴から）、なければ年数確認データの値。なければ null
   */
  function systemCycleYear(data, staffId, fy) {
    if (!staffId) return null;
    const appt = latestAppointmentsOfFy(data, fy).find((a) => a.staffId === staffId);
    if (appt) return yearInServiceOf(data, appt);
    const st = staffOf(data, staffId);
    const y = st && st.cycleYears ? Number(st.cycleYears[fy]) : 0;
    return y > 0 ? y : null;
  }
  /**
   * 3年周期の年目を手で直す（「年目・任用意向」から）。
   * その年度の任用（取消以外）の年目と、職員の年度ごとの年数をそろえ、直した記録（元の年目・日時）を残す。
   * 戻り値：{ changed, from, to, nextAppts }（nextAppts は翌年度に登録済みの任用。年目の確認用）
   */
  function setCycleYear(data, staffId, fy, year, atISO, settings) {
    const to = Number(year);
    const st = staffOf(data, staffId);
    if (!st || !(to > 0)) return { changed: false };
    const limit = Number(((settings || data.settings || {}).reappointLimit) ?? 2);
    const from = systemCycleYear(data, staffId, fy);
    const apptsOf = (y) => data.appointments.filter((a) => a.staffId === staffId && a.status !== 'canceled' && a.start && fiscalYearOf(a.start) === Number(y))
      .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
    const appts = apptsOf(fy);
    // 翌年度以降の任用：直す前の年目（自動計算を含む）を先に控えておく
    const later = [];
    for (let y = Number(fy) + 1; apptsOf(y).length; y++) later.push({ fy: y, appts: apptsOf(y).map((a) => ({ a, year: yearInServiceOf(data, a) })) });
    if (from === to && appts.every((a) => Number(a.yearInService) === to)) return { changed: false, from, to, updatedNext: [], skippedNext: [] };
    for (const a of appts) {
      a.yearInService = to;
      a.recruitMethod = to >= 2 ? 'reappoint' : 'public';
    }
    st.cycleYears = { ...(st.cycleYears || {}), [fy]: to };
    const prev = st.cycleYearsManual && st.cycleYearsManual[fy];
    // 元の年目は最初に直す前の値を残す（何度直しても「元」は変わらない）。元に戻したら記録を消す
    const orig = prev ? prev.from : from;
    const manual = { ...(st.cycleYearsManual || {}) };
    if (orig === to) delete manual[fy];
    else manual[fy] = { from: orig, to, at: atISO || new Date().toISOString() };
    st.cycleYearsManual = manual;
    // 翌年度以降の任用の年目も直す：前年度が上限（3年目）なら公募の1年目、それ以外は前年度＋1の再度の任用。
    // 直す前の年目から決まるとおりに入っている任用だけ直す（手で別の値にしたものは変えずに知らせる）
    const expected = (y) => (y > limit ? { method: 'public', year: 1 } : { method: 'reappoint', year: y + 1 });
    const updatedNext = [];
    const skippedNext = [];
    let prevOld = from;
    let prevNew = to;
    for (const g of later) {
      const expOld = prevOld ? expected(prevOld) : null;
      const expNew = expected(prevNew);
      let nextOld = null;
      let nextNew = null;
      for (const { a, year: before } of g.appts) {
        const matches = expOld && before === expOld.year && (!a.recruitMethod || a.recruitMethod === expOld.method);
        if (matches) {
          if (before !== expNew.year || a.recruitMethod !== expNew.method) {
            a.yearInService = expNew.year;
            a.recruitMethod = expNew.method;
            updatedNext.push({ appt: a, fy: g.fy, from: before, to: expNew.year, method: expNew.method });
          }
          if (nextNew == null) { nextOld = before; nextNew = expNew.year; }
        } else {
          skippedNext.push({ appt: a, fy: g.fy, year: before, expected: expNew.year });
          if (nextNew == null) { nextOld = before; nextNew = before; }
        }
      }
      if (st.cycleYears && st.cycleYears[g.fy] != null && nextNew != null && nextOld !== nextNew) st.cycleYears = { ...st.cycleYears, [g.fy]: nextNew };
      if (nextOld === nextNew) break; // それより先は変わらない
      prevOld = nextOld;
      prevNew = nextNew;
    }
    return { changed: true, from, to, updatedNext, skippedNext };
  }
  /** 再度の任用の希望：希望する→yes、希望しない→no、空欄→''（不明な書き方は raw のまま返す） */
  function parseWish(v) {
    const s = String(v == null ? '' : v).normalize('NFKC').replace(/\s/g, '');
    if (!s) return { value: '', raw: '' };
    if (/しない|しません|無|なし|否|×/.test(s)) return { value: 'no', raw: s };
    if (/希望|する|有|あり|可|○|〇/.test(s)) return { value: 'yes', raw: s };
    return { value: '', raw: s };
  }
  /** 退職の意向：空欄・「無」「なし」などは意向なし。それ以外（有・あり・退職する・文章）は意向あり */
  function parseRetireIntent(v) {
    const text = String(v == null ? '' : v).trim();
    const s = text.normalize('NFKC').replace(/\s/g, '');
    if (!s) return { flag: false, text: '' };
    if (/^(無|無し|なし|ない|ありません|しない|-|ー|－|×)$/.test(s)) return { flag: false, text };
    return { flag: true, text };
  }
  function parseHyokaIchiran(rows, settings) {
    let headerRow = -1;
    const map = {};
    const headers = [];
    for (let r = 0; r < Math.min(rows.length, 10); r++) {
      const hs = (rows[r] || []).map((h) => String(h == null ? '' : h).normalize('NFKC').replace(/\s/g, ''));
      if (!hs.includes('氏名') || !hs.some((h) => HYOKA_COLUMNS.some(([f, , t]) => ['years', 'wish', 'retire', 'grade', 'overall'].includes(f) && t(h)))) continue;
      headerRow = r;
      hs.forEach((h, i) => {
        headers.push(h);
        const hit = HYOKA_COLUMNS.find(([f, , t]) => map[f] === undefined && h && t(h));
        if (hit) map[hit[0]] = i;
      });
      break;
    }
    if (headerRow < 0) return { records: [], skipped: [], error: '「氏名」と「会計年度任用年数」「再度の任用の希望」「退職の意向」「評価」のいずれかの見出しがある行が見つかりません。人事評価の一覧か確認してください。' };
    const get = (row, f) => (map[f] === undefined ? '' : row[map[f]]);
    const scale = (settings && settings.gradeScale) || ['S', 'A', 'B', 'C', 'D'];
    const isGrade = (v) => scale.includes(String(v == null ? '' : v).normalize('NFKC').trim().toUpperCase());
    const body = rows.slice(headerRow + 1).filter((row) => (row || []).some((c) => c != null && c !== ''));
    // 「総合評価」の列が評語（S〜D）だけなら評語、文章なら評価コメントとして読む
    const overallIsGrade = map.overall !== undefined && body.some((row) => cellText(get(row, 'overall'))) && body.every((row) => !cellText(get(row, 'overall')) || isGrade(get(row, 'overall')));
    const records = [];
    const skipped = [];
    for (let r = headerRow + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      if (!row.some((c) => c != null && c !== '')) continue;
      const name = cellText(get(row, 'name'));
      const number = cellText(get(row, 'number'));
      if (!name && !number) { skipped.push({ row: r + 1, reason: '職員番号・氏名が空欄' }); continue; }
      const notes = [];
      const yearsText = String(get(row, 'years') == null ? '' : get(row, 'years')).normalize('NFKC').replace(/[^0-9]/g, '');
      const years = yearsText ? Number(yearsText) : '';
      const wish = parseWish(get(row, 'wish'));
      if (wish.raw && !wish.value) notes.push(`再度の任用の希望「${wish.raw}」を読み取れません`);
      const retire = parseRetireIntent(get(row, 'retire'));
      const gradeRaw = cellText(overallIsGrade ? get(row, 'overall') : get(row, 'grade')).normalize('NFKC').toUpperCase();
      const grade = isGrade(gradeRaw) ? gradeRaw : '';
      const retiredMark = /退職/.test(cellText(get(row, 'grade'))) || /退職/.test(cellText(get(row, 'total')))
        || cellText(get(row, 'overall')) === '退職';
      if (gradeRaw && !grade && !retiredMark) notes.push(`評価「${gradeRaw}」を読み取れません`);
      const totalNum = Number(String(get(row, 'total') == null ? '' : get(row, 'total')).normalize('NFKC'));
      const evaluator = [
        cellText(get(row, 'ev1Title')) || cellText(get(row, 'ev1Name')) ? `一次：${[cellText(get(row, 'ev1Title')), cellText(get(row, 'ev1Name'))].filter(Boolean).join(' ')}` : '',
        cellText(get(row, 'ev2Title')) || cellText(get(row, 'ev2Name')) ? `二次：${[cellText(get(row, 'ev2Title')), cellText(get(row, 'ev2Name'))].filter(Boolean).join(' ')}` : '',
      ].filter(Boolean).join('／');
      records.push({
        _row: r + 1, _notes: notes, number, name, kana: cellText(get(row, 'kana')), kubunText: cellText(get(row, 'kubun')),
        dept: cellText(get(row, 'dept')), title: cellText(get(row, 'title')),
        fiscalYear: parseFiscalYear(get(row, 'fy')), period: cellText(get(row, 'period')),
        total: get(row, 'total') !== '' && Number.isFinite(totalNum) ? totalNum : '', grade, retiredMark,
        comment: overallIsGrade ? '' : cellText(get(row, 'overall')),
        years, wish: wish.value, wishRaw: wish.raw, retireIntent: retire.flag, retireText: retire.text,
        evaluatedAt: excelValueToISO(get(row, 'evalDate')), evaluator,
      });
    }
    const used = new Set(Object.values(map));
    return {
      records, skipped, headerRow, map,
      columns: HYOKA_COLUMNS.filter(([f]) => map[f] !== undefined).map(([f, label]) => ({ field: f, label, header: headers[map[f]], col: map[f] })),
      missing: HYOKA_COLUMNS.filter(([f]) => ['years', 'wish', 'retire'].includes(f) && map[f] === undefined).map(([, label]) => label),
      ignored: headers.filter((h, i) => h && !used.has(i)),
      overallIsGrade,
    };
  }

  // 評価・照会回答用。番号の先頭ゼロは保持し、入力された番号と氏名の両方を照合する。
  function importStaffIndex(data) {
    const numbers = new Map(), names = new Map();
    const put = (map, key, st) => {
      if (!key) return;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(st);
    };
    for (const st of data.staff) {
      put(numbers, searchKey(st.number), st);
      put(names, searchKey(st.name), st);
    }
    return { numbers, names };
  }
  function matchImportStaff(data, rec, index = importStaffIndex(data)) {
    const number = searchKey(rec.number), name = searchKey(rec.name);
    const byNo = index.numbers.get(number) || [], byName = index.names.get(name) || [];
    const candidates = [...new Set([...byNo, ...byName])];
    const hold = conflict => ({ staff: null, conflict, candidates });
    const ok = staff => ({ staff, conflict: '', candidates });
    if (byNo.length > 1) return hold('同じ職員番号が台帳に複数あります');
    if (byNo.length) {
      if (name && !byName.includes(byNo[0])) return hold('職員番号と氏名が一致しません');
      return ok(byNo[0]);
    }
    if (!name) return hold('氏名がなく、台帳の職員を特定できません');
    if (byName.length > 1) return hold('同姓同名のため職員を特定できません');
    if (byName.length && number && searchKey(byName[0].number)) return hold('氏名は一致しますが、職員番号が違います');
    return ok(byName[0] || null);
  }
  /** 名簿・職員台帳の取込用：番号・氏名・生年月日を照合し、食い違い・曖昧なものは保留にする（台帳を上書きしない） */
  function matchRosterStaff(data, rec, index = importStaffIndex(data)) {
    const number = searchKey(rec.number), name = searchKey(rec.name), birth = rec.birth || '';
    const byNo = (number && index.numbers.get(number)) || [], byName = (name && index.names.get(name)) || [];
    const candidates = [...new Set([...byNo, ...byName])];
    const hold = conflict => ({ staff: null, conflict, candidates });
    const ok = staff => ({ staff, conflict: '', candidates });
    const birthDiff = st => !!(birth && st.birth && st.birth !== birth);
    if (byNo.length > 1) return hold('同じ職員番号が台帳に複数あります');
    if (byNo.length) {
      if (name && !byName.includes(byNo[0])) return hold('職員番号は一致しますが、氏名が違います');
      if (birthDiff(byNo[0])) return hold('職員番号と氏名は一致しますが、生年月日が違います');
      return ok(byNo[0]);
    }
    if (!name) return hold('氏名がなく、台帳の職員を特定できません');
    if (!byName.length) return ok(null);
    if (byName.length > 1) {
      const hits = birth ? byName.filter(st => st.birth === birth) : [];
      if (hits.length === 1 && !(number && searchKey(hits[0].number))) return ok(hits[0]);
      return hold('同姓同名の職員が台帳に複数いるため、特定できません');
    }
    if (number && searchKey(byName[0].number)) return hold('氏名は一致しますが、職員番号が違います');
    if (birthDiff(byName[0])) return hold('氏名は一致しますが、生年月日が違います（同姓同名の別人の可能性）');
    return ok(byName[0]);
  }

  /** 名簿で職員を探す：職員番号 → 氏名と生年月日 → 氏名（1人に決まる場合） */
  function findStaffForMeibo(data, rec) {
    if (rec.number) {
      const byNo = data.staff.find((s) => s.number && String(s.number) === String(rec.number));
      if (byNo) return byNo;
    }
    const key = String(rec.name || '').replace(/[\s　]/g, '');
    const same = data.staff.filter((s) => String(s.name).replace(/[\s　]/g, '') === key);
    if (rec.birth) {
      const hit = same.find((s) => s.birth === rec.birth);
      if (hit) return hit;
      const noBirth = same.filter((s) => !s.birth && (!s.number || !rec.number));
      return noBirth.length === 1 ? noBirth[0] : null;
    }
    return same.length === 1 ? same[0] : null;
  }
  /** 名簿の採用日を含む任用が登録されているか（新規採用者の任用登録漏れの確認） */
  function hasAppointmentOn(data, staffId, iso) {
    return data.appointments.some((a) => a.staffId === staffId && a.status !== 'canceled' && a.start <= iso && iso <= (a.originalEnd || a.end));
  }

  /** 職員番号優先、なければ氏名（空白除去）で職員を探す */
  function findStaff(data, number, name) {
    if (number) {
      const byNo = data.staff.find((s) => s.number && String(s.number) === String(number));
      if (byNo) return byNo;
    }
    const key = String(name || '').replace(/[\s　]/g, '');
    if (!key) return null;
    const hits = data.staff.filter((s) => String(s.name).replace(/[\s　]/g, '') === key);
    return hits.length === 1 ? hits[0] : null;
  }

  /* ------------------------------------------------------------
   * 年度替わり事務のチェックリスト
   * 総務課長通知（陸高総号外。R7.11.5・R7.11.28・R8.1.8×2・R8.1.26・R8.2.26）の
   * 令和8年度任用の日程をひな形とし、他の年度は同じ月日を土日・祝日・年末年始を避けてずらす。
   * ------------------------------------------------------------ */
  /** 春分の日（1980〜2099年の近似式） */
  function shunbunDay(y) {
    return Math.floor(20.8431 + 0.242194 * (y - 1980) - Math.floor((y - 1980) / 4));
  }
  /** 閉庁日（土日・11〜4月の祝日と振替休日・年末年始12/29〜1/3） */
  function isClosedDay(iso) {
    const d = parseISO(iso);
    const dow = d.getDay();
    if (dow === 0 || dow === 6) return true;
    const m = d.getMonth() + 1;
    const day = d.getDate();
    if ((m === 12 && day >= 29) || (m === 1 && day <= 3)) return true;
    const y = d.getFullYear();
    const holidays = (yy) => {
      const firstMon = ((8 - new Date(yy, 0, 1).getDay()) % 7) + 1; // 1月の第1月曜
      return [`${yy}-11-03`, `${yy}-11-23`, `${yy}-01-01`, toISO(new Date(yy, 0, firstMon + 7)), `${yy}-02-11`, `${yy}-02-23`,
        toISO(new Date(yy, 2, shunbunDay(yy))), `${yy}-04-29`];
    };
    const hs = holidays(y);
    if (hs.includes(iso)) return true;
    // 振替休日：日曜の祝日の翌日（以降の平日）
    for (const h of hs) {
      if (parseISO(h).getDay() !== 0) continue;
      let n = addDaysISO(h, 1);
      while (hs.includes(n)) n = addDaysISO(n, 1);
      if (n === iso) return true;
    }
    return false;
  }
  /** 閉庁日なら前（before）または後（after）の開庁日にずらす */
  function toBusinessDay(iso, dir) {
    let d = iso;
    const step = dir === 'after' ? 1 : -1;
    for (let i = 0; i < 10 && isClosedDay(d); i++) d = addDaysISO(d, step);
    return d;
  }
  /** 対象年度（4/1任用の年度）の m月d日。11・12月は前年 */
  function yearEndDate(targetFy, md, dir = 'before') {
    if (!md) return '';
    const [m, d] = md;
    const y = m >= 5 ? targetFy - 1 : targetFy;
    return toBusinessDay(toISO(new Date(y, m - 1, d)), dir);
  }
  const YEAR_END_SRC = {
    kibo: '任用に係る会計年度任用職員の任用希望調査について（R7.11.5 総務課長通知）',
    kakunin: '会計年度任用職員の再度の任用に係る確認について（R7.11.28 総務課長通知）',
    boshu: '会計年度任用職員の募集方法について（R8.1.8 総務課長通知）',
    saido: '任用に係る会計年度任用職員の再度の任用について（R8.1.8 総務課長通知）',
    senko: '会計年度任用職員の選考方法について（R8.1.26 総務課長通知）',
    okuri: '申送事項（総務課職員係）年間スケジュール 4月',
    kirikae: '年度切替に伴う会計年度任用職員の任用及び退職に係る事務手続きについて（R8.2.26 総務課長通知）',
  };
  /**
   * 総務課（職員係）が通知ごとに行うこと。
   * notice=通知日、due=回答・提出期限、due2=2つ目の期限（[月,日]。令和8年度任用の通知の日程）。
   * steps[].at：['notice'|'due'|'due2', ずらす日数] または ['md', [月,日], 'before'|'after']
   * tracker：回答の受付状況を記録する相手（課・職員）の種類
   */
  /** 通知 → 取りまとめ → データ確定 の3工程 */
  const YE_STEPS = (notice, matome, kakutei, tabs = {}, matomeAt = ['due', 0], kakuteiAt = ['due', 7]) => [
    { key: 'tsuchi', label: `通知（${notice}）`, at: ['notice', 0] },
    { key: 'matome', label: `取りまとめ（${matome}）`, at: matomeAt, tab: tabs.matome },
    { key: 'kakutei', label: `データ確定（${kakutei}）`, at: kakuteiAt, tab: tabs.kakutei },
  ];
  /** 予算議決の確認を pos 番目に入れる（任用の起案日・特定財源の職員への通知は議決後） */
  const withGiketsu = (steps, pos) => [...steps.slice(0, pos), { key: 'giketsu', label: '予算議決の確認（議決日を画面上部に入力）', at: ['budget', 0] }, ...steps.slice(pos)];
  const YEAR_END_NOTICES = [
    { key: 'kibo', title: '任用希望調査', src: 'kibo', notice: [11, 5], due: [11, 21], dueLabel: '回答期限',
      points: ['翌年度に新たに任用を希望する職（職務内容等）と、今年度で廃止する事業の職員を「任用希望調査シート」で報告してもらう', '引き続き任用する職員（4会計年度目以降の公募を含む）は報告不要', 'グループウェアのメッセージで職員係へ送信'],
      tracker: { type: 'all', label: '回答', step: 'matome' },
      steps: YE_STEPS('任用希望調査シートを添付', '回答の受付・未回答の課へ督促', '新規・増員の職を「公募職種」に入力、廃止事業の職員を確認', { kakutei: 'recruit' }) },
    { key: 'kakunin', title: '再度の任用に係る確認', src: 'kakunin', notice: [11, 28], due: [12, 8], dueLabel: '提出期限',
      points: ['人事評価面談の結果で、再度の任用の希望の有無が確認できなかった職員について、各課に本人へ確認してもらう', '任用開始から3会計年度目の職員は人事評価の結果による再度の任用の対象外（翌年度も任用するなら公募。再度の応募は可）'],
      tracker: { type: 'wishMissing', label: '提出', step: 'matome' },
      steps: YE_STEPS('別紙：希望の有無が未確認の職員一覧', '提出の受付・未提出の課へ督促', '本人の希望を「年目・任用意向」に入力し、再度の任用の対象者を確定', { kakutei: 'intent' }) },
    { key: 'boshu', title: '募集方法（募集職種一覧）', src: 'boshu', notice: [1, 8], due: [1, 16], dueLabel: '修正の提出期限',
      points: ['選考スケジュール：募集 1/22〜1/30、選考 2/2〜2/20、合否通知・結果報告 2/27', '募集はハローワークインターネットサービスへの求人申込み', '募集職種一覧に加筆修正があれば朱書き訂正して提出してもらう', '募集人数に達した場合は受付期間内でも締め切ってよい'],
      steps: [
        { key: 'tsuchi', label: '通知（募集職種一覧・募集案内を添付）', at: ['notice', 0] },
        { key: 'kyujin', label: '求人確認（ハローワークインターネットサービスへの求人申込み・内容の確認。募集開始の前日まで）', at: ['md', [1, 21], 'before'], tab: 'recruit' },
      ] },
    { key: 'saido', title: '再度の任用（本人への通知）', src: 'saido', notice: [1, 8], due: [3, 19], dueLabel: '本人通知の期限',
      points: ['各課から現職員へ、様式1（行う）・様式2（行わない）・様式3（対象外：3会計年度目）で通知してもらう', '予算の議決までは再度の任用となる見込みとして扱う', '特定財源で人件費を措置している職員は、予算の議決後に通知', '総務課合議は不要。対象者一覧に修正があれば連絡してもらう'],
      tracker: { type: 'reappoint', label: '本人通知', step: 'matome' },
      steps: withGiketsu(YE_STEPS('対象者一覧・様式1〜3を添付', '対象者一覧の修正連絡の受付・各課の本人通知の完了確認', '「再度の任用」で翌年度の任用を登録', { kakutei: 'reappoint' }), 2) },
    { key: 'senko', title: '選考方法・選考結果報告', src: 'senko', notice: [1, 26], due: [2, 27], dueLabel: '結果報告の期限',
      points: ['書類審査（書類審査採点表）又は面接審査（面接評定表）。どちらにするかは各課が判断', '面接の日程は各課が申込者と調整。併願者は担当課間で調整（紹介状は併願数分）', '結果報告に添付：応募者一覧表、採点表又は評定表、応募者全員の応募申込書・職務等経歴書（必要に応じて資格証の写し）'],
      tracker: { type: 'recruit', label: '結果報告', step: 'matome' },
      steps: YE_STEPS('様式の保存先を明記', '選考結果報告の受付・添付書類の確認', '合格者を「採用試験」に記録し、翌年度の任用を登録', { kakutei: 'exam' }) },
    { key: 'kirikae', title: '年度切替の任用・退職の事務手続き', src: 'kirikae', notice: [2, 26], due: [3, 23], dueLabel: '起案の合議期限', due2: [3, 31], due2Label: '退職者の書類の期限',
      points: ['4/1付け任用（再度の任用を含む）は、記載例・任用予定者一覧を参考に起案して総務課へ合議', '起案日は当初予算の議決後の日付。添付は辞令書・勤務条件通知書のみ（履歴書等は不要）', '3/31付け退職者は、資格確認証（マイナ保険証未取得の場合）・タイムカード・名札ケースを提出'],
      tracker: { type: 'kian', label: '合議', step: 'matome' },
      tracker2: { type: 'retire', label: '退職者の書類', step: 'matome', items: ['資格確認証', 'タイムカード', '名札ケース'] },
      steps: withGiketsu(YE_STEPS('記載例・任用予定者一覧を添付', '任用起案の合議・3/31退職者の書類の受付', '翌年度の任用一覧を確定、退職者の退職を登録', { kakutei: 'appoint' }, ['due2', 0], ['due2', 1]), 1) },
    { key: 'shikaku', title: '4月の資格取得・喪失手続き', src: 'okuri', kind: 'task', notice: [4, 1], noticeDir: 'none', noticeLabel: '任用開始', due: [4, 5], dueLabel: '期限',
      points: ['新規採用者の資格取得手続き（共済短期・厚生年金・雇用保険）', '退職者の社会保険等の喪失手続き（共済組合・厚生年金・雇用保険・総合事務組合）', '対象外の欄は、任用の「社会保険」「雇保／退手」の入力（未入力なら週時間からの目安）で決めています'],
      tracker: { type: 'newHire', label: '新規採用者の資格取得', step: 'shutoku', store: 'hire', ins: true, items: ['共済(短期)', '厚生年金', '雇用保険'], fromAppt: true },
      tracker2: { type: 'retire', label: '退職者の資格喪失', step: 'soshitsu', store: 'soshitsu', ins: true, items: ['共済組合', '厚生年金', '雇用保険', '総合事務組合'] },
      steps: [
        { key: 'shutoku', label: '新規採用者の資格取得手続き（共済短期・厚生年金・雇用保険）', at: ['due', 0], tab: 'appoint' },
        { key: 'soshitsu', label: '退職者の資格喪失手続き（共済組合・厚生年金・雇用保険・総合事務組合）', at: ['due', 0], tab: 'retire' },
      ] },
  ];
  function yearEndNoticeDates(targetFy, n) {
    return {
      notice: n.noticeDir === 'none' ? toISO(new Date(targetFy, n.notice[0] - 1, n.notice[1])) : yearEndDate(targetFy, n.notice, 'before'),
      due: yearEndDate(targetFy, n.due, 'before'),
      due2: n.due2 ? yearEndDate(targetFy, n.due2, 'before') : '',
    };
  }
  /** 手順の目安日（通知日・期限からの日数。閉庁日は避ける） */
  function yearEndStepDate(targetFy, step, dates) {
    const [base, v, dir] = step.at;
    if (base === 'md') return yearEndDate(targetFy, v, dir || 'before');
    const from = dates[base];
    if (!from) return '';
    return toBusinessDay(addDaysISO(from, v), v > 0 ? 'after' : 'before');
  }
  /** 対象年度（4/1任用の年度）のチェックリストがなければ作る。作ったら true */
  function ensureYearEnd(data, targetFy) {
    if (!data.yearEnd || typeof data.yearEnd !== 'object') data.yearEnd = {};
    let list = data.yearEnd[targetFy];
    let changed = false;
    if (!list || list.version !== 3) {
      list = data.yearEnd[targetFy] = { version: 3, createdAt: toISO(new Date()), budgetDate: '', notices: {} };
      changed = true;
    }
    // 4月の手続きの期限を4/10（仮）から4/5に変えたため、仮の日付のままなら直す
    const sk = list.notices.shikaku;
    if (sk && sk.dates && sk.dates.due === yearEndDate(targetFy, [4, 10], 'before')) {
      sk.dates.due = yearEndDate(targetFy, [4, 5], 'before');
      changed = true;
    }
    for (const n of YEAR_END_NOTICES) {
      if (list.notices[n.key]) continue;
      list.notices[n.key] = { dates: yearEndNoticeDates(targetFy, n), steps: {}, responses: {}, retire: {}, memo: '' };
      changed = true;
    }
    return changed;
  }
  /** 任用の社会保険・雇保／退手（未入力なら目安） */
  function insuranceOf(data, a, settings) {
    const soc = a.socialIns || ((suggestSocialIns(data, a, settings) || {}).value) || '';
    const emp = a.empIns || ((suggestEmpIns(data, a, settings) || {}).value) || '';
    return { soc, emp };
  }
  /**
   * 資格取得・喪失の欄が対象外か。社会保険「無」→共済・厚生年金は対象外、
   * 雇用保険でない→雇用保険は対象外、退手でない→総合事務組合は対象外。未入力は対象として残す。
   */
  function insuranceNa(item, ins) {
    if (!ins) return false;
    if (/共済|厚生年金/.test(item)) return ins.soc === '無';
    if (item === '雇用保険') return ins.emp === '無' || ins.emp === '退手';
    if (item === '総合事務組合') return ins.emp !== '' && ins.emp !== '退手';
    return false;
  }
  /* ------------------------------------------------------------
   * 新規採用者の資格取得手続きの確認
   * ------------------------------------------------------------ */
  /** 資格取得の欄（年度替わり事務の「新規採用者の資格取得」と同じ） */
  const SHUTOKU_ITEMS = ['共済(短期)', '厚生年金', '雇用保険'];
  /**
   * 新規採用（前日まで在職していない）の任用か。
   * 前の任用が前日まで続いていれば継続。任用の履歴がないときは、人事システムの在職期間 → 職員名簿の採用日で判断する。
   */
  function isNewHire(data, a) {
    if (!a || a.status === 'canceled' || !parseISO(a.start)) return false;
    const prevDay = addDaysISO(a.start, -1);
    const others = data.appointments.filter((b) => b.id !== a.id && b.staffId === a.staffId && b.status !== 'canceled' && b.start && b.start < a.start);
    if (others.some((b) => !b.end || b.end >= prevDay)) return false;
    if (others.length) return true; // 前の任用はあるが途切れている（再採用）
    const st = staffOf(data, a.staffId);
    const periods = st ? sortedPeriods(st, false) : [];
    if (periods.length) return !periods.some((p) => p.start <= prevDay && (!p.end || p.end >= prevDay));
    if (st && parseISO(st.hireDate)) return st.hireDate >= a.start;
    return true;
  }
  /** 任用の資格取得手続きの記録（欄の名前 → 済にした日）。年度替わり事務で付けた記録も読む */
  function shutokuRecord(data, a) {
    const rec = { ...(a.shutoku || {}) };
    const fy = fiscalYearOf(a.start);
    // 以前の年度替わり事務（4月1日の採用者）の記録：yearEnd[年度].notices.*.hire[職員ID][欄の番号]
    const ye = ((data.yearEnd || {})[fy] || {}).notices || {};
    for (const n of Object.values(ye)) {
      const old = n && n.hire && n.hire[a.staffId];
      if (!old || a.start !== fiscalYearStart(fy)) continue;
      SHUTOKU_ITEMS.forEach((it, i) => { if (old[i] && !rec[it]) rec[it] = true; });
    }
    return rec;
  }
  /** 資格取得手続きの状況（欄ごとの対象外・済） */
  function shutokuStatus(data, a, settings) {
    const ins = insuranceOf(data, a, settings);
    const rec = shutokuRecord(data, a);
    const ex = shutokuExplain(data, a, settings);
    const items = SHUTOKU_ITEMS.map((name) => {
      const e = ex.items.find((x) => x.name === name) || {};
      return { name, na: e.need === 'no', need: e.need, reason: e.reason, basis: e.basis, doneAt: rec[name] || '' };
    });
    const left = items.filter((x) => !x.na && !x.doneAt).length;
    return { ins, items, left, done: left === 0 };
  }
  /** 資格取得手続きを済にする／戻す */
  function setShutoku(data, a, item, done, todayISO) {
    const rec = shutokuRecord(data, a);
    if (done) rec[item] = todayISO || toISO(new Date());
    else delete rec[item];
    a.shutoku = rec;
    // 年度替わり事務の古い記録は使わない（任用の記録に一本化）
    const fy = fiscalYearOf(a.start);
    const ye = ((data.yearEnd || {})[fy] || {}).notices || {};
    for (const n of Object.values(ye)) if (n && n.hire && n.hire[a.staffId]) delete n.hire[a.staffId];
    return rec;
  }
  /**
   * 資格取得手続きの説明（任用の判定と同じ根拠で、なぜ必要か・対象外かを示す）。
   * 戻り値：{ items:[{ name, need: 'yes'|'no'|'check', reason, basis }], switches:[{ label, date, basis }], summary }
   */
  function shutokuExplain(data, a, settings) {
    const S = settings || data.settings || DEFAULT_SETTINGS;
    const h = hoursOf(a);
    const days = parseISO(a.start) && parseISO(a.end) ? diffDays(a.start, a.end) + 1 : 0;
    const full = a.type === 'full';
    // 任用に入っている値が判定と同じなら判定の理由を、違えば「手で入れた値」として示す
    const pick = (stored, sugg) => (stored && (!sugg || stored !== sugg.value) ? { value: stored, sure: true, manual: true, judged: sugg ? sugg.value : '' } : sugg);
    const soc = pick(a.socialIns, suggestSocialIns(data, a, S));
    const emp = pick(a.empIns, suggestEmpIns(data, a, S));
    const hTxt = h == null ? '週の勤務時間が未入力' : `週${h}時間`;
    // 社会保険（共済組合（短期）・厚生年金）
    let socNeed;
    let socReason;
    if (!soc) { socNeed = 'check'; socReason = `${hTxt}のため判定できません。任用の「週の勤務時間」を入れてください（対象として残しています）。`; }
    else if (soc.manual) { socNeed = soc.value === '無' ? 'no' : 'yes'; socReason = `任用の入力で社会保険が「${soc.value}」になっています${soc.judged ? `（判定では「${soc.judged}」）` : ''}。`; }
    else if (full) { socNeed = 'yes'; socReason = 'フルタイムのため、任用の日から加入します。'; }
    else if (soc.value === '無') { socNeed = 'no'; socReason = `${hTxt}（20時間未満）のため対象外です。`; }
    else if (!soc.sure) { socNeed = 'check'; socReason = `${hTxt}（20時間以上${S.socialInsHours}時間未満）：賃金月額8.8万円以上・雇用期間1年以上見込み・学生でない の要件を満たせば加入します。`; }
    else { socNeed = 'yes'; socReason = `${hTxt}（${S.socialInsHours}時間以上）のため加入します。`; }
    // 雇用保険
    let empNeed;
    let empReason;
    if (!emp) { empNeed = 'check'; empReason = `${hTxt}のため判定できません。任用の「週の勤務時間」を入れてください（対象として残しています）。`; }
    else if (emp.manual) { empNeed = emp.value === '雇用保険' ? 'yes' : 'no'; empReason = `任用の入力で雇保／退手が「${emp.value}」になっています${emp.judged ? `（判定では「${emp.judged}」）` : ''}。${emp.value === '退手' ? '退職手当（総合事務組合）の対象のため雇用保険は対象外です。' : ''}`; }
    else if (full) { empNeed = emp.value === '退手' ? 'no' : 'yes'; empReason = emp.value === '退手' ? 'フルタイムの継続で退職手当（総合事務組合）の対象のため、雇用保険は対象外です。' : 'フルタイムのため、任用の日から加入します（のちに退職手当へ切り替わります）。'; }
    else if (emp.value === '雇用保険') { empNeed = 'yes'; empReason = `${hTxt}（${S.empInsHours}時間以上）かつ任期${days}日（31日以上）のため加入します。`; }
    else { empNeed = 'no'; empReason = h != null && h < Number(S.empInsHours) ? `${hTxt}（${S.empInsHours}時間未満）のため対象外です。` : `任期${days}日（31日未満）のため対象外です。`; }
    const items = [
      { name: '共済(短期)', need: socNeed, reason: socReason, basis: '市マニュアル第Ⅶ章1' },
      { name: '厚生年金', need: socNeed, reason: socReason, basis: '市マニュアル第Ⅶ章1' },
      { name: '雇用保険', need: empNeed, reason: empReason, basis: '市マニュアル第Ⅶ章2' },
    ];
    // フルタイム：今後の切替（そのときに改めて手続き）
    const switches = [];
    if (full) {
      const sw = fullTimeSwitchDates(data, a, S);
      if (sw) {
        switches.push({ label: '雇用保険 → 退職手当（総合事務組合）', date: sw.taishu, basis: `必要日数以上の月が引き続いて${S.taishuMonths}月を超えた日（総合事務組合 退職手当支給条例第2条）` });
        switches.push({ label: '共済組合（短期）→ 共済組合', date: sw.kyosai, basis: `必要日数以上の月が引き続き${S.kyosaiMonths}月を超えた日（【国】地方公務員等共済組合法）` });
      }
    }
    const need = items.filter((x) => x.need !== 'no').map((x) => x.name);
    return { items, switches, need, kubun: KUBUN_LABEL[kubunOf(a)], hours: h, days };
  }
  /** 期間内に採用日がある新規採用者と資格取得手続きの状況（採用日順） */
  function newHireShutokuList(data, fromISO, toISO_, settings) {
    return data.appointments
      .filter((a) => a.status !== 'canceled' && a.start && a.start >= fromISO && a.start <= toISO_ && isNewHire(data, a))
      .sort((x, y) => (x.start < y.start ? -1 : x.start > y.start ? 1 : 0))
      .map((a) => ({ appt: a, staff: staffOf(data, a.staffId) || {}, ...shutokuStatus(data, a, settings) }));
  }

  /* ------------------------------------------------------------
   * 採用試験の合格者をまとめて任用登録
   * ------------------------------------------------------------ */
  /** 合格者と同一人物の職員（台帳にいれば）：氏名（空白を除く）と生年月日で照合 */
  function findStaffForApplicant(data, app) {
    if (app.staffId) { const s = staffOf(data, app.staffId); if (s) return s; }
    const key = String(app.name || '').replace(/[\s　]/g, '');
    if (!key) return null;
    return data.staff.find((s) => String(s.name || '').replace(/[\s　]/g, '') === key && (!app.birth || !s.birth || s.birth === app.birth)) || null;
  }
  /** 合格者の任用の既定値（試験の所属・職・区分、試験日の翌年度の4/1〜3/31） */
  function hireDefaults(exam) {
    const fy = exam.examDate && parseISO(exam.examDate) ? fiscalYearOf(exam.examDate) + 1 : fiscalYearOf(toISO(new Date())) + 1;
    return { dept: exam.dept || '', title: exam.title || '', kubun: exam.type === 'full' ? 'full' : 'part_monthly', start: fiscalYearStart(fy), end: fiscalYearEnd(fy) };
  }
  /**
   * 新規採用の任用（下書き）を作る（公募による採用・1年目）。自動で決まる項目（報酬・保険・年休など）も入れる。
   * v：{ dept, title, kubun, start, end, weeklyHours }。extra：任用に足す項目（備考・試験IDなど）。data には入れない。
   */
  function newHireDraft(data, staff, v, settings, extra = {}, isNewStaff = false) {
    const S = settings || data.settings || DEFAULT_SETTINGS;
    const kubun = v.kubun || 'part_monthly';
    const hours = v.weeklyHours !== '' && v.weeklyHours != null && !isNaN(Number(v.weeklyHours)) ? Number(v.weeklyHours)
      : kubun === 'full' ? Number(S.fullTimeWeeklyHours) || '' : '';
    const draft = applyKubun({
      id: uid('ap'), staffId: staff.id, recruitMethod: 'public', yearInService: 1,
      deptCode: v.deptCode || '', dept: v.dept || '', workplace: v.dept || '', title: v.title || '', start: v.start, end: v.end, weeklyHours: hours,
      weeklyDays: v.weeklyDays !== '' && v.weeklyDays != null && Number(v.weeklyDays) > 0 ? Number(v.weeklyDays) : kubun === 'full' ? 5 : '',
      fiscalYear: parseISO(v.start) ? fiscalYearOf(v.start) : '', status: '', renewals: [], createdAt: new Date().toISOString(), ...extra,
    }, kubun);
    const tmp = { ...data, staff: isNewStaff ? data.staff.concat([staff]) : data.staff, appointments: data.appointments.concat([draft]) };
    fillAutoValues(tmp, draft, S);
    return draft;
  }
  /** 採用試験の合格者の任用（下書き）。台帳にいなければ職員も作る（data にはまだ入れない） */
  function hireDraftFromApplicant(data, exam, app, v, settings) {
    const existing = findStaffForApplicant(data, app);
    const staff = existing || { id: uid('st'), name: app.name, kana: app.kana || '', gender: app.gender || '', birth: app.birth || '', phone: app.phone || '', address: app.address || '', note: '', createdAt: new Date().toISOString() };
    const draft = newHireDraft(data, staff, v, settings, { note: `${exam.name || '採用試験'} 合格`, examId: exam.id }, !existing);
    return { staff, isNewStaff: !existing, draft };
  }
  /** 職員名簿などから取り込んだ職員の任用の既定値（名簿の所属・職名・採用日〜その年度末） */
  function hireDefaultsFromStaff(staff, fallbackStart) {
    const start = parseISO(staff.hireDate) ? staff.hireDate : fallbackStart;
    return { deptCode: staff.rosterDeptCode || '', dept: staff.rosterDept || '', title: staff.rosterTitle || '', kubun: 'part_monthly', start, end: parseISO(start) ? fiscalYearEnd(fiscalYearOf(start)) : '', weeklyHours: '' };
  }
  /** 回答を受け付ける相手（課・職員）。保存済みの相手も残す */
  function yearEndTargets(data, fy, type, settings, saved) {
    const latest = latestAppointmentsOfFy(data, fy);
    const depts = (list) => [...new Set(list.map((a) => a.dept).filter(Boolean))];
    let keys = [];
    if (type === 'all') keys = depts(latest);
    else if (type === 'wishMissing') keys = depts(latest.filter((a) => { const ev = evaluationFor(data, a.staffId, fy); return (!ev || !ev.wish) && isIntentTarget(a) && inServiceAt(data, a, defaultAsOf(fy)).ok; }));
    else if (type === 'recruit') {
      const dec = data.recruitDecisions || {};
      keys = depts([
        ...recruitNeeds(data, fy, settings).filter((x) => ((dec[`${fy + 1}:${x.appt.id}`] || {}).decision || 'public') === 'public').map((x) => x.appt),
        ...data.recruitPositions.filter((r) => Number(r.fy) === fy + 1 && (r.decision || 'public') === 'public'),
      ]);
    } else if (type === 'reappoint') {
      keys = depts([
        ...data.appointments.filter((a) => a.status !== 'canceled' && a.start && fiscalYearOf(a.start) === fy + 1 && a.recruitMethod === 'reappoint'),
        ...latest.filter((a) => continuationStatus(data, a, settings).code === 'stay_expected'),
      ]);
    } else if (type === 'kian') {
      keys = depts(data.appointments.filter((a) => a.status !== 'canceled' && a.start && fiscalYearOf(a.start) === fy + 1));
    } else if (type === 'retire' || type === 'newHire') {
      const list = type === 'retire'
        ? latest.filter((a) => a.end === fiscalYearEnd(fy) && ['leave', 'leave_expected', 'public'].includes(continuationStatus(data, a, settings).code))
        : data.appointments.filter((a) => a.status !== 'canceled' && a.start === fiscalYearStart(fy + 1) && isNewHire(data, a));
      const out = list.map((a) => {
        const s = data.staff.find((x) => x.id === a.staffId) || {};
        return { key: a.staffId, label: s.name || '', sub: a.dept || '', ins: insuranceOf(data, a, settings), appt: type === 'newHire' ? a : undefined };
      });
      for (const k of Object.keys(saved || {})) {
        if (!out.some((x) => x.key === k)) out.push({ key: k, label: (saved[k] && saved[k].label) || '', sub: (saved[k] && saved[k].sub) || '' });
      }
      return out;
    }
    for (const k of Object.keys(saved || {})) if (!keys.includes(k)) keys.push(k);
    return keys.map((k) => ({ key: k, label: k }));
  }
  /** 状態：done / overdue / soon（7日以内）/ later */
  function yearEndState(date, done, today) {
    if (done) return 'done';
    if (!date) return 'later';
    if (date < today) return 'overdue';
    if (diffDays(today, date) <= 7) return 'soon';
    return 'later';
  }
  /** 表示用にまとめる（手順の目安日・進み具合・次にやること・回答の状況） */
  function yearEndView(data, targetFy, today, settings) {
    const list = (data.yearEnd || {})[targetFy];
    if (!list) return [];
    const fy = targetFy - 1;
    return YEAR_END_NOTICES.map((n) => {
      const rec = list.notices[n.key] || { dates: {}, steps: {}, responses: {}, retire: {} };
      const dates = { ...rec.dates, budget: list.budgetDate || '' };
      const steps = n.steps.map((s) => {
        const date = yearEndStepDate(targetFy, s, dates);
        const doneAt = rec.steps[s.key] || '';
        return { ...s, date, doneAt, state: yearEndState(date, !!doneAt, today) };
      });
      const tracker = (tr) => {
        if (!tr) return null;
        const store = tr.store || (tr.items ? 'retire' : 'responses');
        const saved = rec[store] || {};
        const targets = yearEndTargets(data, fy, tr.type, settings, saved);
        const rows = targets.map((t) => {
          // 新規採用者の資格取得は任用に記録する（「状況・手続き」の資格取得の確認と同じ記録）
          const r = tr.fromAppt && t.appt ? Object.fromEntries(tr.items.map((it, i) => [i, !!shutokuRecord(data, t.appt)[it]])) : saved[t.key] || {};
          const na = tr.items ? tr.items.map((it) => (tr.ins ? insuranceNa(it, t.ins) : false)) : [];
          const done = tr.items ? tr.items.every((_, i) => na[i] || r[i]) : r.s === 'done' || r.s === 'na';
          return { ...t, rec: r, na, done };
        });
        return { ...tr, store, rows, done: rows.filter((x) => x.done).length, total: rows.length };
      };
      const done = steps.filter((s) => s.doneAt).length;
      const next = steps.find((s) => !s.doneAt) || null;
      return {
        key: n.key, title: n.title, source: YEAR_END_SRC[n.src], points: n.points, dueLabel: n.dueLabel, due2Label: n.due2Label || '',
        dates, memo: rec.memo || '', steps, done, total: steps.length, next,
        state: next ? next.state : 'done',
        noticeLabel: n.noticeLabel || '通知日',
        tracker: tracker(n.tracker),
        tracker2: tracker(n.tracker2),
      };
    });
  }

  /* ------------------------------------------------------------
   * 科目（会計・款項目）
   * 年度始めに「会計・款項目 アップロード」の一覧を取り込み、年度途中の追加は手入力する。
   * 任用の「会計」「予算科目」と款項目表示（またはコード）で突き合わせる。
   * ------------------------------------------------------------ */
  /** 科目の項目（キー, 見出し） */
  const KAMOKU_FIELDS = [
    ['srcId', 'ID'], ['deptCode', '所属'], ['dept', '所属名'], ['zaimuCode', '財務'], ['zaimuName', '財務名'],
    ['accountCode', '会計'], ['account', '会計名'], ['code', '款項目コード'], ['display', '款項目表示'], ['name', '款項目名'],
    ['subDept', 'サブ所属'], ['subAccount', 'サブ会計'], ['subKamoku', 'サブ科目'],
    ['jicchoCode', '実調部門cd'], ['jicchoName', '実調部門名'], ['teiinCode', '定員部門cd'], ['teiinName', '定員部門名'],
  ];
  /** 款項目表示・予算科目の表記ゆれをそろえる（全角・空白・ハイフンの種類） */
  function normBudget(s) {
    return String(s == null ? '' : s).normalize('NFKC').replace(/[\s　]/g, '').replace(/[‐‑‒–—―−ー－]/g, '-');
  }
  /**
   * 「会計・款項目 アップロード」の一覧を読む。
   * 見出し行は「款項目コード」か「款項目表示」がある行。「財務」の右隣の見出しのない列は財務の名称として読む。
   * 最後の見出しのない列（変・複）は使わない。
   */
  function parseKamoku(rows) {
    const H = (v) => normalizeHeader(v);
    let headerRow = -1;
    for (let r = 0; r < Math.min(rows.length, 15); r++) {
      const hs = (rows[r] || []).map(H);
      if (hs.includes('款項目コード') || hs.includes('款項目表示')) { headerRow = r; break; }
    }
    if (headerRow < 0) return { records: [], skipped: [], headerRow, error: '「款項目コード」または「款項目表示」の見出しがある行が見つかりません。会計・款項目の一覧か確認してください。' };
    const hs = (rows[headerRow] || []).map(H);
    const map = {};
    const names = {
      srcId: ['id'], deptCode: ['所属', '所属cd', '所属コード'], dept: ['所属名'], zaimuCode: ['財務'], accountCode: ['会計', '会計cd', '会計コード'], account: ['会計名'],
      code: ['款項目コード'], display: ['款項目表示'], name: ['款項目名'], subDept: ['サブ所属'], subAccount: ['サブ会計'], subKamoku: ['サブ科目'],
      jicchoCode: ['実調部門cd'], jicchoName: ['実調部門名'], teiinCode: ['定員部門cd'], teiinName: ['定員部門名'],
    };
    for (const [key, list] of Object.entries(names)) {
      const i = hs.findIndex((h) => list.includes(h));
      if (i >= 0) map[key] = i;
    }
    if (map.zaimuCode !== undefined && !hs[map.zaimuCode + 1]) map.zaimuName = map.zaimuCode + 1;
    const records = [];
    const skipped = [];
    for (let r = headerRow + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      if (!row.some((c) => c != null && c !== '')) continue;
      const rec = {};
      for (const [key] of KAMOKU_FIELDS) rec[key] = map[key] === undefined ? '' : cellText(row[map[key]]);
      if (!rec.code && !rec.display) { skipped.push({ row: r + 1, reason: '款項目コード・款項目表示が空欄' }); continue; }
      rec._row = r + 1;
      records.push(rec);
    }
    return { records, skipped, headerRow, map };
  }
  /** 所属名から部を除く（例：総務部総務課 → 総務課）。部だけの所属はそのまま */
  function deptShort(name) {
    const s = String(name || '').trim();
    const m = s.match(/^[^部]+部(.+)$/);
    return m ? m[1] : s;
  }
  /** 科目の表記：所属（課）＋款項目コード（例：総務課-20106000115）。款項目コードがなければ款項目表示 */
  function kamokuKey(k) {
    const code = String(k.code || '').trim() || String(k.display || '').trim();
    const dept = deptShort(k.dept) || String(k.deptCode || '').trim();
    return dept ? `${dept}-${code}` : code;
  }
  /** 突き合わせ用：区切り（ハイフン・空白）を除いた表記 */
  function kamokuMatchKeys(k) {
    const code = String(k.code || '').trim() || String(k.display || '').trim();
    const strip = (v) => normBudget(v).replace(/-/g, '');
    return [deptShort(k.dept), k.dept, k.deptCode].filter(Boolean).map((d) => strip(`${d}${code}`));
  }
  function kamokuOfFy(data, fy) {
    return (data.kamoku || []).filter((k) => Number(k.fy) === Number(fy));
  }
  /** 同じ科目か（IDが同じ、またはIDがなく所属・会計・款項目表示が同じ） */
  function sameKamoku(a, b) {
    if (a.srcId && b.srcId) return String(a.srcId) === String(b.srcId);
    if (a.deptCode && b.deptCode && String(a.deptCode) !== String(b.deptCode)) return false;
    return normBudget(kamokuKey(a)) === normBudget(kamokuKey(b));
  }
  /** 取り込む（同じ科目は上書き、ないものは追加）。apply=false なら件数だけ数える */
  function importKamoku(data, fy, records, apply = true) {
    if (!Array.isArray(data.kamoku)) data.kamoku = [];
    let add = 0;
    let update = 0;
    const now = toISO(new Date());
    for (const r of records) {
      const { _row, ...vals } = r;
      const hit = kamokuOfFy(data, fy).find((k) => sameKamoku(k, vals));
      if (hit) { update++; if (apply) Object.assign(hit, vals, { updatedAt: now }); } else {
        add++;
        if (apply) data.kamoku.push({ id: uid('km'), fy: Number(fy), ...vals, source: 'import', createdAt: now });
      }
    }
    return { add, update };
  }
  /** 前年度などの科目を別の年度へ写す（同じ科目は写さない） */
  function copyKamoku(data, fromFy, toFy) {
    const list = kamokuOfFy(data, fromFy).map(({ id, fy, createdAt, updatedAt, source, ...rest }) => rest);
    return importKamoku(data, toFy, list, true).add;
  }
  /**
   * 任用の科目（任用の年度の科目一覧から、予算科目＝「所属（課）＋款項目コード」で探す）。
   * 所属を部から書いたもの・所属CDで書いたもの、以前の入力（款項目コード・款項目表示だけ）も読み、
   * 款項目だけのときは所属CDが合うものを選ぶ。
   */
  function kamokuOfAppointment(data, appt) {
    const key = normBudget(appt.budgetCode);
    if (!key || !appt.start) return null;
    const digits = key.replace(/\D/g, '');
    const all = kamokuOfFy(data, fiscalYearOf(appt.start));
    const stripped = key.replace(/-/g, '');
    const full = all.find((k) => kamokuMatchKeys(k).includes(stripped));
    if (full) return full;
    const list = all.filter((k) => normBudget(k.code) === key || normBudget(k.display) === key
      || (digits && (String(k.code).replace(/\D/g, '') === digits || String(k.display).replace(/\D/g, '') === digits)));
    if (!list.length) return null;
    const score = (k) => (String(k.deptCode) === String(appt.deptCode || '') ? 2 : 0) + (appt.account && (k.account === appt.account || String(k.accountCode) === String(appt.account)) ? 1 : 0);
    return list.slice().sort((x, y) => score(y) - score(x))[0];
  }
  /** 科目を登録する任用か（フルタイム・月額パートのみ。日額・時間額パートは対象外） */
  function kamokuApplies(appt) {
    return ['full', 'part_monthly'].includes(kubunOf(appt));
  }
  /** 科目を使っている任用（その年度） */
  function appointmentsOfKamoku(data, k) {
    return data.appointments.filter((a) => a.status !== 'canceled' && a.start && fiscalYearOf(a.start) === Number(k.fy) && kamokuApplies(a) && kamokuOfAppointment(data, a) === k);
  }

  /**
   * 基準日に在職しているか（一覧・照会・書き出しの対象にしてよいか）。
   * 退職済み：任期が基準日より前に終わっている、または退職日（人事システムの名簿・アプリの退職登録）が基準日より前。
   * 採用前：任用の開始日、または人事システムの名簿の採用日が基準日より後。
   * 人事システムの在職期間を取り込んでいれば、その期間に基準日が入っているかも見る。
   * 戻り値：{ ok, code, reason, retirePlanned }（retirePlanned：在職中だが退職日が決まっている）
   */
  function inServiceAt(data, appt, asOf) {
    const st = staffOf(data, appt.staffId) || {};
    const w = (iso) => toWarekiShort(iso);
    const no = (code, reason) => ({ ok: false, code, reason });
    if (appt.status === 'canceled') return no('canceled', '任用を取り消し');
    if (isRetiredStaff(st) && parseISO(st.retireDate) && st.retireDate < asOf) return no('retired', `退職済み（人事システムの退職日 ${w(st.retireDate)}）`);
    if (appt.retireType && parseISO(appt.retireDate) && appt.retireDate < asOf) return no('retired', `退職済み（退職日 ${w(appt.retireDate)}）`);
    if (parseISO(appt.end) && appt.end < asOf) return no('ended', `退職済み（任期が ${w(appt.end)} で終了）`);
    if (parseISO(appt.start) && appt.start > asOf) return no('notStarted', `採用前（任用の開始 ${w(appt.start)}）`);
    if (parseISO(st.hireDate) && st.hireDate > asOf) return no('notHired', `採用前（人事システムの採用日 ${w(st.hireDate)}）`);
    const periods = sortedPeriods(st, false);
    if (periods.length && !periods.some((p) => p.start <= asOf && (!p.end || p.end >= asOf))) {
      return no('jinjiOut', '人事システムの在職期間に入っていない（退職済み・採用前の可能性）');
    }
    const planned = [isRetiredStaff(st) ? st.retireDate : '', appt.retireType ? appt.retireDate : ''].filter((d) => parseISO(d) && d >= asOf).sort()[0] || '';
    return { ok: true, code: 'active', reason: '', retirePlanned: planned };
  }
  /**
   * 職員名簿（人事システム）に載っていない在職中の職員（退職している可能性）。
   * 退職者は名簿から消えるので、全員分の名簿を取り込んだときに、名簿にいない在職中の職員を退職の確認対象にする。
   * presentIds：名簿に載っていた職員のID。戻り値：[{ appt, staff }]
   */
  function rosterAbsent(data, presentIds, asOf) {
    const present = new Set(presentIds);
    const map = new Map();
    for (const a of data.appointments) {
      if (a.status === 'canceled' || !a.start || a.retireType) continue;
      if (!inServiceAt(data, a, asOf).ok) continue;
      const cur = map.get(a.staffId);
      if (!cur || a.end > cur.end) map.set(a.staffId, a);
    }
    return [...map.values()].filter((a) => !present.has(a.staffId)).map((a) => ({ appt: a, staff: staffOf(data, a.staffId) || {} }));
  }
  /** 名簿が全員分か（在職中の職員の半分以上が名簿に載っていれば全員分とみなす） */
  function rosterLooksFull(data, presentIds, asOf) {
    const present = new Set(presentIds);
    const active = new Set(data.appointments.filter((a) => a.status !== 'canceled' && a.start && inServiceAt(data, a, asOf).ok).map((a) => a.staffId));
    if (!active.size) return false;
    const hit = [...active].filter((id) => present.has(id)).length;
    return hit >= Math.max(1, Math.ceil(active.size / 2));
  }
  /** 全員分の名簿を取り込んだ結果を記録（名簿にいない在職中の職員に rosterMissing を付け、載っていた職員からは外す） */
  function applyRosterPresence(data, presentIds, todayISO, heldIds = []) {
    const present = new Set(presentIds);
    // 照合を保留した行の候補者は、名簿に載っているかどうか分からないため「名簿にいない」にしない
    const held = new Set(heldIds);
    const absent = rosterAbsent(data, presentIds, todayISO).filter((x) => !held.has(x.staff.id));
    for (const id of present) { const st = staffOf(data, id); if (st) { st.rosterSeenAt = todayISO; delete st.rosterMissing; } }
    for (const { staff } of absent) {
      if (!staff.id) continue;
      if (!staff.rosterMissing || staff.rosterMissing.confirmed) staff.rosterMissing = { at: todayISO };
    }
    data.rosterFullImportedAt = todayISO;
    return absent;
  }
  /** 名簿にいないまま（退職の登録も「在職中」の確認もしていない）在職中の職員 */
  /**
   * ホームの「次の作業」に出す、実際の未処理の数（対象年度 fy・今日 today）。
   * resumeCount：任用の登録が済んでいない職員（下書きを含む。画面側で数えて渡す）
   */
  function homeWorkCounts(data, fy, today, settings, resumeCount) {
    const set = settings || data.settings || {};
    const fyAppts = (data.appointments || []).filter((a) => a.status !== 'canceled' && a.start && fiscalYearOf(a.start) === Number(fy));
    const asOf = defaultAsOf(fy, today);
    const intent = latestAppointmentsOfFy(data, fy).filter((a) => isIntentTarget(a) && inServiceAt(data, a, asOf).ok);
    const shutoku = newHireShutokuList(data, addDaysISO(today, -90), fiscalYearEnd(Number(fy) + 1), set);
    const days = Number(set.expiryAlertDays) || 60;
    const exp = expiringAppointments(data, today, days).filter(({ appt }) => !(data.appointments || []).some((a) => a.staffId === appt.staffId && a.status !== 'canceled' && a.start && fiscalYearOf(a.start) === fiscalYearOf(appt.start) + 1));
    return {
      resume: Number(resumeCount) || 0,
      rosterMissing: rosterMissingList(data, today).length,
      shutokuLeft: shutoku.filter((x) => !x.done).length,
      retireLeft: retireTodoList(data, today).length,
      issues: fyAppts.filter((a) => validateAppointment(a, data, set).length).length,
      wishMissing: intent.filter((a) => { const ev = evaluationFor(data, a.staffId, fy); return !ev || !ev.wish; }).length,
      evalMissing: missingEvaluations(data, fy).length,
      switches: switchAlerts(data, today, set).length,
      expiring: exp.length,
      expiryDays: days,
    };
  }
  /* ------------------------------------------------------------
   * 新規採用の②（任用の登録）の続き：任用が未登録の職員と、途中で保存した下書き
   * ------------------------------------------------------------ */
  /** 任用が1件もない職員（取消を除く）。退職日がある人は除く（過年度の任用がある人・退職者を「未登録」と誤って数えない） */
  function unregisteredStaff(data) {
    const has = new Set((data.appointments || []).filter((a) => a.status !== 'canceled').map((a) => a.staffId));
    return (data.staff || []).filter((s) => !isRetiredStaff(s) && !has.has(s.id));
  }
  /** 退職済みか。本人の過去の退職歴として確認した組合せだけを除外する */
  function isRetiredStaff(s) {
    const c = s && s.rehireConfirmed;
    return !!(s && s.retireDate) && !(c && s.hireDate && s.retireDate < s.hireDate &&
      c.hireDate === s.hireDate && c.retireDate === s.retireDate);
  }
  function hireDraftKey(staffId, fy) { return `${staffId}:${Number(fy)}`; }
  /** 下書きにしない項目（職員はキーで決まる・検索欄・取消フラグ） */
  const HIRE_DRAFT_SKIP = new Set(['staffId', 'staffId-q', 'canceled']);
  /** 下書きを作る。年度は任用期間の開始日から決める（開始日がなければ fallbackFy） */
  function makeHireDraft(staffId, values, fallbackFy, atISO) {
    const v = {};
    for (const [k, x] of Object.entries(values || {})) if (!HIRE_DRAFT_SKIP.has(k) && x != null && typeof x !== 'object') v[k] = x;
    const fy = parseISO(v.start) ? fiscalYearOf(v.start) : Number(fallbackFy);
    return { staffId, fy, values: v, savedAt: atISO || new Date().toISOString() };
  }
  /**
   * 下書きがまだ使えるか：職員が台帳にいる・退職日がない・その年度の任用がまだない。
   * 戻り値：{ ok, code: ok|invalid|staffGone|retired|registered }
   */
  function hireDraftStatus(data, draft) {
    if (!draft || !draft.staffId || !draft.values || !(Number(draft.fy) > 0)) return { ok: false, code: 'invalid' };
    const st = staffOf(data, draft.staffId);
    if (!st) return { ok: false, code: 'staffGone' };
    if (isRetiredStaff(st)) return { ok: false, code: 'retired' };
    const reg = (data.appointments || []).some((a) => a.staffId === draft.staffId && a.status !== 'canceled' && a.start && fiscalYearOf(a.start) === Number(draft.fy));
    if (reg) return { ok: false, code: 'registered' };
    return { ok: true, code: 'ok' };
  }
  /** 保存してある下書き（{キー: 下書き}）から、使えなくなったもの（登録済み・職員削除・キー違い）を除く */
  function pruneHireDrafts(data, drafts) {
    const kept = {};
    const dropped = [];
    for (const [k, d] of Object.entries(drafts || {})) {
      if (d && k === hireDraftKey(d.staffId, d.fy) && hireDraftStatus(data, d).ok) kept[k] = d;
      else dropped.push(k);
    }
    return { kept, dropped };
  }
  /** 任用の登録を続けられる職員：任用が未登録の職員＋使える下書きがある職員（下書きの新しい順の情報つき） */
  function hireResumeTargets(data, drafts) {
    const byStaff = new Map();
    for (const d of Object.values(drafts || {})) {
      if (!hireDraftStatus(data, d).ok) continue;
      const cur = byStaff.get(d.staffId);
      if (!cur || String(d.savedAt) > String(cur.savedAt)) byStaff.set(d.staffId, d);
    }
    const ids = new Set(unregisteredStaff(data).map((s) => s.id));
    byStaff.forEach((d, id) => ids.add(id));
    return (data.staff || []).filter((s) => ids.has(s.id)).map((s) => ({ staff: s, draft: byStaff.get(s.id) || null, unregistered: !(data.appointments || []).some((a) => a.staffId === s.id && a.status !== 'canceled') }));
  }
  /**
   * 職員台帳の検索：「対象年度に任用のある職員のみ」のとき、表示する職員と、年度で絞って表示していない該当者を分ける。
   * 任用が未登録の職員（新規採用の続き）は、年度で絞っていても表示する。
   * 戻り値：{ shown: [staff], hidden: [staff], hiddenRetired, hiddenOtherFy }
   */
  /** 検索文字の正規化：全角半角・カタカナ/ひらがな・空白の違いを無視 */
  function searchKey(s) {
    return String(s == null ? '' : s).normalize('NFKC').replace(/[\s　]/g, '').toLowerCase()
      .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
  }
  function matchesStaff(s, key) {
    return !key || [s.number, s.name, s.kana].some((v) => searchKey(v).includes(key));
  }
  function staffSearch(data, fy, q, fyOnly, resumeIds) {
    const key = searchKey(q);
    const match = (s) => matchesStaff(s, key);
    const inFy = new Set((data.appointments || []).filter((a) => a.status !== 'canceled' && a.start && fiscalYearOf(a.start) === Number(fy)).map((a) => a.staffId));
    const resume = new Set(resumeIds || []);
    const shown = [];
    const hidden = [];
    for (const s of (data.staff || []).filter(match)) {
      if (!fyOnly || inFy.has(s.id) || resume.has(s.id)) shown.push(s);
      else hidden.push(s);
    }
    return { shown, hidden, hiddenRetired: hidden.filter(isRetiredStaff).length, hiddenOtherFy: hidden.filter((s) => !isRetiredStaff(s)).length };
  }
  function rosterMissingList(data, asOf) {
    const out = [];
    for (const st of data.staff) {
      if (!st.rosterMissing || st.rosterMissing.confirmed) continue;
      const appts = data.appointments.filter((a) => a.staffId === st.id && a.status !== 'canceled' && !a.retireType && inServiceAt(data, a, asOf).ok);
      if (!appts.length) continue;
      out.push({ staff: st, appt: appts.sort((x, y) => (x.end < y.end ? 1 : -1))[0] });
    }
    return out;
  }
  /** 基準日の既定値：今日。今日がその年度の外なら、年度の初日か末日 */
  function defaultAsOf(fy, todayISO) {
    const t = todayISO || toISO(new Date());
    const from = fiscalYearStart(fy);
    const to = fiscalYearEnd(fy);
    return t < from ? from : t > to ? to : t;
  }

  // ---------------------------------------------------------------
  // 本人の希望が未回答の職員の照会（所属の補佐あて）
  // ---------------------------------------------------------------
  /** 照会の列（総務課の「会計年度一覧」の様式と同じ並び） */
  const SHOKAI_HEADERS = ['職員\n番号', '会計年度\n任用年数', '身分', '氏名', '生年月日', '採用日', '所属名', '職名', '評価点数', '再度の任用', '再任用の\n希望の有無', '３会計年度経過\nによる\n再公募対象職種', '備考'];
  const SHOKAI_COL_WIDTHS = [14, 9.625, 15.375, 16.125, 11.75, 11.75, 25.5, 50.75, 11, 11.875, 12.875, 16.25, 60];
  /**
   * 照会の対象者：対象年度の「年目・任用意向」の対象（フル・パート（月額））のうち、本人の希望が未回答の職員。
   * 翌年度の任用が登録済み・退職（予定）・退職の意向ありの職員は除く（除いた理由を返す）。
   */
  function shokaiTargets(data, fy, settings, asOf) {
    const targets = [];
    const excluded = [];
    const day = asOf || defaultAsOf(fy);
    for (const a of latestAppointmentsOfFy(data, fy).filter(isIntentTarget)) {
      const ev = evaluationFor(data, a.staffId, fy);
      if (ev && ev.wish) continue;
      // 基準日に在職していない人（退職済み・採用前）と、退職日が決まっている人は照会しない
      const svc = inServiceAt(data, a, day);
      if (!svc.ok) { excluded.push({ appt: a, reason: svc.reason, code: svc.code }); continue; }
      if (svc.retirePlanned) { excluded.push({ appt: a, reason: `退職予定（退職日 ${toWarekiShort(svc.retirePlanned)}）`, code: 'retirePlanned' }); continue; }
      const st = continuationStatus(data, a, settings);
      const reason = st.code === 'stay' ? `${fyLabel(fy + 1)}の任用が登録済み`
        : st.code === 'leave' ? `退職（${st.detail || '登録済み'}）`
          : ev && (ev.retireIntent || ev.retiredMark) ? st.detail || '退職の意向あり' : '';
      if (reason) { excluded.push({ appt: a, reason }); continue; }
      targets.push(a);
    }
    return { targets, excluded };
  }
  /** 照会の1行（様式の列の順） */
  function shokaiRow(data, appt, fy, settings) {
    const s = data.staff.find((x) => x.id === appt.staffId) || {};
    const ev = evaluationFor(data, appt.staffId, fy);
    const year = yearInServiceOf(data, appt);
    const elig = reappointEligibility(data, appt, settings);
    const num = String(s.number || '').trim();
    return {
      dept: appt.dept || '（所属なし）',
      cells: [
        /^\d+$/.test(num) ? Number(num) : num,
        year || '',
        KUBUN_LABEL[kubunOf(appt)],
        s.name || '',
        { date: s.birth || '' },
        { date: s.hireDate || '' },
        appt.dept || '',
        appt.title || '',
        ev && ev.totalScore !== '' && ev.totalScore != null ? Number(ev.totalScore) : '',
        elig.ok ? '可' : '-',
        { input: '' },
        publicRecruitFy(data, appt, settings) === fy + 1 ? '〇' : '-',
        '',
      ],
    };
  }
  /** 全角数字の和暦（例：令和８年１２月３日） */
  function warekiFullWidth(iso) {
    const d = parseISO(iso);
    if (!d) return '';
    const e = eraOf(d);
    const zen = (n) => String(n).replace(/[0-9]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xFEE0));
    return `${e ? `${e.name}${e.year === 1 ? '元' : zen(e.year)}` : zen(d.getFullYear())}年${zen(d.getMonth() + 1)}月${zen(d.getDate())}日`;
  }
  /** ファイル名に使えない文字を除く */
  function safeFileName(s) {
    return String(s || '').replace(/[\\/:*?"<>|\r\n\t]/g, '_').replace(/^\.+/, '').trim().slice(0, 80) || '無題';
  }
  /**
   * 照会のファイル一式（全体1つ＋所属ごと）を作る。
   * 戻り値：[{ path, kind: 'all'|'dept', dept, count, bytes }]（bytes は xlsx の Uint8Array）
   */
  function buildShokaiFiles(data, fy, settings, asOfISO, sortFn) {
    const { targets, excluded } = shokaiTargets(data, fy, settings, asOfISO);
    const list = sortFn ? sortFn(targets) : targets.slice().sort((x, y) => String(x.dept || '').localeCompare(String(y.dept || ''), 'ja'));
    const rows = list.map((a) => shokaiRow(data, a, fy, settings));
    const depts = [];
    rows.forEach((r) => { if (!depts.includes(r.dept)) depts.push(r.dept); });
    const asOf = warekiFullWidth(asOfISO);
    const sheet = (rs, deptLabel) => ({
      name: '会計年度一覧',
      kind: 'list',
      header: `&L${asOf}現在　会計年度任用職員　再度の任用の希望　照会対象者一覧${deptLabel ? `（${deptLabel}）` : ''}&R&P／&Nページ`,
      rows: rs.map((r) => r.cells),
    });
    const stamp = toWarekiShort(asOfISO);
    const files = [];
    const summary = {
      name: '所属別人数',
      kind: 'summary',
      title: `${asOf}現在　再度の任用の希望が未回答の職員（${fyLabel(fy)}）`,
      rows: depts.map((d, i) => [i + 1, d, rows.filter((r) => r.dept === d).length]),
      total: rows.length,
    };
    files.push({ path: `00_全体_照会対象者一覧（${rows.length}人）.xlsx`, kind: 'all', dept: '', count: rows.length, bytes: buildXlsx([sheet(rows, ''), summary]) });
    depts.forEach((d, i) => {
      const rs = rows.filter((r) => r.dept === d);
      files.push({ path: `各課/${String(i + 1).padStart(2, '0')}_${safeFileName(d)}（${rs.length}人）.xlsx`, kind: 'dept', dept: d, count: rs.length, bytes: buildXlsx([sheet(rs, d)]) });
    });
    return { files, rows, depts, excluded, zipName: `再度の任用の希望_照会_${fyLabel(fy)}_${stamp}.zip` };
  }

  /* ------------------------------------------------------------
   * 照会の回答（各課から戻ってきた照会一覧）の取込
   * 見出しの名前で列を探す（列の並び・行の並べ替え・行の追加があっても読める）。
   * ------------------------------------------------------------ */
  const SHOKAI_REPLY_COLUMNS = [
    ['number', '職員番号', (h) => h === '職員番号' || h === '番号'],
    ['name', '氏名', (h) => h === '氏名'],
    ['dept', '所属名', (h) => h === '所属名' || h === '所属'],
    ['title', '職名', (h) => h === '職名'],
    ['wish', '再任用の希望の有無', (h) => h.includes('希望') && (h.includes('有無') || h.includes('再任用') || h.includes('再度の任用'))],
    ['note', '備考', (h) => h === '備考'],
  ];
  /** 照会の回答のシート1枚を読む。見出しがなければ null（「所属別人数」のシートなど） */
  function parseShokaiReply(rows) {
    let headerRow = -1;
    const map = {};
    for (let r = 0; r < Math.min(rows.length, 10); r++) {
      const hs = (rows[r] || []).map((h) => String(h == null ? '' : h).normalize('NFKC').replace(/\s/g, ''));
      if (!hs.includes('氏名') || !hs.some((h) => SHOKAI_REPLY_COLUMNS[4][2](h))) continue;
      headerRow = r;
      hs.forEach((h, i) => {
        const hit = SHOKAI_REPLY_COLUMNS.find(([f, , t]) => map[f] === undefined && h && t(h));
        if (hit) map[hit[0]] = i;
      });
      break;
    }
    if (headerRow < 0) return null;
    const get = (row, f) => (map[f] === undefined ? '' : cellText(row[map[f]]));
    const records = [];
    for (let r = headerRow + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const name = get(row, 'name');
      const number = get(row, 'number');
      if (!name && !number) continue;
      const w = parseWish(get(row, 'wish'));
      records.push({ _row: r + 1, number, name, dept: get(row, 'dept'), title: get(row, 'title'), wish: w.value, wishRaw: w.raw, unreadable: !!(w.raw && !w.value), note: get(row, 'note') });
    }
    return { headerRow, records };
  }
  /**
   * 回答ファイル（複数）をまとめて、職員ごとの取込の見込みを作る。
   * files: [{ name, records }]（records は parseShokaiReply の結果。1ファイルに複数シートがあればつなげて渡す）
   * 同じ職員が複数のファイル（全体と各課など）にあれば、記入のある回答を使う。回答が食い違えば「食い違い」。
   * 職員番号と氏名が台帳と食い違う・どの職員か決まらない行は、職員に結び付けずに「mismatch」（原本を直して取り込み直す）。
   * 戻り値：{ entries, missing, fy }
   *   entries[].status：apply（取り込む）・same（登録済みと同じ）・differs（登録済みと違う）・conflict（ファイルどうしで食い違い）
   *                     blank（空欄）・unreadable（読めない）・notFound（台帳にいない）・noAppt（その年度の対象の任用がない）
   *                     mismatch（職員番号・氏名が台帳と食い違う・曖昧。source に原本の記入、candidates に台帳の職員、mismatch に理由）
   *   entries[].answers[].id：ファイルの中の回答を指す印（食い違いのときに、どのファイルの回答を採るかの選択に使う）
   *   missing：照会の対象（未回答）のうち、どのファイルにも回答がない職員（所属ごとの催促用）
   */
  function planShokaiReplies(data, fy, files, settings, asOf) {
    const byKey = new Map();
    const fyAppts = latestAppointmentsOfFy(data, fy);
    const held = [];
    const staffIndex = importStaffIndex(data);
    for (const f of files) {
      (f.records || []).forEach((r, j) => {
        const answer = { id: `${f.name}#${j}`, file: f.name, row: r._row, wish: r.wish, wishRaw: r.wishRaw, unreadable: r.unreadable, note: r.note, dept: r.dept };
        // 職員番号と氏名の照合は職員台帳の取込などと共通（決まらなければ staff は null、食い違い・曖昧なら conflict に理由）
        const m = matchImportStaff(data, r, staffIndex);
        if (m && m.conflict) {
          held.push({ key: `!${answer.id}`, staffId: '', name: r.name, number: r.number, dept: r.dept, answers: [answer], mismatch: m.conflict,
            source: { file: f.name, row: r._row, number: r.number, name: r.name, dept: r.dept },
            candidates: (m.candidates || []).map((s) => ({ id: s.id, number: s.number || '', name: s.name || '' })) });
          return;
        }
        const st = m && m.staff;
        const key = st ? st.id : `?${r.number}|${String(r.name).replace(/[\s　]/g, '')}`;
        if (!byKey.has(key)) byKey.set(key, { key, staffId: st ? st.id : '', name: st ? st.name : r.name, number: st ? st.number || r.number : r.number, dept: r.dept, answers: [] });
        const e = byKey.get(key);
        e.answers.push(answer);
        if (!e.dept && r.dept) e.dept = r.dept;
      });
    }
    const entries = [];
    // 食い違い・曖昧な行は取り込まない（どの職員の回答か決めない。未回答の数え方にも入れない）
    for (const e of held) entries.push({ ...e, appt: null, current: '', wish: '', values: [], note: e.answers[0].note || '', file: e.source.file, status: 'mismatch', retireWord: /退職|辞職|辞退|やめ|辞め/.test(e.answers[0].note || '') });
    for (const e of byKey.values()) {
      const filled = e.answers.filter((x) => x.wish);
      const values = [...new Set(filled.map((x) => x.wish))];
      // 有効な回答があれば、空欄・判読不能な別の原本から備考を引き継がない。
      const notes = [...new Set((filled.length ? filled : e.answers).map((x) => x.note).filter(Boolean))];
      const appt = e.staffId ? fyAppts.find((a) => a.staffId === e.staffId) : null;
      const ev = e.staffId ? evaluationFor(data, e.staffId, fy) : null;
      const current = (ev && ev.wish) || '';
      const currentNote = (ev && ev.wish && ev.wishNote) || '';
      const out = { ...e, appt, current, currentNote, wish: values.length === 1 ? values[0] : '', values, note: notes.join('／'), file: (filled[0] || e.answers[0]).file };
      // 有無は同じでもファイルごとに備考が違う：どのファイルの備考を採るか選べるようにする
      out.noteConflict = values.length === 1 && new Set(filled.map(shokaiNoteOf)).size > 1;
      if (appt && !out.dept) out.dept = appt.dept;
      if (appt) out.dept = appt.dept || out.dept;
      if (!e.staffId) out.status = 'notFound';
      else if (!appt || !isIntentTarget(appt)) out.status = 'noAppt';
      else if (values.length > 1 || out.noteConflict) out.status = 'conflict';
      else if (!values.length) out.status = e.answers.some((x) => x.unreadable) ? 'unreadable' : 'blank';
      else if (!current) out.status = 'apply';
      else if (current === out.wish) out.status = filled.every((x) => shokaiNoteOf(x) === currentNote.trim()) ? 'same' : 'noteDiffers';
      else out.status = 'differs';
      out.retireWord = /退職|辞職|辞退|やめ|辞め/.test(out.note);
      entries.push(out);
    }
    const answered = new Set(entries.filter((x) => x.wish || x.values.length).map((x) => x.staffId));
    const missing = shokaiTargets(data, fy, settings, asOf).targets.filter((a) => !answered.has(a.staffId));
    return { entries, missing, fy };
  }
  /**
   * 1人分の回答から、取り込む希望を決める（取込と、選んでいる間の人数の表示で同じ判定を使う）。
   * ch：differs は 'reply'（既定）か 'keep'、conflict は採るファイルの回答の id（answers[].id）か、旧来の 'yes'/'no'（その記入の最初のファイル）
   * 戻り値：取り込まないときは null。取り込むときは { wish, file, note, answer（採った回答）, rejected（採らなかった記入のある回答） }
   */
  function shokaiReplyDecision(e, ch) {
    const filled = e.answers.filter((x) => x.wish);
    if (e.status === 'conflict') {
      if (!ch || (e.noteConflict && (ch === 'yes' || ch === 'no'))) return null;
      const pick = ch === 'yes' || ch === 'no' ? filled.find((x) => x.wish === ch) : filled.find((x) => x.id === ch);
      if (!pick) return null;
      return { wish: pick.wish, file: pick.file, note: pick.note || '', answer: pick, rejected: filled.filter((x) => x !== pick) };
    }
    if (!['apply', 'differs', 'noteDiffers'].includes(e.status)) return null;
    // apply・differs は既定で回答を採る。noteDiffers（有無は登録済みと同じで備考だけ違う）は選んだときだけ更新する
    if (ch === 'keep' && e.status !== 'apply') return null;
    if (e.status === 'noteDiffers' && ch !== 'reply') return null;
    return { wish: e.wish, file: e.file, note: filled[0]?.note || '', answer: filled[0], rejected: [] };
  }
  function shokaiNoteOf(x) { return String((x && x.note) || '').trim(); }
  /** 選んでいる内容で取り込む人数（取り込む・うち有・うち無・選ばず取り込まない） */
  function countShokaiChoices(entries, choices) {
    const out = { applied: 0, yes: 0, no: 0, skipped: 0 };
    for (const e of entries) {
      const d = shokaiReplyDecision(e, (choices || {})[e.staffId]);
      if (d) { out.applied += 1; out[d.wish] += 1; } else if (['differs', 'noteDiffers', 'conflict'].includes(e.status)) out.skipped += 1;
    }
    return out;
  }
  /** 本人の希望の備考・出典を置き換える前の内容を、履歴（wishHistory）に足した新しい配列を返す */
  function wishHistoryWith(ev, at, reason) {
    const prev = (ev && ev.wishHistory) || [];
    if (!ev || (!ev.wish && !ev.wishNote && !ev.wishSource)) return prev;
    return [...prev, { wish: ev.wish || '', note: ev.wishNote || '', source: ev.wishSource || null, at, reason }];
  }
  /** 本人の希望をどこから入れたか（画面とExcelで同じ書き方にする） */
  function wishSourceLabel(ev) {
    const src = ev && ev.wish && ev.wishSource;
    if (!src || !src.via) return '';
    const day = toWarekiShort(String(src.at || '').slice(0, 10));
    if (src.via === '照会の回答') return `照会の回答（${day}取込${src.file ? `・${src.file}${src.row ? ` ${src.row}行目` : ''}` : ''}）`;
    if (src.via === '手入力') return `手入力（${day}）${ev.wishNote && src.noteFrom ? `・備考は${src.noteFrom}から引継ぎ` : ''}`;
    return `${src.via}（${day}取込）`;
  }
  /**
   * 回答を取り込む。choices[staffId] は shokaiReplyDecision と同じ（conflict は選ばなければ取り込まない）
   * 本人の希望（wish）と、どこから入れたか（wishSource）・備考（wishNote）を記録する。
   * 食い違いで採らなかったファイルの回答は、wishRejected に別に残す。戻り値：取り込んだ人数など
   */
  function applyShokaiReplies(data, fy, entries, choices, atISO) {
    const at = atISO || new Date().toISOString();
    const out = { applied: 0, yes: 0, no: 0, skipped: 0 };
    const byStaff = new Map();
    for (const ev of data.evaluations) {
      if (Number(ev.fiscalYear) === Number(fy) && !byStaff.has(ev.staffId)) byStaff.set(ev.staffId, ev);
    }
    for (const e of entries) {
      const d = shokaiReplyDecision(e, (choices || {})[e.staffId]);
      if (!d) { if (['differs', 'noteDiffers', 'conflict'].includes(e.status)) out.skipped += 1; continue; }
      let ev = byStaff.get(e.staffId);
      if (!ev) {
        ev = { id: uid('ev'), staffId: e.staffId, fiscalYear: fy, items: {}, overall: '', recommend: '', wish: '', evaluator: '', evaluatedAt: '', comment: '' };
        data.evaluations.push(ev);
        byStaff.set(e.staffId, ev);
      }
      // 前の備考・出典は履歴に残す（新しい配列にする）
      if (ev.wish || ev.wishNote) ev.wishHistory = wishHistoryWith(ev, at, e.status === 'noteDiffers' ? '照会の回答で備考を更新' : '照会の回答で更新');
      ev.wish = d.wish;
      ev.wishSource = { via: '照会の回答', file: d.file, at, before: e.current || '' };
      if (d.answer) ev.wishSource.row = d.answer.row;
      if (d.note) ev.wishNote = d.note; else delete ev.wishNote;
      // 新しい配列にする（取り消すときに元の配列のまま戻せるように）
      if (d.rejected.length) ev.wishRejected = [...(ev.wishRejected || []), ...d.rejected.map((x) => ({ via: '照会の回答', file: x.file, row: x.row, wish: x.wish, note: x.note || '', at }))];
      out.applied += 1;
      out[d.wish] += 1;
    }
    return out;
  }

  // ---- 書式付きの xlsx を作る（SheetJS の無料版は書式を書けないため、XML を直接組み立てる）----
  function xmlEsc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  }
  function colName(i) { let s = ''; i += 1; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
  function isoToSerial(iso) {
    const d = parseISO(iso);
    return d ? Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(1899, 11, 30)) / 86400000) : null;
  }
  // 書式の番号（styles.xml の cellXfs の順）
  const XF = { header: 1, headerSmall: 2, headerFill: 3, center: 4, left: 5, date: 6, input: 7, title: 8, num: 9, headerFillSmall: 10,
    // 募集職種一覧（ＭＳ 明朝・細い罫線・見出しは灰色）
    bHead: 11, bCode: 12, bCenter: 13, bLeft: 14, bCount: 15, bNote: 16, bNoteHead: 17 };
  const XLSX_STYLES = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + '<numFmts count="2"><numFmt numFmtId="176" formatCode="[$-411]ge.m.d;@"/><numFmt numFmtId="177" formatCode="#,##0&quot;人&quot;"/></numFmts>'
    + '<fonts count="5">'
    + '<font><sz val="11"/><color auto="1"/><name val="ＭＳ Ｐゴシック"/><family val="3"/><charset val="128"/></font>'
    + '<font><sz val="10"/><color auto="1"/><name val="ＭＳ Ｐゴシック"/><family val="3"/><charset val="128"/></font>'
    + '<font><b/><sz val="12"/><color auto="1"/><name val="ＭＳ Ｐゴシック"/><family val="3"/><charset val="128"/></font>'
    + '<font><sz val="11"/><color auto="1"/><name val="ＭＳ 明朝"/><family val="1"/><charset val="128"/></font>'
    + '<font><sz val="12"/><color auto="1"/><name val="ＭＳ 明朝"/><family val="1"/><charset val="128"/></font>'
    + '</fonts>'
    + '<fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'
    + '<fill><patternFill patternType="solid"><fgColor rgb="FFD6DCE4"/><bgColor indexed="64"/></patternFill></fill>'
    + '<fill><patternFill patternType="solid"><fgColor rgb="FFFFF2CC"/><bgColor indexed="64"/></patternFill></fill>'
    + '<fill><patternFill patternType="solid"><fgColor rgb="FFD9D9D9"/><bgColor indexed="64"/></patternFill></fill></fills>'
    + '<borders count="3"><border><left/><right/><top/><bottom/><diagonal/></border>'
    + '<border><left style="thin"><color indexed="64"/></left><right style="thin"><color indexed="64"/></right><top style="thin"><color indexed="64"/></top><bottom style="thin"><color indexed="64"/></bottom><diagonal/></border>'
    + '<border><left style="hair"><color indexed="64"/></left><right style="hair"><color indexed="64"/></right><top style="hair"><color indexed="64"/></top><bottom style="hair"><color indexed="64"/></bottom><diagonal/></border></borders>'
    + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"><alignment vertical="center"/></xf></cellStyleXfs>'
    + '<cellXfs count="18">'
    + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center"/></xf>'
    + '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>'
    + '<xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>'
    + '<xf numFmtId="0" fontId="0" fillId="2" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>'
    + '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>'
    + '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>'
    + '<xf numFmtId="176" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>'
    + '<xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>'
    + '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>'
    + '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>'
    + '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>'
    + '<xf numFmtId="0" fontId="3" fillId="4" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>'
    + '<xf numFmtId="0" fontId="4" fillId="0" borderId="2" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>'
    + '<xf numFmtId="0" fontId="3" fillId="0" borderId="2" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>'
    + '<xf numFmtId="0" fontId="3" fillId="0" borderId="2" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>'
    + '<xf numFmtId="177" fontId="3" fillId="0" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>'
    + '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>'
    + '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>'
    + '</cellXfs>'
    + '<cellStyles count="1"><cellStyle name="標準" xfId="0" builtinId="0"/></cellStyles>'
    + '</styleSheet>';
  function xCell(ref, v, s) {
    if (v === '' || v == null) return `<c r="${ref}" s="${s}"/>`;
    if (typeof v === 'number' && isFinite(v)) return `<c r="${ref}" s="${s}"><v>${v}</v></c>`;
    return `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`;
  }
  // 照会の一覧（様式「会計年度一覧」の書式：見出しは中央・折り返し、評価点数〜備考の見出しは網掛け、日付は和暦）
  const SHOKAI_HEADER_XF = [XF.header, XF.headerSmall, XF.header, XF.header, XF.header, XF.header, XF.header, XF.header, XF.headerFill, XF.headerFill, XF.headerFill, XF.headerFill, XF.headerFill];
  const SHOKAI_DATA_XF = [XF.center, XF.center, XF.left, XF.left, XF.date, XF.date, XF.left, XF.left, XF.center, XF.center, XF.input, XF.center, XF.left];
  function listSheetXml(sh) {
    const n = sh.rows.length;
    const last = Math.max(n + 1, 2);
    const head = `<row r="1" ht="51" customHeight="1">${SHOKAI_HEADERS.map((h, c) => xCell(`${colName(c)}1`, h, SHOKAI_HEADER_XF[c])).join('')}</row>`;
    const body = sh.rows.map((cells, i) => {
      const r = i + 2;
      return `<row r="${r}" ht="22.5" customHeight="1">${cells.map((v, c) => {
        const ref = `${colName(c)}${r}`;
        if (v && typeof v === 'object' && 'date' in v) { const sn = isoToSerial(v.date); return xCell(ref, sn == null ? '' : sn, XF.date); }
        if (v && typeof v === 'object' && 'input' in v) return xCell(ref, v.input, XF.input);
        return xCell(ref, v, SHOKAI_DATA_XF[c]);
      }).join('')}</row>`;
    }).join('');
    const lastCol = colName(SHOKAI_HEADERS.length - 1);
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
      + '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>'
      + `<dimension ref="A1:${lastCol}${last}"/>`
      + '<sheetViews><sheetView tabSelected="1" zoomScale="85" zoomScaleNormal="85" workbookViewId="0"><pane xSplit="2" ySplit="1" topLeftCell="C2" activePane="bottomRight" state="frozen"/><selection pane="topRight"/><selection pane="bottomLeft"/><selection pane="bottomRight" activeCell="K2" sqref="K2"/></sheetView></sheetViews>'
      + '<sheetFormatPr defaultRowHeight="18.75"/>'
      + `<cols>${SHOKAI_COL_WIDTHS.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
      + `<sheetData>${head}${body}</sheetData>`
      + (n ? `<autoFilter ref="A1:${lastCol}${n + 1}"/>` : '')
      + (n ? `<dataValidations count="1"><dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1" errorTitle="再任用の希望の有無" error="「有」か「無」を選んでください。" promptTitle="再任用の希望の有無" prompt="本人に確認して「有」か「無」を選んでください。" sqref="K2:K${n + 1}"><formula1>"有,無"</formula1></dataValidation></dataValidations>` : '')
      + '<pageMargins left="0.70866141732283472" right="0.70866141732283472" top="0.74803149606299213" bottom="0.74803149606299213" header="0.31496062992125984" footer="0.31496062992125984"/>'
      + '<pageSetup paperSize="8" fitToWidth="1" fitToHeight="0" orientation="landscape"/>'
      + `<headerFooter><oddHeader>${xmlEsc(sh.header)}</oddHeader></headerFooter>`
      + '</worksheet>';
  }
  /*
   * 募集職種一覧（総務課の様式「01_募集職種一覧」と同じ列・書式）。
   * sh.hp：HP掲載用（備考の列を出さない）。A4縦・幅を1ページに合わせる・見出し行を毎ページ印刷・右上に「募集職種一覧」
   */
  const BOSHU_HEADERS = ['申込区分', '担当課', '職種', '職務内容', '募集人数', '任用区分', '応募要件\n（資格の有無等）', '備考'];
  const BOSHU_COL_WIDTHS = [15.62, 16.88, 19.88, 30.62, 13.38, 16.88, 30.62, 19.25];
  const BOSHU_DATA_XF = [XF.bCode, XF.bCenter, XF.bCenter, XF.bLeft, XF.bCount, XF.bCenter, XF.bLeft, XF.bNote];
  function boshuColCount(sh) { return sh.hp ? 7 : 8; }
  /** 行の高さ：折り返し・改行の行数から（様式の1行分は 72.75） */
  function boshuRowHeight(cells) {
    const per = [7, 8, 9, 15, 6, 8, 15, 9]; // 列の幅に入る全角の文字数の目安
    let lines = 1;
    cells.forEach((v, c) => {
      const n = String(v == null ? '' : v).split('\n').reduce((sum, seg) => sum + Math.max(1, Math.ceil(seg.length / per[c])), 0);
      lines = Math.max(lines, n);
    });
    return Math.max(72.75, Math.round(lines * 14.25 + 8));
  }
  function boshuSheetXml(sh) {
    const nc = boshuColCount(sh);
    const n = sh.rows.length;
    const lastCol = colName(nc - 1);
    const head = `<row r="1" ht="37.5" customHeight="1">${BOSHU_HEADERS.slice(0, nc).map((h, c) => xCell(`${colName(c)}1`, h, c === 7 ? XF.bNoteHead : XF.bHead)).join('')}</row>`;
    const body = sh.rows.map((cells, i) => {
      const r = i + 2;
      const cs = cells.slice(0, nc);
      return `<row r="${r}" ht="${boshuRowHeight(cs)}" customHeight="1">${cs.map((v, c) => xCell(`${colName(c)}${r}`, c === 4 && v !== '' && v != null && !isNaN(Number(v)) ? Number(v) : v, BOSHU_DATA_XF[c])).join('')}</row>`;
    }).join('');
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
      + '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>'
      + `<dimension ref="A1:${lastCol}${Math.max(n + 1, 2)}"/>`
      + `<sheetViews><sheetView${sh.selected ? ' tabSelected="1"' : ''} zoomScale="80" zoomScaleNormal="80" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>`
      + '<sheetFormatPr defaultRowHeight="18.75"/>'
      + `<cols>${BOSHU_COL_WIDTHS.slice(0, nc).map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
      + `<sheetData>${head}${body}</sheetData>`
      + (n ? `<autoFilter ref="A1:${lastCol}${n + 1}"/>` : '')
      + '<pageMargins left="0.59055118110236227" right="0.59055118110236227" top="0.59055118110236227" bottom="0.39370078740157483" header="0.31496062992125984" footer="0.31496062992125984"/>'
      + '<pageSetup paperSize="9" fitToWidth="1" fitToHeight="0" orientation="portrait"/>'
      + `<headerFooter><oddHeader>${xmlEsc('&R募集職種一覧')}</oddHeader></headerFooter>`
      + '</worksheet>';
  }
  function summarySheetXml(sh) {
    const rows = [];
    rows.push(`<row r="1" ht="22.5" customHeight="1">${xCell('A1', sh.title, XF.title)}</row>`);
    rows.push(`<row r="3" ht="22.5" customHeight="1">${xCell('A3', 'No.', XF.headerFill)}${xCell('B3', '所属名', XF.headerFill)}${xCell('C3', '照会対象（人）', XF.headerFill)}</row>`);
    sh.rows.forEach((r, i) => { const n = i + 4; rows.push(`<row r="${n}" ht="20.25" customHeight="1">${xCell(`A${n}`, r[0], XF.center)}${xCell(`B${n}`, r[1], XF.left)}${xCell(`C${n}`, r[2], XF.num)}</row>`); });
    const t = sh.rows.length + 4;
    rows.push(`<row r="${t}" ht="20.25" customHeight="1">${xCell(`A${t}`, '', XF.center)}${xCell(`B${t}`, '合計', XF.center)}${xCell(`C${t}`, sh.total, XF.num)}</row>`);
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
      + `<dimension ref="A1:C${t}"/>`
      + '<sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="18.75"/>'
      + '<cols><col min="1" max="1" width="6" customWidth="1"/><col min="2" max="2" width="36" customWidth="1"/><col min="3" max="3" width="16" customWidth="1"/></cols>'
      + `<sheetData>${rows.join('')}</sheetData>`
      + '<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>'
      + '<pageSetup paperSize="9" orientation="portrait"/>'
      + '</worksheet>';
  }
  /* ------------------------------------------------------------
   * 募集職種一覧の行を作る（公募職種で「公募する」にした職から）
   * items：[{ kind:'auto'|'manual', dept, deptCode, title, kubun, hours, count, decision, appt?, workplace? }]
   * saved：その年度の保存内容 { order:[行キー], rows:{ 行キー:{ include, hp, deptLabel, title, duty, count, kubunLabel, requirement, remark } } }
   * profiles：職種ごとの内容（職務内容・応募要件）{ 職種キー:{ duty, requirement } }（翌年度も使う）
   * ------------------------------------------------------------ */
  const BOSHU_DEFAULT_REQUIREMENT = '・普通自動車運転免許';
  function toZenkaku(v) { return String(v).replace(/[A-Za-z0-9]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xFEE0)); }
  /** 申込区分：担当課ごとの記号（Ａ、Ｂ…Ｚ、ＡＡ…）とその中の番号（Ａ－１） */
  function boshuCode(groupIndex, n) {
    let i = groupIndex;
    let letters = '';
    do { letters = String.fromCharCode(65 + (i % 26)) + letters; i = Math.floor(i / 26) - 1; } while (i >= 0);
    return `${toZenkaku(letters)}－${toZenkaku(n)}`;
  }
  /** 担当課の表示：「部」「事務局」の後で改行し、保育所などの就業場所は（ ）で添える */
  function boshuDeptLabel(dept, tag) {
    const raw = String(dept || '');
    const m = [/^(.+?事務局)(?=.)/, /^(.+?部)(?=.)/, /^(.+?委員会)(?=.)/].map((re) => raw.match(re)).find((x) => x && raw.slice(x[1].length) !== '事務局');
    const d = m ? `${m[1]}\n${raw.slice(m[1].length)}` : raw;
    return tag ? `${d}\n（${tag}）` : d;
  }
  /** 任用区分：フルタイム（週38.75時間）／パートタイム（週○時間） */
  function boshuKubunLabel(kubun, hours, settings) {
    const S = settings || DEFAULT_SETTINGS;
    if (kubun === 'full') return `フルタイム\n（週${S.fullTimeWeeklyHours}時間）`;
    const hs = [...new Set([].concat(hours == null ? [] : hours).map((h) => String(h).trim()).filter(Boolean))];
    return hs.length ? `パートタイム\n（週${hs.join('・')}時間）` : 'パートタイム';
  }
  /** 備考の既定：（再公募）と現職者の氏名、新規・増員の人数 */
  function boshuDefaultRemark(data, sources) {
    const names = sources.filter((x) => x.kind === 'auto').map((x) => (staffOf(data, x.appt && x.appt.staffId) || {}).name || '');
    const fresh = sources.filter((x) => x.kind === 'manual').reduce((n, x) => n + (Number(x.count) || 1), 0);
    const out = [];
    if (names.length) out.push('（再公募）', ...names.filter(Boolean));
    if (fresh) out.push(names.length || fresh > 1 ? `新規${fresh}人` : '新規');
    return out.join('\n');
  }
  /** 就業場所の添え書き（保育所の職は担当課と分けて「（保育所）」とする） */
  function boshuTag(it) {
    const w = String((it.appt && it.appt.workplace) || it.workplace || '');
    return /保育所|保育園/.test(w) && !/保育所|保育園/.test(String(it.dept || '')) ? '保育所' : '';
  }
  function boshuRows(data, items, settings, saved, profiles) {
    const S = settings || data.settings || DEFAULT_SETTINGS;
    const sv = saved || {};
    const svRows = sv.rows || {};
    const prof = profiles || {};
    const groups = new Map();
    for (const it of items.filter((x) => x.decision === 'public')) {
      const tag = boshuTag(it);
      const hours = it.kubun === 'full' ? '' : String(it.hours == null ? '' : it.hours).trim();
      const key = [it.dept, tag, it.title, it.kubun, hours].join('|');
      const g = groups.get(key) || { key, profileKey: [it.dept, tag, it.title].join('|'), dept: it.dept, deptCode: it.deptCode || '', tag, title: it.title, kubun: it.kubun, hours, count: 0, sources: [] };
      g.count += Number(it.count) || 1;
      g.sources.push(it);
      groups.set(key, g);
    }
    const kubunRank = { full: 0, part_monthly: 1, part_daily: 2, part_hourly: 3 };
    const byDefault = [...groups.values()].sort((a, b) => String(a.deptCode).localeCompare(String(b.deptCode))
      || String(a.dept).localeCompare(String(b.dept), 'ja') || String(a.tag).localeCompare(String(b.tag), 'ja')
      || (kubunRank[a.kubun] ?? 9) - (kubunRank[b.kubun] ?? 9) || String(a.title).localeCompare(String(b.title), 'ja'));
    // 保存した並び順を優先（新しく挙がった行は既定の順で後ろへ）
    const order = (sv.order || []).filter((k) => groups.has(k));
    const rest = byDefault.filter((g) => !order.includes(g.key));
    const list = order.map((k) => groups.get(k)).concat(rest);
    const rows = list.map((g) => {
      const o = svRows[g.key] || {};
      const pf = prof[g.profileKey] || {};
      const auto = {
        deptLabel: boshuDeptLabel(g.dept, g.tag), title: g.title, duty: pf.duty || '', count: g.count,
        kubunLabel: boshuKubunLabel(g.kubun, g.hours, S), requirement: pf.requirement != null ? pf.requirement : BOSHU_DEFAULT_REQUIREMENT,
        remark: boshuDefaultRemark(data, g.sources),
      };
      const pick = (f) => (o[f] != null && o[f] !== '' ? o[f] : auto[f]);
      return {
        key: g.key, profileKey: g.profileKey, group: `${g.dept}|${g.tag}`, auto, sources: g.sources,
        include: o.include !== false, hp: o.hp !== false,
        deptLabel: pick('deptLabel'), title: pick('title'), duty: o.duty != null ? o.duty : auto.duty, count: pick('count'),
        kubunLabel: pick('kubunLabel'), requirement: o.requirement != null ? o.requirement : auto.requirement, remark: o.remark != null ? o.remark : auto.remark,
      };
    });
    return boshuAssignCodes(rows);
  }
  /** 申込区分を付け直す：一覧に入れる行だけで、上から担当課ごとに記号（Ａ、Ｂ…）、その中で番号（Ａ－１、Ａ－２…） */
  function boshuAssignCodes(rows) {
    const letters = new Map();
    const nums = new Map();
    for (const r of rows) {
      if (!r.include) { r.code = ''; continue; }
      if (!letters.has(r.group)) letters.set(r.group, letters.size);
      const n = (nums.get(r.group) || 0) + 1;
      nums.set(r.group, n);
      r.code = boshuCode(letters.get(r.group), n);
    }
    return rows;
  }
  /** 募集職種一覧の xlsx：「R9資料」（備考あり）と「HP」（HPに載せる行だけ・備考なし） */
  function buildBoshuXlsx(rows, nextFy) {
    const cells = (r) => [r.code, r.deptLabel, r.title, r.duty, r.count, r.kubunLabel, r.requirement, r.remark];
    const inc = rows.filter((r) => r.include);
    const short = toWarekiShort(fiscalYearStart(nextFy)).replace(/\.4\.1$/, '');
    return buildXlsx([
      { kind: 'boshu', name: `${short}資料`, rows: inc.map(cells), selected: true },
      { kind: 'boshu', name: 'HP', hp: true, rows: inc.filter((r) => r.hp).map(cells) },
    ]);
  }
  /** シートの配列から xlsx（Uint8Array）を作る */
  function buildXlsx(sheets) {
    const enc = (s) => new TextEncoder().encode(s);
    const ws = sheets.map((sh) => (sh.kind === 'summary' ? summarySheetXml(sh) : sh.kind === 'boshu' ? boshuSheetXml(sh) : listSheetXml(sh)));
    const defined = [];
    sheets.forEach((sh, i) => {
      if (sh.kind !== 'list' && sh.kind !== 'boshu') return;
      const q = `'${sh.name.replace(/'/g, "''")}'`;
      const lastCol = colName((sh.kind === 'boshu' ? boshuColCount(sh) : SHOKAI_HEADERS.length) - 1);
      if (sh.rows.length) defined.push(`<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${xmlEsc(q)}!$A$1:$${lastCol}$${sh.rows.length + 1}</definedName>`);
      if (sh.kind === 'boshu') defined.push(`<definedName name="_xlnm.Print_Area" localSheetId="${i}">${xmlEsc(q)}!$A$1:$${lastCol}$${Math.max(sh.rows.length + 1, 2)}</definedName>`);
      defined.push(`<definedName name="_xlnm.Print_Titles" localSheetId="${i}">${xmlEsc(q)}!$1:$1</definedName>`);
    });
    const files = [
      { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
        + ws.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')
        + '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>'
        + '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>' },
      { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
        + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>'
        + '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>' },
      { name: 'docProps/core.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
        + `<dc:creator>会計年度任用職員管理</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}</dcterms:created></cp:coreProperties>` },
      { name: 'docProps/app.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>Microsoft Excel</Application></Properties>' },
      { name: 'xl/workbook.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>'
        + sheets.map((sh, i) => `<sheet name="${xmlEsc(sh.name.slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') + '</sheets>'
        + (defined.length ? `<definedNames>${defined.join('')}</definedNames>` : '') + '</workbook>' },
      { name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + ws.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')
        + `<Relationship Id="rId${ws.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
      { name: 'xl/styles.xml', data: XLSX_STYLES },
      ...ws.map((x, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: x })),
    ];
    return zipFiles(files.map((f) => ({ name: f.name, data: enc(f.data) })));
  }

  // ---- ZIP（無圧縮）。ファイル名は UTF-8（フラグと Unicode Path 拡張の両方を付ける）----
  let CRC_TABLE = null;
  function crc32(bytes) {
    if (!CRC_TABLE) {
      CRC_TABLE = new Uint32Array(256);
      for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; CRC_TABLE[n] = c >>> 0; }
    }
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  function zipFiles(files, date) {
    const enc = new TextEncoder();
    const d = date || new Date();
    const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const dosDate = ((Math.max(d.getFullYear(), 1980) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const locals = [];
    const centrals = [];
    let offset = 0;
    for (const f of files) {
      const name = enc.encode(f.name);
      const data = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
      const crc = crc32(data);
      // 日本語の名前だけ UTF-8 フラグと Info-ZIP Unicode Path Extra Field (0x7075) を付ける。
      // 英数字だけの名前（xlsx の中身など）は付けない（Excel が開く一般的な形にそろえる）
      const utf8 = /[^\x20-\x7e]/.test(f.name);
      const extra = utf8 ? new Uint8Array(4 + 5 + name.length) : new Uint8Array(0);
      if (utf8) {
        const ev = new DataView(extra.buffer);
        ev.setUint16(0, 0x7075, true); ev.setUint16(2, 5 + name.length, true); extra[4] = 1; ev.setUint32(5, crc32(name), true); extra.set(name, 9);
      }
      const flag = utf8 ? 0x0800 : 0;
      const lh = new Uint8Array(30 + name.length + extra.length);
      const lv = new DataView(lh.buffer);
      lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, flag, true); lv.setUint16(8, 0, true);
      lv.setUint16(10, dosTime, true); lv.setUint16(12, dosDate, true); lv.setUint32(14, crc, true);
      lv.setUint32(18, data.length, true); lv.setUint32(22, data.length, true); lv.setUint16(26, name.length, true); lv.setUint16(28, extra.length, true);
      lh.set(name, 30); lh.set(extra, 30 + name.length);
      const ch = new Uint8Array(46 + name.length + extra.length);
      const cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, flag, true); cv.setUint16(10, 0, true);
      cv.setUint16(12, dosTime, true); cv.setUint16(14, dosDate, true); cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true); cv.setUint32(24, data.length, true); cv.setUint16(28, name.length, true); cv.setUint16(30, extra.length, true);
      cv.setUint32(42, offset, true);
      ch.set(name, 46); ch.set(extra, 46 + name.length);
      locals.push(lh, data);
      centrals.push(ch);
      offset += lh.length + data.length;
    }
    const cdSize = centrals.reduce((s, x) => s + x.length, 0);
    const end = new Uint8Array(22);
    const endv = new DataView(end.buffer);
    endv.setUint32(0, 0x06054b50, true); endv.setUint16(8, files.length, true); endv.setUint16(10, files.length, true);
    endv.setUint32(12, cdSize, true); endv.setUint32(16, offset, true);
    const out = new Uint8Array(offset + cdSize + 22);
    let p = 0;
    for (const part of [...locals, ...centrals, end]) { out.set(part, p); p += part.length; }
    return out;
  }

  const api = {
    APPOINT_TYPE_LABEL, APPOINT_TYPE_SHORT, RECRUIT_LABEL, PAY_TYPE_LABEL, EXAM_METHOD_LABEL,
    BOSHU_HEADERS, BOSHU_DEFAULT_REQUIREMENT, boshuRows, boshuAssignCodes, buildBoshuXlsx, boshuCode, boshuDeptLabel, boshuKubunLabel, boshuDefaultRemark, toZenkaku,
    isIntentTarget, INTENT_KUBUN, SHOKAI_HEADERS, shokaiTargets, shokaiRow, buildShokaiFiles, parseShokaiReply, planShokaiReplies, shokaiReplyDecision, countShokaiChoices, applyShokaiReplies, buildXlsx, setCycleYear, inServiceAt, defaultAsOf, rosterAbsent, rosterLooksFull, applyRosterPresence, rosterMissingList, homeWorkCounts, unregisteredStaff, isRetiredStaff, hireDraftKey, makeHireDraft, hireDraftStatus, pruneHireDrafts, hireResumeTargets, staffSearch, SHUTOKU_ITEMS, isNewHire, shutokuStatus, shutokuExplain, setShutoku, newHireShutokuList, findStaffForApplicant, hireDefaults, hireDraftFromApplicant, newHireDraft, hireDefaultsFromStaff, zipFiles, crc32, warekiFullWidth, safeFileName, isoToSerial, RESULT_LABEL, RECOMMEND_LABEL, WISH_LABEL, STATUS_LABEL, DEFAULT_SETTINGS, IMPORT_SCHEMAS, KUBUN_LABEL,
    toISO, parseISO, diffDays, addDaysISO, addMonthsISO, fiscalYearOf, fiscalYearStart, fiscalYearEnd,
    warekiYear, fyLabel, formatDateJa, uid,
    emptyData, normalizeData,
    appointmentsOfStaff, probationEnd, consecutiveReappointCount, yearInServiceOf, publicRecruitFy, validateAppointment, validateRenewal,
    kubunOf, applyKubun, hoursOf, termMonths, calcPay, expectedPayDay, bonusEligibility, fullTimeServiceStart,
    holidaysOf, isHoliday, isWorkableDay, workableDays, requiredDays, monthRequirement, retirementDate, qualifyingStart, exceedDate,
    fullTimeSwitchDates, switchNoticeFrom, switchAlerts, SWITCH_LABEL, suggestSocialIns, suggestEmpIns, healthCheckRequired, serviceStartOf, continuousServiceYears, annualLeaveDays, annualLeaveInfo, LEAVE_GRANT_LABEL,
    parsePeriod, toWarekiShort, parseNinyoIchiran, ninyoIchiranRows,
    hasSalaryRef, salaryRefLabel, parseSalaryTable, salaryTableSummary, salaryVersionAt, salaryAsOf, salaryAmount, matchSalary, planSalaryRevision, applySalaryRevision,
    CARRY_FIELDS, AUTO_FIELDS, previousAppointment, carryOverAppointment, appointmentAutoValues, fillAutoValues,
    HYOKA_COLUMNS, systemCycleYear, parseWish, parseRetireIntent, parseHyokaIchiran,
    parseMeibo, parseMeiboGender, isMeiboTarget, findStaffForMeibo, importStaffIndex, matchImportStaff, matchRosterStaff, wishHistoryWith, wishSourceLabel, hasAppointmentOn,
    parseJinjiNinyo, parseNensu, employmentChainStart, employmentTimeline, kubunFromText, cycleYearFromStaff,
    appointmentStatus, expiringAppointments,
    evaluationFor, hasGrades, clearEvaluationGrades, suggestOverall, missingEvaluations, buildNextYearPlan, reappointCheckKey, reappointSelection,
    reappointEligibility, RETIRE_LABEL, RETIRE_PROCS, retirementProgress, retirementProgressText, retirementTodo, retireTodoList, mergeRetireProcs, searchKey, matchesStaff, CONTINUATION_LABEL, latestAppointmentsOfFy, retireAppointmentsOfFy,continuationStatus, recruitNeeds, careerOf, fiscalYearSummary, fiscalYearsInData,
    applicantTotal, rankApplicants,
    KAMOKU_FIELDS, normBudget, deptShort, kamokuKey, parseKamoku, kamokuOfFy, importKamoku, copyKamoku, kamokuOfAppointment, appointmentsOfKamoku, kamokuApplies,
    YEAR_END_NOTICES, YEAR_END_SRC, insuranceNa, isClosedDay, toBusinessDay, yearEndNoticeDates, yearEndStepDate, ensureYearEnd, yearEndTargets, yearEndView, yearEndState,
    decodeText, splitCsvLine, parseDelimitedText,
    normalizeHeader, detectColumns, excelValueToISO, parseFiscalYear, parseGender, rowsToRecords, findStaff,
  };
  api.withStaffIndex = withStaffIndex;
  api.unindexed = {};
  // 重い集計（全職員の任用をたどるもの）は、職員ごとの任用の索引を使って計算する（結果は同じ）
  ['switchAlerts', 'buildNextYearPlan', 'homeWorkCounts', 'yearEndView', 'recruitNeeds', 'newHireShutokuList', 'missingEvaluations',
    'shokaiTargets', 'buildShokaiFiles', 'ninyoIchiranRows', 'planShokaiReplies', 'fiscalYearSummary', 'expiringAppointments'].forEach((name) => {
    const f = api[name];
    if (typeof f !== 'function') return;
    api.unindexed[name] = f; // 索引を使わない元の計算（結果が同じことのテスト用）
    api[name] = (...args) => withStaffIndex(args[0], () => f(...args));
  });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Core = api;
})(typeof window !== 'undefined' ? window : globalThis);
