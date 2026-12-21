'use strict';
const test = require('node:test');
const assert = require('node:assert');
const C = require('../js/core.js');

function baseData() {
  const d = C.emptyData();
  d.staff.push({ id: 's1', number: '1001', name: '山田 花子' });
  return d;
}
function appt(over) {
  return {
    id: C.uid('ap'), staffId: 's1', fiscalYear: 2026, type: 'part', dept: '市民課', title: '事務補助',
    start: '2026-04-01', end: '2027-03-31', weeklyHours: 29, payType: 'hourly', payAmount: 1000,
    recruitMethod: 'public', status: '', renewals: [], ...over,
  };
}
const errors = (issues) => issues.filter((i) => i.level === 'error');

test('会計年度の判定', () => {
  assert.strictEqual(C.fiscalYearOf('2026-04-01'), 2026);
  assert.strictEqual(C.fiscalYearOf('2027-03-31'), 2026);
  assert.strictEqual(C.fyLabel(2026), '令和8年度');
  assert.strictEqual(C.fyLabel(2019), '令和元年度');
});

test('任期が会計年度を超えるとエラー', () => {
  const d = baseData();
  const a = appt({ end: '2027-04-30' });
  assert.ok(errors(C.validateAppointment(a, d, d.settings)).some((i) => /会計年度/.test(i.msg)));
  assert.strictEqual(errors(C.validateAppointment(appt(), d, d.settings)).length, 0);
});

test('フル／パートの勤務時間判定', () => {
  const d = baseData();
  assert.ok(errors(C.validateAppointment(appt({ type: 'full', weeklyHours: 30 }), d, d.settings)).length > 0);
  assert.strictEqual(errors(C.validateAppointment(appt({ type: 'full', weeklyHours: 38.75 }), d, d.settings)).length, 0);
  assert.ok(errors(C.validateAppointment(appt({ type: 'part', weeklyHours: 38.75 }), d, d.settings)).length > 0);
});

test('同一職員の任期重複を検出', () => {
  const d = baseData();
  d.appointments.push(appt({ id: 'a1', start: '2026-04-01', end: '2026-09-30' }));
  const dup = appt({ id: 'a2', start: '2026-09-01', end: '2027-03-31' });
  assert.ok(errors(C.validateAppointment(dup, d, d.settings)).some((i) => /重なって/.test(i.msg)));
});

test('再度の任用の連続回数と上限警告', () => {
  const d = baseData();
  d.settings.reappointLimit = 2;
  d.appointments.push(appt({ id: 'y1', fiscalYear: 2023, start: '2023-04-01', end: '2024-03-31', recruitMethod: 'public' }));
  d.appointments.push(appt({ id: 'y2', fiscalYear: 2024, start: '2024-04-01', end: '2025-03-31', recruitMethod: 'reappoint' }));
  d.appointments.push(appt({ id: 'y3', fiscalYear: 2025, start: '2025-04-01', end: '2026-03-31', recruitMethod: 'reappoint' }));
  const next = appt({ id: 'y4', recruitMethod: 'reappoint' });
  assert.strictEqual(C.consecutiveReappointCount(d, 's1', next), 3);
  assert.ok(C.validateAppointment(next, d, d.settings).some((i) => i.level === 'warn' && /4年目の任用/.test(i.msg)));
  // 公募を挟むとリセット
  assert.strictEqual(C.consecutiveReappointCount(d, 's1', appt({ id: 'y4', recruitMethod: 'public' })), 0);
});

test('任期の更新は同一年度内のみ', () => {
  const a = appt({ end: '2026-09-30' });
  assert.strictEqual(errors(C.validateRenewal(a, '2027-03-31')).length, 0);
  assert.ok(errors(C.validateRenewal(a, '2027-04-01')).length > 0);
  assert.ok(errors(C.validateRenewal(a, '2026-09-01')).length > 0);
});

test('次年度の任用案：評価と上限で推薦可否', () => {
  const d = baseData();
  d.staff.push({ id: 's2', name: '佐藤 一郎' });
  d.appointments.push(appt({ id: 'p1' }));
  d.appointments.push(appt({ id: 'p2', staffId: 's2' }));
  d.evaluations.push({ id: 'e1', staffId: 's1', fiscalYear: 2026, overall: 'A', recommend: 'yes', wish: 'yes' });
  d.evaluations.push({ id: 'e2', staffId: 's2', fiscalYear: 2026, overall: 'D', recommend: 'yes' });
  const plans = C.buildNextYearPlan(d, 2026, d.settings);
  const p1 = plans.find((p) => p.staffId === 's1');
  const p2 = plans.find((p) => p.staffId === 's2');
  assert.strictEqual(p1.recommend, true);
  assert.strictEqual(p1.draft.start, '2027-04-01');
  assert.strictEqual(p1.draft.end, '2028-03-31');
  assert.strictEqual(p2.recommend, false);
});

test('採用試験の合計点と順位（同点同順位）', () => {
  const exam = { id: 'x1', stages: ['書類', '面接'] };
  const apps = [
    { id: 'a', examId: 'x1', scores: { 書類: 30, 面接: 50 } },
    { id: 'b', examId: 'x1', scores: { 書類: 40, 面接: 40 } },
    { id: 'c', examId: 'x1', scores: { 書類: 10, 面接: 20 } },
    { id: 'd', examId: 'x1', scores: { 書類: 90 }, result: 'decline' },
  ];
  const r = C.rankApplicants(apps, exam);
  assert.deepStrictEqual(r.map((x) => [x.a.id, x.rank]), [['a', 1], ['b', 1], ['c', 3]]);
});

test('Excel取込：見出しの揺れと和暦日付', () => {
  const rows = [
    ['令和8年度 会計年度任用職員一覧'],
    ['職員番号', '氏名', '所属課', '職名', '勤務形態', '任期（自）', '任期（至）', '週勤務時間', '報酬形態', '報酬額', '採用方法'],
    ['1001', '山田 花子', '市民課', '事務補助', 'パートタイム', 'R8.4.1', '2027/3/31', 29, '時間額', '1,050', '再度の任用'],
    ['', '', '', '', '', '', '', '', '', '', ''],
    ['1002', '鈴木 次郎', '建設課', '技術員', 'フルタイム', 46113, 46477, 38.75, '月額', 200000, '公募'],
  ];
  const res = C.rowsToRecords(rows, 'appointments', C.emptyData().settings);
  assert.strictEqual(res.headerRow, 1);
  assert.strictEqual(res.records.length, 2);
  const [a, b] = res.records;
  assert.strictEqual(a.start, '2026-04-01');
  assert.strictEqual(a.end, '2027-03-31');
  assert.strictEqual(a.payAmount, 1050);
  assert.strictEqual(a.payType, 'hourly');
  assert.strictEqual(a.recruitMethod, 'reappoint');
  assert.strictEqual(b.type, 'full');
  assert.strictEqual(b.start, '2026-04-01');
  assert.strictEqual(b.end, '2027-03-31');
});

test('Excel取込：必須列がなければエラー', () => {
  const res = C.rowsToRecords([['番号', '所属']], 'staff', C.emptyData().settings);
  assert.ok(res.error);
});

test('条件付採用期間の終了日', () => {
  const s = { probationMonths: 1 };
  assert.strictEqual(C.probationEnd({ start: '2026-04-01' }, s), '2026-04-30');
});

test('古いデータの正規化', () => {
  const d = C.normalizeData({ staff: [{ id: 'x' }], settings: { expiryAlertDays: 30 } });
  assert.strictEqual(d.staff.length, 1);
  assert.deepStrictEqual(d.exams, []);
  assert.strictEqual(d.settings.expiryAlertDays, 30);
  assert.strictEqual(d.settings.fullTimeWeeklyHours, 38.75);
});

/* ---------- 任用一覧（総務課様式）・市マニュアルの判定 ---------- */
const ICHIRAN_HEADER = ['任用\n伺い', '会計\n年度', '職員\n番号', '区分', '氏名', 'ﾌﾘｶﾞﾅ', '所属\nCD', '所属名', '会計', '予算科目', '任用期間',
  '就業\n場所', '業務内容', '勤務\n時間/週', '年休\n（日数）', '基礎額', '給料・報酬', '', '給料・報酬\n支給日', '期末手当\n支給の有無',
  '通勤手当\n支給日', 'R8.4.1\n社会保険', '健保→共済\n切替時期', 'R7.4.1\n雇保/退手', '雇保→退手\n切替時期', '保育士特定登録取消者管理システム', '備考'];
const ICHIRAN_ROWS = [
  ICHIRAN_HEADER,
  ['○', 1, 90001, 'パート(月額)', '試験　月子', 'ｼｹﾝ　ﾂｷｺ', 3820, 'A保育所', 1, '30204000200', 'R8.4.1～R9.3.31', 'A保育所', '保育士', 35, 20, 239300, '月額', 216141, '毎月21日', '有', '毎月21日', '共済(短期)', '-', '雇用保険', '-', '済', ''],
  ['○', 1, 90002, 'フル', '試験　全子', 'ｼｹﾝ　ｾﾞﾝｺ', 3830, 'B保育所', 1, '30204000200', 'R8.4.1～R9.3.31', 'B保育所', '保育士', 38.75, 20, 239300, '月額', 239300, '毎月21日', '有', '毎月21日', '共済', new Date(2020, 3, 1), '退手', new Date(2020, 9, 1), '済', ''],
  ['○', 3, 90003, 'パート(時間額)', '試験　時子', 'ｼｹﾝ　ﾄｷｺ', 2400, '福祉部子ども未来課', '', '', '', '', '調理員', '随時', '-', 236300, '時間額', 1451, '翌月21日', '無', '翌月21日', '無', '-', '無', '-', '-', ''],
];

test('任用一覧：様式どおりに読み込める', () => {
  const res = C.parseNinyoIchiran(ICHIRAN_ROWS, null);
  assert.ifError(res.error);
  assert.strictEqual(res.fy, 2026);
  assert.strictEqual(res.records.length, 3);
  const [m, f, h] = res.records;
  assert.strictEqual(m.type, 'part'); assert.strictEqual(m.payType, 'monthly');
  assert.strictEqual(m.kana, 'ｼｹﾝ　ﾂｷｺ');
  assert.strictEqual(m.name, '試験　月子');
  assert.strictEqual(m.payAmount, 216141);
  assert.strictEqual(m.start, '2026-04-01'); assert.strictEqual(m.end, '2027-03-31');
  assert.strictEqual(m.ukagai, true);
  assert.strictEqual(m.socialIns, '共済(短期)');
  assert.strictEqual(f.type, 'full');
  assert.strictEqual(f.kyosaiSwitch, '4/1');
  assert.strictEqual(f.taishuSwitch, '10/1');
  assert.strictEqual(h.payType, 'hourly');
  assert.strictEqual(h.weeklyHours, '');
  assert.strictEqual(h.hoursText, '随時');
  assert.strictEqual(h.yearInService, 3);
  assert.strictEqual(h.recruitMethod, 'reappoint');
  assert.ok(h._notes.some((n) => /任用期間が空欄/.test(n)));
});

test('報酬の算定式（市マニュアル第Ⅲ章）', () => {
  const s = C.emptyData().settings;
  assert.strictEqual(C.calcPay({ type: 'part', payType: 'monthly', baseAmount: 239300, weeklyHours: 35 }, s), 216141);
  assert.strictEqual(C.calcPay({ type: 'part', payType: 'hourly', baseAmount: 236300 }, s), 1451);
  assert.strictEqual(C.calcPay({ type: 'part', payType: 'daily', baseAmount: 151400 }, s), 7209);
  assert.strictEqual(C.calcPay({ type: 'full', payType: 'monthly', baseAmount: 239300 }, s), 239300);
});

test('期末手当・支給日・健診の判定（市マニュアル）', () => {
  const s = C.emptyData().settings;
  const year = { start: '2026-04-01', end: '2027-03-31' };
  assert.strictEqual(C.bonusEligibility({ ...year, weeklyHours: 16 }, s), '有');
  assert.strictEqual(C.bonusEligibility({ ...year, weeklyHours: 15 }, s), '無');
  assert.strictEqual(C.bonusEligibility({ start: '2026-04-01', end: '2026-09-29', weeklyHours: 30 }, s), '無');
  assert.strictEqual(C.bonusEligibility({ start: '2026-04-01', end: '2026-09-30', weeklyHours: 30 }, s), '有');
  assert.strictEqual(C.bonusEligibility({ ...year, weeklyHours: '' }, s), null);
  assert.strictEqual(C.expectedPayDay({ type: 'part', payType: 'hourly' }), '翌月21日');
  assert.strictEqual(C.expectedPayDay({ type: 'part', payType: 'monthly' }), '毎月21日');
  assert.strictEqual(C.healthCheckRequired({ ...year, weeklyHours: 29 }, s), true);
  assert.strictEqual(C.healthCheckRequired({ ...year, weeklyHours: 28 }, s), false);
});

test('フルタイムの退手・共済の切替時期（市マニュアル第Ⅶ章）', () => {
  const d = baseData();
  const s = d.settings;
  // 7/1採用 → 退手 1/1、共済 翌7/1
  const a1 = appt({ id: 'f1', type: 'full', weeklyHours: 38.75, start: '2022-07-01', end: '2023-03-31', fiscalYear: 2022 });
  d.appointments.push(a1);
  let sw = C.fullTimeSwitchDates(d, a1, s);
  assert.strictEqual(sw.taishu, '2023-01-01');
  assert.strictEqual(sw.kyosai, '2023-07-01');
  // 翌年度も切れ目なくフル → 継続開始日は 2022-07-01 のまま、4/1時点は退手・共済(短期)
  const a2 = appt({ id: 'f2', type: 'full', weeklyHours: 38.75, start: '2023-04-01', end: '2024-03-31', fiscalYear: 2023, recruitMethod: 'reappoint' });
  d.appointments.push(a2);
  sw = C.fullTimeSwitchDates(d, a2, s);
  assert.strictEqual(sw.serviceStart, '2022-07-01');
  assert.strictEqual(C.suggestEmpIns(d, a2, s).value, '退手');
  assert.strictEqual(C.suggestSocialIns(d, a2, s).value, '共済(短期)');
  // 年目から推定（履歴がなくても3年目なら2年前の4/1から継続）
  const lone = { ...appt({ id: 'f3', staffId: 's9', type: 'full', weeklyHours: 38.75 }), yearInService: 3 };
  sw = C.fullTimeSwitchDates(d, lone, s);
  assert.strictEqual(sw.serviceStart, '2024-04-01');
  assert.strictEqual(sw.estimated, true);
  assert.strictEqual(C.suggestSocialIns(d, lone, s).value, '共済');
});

test('任用一覧の記載と判定の食い違いを警告', () => {
  const d = baseData();
  const rec = appt({ type: 'full', weeklyHours: 38.75, baseAmount: 239300, payAmount: 239300, payDay: '毎月21日', bonus: '有', socialIns: '共済', empIns: '退手', title: '保育士', hoikushiCheck: '-', yearInService: 1 });
  const msgs = C.validateAppointment(rec, d, d.settings).map((i) => i.msg).join('\n');
  assert.match(msgs, /社会保険は「共済\(短期\)」/);
  assert.match(msgs, /雇用保険／退職手当は「雇用保険」/);
  assert.match(msgs, /保育士特定登録取消者/);
  const bad = appt({ type: 'part', payType: 'monthly', weeklyHours: 36, baseAmount: 239300, payAmount: 200000, payDay: '翌月21日' });
  const m2 = C.validateAppointment(bad, d, d.settings).map((i) => i.msg).join('\n');
  assert.match(m2, /算定式による額（222,317円）/);
  assert.match(m2, /支給日は「毎月21日」/);
  assert.match(m2, /勤務時間設定の考え方/);
  // 時間額パートは週勤務時間が空欄でもエラーにしない
  const hourly = appt({ type: 'part', payType: 'hourly', weeklyHours: '', hoursText: '随時' });
  assert.strictEqual(errors(C.validateAppointment(hourly, d, d.settings)).length, 0);
});

test('年目と再度の任用の上限（原則連続2回・最長3会計年度）', () => {
  const d = baseData();
  const third = appt({ id: 't3', recruitMethod: 'reappoint', yearInService: 3 });
  d.appointments.push(third);
  d.evaluations.push({ id: 'e', staffId: 's1', fiscalYear: 2026, overall: 'A', recommend: 'yes', wish: 'yes' });
  assert.strictEqual(C.yearInServiceOf(d, third), 3);
  assert.ok(!C.validateAppointment(third, d, d.settings).some((i) => /上限/.test(i.msg)));
  const plan = C.buildNextYearPlan(d, 2026, d.settings)[0];
  assert.strictEqual(plan.draft.yearInService, 4);
  assert.strictEqual(plan.overLimit, true);
  assert.strictEqual(plan.recommend, false);
});

test('任用一覧の書出し→読込で内容が変わらない', () => {
  const d = baseData();
  const parsed = C.parseNinyoIchiran(ICHIRAN_ROWS, null).records;
  parsed.forEach((r, i) => {
    const sid = `x${i}`;
    d.staff.push({ id: sid, number: r.number, name: r.name, kana: r.kana });
    const { number, name, kana, _row, _notes, ...rest } = r;
    d.appointments.push({ id: `a${i}`, staffId: sid, ...rest });
  });
  const rows = C.ninyoIchiranRows(d, 2026, d.settings);
  assert.strictEqual(rows[0][21], 'R8.4.1\n社会保険');
  const again = C.parseNinyoIchiran(rows, 2026).records;
  assert.strictEqual(again.length, 3);
  for (const k of ['number', 'name', 'type', 'payType', 'start', 'end', 'weeklyHours', 'hoursText', 'baseAmount', 'payAmount', 'socialIns', 'empIns', 'kyosaiSwitch', 'yearInService', 'dept', 'budgetCode']) {
    const byNo = (arr) => arr.map((r) => String(r[k])).sort();
    assert.deepStrictEqual(byNo(again), byNo(parsed), k);
  }
});

test('公募が必要な年度：R5.11採用もR5.4採用もR8.4に公募（毎年4月の更新は連続2回まで）', () => {
  for (const start of ['2023-11-01', '2023-04-01']) {
    const d = baseData();
    const first = appt({ id: 'r5', fiscalYear: 2023, start, end: '2024-03-31', recruitMethod: 'public' });
    d.appointments.push(first);
    assert.strictEqual(C.publicRecruitFy(d, first, d.settings), 2026, start);
    let base = first;
    for (const fy of [2024, 2025]) {
      d.evaluations.push({ id: `e${fy}`, staffId: 's1', fiscalYear: fy - 1, overall: 'A', recommend: 'yes', wish: 'yes' });
      const p = C.buildNextYearPlan(d, fy - 1, d.settings)[0];
      assert.strictEqual(p.recommend, true, `${start} ${fy}`);
      d.appointments.push(p.draft);
      base = p.draft;
    }
    assert.strictEqual(C.yearInServiceOf(d, base), 3);
    assert.strictEqual(C.publicRecruitFy(d, base, d.settings), 2026);
    d.evaluations.push({ id: 'e2025', staffId: 's1', fiscalYear: 2025, overall: 'A', recommend: 'yes', wish: 'yes' });
    const r8 = C.buildNextYearPlan(d, 2025, d.settings)[0];
    assert.strictEqual(r8.overLimit, true);
    assert.ok(r8.reasons.some((x) => /R8\.4\.1に公募が必要/.test(x)));
  }
});

test('年休の付与日数（市マニュアル第Ⅴ章1）と3年周期の1年目の扱い', () => {
  const d = baseData();
  const s = d.settings;
  const full = (over) => appt({ type: 'full', payType: 'monthly', weeklyHours: 38.75, ...over });
  // 3年周期の1年目（10082の例）：年休10日、共済(短期)・雇用保険
  const y1 = full({ id: 'y1', yearInService: 1, annualLeave: 20, socialIns: '共済', empIns: '退手' });
  assert.strictEqual(C.annualLeaveDays(d, y1, s), 10);
  const msgs = C.validateAppointment(y1, d, s).map((i) => i.msg).join('\n');
  assert.match(msgs, /年休は10日と判定/);
  assert.match(msgs, /社会保険は「共済\(短期\)」/);
  assert.match(msgs, /雇用保険／退職手当は「雇用保険」/);
  assert.strictEqual(C.annualLeaveDays(d, full({ id: 'y2', yearInService: 2 }), s), 11);
  assert.strictEqual(C.annualLeaveDays(d, full({ id: 'y3', yearInService: 3 }), s), 12);
  // 時間額パート：既定は付与しない。手入力の日数は警告しない。「付与する」にすれば表で判定
  const hourly = appt({ id: 'h', type: 'part', payType: 'hourly', weeklyHours: '', yearInService: 1 });
  assert.strictEqual(C.annualLeaveInfo(d, hourly, s).granted, false);
  assert.strictEqual(C.annualLeaveDays(d, { ...hourly, weeklyDays: 3 }, s), 0);
  assert.ok(!C.validateAppointment({ ...hourly, annualLeave: 5 }, d, s).some((i) => /年休/.test(i.msg)));
  const hGrant = { ...hourly, leaveGrant: 'grant' };
  assert.strictEqual(C.annualLeaveDays(d, hGrant, s), null);
  assert.strictEqual(C.annualLeaveDays(d, { ...hGrant, weeklyDays: 3 }, s), 5);
  assert.strictEqual(C.annualLeaveDays(d, { ...hGrant, annualWorkDays: 130 }, s), 5);
  // 日額パート（週3日）：任期6月以上は付与、「付与しない」を選べば0日
  const daily = appt({ id: 'dy', type: 'part', payType: 'daily', weeklyDays: 3, weeklyHours: 20, yearInService: 1 });
  assert.strictEqual(C.annualLeaveDays(d, daily, s), 5);
  assert.strictEqual(C.annualLeaveDays(d, { ...daily, leaveGrant: 'none' }, s), 0);
  assert.ok(C.validateAppointment({ ...daily, leaveGrant: 'none', annualLeave: 5 }, d, s).some((i) => /付与しない/.test(i.msg)));
  // 任期6月未満（4/1〜8/31＝5か月）は表の対象外で付与しない（市マニュアル第Ⅴ章1）。「付与する」にすれば表で判定
  const short = { ...daily, end: '2026-08-31' };
  const si = C.annualLeaveInfo(d, short, s);
  assert.deepStrictEqual([si.granted, si.days, si.shortTerm], [false, 0, true]);
  assert.match(si.reason, /任期が5か月（6月未満）/);
  assert.strictEqual(C.annualLeaveDays(d, { ...short, leaveGrant: 'grant' }, s), 5);
  assert.strictEqual(C.annualLeaveDays(d, { ...daily, end: '2026-09-30' }, s), 5); // ちょうど6か月は付与
  // 以前の判定で入った日数（表どおりの5日）が残っていれば知らせる。手で入れた別の日数は知らせない
  assert.ok(C.validateAppointment({ ...short, annualLeave: 5 }, d, s).some((i) => /6月未満/.test(i.msg)));
  assert.ok(!C.validateAppointment({ ...short, annualLeave: 2 }, d, s).some((i) => /年休/.test(i.msg)));
});

test('勤続は公募をまたいでも通算し、3年周期の年目は公募で1年目に戻る', () => {
  const d = baseData();
  const full = (over) => appt({ type: 'full', payType: 'monthly', weeklyHours: 38.75, ...over });
  // R5〜R7：1周期目（R5公募・R6/R7更新）、R8：公募で再び採用（2周期目の1年目）
  d.appointments.push(
    full({ id: 'r5', fiscalYear: 2023, start: '2023-04-01', end: '2024-03-31', recruitMethod: 'public' }),
    full({ id: 'r6', fiscalYear: 2024, start: '2024-04-01', end: '2025-03-31', recruitMethod: 'reappoint' }),
    full({ id: 'r7', fiscalYear: 2025, start: '2025-04-01', end: '2026-03-31', recruitMethod: 'reappoint' }),
  );
  const r8 = full({ id: 'r8', recruitMethod: 'public' });
  d.appointments.push(r8);
  // 3年周期：公募で1年目に戻り、次の公募はR11.4
  assert.strictEqual(C.yearInServiceOf(d, r8), 1);
  assert.strictEqual(C.publicRecruitFy(d, r8, d.settings), 2029);
  // 勤続：R5.4.1から通算（3年）→ 年休14日、退手・共済に切替済み
  assert.strictEqual(C.serviceStartOf(d, r8, false).date, '2023-04-01');
  assert.strictEqual(C.continuousServiceYears(d, r8), 3);
  assert.strictEqual(C.annualLeaveDays(d, r8, d.settings), 14);
  assert.strictEqual(C.suggestSocialIns(d, r8, d.settings).value, '共済');
  assert.strictEqual(C.suggestEmpIns(d, r8, d.settings).value, '退手');
});

test('勤続が途切れた場合・履歴がない場合・勤続開始日の入力', () => {
  const d = baseData();
  const full = (over) => appt({ type: 'full', payType: 'monthly', weeklyHours: 38.75, ...over });
  // R6年度は任用なし（途切れ）→ R7公募の任用は勤続初年
  d.appointments.push(full({ id: 'old', fiscalYear: 2023, start: '2023-04-01', end: '2024-03-31', recruitMethod: 'public' }));
  const r7 = full({ id: 'r7', fiscalYear: 2025, start: '2025-04-01', end: '2026-03-31', recruitMethod: 'public' });
  d.appointments.push(r7);
  assert.strictEqual(C.continuousServiceYears(d, r7), 0);
  assert.strictEqual(C.annualLeaveDays(d, r7, d.settings), 10);
  // 履歴がない3年周期の1年目（10082の例）：初年扱い → 共済(短期)・雇用保険・年休10日
  const lone = full({ id: 'lone', staffId: 's9', yearInService: 1 });
  assert.strictEqual(C.suggestSocialIns(d, lone, d.settings).value, '共済(短期)');
  assert.strictEqual(C.suggestEmpIns(d, lone, d.settings).value, '雇用保険');
  assert.strictEqual(C.annualLeaveDays(d, lone, d.settings), 10);
  // 勤続開始日・フル継続開始日を入力すれば、履歴がなくても通算される
  const manual = { ...lone, serviceStart: '2020-04-01', fullTimeStart: '2025-04-01' };
  assert.strictEqual(C.continuousServiceYears(d, manual), 6);
  assert.strictEqual(C.annualLeaveDays(d, manual, d.settings), 20);
  assert.strictEqual(C.suggestSocialIns(d, manual, d.settings).value, '共済');
  // 3年周期の年目は入力どおり1年目のまま（公募の判断は別）
  assert.strictEqual(C.yearInServiceOf(d, manual), 1);
});

test('年休：継続勤務年数の1年未満の端数は1年とみなす', () => {
  const d = baseData();
  const full = (over) => appt({ type: 'full', payType: 'monthly', weeklyHours: 38.75, ...over });
  // R5.11.1採用（任期5か月：6月未満のため既定は付与しない、「付与する」なら任用の日で10日）→ R6.4.1は端数5か月で1年
  const r5 = full({ id: 'r5', fiscalYear: 2023, start: '2023-11-01', end: '2024-03-31', recruitMethod: 'public' });
  const r6 = full({ id: 'r6', fiscalYear: 2024, start: '2024-04-01', end: '2025-03-31', recruitMethod: 'reappoint' });
  const r7 = full({ id: 'r7', fiscalYear: 2025, start: '2025-04-01', end: '2026-03-31', recruitMethod: 'reappoint' });
  d.appointments.push(r5, r6, r7);
  assert.strictEqual(C.continuousServiceYears(d, r5), 0);
  assert.strictEqual(C.annualLeaveDays(d, r5, d.settings), 0);
  assert.strictEqual(C.annualLeaveDays(d, { ...r5, leaveGrant: 'grant' }, d.settings), 10);
  assert.strictEqual(C.annualLeaveDays(d, { ...r5, leaveGrant: 'none' }, d.settings), 0);
  assert.strictEqual(C.continuousServiceYears(d, r6), 1);
  assert.strictEqual(C.annualLeaveDays(d, r6, d.settings), 11);
  assert.strictEqual(C.continuousServiceYears(d, r7), 2);
  assert.strictEqual(C.annualLeaveDays(d, r7, d.settings), 12);
  // ちょうど満1年（R5.4.1→R6.4.1）は1年のまま
  const a = full({ id: 'a', staffId: 's2', fiscalYear: 2023, start: '2023-04-01', end: '2024-03-31', recruitMethod: 'public' });
  const b = full({ id: 'b', staffId: 's2', fiscalYear: 2024, start: '2024-04-01', end: '2025-03-31', recruitMethod: 'reappoint' });
  d.appointments.push(a, b);
  assert.strictEqual(C.continuousServiceYears(d, b), 1);
});

test('年休：週4日以内でも週29時間以上なら「5日以上」の区分', () => {
  const d = baseData();
  const p = (over) => appt({ type: 'part', payType: 'hourly', leaveGrant: 'grant', yearInService: 1, ...over });
  assert.strictEqual(C.annualLeaveDays(d, p({ weeklyDays: 4, weeklyHours: 31 }), d.settings), 10);
  assert.strictEqual(C.annualLeaveDays(d, p({ weeklyDays: 4, weeklyHours: 29 }), d.settings), 10);
  assert.strictEqual(C.annualLeaveDays(d, p({ weeklyDays: 4, weeklyHours: 28 }), d.settings), 7);
  assert.strictEqual(C.annualLeaveDays(d, p({ weeklyDays: 3, weeklyHours: 23.25 }), d.settings), 5);
  // 週以外の期間で定める場合は中欄（任用期間の勤務日数）
  assert.strictEqual(C.annualLeaveDays(d, p({ annualWorkDays: 130 }), d.settings), 5);
});

test('経歴：所属・職名・区分・報酬の変更、途切れ、公募を検出', () => {
  const d = baseData();
  d.appointments.push(
    appt({ id: 'c1', fiscalYear: 2023, start: '2023-04-01', end: '2024-03-31', dept: '市民課', title: '事務補助員', payAmount: 1000, recruitMethod: 'public' }),
    appt({ id: 'c2', fiscalYear: 2024, start: '2024-04-01', end: '2025-03-31', dept: '税務課', title: '事務補助員', payAmount: 1000, recruitMethod: 'reappoint' }),
    appt({ id: 'c3', fiscalYear: 2026, start: '2026-04-01', end: '2027-03-31', dept: '税務課', title: '事務専門員', payAmount: 1100, recruitMethod: 'public',
      renewals: [{ date: '2026-09-01', oldEnd: '2026-09-30', newEnd: '2027-03-31' }] }),
  );
  const c = C.careerOf(d, 's1', d.settings, '2026-06-01');
  assert.strictEqual(c.rows.length, 3);
  assert.deepStrictEqual(c.rows[0].changes.map((x) => x.kind), ['first']);
  assert.deepStrictEqual(c.rows[1].changes.map((x) => x.kind), ['dept']);
  const k3 = c.rows[2].changes.map((x) => x.kind);
  for (const k of ['gap', 'title', 'pay', 'public', 'renew']) assert.ok(k3.includes(k), k);
  assert.strictEqual(c.summary.firstStart, '2023-04-01');
  assert.strictEqual(c.summary.serviceStart, '2026-04-01'); // R7年度に途切れたため数え直し
  assert.strictEqual(c.summary.fiscalYears, 3);
  assert.strictEqual(c.summary.current.id, 'c3');
  assert.strictEqual(c.summary.deptChanges, 1);
  assert.strictEqual(c.summary.titleChanges, 1);
});

test('年度別サマリー', () => {
  const d = baseData();
  d.staff.push({ id: 's2', name: 'b' });
  d.appointments.push(
    appt({ id: 'y1', recruitMethod: 'public' }),
    appt({ id: 'y2', staffId: 's2', type: 'full', payType: 'monthly', weeklyHours: 38.75, recruitMethod: 'reappoint' }),
    appt({ id: 'y3', fiscalYear: 2027, start: '2027-04-01', end: '2028-03-31', recruitMethod: 'reappoint' }),
  );
  d.evaluations.push({ id: 'e', staffId: 's1', fiscalYear: 2026, overall: 'A' });
  const sm = C.fiscalYearSummary(d, 2026);
  assert.strictEqual(sm.staff, 2);
  assert.strictEqual(sm.byKubun.full, 1);
  assert.strictEqual(sm.byKubun.part_hourly, 1);
  assert.strictEqual(sm.publicCount, 1);
  assert.strictEqual(sm.continuing, 1);
  assert.strictEqual(sm.evaluated, 1);
  assert.deepStrictEqual(C.fiscalYearsInData(d), [2026, 2027]);
});

test('再度の任用案：可否と本人の希望が両方そろって推薦', () => {
  const d = baseData();
  d.appointments.push(appt({ id: 'p' }));
  d.evaluations.push({ id: 'e', staffId: 's1', fiscalYear: 2026, recommend: 'yes' });
  let p = C.buildNextYearPlan(d, 2026, d.settings)[0];
  assert.strictEqual(p.recommend, false);
  assert.ok(p.reasons.includes('本人の希望が未確認'));
  d.evaluations[0].wish = 'yes';
  p = C.buildNextYearPlan(d, 2026, d.settings)[0];
  assert.strictEqual(p.recommend, true); // 評語が未入力でも可否・希望があれば推薦（注意書きのみ）
  assert.ok(p.reasons.some((r) => /評語）が未入力/.test(r)));
  // 可否・希望だけの記録は「評価未入力」扱い
  assert.strictEqual(C.missingEvaluations(d, 2026).length, 1);
});

test('残る人・残らない人の判定と公募が必要な職', () => {
  const d = baseData();
  ['s2', 's3', 's4', 's5', 's6'].forEach((id) => d.staff.push({ id, name: id }));
  const a1 = appt({ id: 'a1' }); // 可・希望 → 残る見込み
  const a2 = appt({ id: 'a2', staffId: 's2' }); // 希望しない → 残らない見込み
  const a3 = appt({ id: 'a3', staffId: 's3', yearInService: 3, recruitMethod: 'reappoint' }); // 3年目 → 公募
  const a4 = appt({ id: 'a4', staffId: 's4', retireType: 'resign', retireDate: '2026-10-31', end: '2026-10-31' }); // 退職登録
  const a5 = appt({ id: 'a5', staffId: 's5' }); // 翌年度登録済み
  const a5n = appt({ id: 'a5n', staffId: 's5', fiscalYear: 2027, start: '2027-04-01', end: '2028-03-31', recruitMethod: 'reappoint' });
  const a6 = appt({ id: 'a6', staffId: 's6' }); // 未入力 → 未定
  d.appointments.push(a1, a2, a3, a4, a5, a5n, a6);
  d.evaluations.push({ id: 'e1', staffId: 's1', fiscalYear: 2026, recommend: 'yes', wish: 'yes' });
  d.evaluations.push({ id: 'e2', staffId: 's2', fiscalYear: 2026, recommend: 'yes', wish: 'no' });
  const code = (a) => C.continuationStatus(d, a, d.settings).code;
  assert.strictEqual(code(a1), 'stay_expected');
  assert.strictEqual(code(a2), 'leave_expected');
  assert.strictEqual(code(a3), 'public');
  assert.strictEqual(code(a4), 'leave');
  assert.strictEqual(code(a5), 'stay');
  assert.strictEqual(code(a6), 'undecided');
  const needs = C.recruitNeeds(d, 2026, d.settings).map((x) => x.appt.id).sort();
  assert.deepStrictEqual(needs, ['a2', 'a3', 'a4']);
  // 退職登録済みの職員は再度の任用案で推薦しない
  const p4 = C.buildNextYearPlan(d, 2026, d.settings).find((p) => p.staffId === 's4');
  assert.ok(p4.reasons.some((r) => /退職登録済み/.test(r)));
});

/* ---------- 人事システムの職員名簿（架空データ） ---------- */
const MEIBO_HEADER = ['番号', '区分cd', '区分名', '区分補足', '身分', '職種', '氏名', 'ﾌﾘｶﾞﾅ', '性別', '生年月日', '採用日', '退職日', '所属CD', '所属ST', '所属名', 'ランク', '職名', '兼職', '係CD', '係名', '年度年齢', '在職', '内線等', 'PASS', '財務', '労務', '級', '号', '経歴', '社保', '雇保', 'Mail', '郵便番号', '住所', '住所方書', '電話', '携帯', '緊急時氏名', '緊急時続柄', '緊急時電話', '新規'];
const meiboRow = (o) => MEIBO_HEADER.map((h) => (h in o ? o[h] : ''));
const MEIBO_ROWS = [
  MEIBO_HEADER,
  meiboRow({ 番号: 90101, 区分名: '会計年度任用職員', 職種: '事務', 氏名: '架空　一子', ﾌﾘｶﾞﾅ: 'ｶｸｳ ｲﾁｺ', 性別: 0, 生年月日: new Date(1985, 4, 10), 採用日: new Date(2026, 3, 1), 所属CD: 1300, 所属名: '市民課', 職名: '事務補助員', 係名: '窓口係', 在職: 1, PASS: 1234, 内線等: 999, Mail: 'x@example.jp', 郵便番号: '000-0000', 住所: '架空町1番地', 住所方書: '101号', 電話: '0000-00-0000' }),
  meiboRow({ 番号: 90102, 区分名: '会計年度任用職員', 氏名: '架空　二郎', ﾌﾘｶﾞﾅ: 'ｶｸｳ ｼﾞﾛｳ', 性別: 1, 生年月日: '1990/01/20', 採用日: 'R8.10.1', 所属名: '建設課', 職名: '技術員', 在職: 1 }),
  meiboRow({ 番号: 90001, 区分名: '正職員', 氏名: '架空　正子', 性別: 2, 生年月日: new Date(1980, 0, 1), 採用日: new Date(2005, 3, 1), 在職: 1 }),
];

test('職員名簿：会計年度任用職員だけを読み、必要な情報を持ってくる（PASS等は読まない）', () => {
  const res = C.parseMeibo(MEIBO_ROWS);
  assert.ifError(res.error);
  assert.strictEqual(res.records.length, 2);
  assert.strictEqual(res.excludedCount, 1);
  assert.ok(!res.records.some((r) => r.name === '架空　正子'));
  assert.ok(res.records.every((r) => r.category === '会計年度任用職員'));
  const [a, b] = res.records;
  assert.strictEqual(a.number, '90101');
  assert.strictEqual(a.gender, 'F');
  assert.strictEqual(a.birth, '1985-05-10');
  assert.strictEqual(a.hireDate, '2026-04-01');
  assert.strictEqual(a.dept, '市民課');
  assert.strictEqual(a.title, '事務補助員');
  assert.strictEqual(a.section, '窓口係');
  assert.strictEqual(a.address, '架空町1番地　101号');
  assert.strictEqual(a.email, 'x@example.jp');
  assert.strictEqual(a.inService, '在職');
  assert.ok(!('PASS' in a) && !('pass' in a) && !Object.values(a).includes('1234'));
  assert.strictEqual(b.gender, 'M');
  assert.strictEqual(b.birth, '1990-01-20');
  assert.strictEqual(b.hireDate, '2026-10-01');
  // 「会計年度」を含むだけの別の区分・空欄は対象外
  const others = [MEIBO_HEADER, meiboRow({ 番号: 1, 区分名: '会計年度任用職員（旧臨時）', 氏名: 'x', 採用日: '2026/4/1' }), meiboRow({ 番号: 2, 区分名: '', 氏名: 'y', 採用日: '2026/4/1' })];
  assert.strictEqual(C.parseMeibo(others).records.length, 0);
  assert.strictEqual(C.parseMeibo(others).excludedCount, 2);
  // 区分名の見出しがなくてもC列で判定
  const noHeader = MEIBO_ROWS.map((r, i) => (i === 0 ? r.map((h) => (h === '区分名' ? '' : h)) : r));
  assert.strictEqual(C.parseMeibo(noHeader).records.length, 2);
});

test('職員名簿：既存の職員との照合（番号→氏名と生年月日）と任用登録の確認', () => {
  const d = C.emptyData();
  d.staff.push({ id: 'a', number: '90101', name: '架空　一子' });
  d.staff.push({ id: 'b', number: '', name: '架空 二郎' }); // 任用一覧から先に取り込んだ職員（番号なし）
  const [r1, r2] = C.parseMeibo(MEIBO_ROWS).records;
  assert.strictEqual(C.findStaffForMeibo(d, r1).id, 'a');
  assert.strictEqual(C.findStaffForMeibo(d, r2).id, 'b');
  d.appointments.push({ id: 'x', staffId: 'a', start: '2026-04-01', end: '2027-03-31' });
  assert.strictEqual(C.hasAppointmentOn(d, 'a', '2026-04-01'), true);
  assert.strictEqual(C.hasAppointmentOn(d, 'b', '2026-10-01'), false);
});

test('和暦表記（令和・平成・昭和）と読み戻し', () => {
  assert.strictEqual(C.formatDateJa('2019-05-01'), '令和元年5月1日');
  assert.strictEqual(C.formatDateJa('2019-04-30'), '平成31年4月30日');
  assert.strictEqual(C.formatDateJa('1990-06-01'), '平成2年6月1日');
  assert.strictEqual(C.formatDateJa('1989-01-07'), '昭和64年1月7日');
  assert.strictEqual(C.toWarekiShort('2026-04-01'), 'R8.4.1');
  assert.strictEqual(C.toWarekiShort('2019-04-01'), 'H31.4.1');
  assert.strictEqual(C.toWarekiShort('1985-05-10'), 'S60.5.10');
  for (const iso of ['2026-04-01', '2019-04-01', '1990-06-01', '1985-05-10']) {
    assert.strictEqual(C.excelValueToISO(C.toWarekiShort(iso)), iso);
  }
});

test('会計年度任用職員以外の職員は保存データからも除く', () => {
  const d = C.normalizeData({
    staff: [{ id: 'k', name: 'a', category: '会計年度任用職員' }, { id: 'n', name: 'b' }, { id: 'o', name: 'c', category: '正職員' }],
    appointments: [{ id: 'x', staffId: 'o' }, { id: 'y', staffId: 'k' }],
    evaluations: [{ id: 'e', staffId: 'o' }],
  });
  assert.deepStrictEqual(d.staff.map((s) => s.id), ['k', 'n']);
  assert.deepStrictEqual(d.appointments.map((a) => a.id), ['y']);
  assert.strictEqual(d.evaluations.length, 0);
});

test('名簿の採用日（最初に採用された日）から勤続を通算する', () => {
  const d = baseData();
  d.staff[0].hireDate = '2020-04-01';
  const r8 = appt({ id: 'r8', yearInService: 1, type: 'full', payType: 'monthly', weeklyHours: 38.75 });
  d.appointments.push(r8);
  // 履歴がなくても採用日から：R2.4.1〜R8.4.1 で6年 → 年休20日
  const ss = C.serviceStartOf(d, r8, false);
  assert.strictEqual(ss.date, '2020-04-01');
  assert.strictEqual(ss.source, 'roster');
  assert.strictEqual(C.continuousServiceYears(d, r8), 6);
  assert.strictEqual(C.annualLeaveDays(d, r8, d.settings), 20);
  // 退手・共済（フルの継続）には採用日を使わない
  assert.strictEqual(C.fullTimeServiceStart(d, r8).date, '2026-04-01');
  // 3年周期（公募の判断）は別：1年目のまま
  assert.strictEqual(C.yearInServiceOf(d, r8), 1);
  // 働き始めは採用日
  assert.strictEqual(C.careerOf(d, 's1', d.settings, '2026-06-01').summary.firstStart, '2020-04-01');
});

test('採用日より後の履歴に途切れがあれば、採用日ではなく途切れた後から数える', () => {
  const d = baseData();
  d.staff[0].hireDate = '2020-04-01';
  d.appointments.push(appt({ id: 'old', fiscalYear: 2020, start: '2020-04-01', end: '2021-03-31', recruitMethod: 'public' }));
  const r8 = appt({ id: 'r8', recruitMethod: 'public' }); // R3〜R7は任用なし
  d.appointments.push(r8);
  assert.strictEqual(C.serviceStartOf(d, r8, false).date, '2026-04-01');
  assert.strictEqual(C.continuousServiceYears(d, r8), 0);
  // 勤続開始日を入力すればそれが優先
  assert.strictEqual(C.serviceStartOf(d, { ...r8, serviceStart: '2024-04-01' }, false).date, '2024-04-01');
  // 採用日が任用より後（データの食い違い）は使わない
  const d2 = baseData();
  d2.staff[0].hireDate = '2026-10-01';
  const a = appt({ id: 'a' });
  d2.appointments.push(a);
  assert.strictEqual(C.serviceStartOf(d2, a, false).date, '2026-04-01');
});

/* ---------- 人事システムの任用（在職期間）・年数確認データ（架空データ） ---------- */
const JINJI_ROWS = [
  ['職員番号', '氏名', '区分', '開始日', '終了日', '退職事由', '備考', ''],
  [90201, '架空　継子', 'フル', new Date(2022, 8, 12), new Date(2024, 2, 31), '任期満了', '', '変・複'],
  [90201, '架空　継子', 'フル', new Date(2025, 7, 1), '', '未入力', '', '変・複'],
  [90201, '架空　継子', 'パート(時間額)', new Date(2024, 3, 1), new Date(2025, 6, 31), '任期満了', '', '変・複'],
];
test('人事システムの任用：在職期間を読み、継続（途切れなし）と区分の変化を判定', () => {
  const res = C.parseJinjiNinyo(JINJI_ROWS);
  assert.ifError(res.error);
  assert.strictEqual(res.records.length, 3);
  const open = res.records.find((r) => r.start === '2025-08-01');
  assert.strictEqual(open.end, '');
  assert.strictEqual(open.reason, ''); // 「未入力」は空欄扱い
  assert.strictEqual(open.kubun, 'full');
  assert.strictEqual(res.records[2].kubun, 'part_hourly');
  const d = baseData();
  d.staff[0].employment = res.records.map(({ _row, number, name, ...p }) => p);
  const tl = C.employmentTimeline(d.staff[0]);
  assert.deepStrictEqual(tl.map((p) => p.continuous), [null, true, true]);
  // R8の任用：勤続は R4.9.12 から通算、フルの継続は R7.8.1 から（間にパート期間）
  const r8 = appt({ id: 'r8', type: 'full', payType: 'monthly', weeklyHours: 38.75, yearInService: 1 });
  d.appointments.push(r8);
  assert.strictEqual(C.serviceStartOf(d, r8, false).date, '2022-09-12');
  assert.strictEqual(C.serviceStartOf(d, r8, false).source, 'jinji');
  assert.strictEqual(C.fullTimeServiceStart(d, r8).date, '2025-08-01');
  assert.strictEqual(C.fullTimeSwitchDates(d, r8, d.settings).taishu, '2026-02-01');
  // 在職期間の外の任用は要確認
  const outside = appt({ id: 'o', fiscalYear: 2021, start: '2021-04-01', end: '2022-03-31' });
  assert.ok(C.validateAppointment(outside, d, d.settings).some((i) => /人事システムの任用/.test(i.msg)));
  assert.ok(!C.validateAppointment(r8, d, d.settings).some((i) => /人事システムの任用/.test(i.msg)));
});

test('人事システムの任用：途切れがあれば途切れた後から数える', () => {
  const d = baseData();
  d.staff[0].employment = [
    { kubun: 'part_monthly', start: '2020-04-01', end: '2022-03-31' },
    { kubun: 'part_monthly', start: '2023-04-01', end: '' },
  ];
  const r8 = appt({ id: 'r8' });
  assert.deepStrictEqual(C.employmentTimeline(d.staff[0]).map((p) => p.gapDays), [null, 365]);
  assert.strictEqual(C.serviceStartOf(d, r8, false).date, '2023-04-01');
  assert.strictEqual(C.continuousServiceYears(d, r8), 3);
});

const NENSU_ROWS = [
  ['番号', '会計年度\r\n任用年数', '身分', '氏名', '所属名', '職名'],
  [90301, 1, 'パート(月額)', '架空　一年', '総務部総務課', '事務補助員'],
  [90302, 3, 'パート(月額)', '架空　三年', '福祉部福祉課', '介護支援専門員'],
];
test('年数確認データ：会計年度任用年数（3年周期の年目）を読み、公募の判断に使う', () => {
  const res = C.parseNensu(NENSU_ROWS);
  assert.ifError(res.error);
  assert.deepStrictEqual(res.records.map((r) => [r.number, r.years, r.dept, r.title]), [['90301', 1, '総務部総務課', '事務補助員'], ['90302', 3, '福祉部福祉課', '介護支援専門員']]);
  const d = baseData();
  d.staff[0].cycleYears = { 2026: 3 };
  const a = appt({ id: 'a', recruitMethod: 'reappoint' }); // 任用には年目の入力なし
  d.appointments.push(a);
  assert.strictEqual(C.yearInServiceOf(d, a), 3);
  assert.strictEqual(C.publicRecruitFy(d, a, d.settings), 2027);
  // 翌年度は4年目 → 公募
  d.evaluations.push({ id: 'e', staffId: 's1', fiscalYear: 2026, recommend: 'yes', wish: 'yes' });
  assert.strictEqual(C.buildNextYearPlan(d, 2026, d.settings)[0].overLimit, true);
  // 任用に年目の入力があればそちらが優先
  assert.strictEqual(C.yearInServiceOf(d, { ...a, yearInService: 2 }), 2);
});

test('経歴：任用一覧に任用がなくても人事システムの在職期間・年数確認データから要約を出す', () => {
  const d = baseData();
  d.staff[0].employment = [{ kubun: 'full', kubunText: 'フル', start: '2022-09-12', end: '2024-03-31' }, { kubun: 'full', kubunText: 'フル', start: '2024-04-01', end: '' }];
  d.staff[0].cycleYears = { 2026: 3 };
  const sm = C.careerOf(d, 's1', d.settings, '2026-09-28').summary;
  assert.strictEqual(sm.firstStart, '2022-09-12');
  assert.strictEqual(sm.serviceStart, '2022-09-12');
  assert.strictEqual(sm.serviceSource, 'jinji');
  assert.strictEqual(sm.serviceYears, 5); // R4.9.12→R8.9.28：4年と端数 → 5年
  assert.strictEqual(sm.cycleYear, 3);
  assert.strictEqual(sm.publicFy, 2027);
});

test('年度替わり事務：令和8年度任用は通知どおりの日程、他の年度は閉庁日を避けて自動で作る', () => {
  const d = C.emptyData();
  assert.strictEqual(C.ensureYearEnd(d, 2026), true);
  assert.strictEqual(C.ensureYearEnd(d, 2026), false); // 2回目は作らない
  const v = (fy) => Object.fromEntries(C.yearEndView(d, fy, '2026-02-10', d.settings).map((n) => [n.key, n]));
  const r8 = v(2026);
  assert.deepStrictEqual(['kibo', 'kakunin', 'boshu', 'saido', 'senko', 'kirikae'].map((k) => [r8[k].dates.notice, r8[k].dates.due]), [
    ['2025-11-05', '2025-11-21'], ['2025-11-28', '2025-12-08'], ['2026-01-08', '2026-01-16'],
    ['2026-01-08', '2026-03-19'], ['2026-01-26', '2026-02-27'], ['2026-02-26', '2026-03-23']]);
  assert.strictEqual(r8.kirikae.dates.due2, '2026-03-31');
  const step = (n, k) => n.steps.find((s) => s.key === k);
  assert.deepStrictEqual(r8.kirikae.steps.map((x) => x.date), ['2026-02-26', '', '2026-03-31', '2026-04-01']); // 議決日は未入力
  assert.strictEqual(r8.kibo.state, 'overdue');
  assert.strictEqual(r8.kibo.next.key, 'tsuchi');
  // 作業を済にすると次にやることが進む
  d.yearEnd[2026].notices.kibo.steps.tsuchi = '2025-11-05';
  assert.strictEqual(v(2026).kibo.next.key, 'matome');
  // 通知日を直すと作業の目安日も動く
  d.yearEnd[2026].notices.kibo.dates.notice = '2025-11-10';
  assert.strictEqual(step(v(2026).kibo, 'tsuchi').date, '2025-11-10');
  C.ensureYearEnd(d, 2027);
  assert.strictEqual(v(2027).kibo.dates.due, '2026-11-20'); // R8.11.21は土曜 → 前の金曜
  C.ensureYearEnd(d, 2028);
  assert.strictEqual(v(2028).boshu.dates.notice, '2028-01-07'); // R10.1.8は土曜 → 前の金曜
  // 閉庁日：春分の日・振替休日・年末年始・成人の日
  assert.strictEqual(C.isClosedDay('2026-03-20'), true);
  assert.strictEqual(C.isClosedDay('2027-03-22'), true);
  assert.strictEqual(C.isClosedDay('2026-12-29'), true);
  assert.strictEqual(C.isClosedDay('2027-01-11'), true);
  assert.strictEqual(C.isClosedDay('2026-03-19'), false);
  assert.deepStrictEqual(C.normalizeData({}).yearEnd, {});
});

test('年度替わり事務：回答を受け付ける課を任用・意向から挙げる', () => {
  const d = baseData();
  d.appointments.push(appt({ id: 'a1', start: '2025-04-01', end: '2026-03-31', dept: '総務課', payType: 'monthly' }));
  C.ensureYearEnd(d, 2026);
  const n = Object.fromEntries(C.yearEndView(d, 2026, '2025-11-01', d.settings).map((x) => [x.key, x]));
  assert.deepStrictEqual(n.kibo.tracker.rows.map((r) => r.key), ['総務課']);
  assert.deepStrictEqual(n.kakunin.tracker.rows.map((r) => r.key), ['総務課']); // 希望 未確認
  d.yearEnd[2026].notices.kibo.responses['総務課'] = { s: 'done', at: '2025-11-20' };
  d.yearEnd[2026].notices.kibo.responses['企画課'] = { s: '', at: '' }; // 手で追加した課
  const k = C.yearEndView(d, 2026, '2025-11-01', d.settings)[0].tracker;
  assert.deepStrictEqual([k.done, k.total], [1, 2]);
});

test('年度替わり事務：求人確認・予算議決の確認・4月の資格取得・喪失手続き', () => {
  const d = baseData();
  // 3/31で退職する職員（雇用保険）と、4/1の新規採用者（社会保険 無）
  d.appointments.push(appt({ id: 'r1', start: '2025-04-01', end: '2026-03-31', dept: '総務課', retireType: 'expiry', socialIns: '共済(短期)', empIns: '雇用保険' }));
  d.staff.push({ id: 's2', name: '架空　新人' });
  d.appointments.push(appt({ id: 'n1', staffId: 's2', start: '2026-04-01', end: '2027-03-31', dept: '福祉課', socialIns: '無', empIns: '雇用保険' }));
  C.ensureYearEnd(d, 2026);
  const v = () => Object.fromEntries(C.yearEndView(d, 2026, '2026-02-10', d.settings).map((x) => [x.key, x]));
  assert.deepStrictEqual(v().boshu.steps.map((x) => [x.key, x.date]), [['tsuchi', '2026-01-08'], ['kyujin', '2026-01-21']]);
  assert.strictEqual(v().boshu.tracker, null);
  assert.deepStrictEqual(v().saido.steps.map((x) => x.key), ['tsuchi', 'matome', 'giketsu', 'kakutei']);
  assert.deepStrictEqual(v().kirikae.steps.map((x) => x.key), ['tsuchi', 'giketsu', 'matome', 'kakutei']);
  d.yearEnd[2026].budgetDate = '2026-03-18';
  assert.strictEqual(v().saido.steps[2].date, '2026-03-18');
  const sk = v().shikaku;
  assert.strictEqual(sk.dates.notice, '2026-04-01');
  assert.strictEqual(sk.dates.due, '2026-04-03'); // R8.4.5は日曜 → 前の金曜
  assert.deepStrictEqual(sk.tracker.rows.map((r) => [r.key, r.na]), [['s2', [true, true, false]]]); // 社会保険 無 → 共済・厚生年金は対象外
  assert.deepStrictEqual(sk.tracker2.rows.map((r) => [r.key, r.na]), [['s1', [false, false, false, true]]]); // 退手でない → 総合事務組合は対象外
  d.yearEnd[2026].notices.shikaku.hire = { s2: { 2: true } };
  assert.strictEqual(v().shikaku.tracker.done, 1);
});

test('科目：会計・款項目の一覧を年度ごとに取り込み、任用の予算科目と突き合わせる', () => {
  const rows = [
    ['会計・款項目 アップロード'],
    ['ID', '所属', '所属名', '財務', '', '会計', '会計名', '款項目コード', '款項目表示', '款項目名', 'サブ所属', 'サブ会計', 'サブ科目', '実調部門cd', '実調部門名', '定員部門cd', '定員部門名', ''],
    [9001, 1050, '架空部架空課', 1050, '架空部架空課', 1, '一般', 20106000115, '02-01-06-115', '架空課予算', 1050, 1, '02-01-06-115', 30, '総務関係', 20, '総務一般', '変・複'],
    [9002, 2100, '架空部福祉課', 2100, '架空部福祉課', 9, '国保事業', 50102000350, '05-01-02-350', '福祉課予算', 2100, 9, '05-01-02-350', '', 'エラー', '', 'エラー', ''],
  ];
  const res = C.parseKamoku(rows);
  assert.ifError(res.error);
  assert.strictEqual(res.headerRow, 1);
  assert.deepStrictEqual(res.records.map((r) => [r.srcId, r.deptCode, r.zaimuName, r.account, r.code, r.name, C.kamokuKey(r)]),
    [['9001', '1050', '架空部架空課', '一般', '20106000115', '架空課予算', '架空課-20106000115'], ['9002', '2100', '架空部福祉課', '国保事業', '50102000350', '福祉課予算', '福祉課-50102000350']]);
  assert.strictEqual('flag' in res.records[0], false); // R列（変・複）は読まない
  const d = baseData();
  assert.deepStrictEqual(C.importKamoku(d, 2026, res.records), { add: 2, update: 0 });
  assert.deepStrictEqual(C.importKamoku(d, 2026, res.records), { add: 0, update: 2 }); // 同じIDは上書き
  assert.strictEqual(C.kamokuOfFy(d, 2025).length, 0); // 年度ごと
  // 予算科目＝所属（課。部は付けない）＋款項目コード
  assert.strictEqual(C.deptShort('総務部総務課'), '総務課');
  assert.strictEqual(C.deptShort('高田診療所'), '高田診療所');
  const b0 = appt({ id: 'k0', start: '2026-04-01', end: '2027-03-31', payType: 'monthly', deptCode: '1050', budgetCode: '架空課-20106000115' });
  assert.strictEqual(C.kamokuOfAppointment(d, b0).name, '架空課予算');
  assert.strictEqual(C.kamokuOfAppointment(d, { ...b0, budgetCode: '架空課　２０１０６０００１１５' }).name, '架空課予算'); // 区切り・全角の違い
  assert.strictEqual(C.kamokuOfAppointment(d, { ...b0, budgetCode: '架空部架空課-20106000115' }).name, '架空課予算'); // 部から書いても読む
  assert.strictEqual(C.kamokuOfAppointment(d, { ...b0, budgetCode: '1050-20106000115' }).name, '架空課予算'); // 所属CDで書いたもの
  // 以前の入力（款項目表示だけ）も読める。表記ゆれ（全角・ハイフン）も吸収する
  const a = appt({ id: 'k1', start: '2026-04-01', end: '2027-03-31', payType: 'monthly', deptCode: '1050', budgetCode: '０２－０１－０６－１１５' });
  d.appointments.push(a);
  assert.strictEqual(C.kamokuOfAppointment(d, a).name, '架空課予算');
  assert.strictEqual(C.appointmentsOfKamoku(d, C.kamokuOfAppointment(d, a)).length, 1);
  assert.strictEqual(C.kamokuOfAppointment(d, { ...a, budgetCode: '99-99-99-999' }), null);
  // 科目はフル・月額パートのみ
  assert.strictEqual(C.kamokuApplies(a), true);
  assert.strictEqual(C.kamokuApplies(C.applyKubun({ ...a }, 'full')), true);
  assert.strictEqual(C.kamokuApplies(C.applyKubun({ ...a }, 'part_daily')), false);
  assert.strictEqual(C.kamokuApplies(C.applyKubun({ ...a }, 'part_hourly')), false);
  // 前年度からコピー（同じ科目は写さない）
  assert.strictEqual(C.copyKamoku(d, 2026, 2027), 2);
  assert.strictEqual(C.copyKamoku(d, 2026, 2027), 0);
  assert.deepStrictEqual(C.normalizeData({}).kamoku, []);
});

test('切替の手続き：共済（短期）→共済、雇用保険→退手は切替日の前月10日から知らせる', () => {
  assert.strictEqual(C.switchNoticeFrom('2026-07-01'), '2026-06-10');
  assert.strictEqual(C.switchNoticeFrom('2027-01-01'), '2026-12-10');
  const d = baseData();
  // R8.1.1からフルタイム → 雇用保険→退手 R8.7.1、共済（短期）→共済 R9.1.1
  d.appointments.push(appt({ id: 'f1', type: 'full', payType: 'monthly', weeklyHours: 38.75, start: '2026-01-01', end: '2026-03-31' }));
  d.appointments.push(appt({ id: 'f2', type: 'full', payType: 'monthly', weeklyHours: 38.75, start: '2026-04-01', end: '2027-03-31', recruitMethod: 'reappoint' }));
  assert.deepStrictEqual(C.switchAlerts(d, '2026-06-09', d.settings), []);
  const a = C.switchAlerts(d, '2026-06-10', d.settings);
  assert.deepStrictEqual(a.map((x) => [x.kind, x.date, x.from, x.daysLeft]), [['taishu', '2026-07-01', '2026-06-10', 21]]);
  // 切替日を過ぎても手続き済みにするまで出す
  assert.strictEqual(C.switchAlerts(d, '2026-07-05', d.settings)[0].overdue, true);
  d.switchDone[a[0].key] = '2026-06-15';
  assert.deepStrictEqual(C.switchAlerts(d, '2026-07-05', d.settings), []);
  assert.deepStrictEqual(C.switchAlerts(d, '2026-12-10', d.settings).map((x) => [x.kind, x.date]), [['kyosai', '2027-01-01']]);
  // 切替日から60日を過ぎたら出さない
  delete d.switchDone[a[0].key];
  assert.strictEqual(C.switchAlerts(d, '2026-08-30', d.settings).length, 1);
  assert.strictEqual(C.switchAlerts(d, '2026-09-01', d.settings).length, 0);
  // 切替日以降の任用がすでに「退手」なら済んでいる
  d.appointments.push(appt({ id: 'f3', type: 'full', payType: 'monthly', weeklyHours: 38.75, start: '2026-07-01', end: '2027-03-31', empIns: '退手' }));
  assert.strictEqual(C.switchAlerts(d, '2026-07-05', d.settings).length, 0);
});

test('常勤的非常勤：勤務を要する日数と必要日数（みなし日数）、退職扱いの日', () => {
  const S = C.DEFAULT_SETTINGS;
  // 祝日・振替休日・国民の休日
  assert.ok(C.isHoliday('2026-05-06')); // 憲法記念日（日）の振替
  assert.ok(C.isHoliday('2026-09-22')); // 敬老の日と秋分の日にはさまれた国民の休日
  assert.ok(!C.isHoliday('2026-09-24'));
  // 手引きの例：令和7年2月（1日土曜、11日・23日・24日が祝日・振替休日）→ n=18、必要16日
  assert.deepStrictEqual(C.monthRequirement(2025, 2, S), { n: 18, required: 16 });
  assert.strictEqual(C.retirementDate(2025, 2, ['2025-02-03', '2025-02-07', '2025-02-17'], S), '2025-02-17');
  assert.strictEqual(C.retirementDate(2025, 2, ['2025-02-03', '2025-02-07'], S), null); // 欠勤2日までは満たす
  // n≧20の月は18日
  assert.strictEqual(C.monthRequirement(2026, 4, S).n >= 20, true);
  assert.strictEqual(C.monthRequirement(2026, 4, S).required, 18);
  // 令和4年12月以前の月は n＜20 でも18日
  const dec22 = C.monthRequirement(2022, 12, S);
  assert.ok(dec22.n >= 18);
  assert.strictEqual(C.requiredDays(18, 2022, 12, S), 18);
  assert.strictEqual(C.requiredDays(18, 2023, 1, S), 16);
  // 年末年始を勤務を要しない日に含める設定
  assert.strictEqual(C.workableDays(2026, 12, { ...S, yearEndExcluded: true }).length, C.workableDays(2026, 12, S).length - 3); // 12/29〜31（火〜木）
});

test('常勤的非常勤：月途中の採用と、要件を満たさなかった月の数え直し', () => {
  const d = baseData();
  const full = (o) => appt({ type: 'full', payType: 'monthly', weeklyHours: 38.75, ...o });
  // 4/1採用：4月から数える → 退手10/1、共済翌4/1
  d.appointments.push(full({ id: 'a', start: '2026-04-01', end: '2027-03-31' }));
  let sw = C.fullTimeSwitchDates(d, d.appointments[0], d.settings);
  assert.deepStrictEqual([sw.firstCounted, sw.taishu, sw.kyosai], [true, '2026-10-01', '2027-04-01']);
  // 1/15採用：1月は勤務を要する日12日＜必要18日 → 2月から数える
  const d2 = baseData();
  d2.appointments.push(full({ id: 'b', start: '2026-01-15', end: '2026-03-31' }));
  sw = C.fullTimeSwitchDates(d2, d2.appointments[0], d2.settings);
  assert.deepStrictEqual([sw.firstCounted, sw.firstWorked, sw.firstRequired, sw.taishu, sw.kyosai], [false, 12, 18, '2026-08-01', '2027-02-01']);
  // 1/5採用：1/5〜1/30の勤務を要する日18日≧必要18日 → 1月から数える
  const d3 = baseData();
  d3.appointments.push(full({ id: 'c', start: '2026-01-05', end: '2026-03-31' }));
  sw = C.fullTimeSwitchDates(d3, d3.appointments[0], d3.settings);
  assert.deepStrictEqual([sw.firstCounted, sw.taishu], [true, '2026-07-01']);
  // 要件を満たさなかった月（R8.6）を記録 → R8.7から数え直し
  d.staff[0].unmetMonths = [{ month: '2026-06' }];
  sw = C.fullTimeSwitchDates(d, d.appointments[0], d.settings);
  assert.deepStrictEqual([sw.restartAfter, sw.countFrom, sw.taishu, sw.kyosai], ['2026-06', '2026-07', '2027-01-01', '2027-07-01']);
});

test('職員名簿のテキスト（タブ区切り）を取り込める', () => {
  const head = ['番号', '区分cd', '区分名', '区分補足', '身分', '職種', '氏名', 'ﾌﾘｶﾞﾅ', '性別', '生年月日', '採用日', '退職日', '所属CD', '所属ST', '所属名', 'ランク', '職名', '兼職', '係CD', '係名', '年度年齢', '在職', '内線等', 'PASS', '財務', '労務', '級', '号', '経歴', '社保', '雇保', 'Mail', '郵便番号', '住所', '住所方書', '電話', '携帯', '緊急時氏名', '緊急時続柄', '緊急時電話', '新規'];
  const row = (v) => head.map((h) => (v[h] == null ? '' : v[h])).join('\t');
  const text = [
    'select * from meibo WHERE (temp_mode=1) order by temp_jyunadmin:2',
    head.join('\t'),
    row({ 番号: '9001', 区分cd: '0', 区分名: '正職員', 氏名: '試験　一郎', 生年月日: 'H2-01-01', 採用日: 'R2-04-01' }),
    row({ 番号: '0912', 区分cd: '5', 区分名: '会計年度任用職員', 職種: '事務補助', 氏名: '架空　花子', ﾌﾘｶﾞﾅ: 'ｶｸｳ ﾊﾅｺ', 性別: '0', 生年月日: 'H12-03-17', 採用日: 'R5-04-01', 所属CD: '1100', 所属名: '総務部総務課', 職名: '事務補助員', 係名: '職員係', 在職: '1', PASS: '9999', 郵便番号: '000-0000', 住所: '架空市本町1番地', 住所方書: 'テスト荘　101号室', 携帯: '090‐0000‐0000', 新規: '変・ 長３・ 角２' }),
    '',
  ].join('\r\n');
  const t = C.parseDelimitedText(text);
  assert.strictEqual(t.delimiter, 'tab');
  assert.strictEqual(t.rows[2].length, head.length);
  const res = C.parseMeibo(t.rows);
  assert.strictEqual(res.headerRow, 1);
  assert.strictEqual(res.excludedCount, 1);
  assert.strictEqual(res.records.length, 1);
  const r = res.records[0];
  assert.deepStrictEqual([r.number, r.name, r.kana, r.gender, r.birth, r.hireDate, r.retireDate, r.dept, r.title, r.section, r.inService, r.address],
    ['0912', '架空　花子', 'ｶｸｳ ﾊﾅｺ', 'F', '2000-03-17', '2023-04-01', '', '総務部総務課', '事務補助員', '職員係', '在職', '架空市本町1番地　テスト荘　101号室']);
  assert.ok(!('pass' in r));
});

test('テキストの区切り・文字コード', () => {
  // CSV（"…" で囲んだ値）
  assert.deepStrictEqual(C.parseDelimitedText('番号,氏名\n1,"架空, ""太郎"""').rows, [['番号', '氏名'], ['1', '架空, "太郎"']]);
  // 区切りがない（空白区切り）は読めない
  assert.ok(C.parseDelimitedText('番号 氏名\n1 架空').error);
  // Shift_JIS の「氏名」、UTF-8（BOM付き）
  assert.strictEqual(C.decodeText(new Uint8Array([0x8e, 0x81, 0x96, 0xbc])), '氏名');
  assert.strictEqual(C.decodeText(new Uint8Array([0xef, 0xbb, 0xbf, ...Buffer.from('氏名')])), '氏名');
});

test('前回の任用の引き継ぎ（年目・採用方法・引き継がない項目）', () => {
  const d = baseData();
  const prev = appt({ id: 'p1', start: '2025-04-01', end: '2026-03-31', fiscalYear: 2025, payType: 'monthly', weeklyHours: 30, baseAmount: 200000, payAmount: 154838,
    recruitMethod: 'public', yearInService: 1, workplace: '本庁舎', ukagai: true, socialIns: '共済(短期)', note: 'メモ', leaveGrant: 'none' });
  d.appointments.push(prev);
  const c = C.carryOverAppointment(d, 's1', { start: '2026-04-01' }, d.settings);
  assert.strictEqual(c.base.id, 'p1');
  assert.deepStrictEqual([c.draft.dept, c.draft.title, c.draft.workplace, c.draft.weeklyHours, c.draft.payAmount, c.draft.end], ['市民課', '事務補助', '本庁舎', 30, 154838, '2027-03-31']);
  assert.deepStrictEqual([c.draft.recruitMethod, c.draft.yearInService, c.continuous], ['reappoint', 2, true]);
  // 伺い・保険・備考・任期が短いための「付与しない」は引き継がない
  assert.ok(!('ukagai' in c.draft) && !('socialIns' in c.draft) && !('note' in c.draft) && !('leaveGrant' in c.draft));
  // 公募を選ぶと1年目
  assert.strictEqual(C.carryOverAppointment(d, 's1', { start: '2026-04-01', recruitMethod: 'public' }, d.settings).draft.yearInService, 1);
  // 3年目の次は上限を超えるため公募（1年目）
  d.appointments[0].yearInService = 3;
  const c3 = C.carryOverAppointment(d, 's1', { start: '2026-04-01' }, d.settings);
  assert.deepStrictEqual([c3.overLimit, c3.draft.recruitMethod, c3.draft.yearInService], [true, 'public', 1]);
  // 前回の任用がない職員は null（新規採用）
  assert.strictEqual(C.carryOverAppointment(d, 's9', { start: '2026-04-01' }, d.settings), null);
});

test('判定値の自動入力と、パートからフルになったときの切替日', () => {
  const d = baseData();
  d.appointments.push(appt({ id: 'p1', start: '2025-04-01', end: '2026-03-31', fiscalYear: 2025, payType: 'monthly', weeklyHours: 30, recruitMethod: 'public', yearInService: 1 }));
  const full = appt({ id: 'f1', type: 'full', payType: 'monthly', weeklyHours: 38.75, baseAmount: 200000, recruitMethod: 'reappoint', yearInService: 2 });
  const v = C.appointmentAutoValues(d, full, d.settings);
  // 直前がパートなので、フルタイムの継続はR8.4.1から（年目から推定しない）→ 退手 R8.10.1、共済 R9.4.1
  assert.deepStrictEqual([v.payAmount, v.payDay, v.socialIns, v.empIns, v.taishuSwitch, v.kyosaiSwitch], [200000, '毎月21日', '共済(短期)', '雇用保険', '10/1', '4/1']);
  const sw = C.fullTimeSwitchDates({ ...d, appointments: d.appointments.concat([full]) }, full, d.settings);
  assert.deepStrictEqual([sw.serviceStart, sw.estimated, sw.taishu, sw.kyosai], ['2026-04-01', false, '2026-10-01', '2027-04-01']);
  // 入力済みの値は変えない
  const r = C.fillAutoValues(d, { ...full, payDay: '翌月21日' }, d.settings);
  assert.deepStrictEqual([r.payDay, r.socialIns], ['翌月21日', '共済(短期)']);
});

test('給料表の取込と給与改定の反映', () => {
  const rows = [
    ['給料表 (令和8年改定)'],
    ['表', '', '級', '号俸', '給料月額', '', ''],
    [1, '行政職一', 1, 1, 197100, 197100, '変・複'],
    [1, '行政職一', 1, 5, 201600, 201600, '変・複'],
    [1, '行政職一', 2, 1, 243700, 243700, '変・複'],
    [3, '医療職一', 1, 5, 201600, 201600, '変・複'],
  ];
  const t = C.parseSalaryTable(rows);
  assert.strictEqual(t.label, '給料表 (令和8年改定)');
  assert.strictEqual(t.records.length, 4);
  assert.deepStrictEqual(t.records[1], { code: '1', name: '行政職一', grade: 1, step: 5, amount: 201600 });
  assert.deepStrictEqual(C.salaryTableSummary(t.records).map((x) => x.name), ['行政職一', '医療職一']);

  const d = baseData();
  const old = { id: 'v1', effective: '2025-04-01', rows: [
    { code: '1', name: '行政職一', grade: 1, step: 1, amount: 190000 },
    { code: '1', name: '行政職一', grade: 1, step: 5, amount: 195000 },
    { code: '1', name: '行政職一', grade: 2, step: 1, amount: 240000 },
  ] };
  d.salaryTables.push(old);
  // 級号あり（月額パート）・級号なしで旧表に一致・旧表にない額・手入力の報酬額・前年度で終わった任用
  d.appointments.push(
    appt({ id: 'a', payType: 'monthly', weeklyHours: 31, salaryTable: '行政職一', salaryGrade: 1, salaryStep: 5, baseAmount: 195000, payAmount: 156000 }),
    appt({ id: 'b', type: 'full', payType: 'monthly', weeklyHours: 38.75, baseAmount: 190000, payAmount: 190000 }),
    appt({ id: 'c', payType: 'hourly', baseAmount: 123456, payAmount: 758 }),
    appt({ id: 'd', type: 'full', payType: 'monthly', weeklyHours: 38.75, baseAmount: 240000, payAmount: 250000 }),
    appt({ id: 'e', type: 'full', payType: 'monthly', weeklyHours: 38.75, start: '2025-04-01', end: '2026-03-31', fiscalYear: 2025, baseAmount: 190000, payAmount: 190000 }),
  );
  const ver = { id: 'v2', effective: '2026-04-01', label: t.label, rows: t.records };
  const plan = C.planSalaryRevision(d, ver, '2026-12-01', d.settings);
  assert.deepStrictEqual(plan.changes.map((x) => [x.appt.id, x.oldBase, x.newBase, x.oldPay, x.newPay, x.payManual]), [
    ['a', 195000, 201600, 156000, 161280, false],
    ['b', 190000, 197100, 190000, 197100, false],
    ['d', 240000, 243700, 250000, 243700, true],
  ]);
  assert.deepStrictEqual(plan.assigned.map((x) => [x.appt.id, C.salaryRefLabel(x.ref)]), [['b', '行政職一 1級1号'], ['d', '行政職一 2級1号']]);
  assert.deepStrictEqual(plan.unmatched.map((x) => x.appt.id), ['c']);
  // 前年度で終わった任用（e）は対象外
  assert.ok(!plan.changes.concat(plan.unchanged).some((x) => x.appt.id === 'e'));

  const res = C.applySalaryRevision(d, ver, '2026-12-01', d.settings);
  const get = (id) => d.appointments.find((a) => a.id === id);
  assert.deepStrictEqual([get('a').baseAmount, get('a').payAmount, get('b').baseAmount, get('b').payAmount, get('b').salaryStep], [201600, 161280, 197100, 197100, 1]);
  // 手入力の報酬額は変えない（基礎額だけ新しく）
  assert.deepStrictEqual([get('d').baseAmount, get('d').payAmount], [243700, 250000]);
  assert.deepStrictEqual([get('e').baseAmount, get('e').salaryTable], [190000, undefined]);
  assert.strictEqual(res.changed, 3);
  assert.deepStrictEqual(get('a').payHistory[0], { effective: '2026-04-01', label: t.label, oldBase: 195000, newBase: 201600, oldPay: 156000, newPay: 161280, at: get('a').payHistory[0].at });
  // 翌年度の任用案（引き継ぎ）は、その時点の給料表の額になる
  d.salaryTables.push({ id: 'v3', effective: '2027-04-01', rows: [{ code: '1', name: '行政職一', grade: 1, step: 5, amount: 205000 }] });
  const c = C.carryOverAppointment(d, 's1', { start: '2027-04-01' }, d.settings);
  assert.deepStrictEqual([c.draft.baseAmount, c.draft.payAmount], [205000, 164000]);
  // 点検：基礎額が給料表と違えば注意
  const issues = C.validateAppointment({ ...get('a'), baseAmount: 200000 }, d, d.settings);
  assert.ok(issues.some((i) => /給料表/.test(i.msg)));
});

test('給料表：当てはめを選び直す・当てはめない', () => {
  const d = baseData();
  d.appointments.push(appt({ id: 'x', type: 'full', payType: 'monthly', weeklyHours: 38.75, baseAmount: 200000, payAmount: 200000 }));
  const v = { id: 'v', effective: '2026-04-01', rows: [
    { code: '1', name: '行政職一', grade: 1, step: 3, amount: 200000 },
    { code: '1', name: '行政職一', grade: 1, step: 5, amount: 210000 },
  ] };
  assert.deepStrictEqual(C.planSalaryRevision(d, v, '2026-12-01', d.settings).assigned.map((x) => C.salaryRefLabel(x.ref)), ['行政職一 1級3号']);
  // 当てはめない
  const d1 = JSON.parse(JSON.stringify(d));
  C.applySalaryRevision(d1, v, '2026-12-01', d1.settings, { x: null });
  assert.deepStrictEqual([d1.appointments[0].salaryTable, d1.appointments[0].baseAmount], [undefined, 200000]);
  // 別の号を選ぶ
  C.applySalaryRevision(d, v, '2026-12-01', d.settings, { x: { salaryTable: '行政職一', salaryGrade: 1, salaryStep: 5 } });
  assert.deepStrictEqual([d.appointments[0].salaryStep, d.appointments[0].baseAmount, d.appointments[0].payAmount], [5, 210000, 210000]);
});

test('人事評価の一覧：見出しの名前で読む（列の並びが変わっても読める）', () => {
  const head = ['職員番号', '身分', '氏名', 'フリガナ', '所属名', '職名', '年度', '期', '-1', '合計', '評価', '総合評価', '会計年度任用年数', '再度の任用の希望', '退職の意向', '評価年月日', '一次評価者職', '一次評価者氏名'];
  const rows = [
    ['9001', 'フル', '架空　花子', 'ｶｸｳ ﾊﾅｺ', '総務課', '事務員', 'R8', '下期', 7, 39, 'C', '問題なく業務を遂行している。', 3, '希望する', '', '2026-10-30', '総務課長', '見本一郎'],
    ['9002', 'パート(月額)', '見本　太郎', '', '会計課', '事務員', 'R8', '下期', '', '退職', '退職', '', 1, '', '', '', '', ''],
    ['9003', 'フル', '例示　次郎', '', '市民課', '事務員', 'R8', '上期', '', 46, 'B', '', 2, '希望しない', '有（家庭の事情）', '', '', ''],
  ];
  const check = (h, rs) => {
    const r = C.parseHyokaIchiran([h, ...rs], C.emptyData().settings);
    assert.strictEqual(r.error, undefined);
    const by = Object.fromEntries(r.records.map((x) => [x.number, x]));
    assert.deepStrictEqual([by['9001'].years, by['9001'].wish, by['9001'].retireIntent, by['9001'].grade, by['9001'].total, by['9001'].fiscalYear, by['9001'].period, by['9001'].evaluatedAt], [3, 'yes', false, 'C', 39, 2026, '下期', '2026-10-30']);
    assert.strictEqual(by['9001'].comment, '問題なく業務を遂行している。');
    assert.strictEqual(by['9001'].evaluator, '一次：総務課長 見本一郎');
    assert.deepStrictEqual([by['9002'].retiredMark, by['9002'].grade, by['9002'].wish], [true, '', '']);
    assert.deepStrictEqual([by['9003'].years, by['9003'].wish, by['9003'].retireIntent, by['9003'].retireText], [2, 'no', true, '有（家庭の事情）']);
    assert.ok(r.ignored.includes('-1'));
    assert.deepStrictEqual(r.missing, []);
  };
  check(head, rows);
  // 列の並びを入れ替えても同じ結果
  const order = head.map((_, i) => i).reverse();
  check(order.map((i) => head[i]), rows.map((row) => order.map((i) => row[i])));
  // 退職の意向・希望の書き方
  assert.deepStrictEqual(['', '無', 'なし', '有', '退職したい'].map((v) => C.parseRetireIntent(v).flag), [false, false, false, true, true]);
  assert.deepStrictEqual(['希望する', '希望しない', '', '有', '無'].map((v) => C.parseWish(v).value), ['yes', 'no', '', 'yes', 'no']);
  // 退職の意向があれば翌年度は「残らない見込み」
  const d = baseData();
  d.appointments.push(appt({ id: 'a1' }));
  d.evaluations.push({ id: 'e', staffId: 's1', fiscalYear: 2026, recommend: 'yes', wish: 'yes', retireIntent: true, retireText: '有' });
  const st = C.continuationStatus(d, d.appointments[0], d.settings);
  assert.deepStrictEqual([st.code, st.detail], ['leave_expected', '退職の意向あり']);
  assert.ok(C.buildNextYearPlan(d, 2026, d.settings)[0].reasons.includes('退職の意向あり'));
});

test('システムの年目（人事評価の一覧の会計年度任用年数との突き合わせ用）', () => {
  const d = baseData();
  assert.strictEqual(C.systemCycleYear(d, 's1', 2026), null);
  d.staff[0].cycleYears = { 2026: 2 };
  assert.strictEqual(C.systemCycleYear(d, 's1', 2026), 2);
  d.appointments.push(appt({ yearInService: 3 }));
  assert.strictEqual(C.systemCycleYear(d, 's1', 2026), 3);
});

test('再度の任用の可否は年目で決まる（3年目は不可）・希望で見込みが決まる', () => {
  const d = baseData();
  const a = appt({ id: 'a', yearInService: 2 });
  d.appointments.push(a);
  assert.deepStrictEqual([C.reappointEligibility(d, a, d.settings).ok, C.reappointEligibility(d, a, d.settings).label], [true, '可']);
  assert.strictEqual(C.continuationStatus(d, a, d.settings).code, 'undecided');
  d.evaluations.push({ id: 'e', staffId: 's1', fiscalYear: 2026, overall: 'C', wish: 'yes' });
  // 可否の入力がなくても、2年目で本人が希望すれば残る見込み。評語Cは参考として知らせるだけ
  assert.strictEqual(C.continuationStatus(d, a, d.settings).code, 'stay_expected');
  const plan = C.buildNextYearPlan(d, 2026, d.settings)[0];
  assert.strictEqual(plan.recommend, true);
  assert.ok(plan.reasons.includes('参考：総合評価 C'));
  a.yearInService = 3;
  assert.deepStrictEqual([C.reappointEligibility(d, a, d.settings).ok, C.continuationStatus(d, a, d.settings).code], [false, 'public']);
  assert.strictEqual(C.buildNextYearPlan(d, 2026, d.settings)[0].recommend, false);
});

test('年目・任用意向の対象はフルタイム・パート（月額）だけ', () => {
  assert.strictEqual(C.isIntentTarget({ type: 'full', payType: 'monthly' }), true);
  assert.strictEqual(C.isIntentTarget({ type: 'part', payType: 'monthly' }), true);
  assert.strictEqual(C.isIntentTarget({ type: 'part' }), true);
  assert.strictEqual(C.isIntentTarget({ type: 'part', payType: 'hourly' }), false);
  assert.strictEqual(C.isIntentTarget({ type: 'part', payType: 'daily' }), false);
});

test('照会一覧：本人の希望が未回答の職員を所属ごとにまとめ、ZIP（Excel）で出す', () => {
  const X = require('../vendor/xlsx.core.min.js');
  const d = baseData();
  d.staff.push({ id: 's2', number: '1002', name: '架空 太郎', birth: '1980-05-01', hireDate: '2024-04-01' },
    { id: 's3', number: '1003', name: '見本 次郎' }, { id: 's4', number: '1004', name: '例示 三郎' }, { id: 's5', number: '1005', name: '時給 四郎' });
  d.appointments.push(
    appt({ staffId: 's1', type: 'full', payType: 'monthly', dept: '市民課', yearInService: 2 }),
    appt({ staffId: 's2', type: 'part', payType: 'monthly', dept: '税務課', yearInService: 3 }),
    appt({ staffId: 's3', type: 'full', payType: 'monthly', dept: '市民課', yearInService: 1 }),
    appt({ staffId: 's4', type: 'full', payType: 'monthly', dept: '市民課', yearInService: 1 }),
    appt({ staffId: 's5', type: 'part', payType: 'hourly', dept: '市民課', yearInService: 1 }));
  d.evaluations.push({ id: 'e3', staffId: 's3', fiscalYear: 2026, wish: 'yes', items: {} },
    { id: 'e4', staffId: 's4', fiscalYear: 2026, wish: '', retireIntent: true, items: {} },
    { id: 'e2', staffId: 's2', fiscalYear: 2026, wish: '', totalScore: 30, items: {} });
  const res = C.buildShokaiFiles(d, 2026, d.settings, '2026-12-03');
  // 希望あり・時間額は対象外、退職の意向ありは除外理由つき
  assert.deepStrictEqual(res.rows.map((r) => r.cells[3]), ['山田 花子', '架空 太郎']);
  assert.deepStrictEqual(res.excluded.map((x) => x.appt.staffId), ['s4']);
  assert.deepStrictEqual(res.depts, ['市民課', '税務課']);
  assert.deepStrictEqual(res.files.map((f) => f.path), ['00_全体_照会対象者一覧（2人）.xlsx', '各課/01_市民課（1人）.xlsx', '各課/02_税務課（1人）.xlsx']);
  const wb = X.read(res.files[0].bytes, { type: 'array' });
  assert.deepStrictEqual(wb.SheetNames, ['会計年度一覧', '所属別人数']);
  const rows = X.utils.sheet_to_json(wb.Sheets['会計年度一覧'], { header: 1, defval: '' });
  assert.strictEqual(rows[0][10], '再任用の\n希望の有無');
  assert.deepStrictEqual(rows[2].slice(0, 4), [1002, 3, 'パート(月額)', '架空 太郎']);
  assert.strictEqual(rows[2][4], C.isoToSerial('1980-05-01'));
  assert.deepStrictEqual(rows[2].slice(8, 12), [30, '-', '', '〇']);
  assert.deepStrictEqual(rows[1].slice(9, 12), ['可', '', '-']);
  const one = X.read(res.files[2].bytes, { type: 'array' });
  assert.strictEqual(X.utils.sheet_to_json(one.Sheets['会計年度一覧'], { header: 1 }).length, 2);
  // ZIP：ファイル名は UTF-8、中身はそのまま取り出せる
  const zip = C.zipFiles(res.files.map((f) => ({ name: f.path, data: f.bytes })));
  const dv = new DataView(zip.buffer);
  assert.strictEqual(dv.getUint32(0, true), 0x04034b50);
  assert.strictEqual(dv.getUint16(6, true) & 0x0800, 0x0800);
  const nameLen = dv.getUint16(26, true);
  assert.strictEqual(new TextDecoder().decode(zip.slice(30, 30 + nameLen)), '00_全体_照会対象者一覧（2人）.xlsx');
  assert.strictEqual(C.crc32(new TextEncoder().encode('123456789')).toString(16), 'cbf43926');
  assert.strictEqual(C.warekiFullWidth('2026-12-03'), '令和８年１２月３日');
  assert.strictEqual(C.safeFileName('総務課/職員係'), '総務課_職員係');
});

test('照会の回答：各課から戻った照会一覧（複数ファイル）をまとめて本人の希望に取り込む', () => {
  const X = require('../vendor/xlsx.core.min.js');
  const d = baseData();
  d.staff.push({ id: 's2', number: '1002', name: '架空 太郎' }, { id: 's3', number: '1003', name: '見本 次郎' },
    { id: 's4', number: '1004', name: '例示 三郎' }, { id: 's5', number: '1005', name: '試験 五郎' });
  d.appointments.push(
    appt({ staffId: 's1', type: 'full', payType: 'monthly', dept: '市民課' }),
    appt({ staffId: 's2', type: 'part', payType: 'monthly', dept: '税務課' }),
    appt({ staffId: 's3', type: 'full', payType: 'monthly', dept: '市民課' }),
    appt({ staffId: 's4', type: 'full', payType: 'monthly', dept: '税務課' }),
    appt({ staffId: 's5', type: 'full', payType: 'monthly', dept: '福祉課' }));
  const res = C.buildShokaiFiles(d, 2026, d.settings, '2026-12-03');
  assert.strictEqual(res.rows.length, 5);
  // 各課が「再任用の希望の有無」（K列）と備考（M列）を記入して返してきた想定。行の並べ替え・見出しの改行はそのまま
  const fill = (bytes, answers) => {
    const wb = X.read(bytes, { type: 'array' });
    const rows = X.utils.sheet_to_json(wb.Sheets['会計年度一覧'], { header: 1, defval: '' });
    rows.slice(1).forEach((r) => { const a = answers[r[3]]; if (a) { r[10] = a[0]; r[12] = a[1] || ''; } });
    return rows;
  };
  const shimin = res.files.find((f) => f.dept === '市民課');
  const zeimu = res.files.find((f) => f.dept === '税務課');
  const all = res.files.find((f) => f.kind === 'all');
  const files = [
    { name: '市民課.xlsx', records: C.parseShokaiReply(fill(shimin.bytes, { '山田 花子': ['有'], '見本 次郎': ['無', '本人が3月末で退職予定'] })).records },
    { name: '税務課.xlsx', records: C.parseShokaiReply(fill(zeimu.bytes, { '架空 太郎': ['有'], '例示 三郎': ['無'] })).records },
    // 全体の一覧も一緒に選んだ（ほとんど空欄。例示 三郎は税務課と食い違い）
    { name: '00_全体.xlsx', records: C.parseShokaiReply(fill(all.bytes, { '例示 三郎': ['有'] })).records },
  ];
  // 「所属別人数」のシートは照会の回答として読まない
  const sum = X.read(all.bytes, { type: 'array' });
  assert.strictEqual(C.parseShokaiReply(X.utils.sheet_to_json(sum.Sheets['所属別人数'], { header: 1 })), null);
  // 架空 太郎はすでに「希望しない」で登録済み（回答は「有」）
  d.evaluations.push({ id: 'e2', staffId: 's2', fiscalYear: 2026, wish: 'no', items: {} });
  const plan = C.planShokaiReplies(d, 2026, files, d.settings, '2026-12-03');
  const st = Object.fromEntries(plan.entries.map((e) => [e.name, e.status]));
  assert.deepStrictEqual(st, { '山田 花子': 'apply', '見本 次郎': 'apply', '架空 太郎': 'differs', '例示 三郎': 'conflict', '試験 五郎': 'blank' });
  assert.strictEqual(plan.entries.find((e) => e.name === '見本 次郎').retireWord, true);
  // 架空 太郎は登録済みのため照会の対象外。試験 五郎（福祉課）は回答なし
  assert.deepStrictEqual(plan.missing.map((a) => a.staffId), ['s5']);
  const out = C.applyShokaiReplies(d, 2026, plan.entries, { s4: 'no' }, '2026-12-14T00:00:00Z');
  assert.deepStrictEqual(out, { applied: 4, yes: 2, no: 2, skipped: 0 });
  const wish = (id) => (C.evaluationFor(d, id, 2026) || {}).wish || '';
  assert.deepStrictEqual(['s1', 's2', 's3', 's4', 's5'].map(wish), ['yes', 'yes', 'no', 'no', '']);
  const ev3 = C.evaluationFor(d, 's3', 2026);
  assert.strictEqual(ev3.wishNote, '本人が3月末で退職予定');
  assert.deepStrictEqual([ev3.wishSource.via, ev3.wishSource.file], ['照会の回答', '市民課.xlsx']);
  assert.strictEqual(C.evaluationFor(d, 's2', 2026).wishSource.before, 'no');
  // 「今のまま」を選んだ人・食い違いで選ばなかった人は取り込まない
  const d2 = baseData();
  d2.staff.push({ id: 's2', number: '1002', name: '架空 太郎' });
  d2.appointments.push(appt({ staffId: 's2', type: 'full', payType: 'monthly' }));
  d2.evaluations.push({ id: 'e2', staffId: 's2', fiscalYear: 2026, wish: 'no', items: {} });
  const p2 = C.planShokaiReplies(d2, 2026, [{ name: 'a', records: [{ _row: 2, number: '1002', name: '架空 太郎', wish: 'yes', wishRaw: '有', note: '' }] }], d2.settings, '2026-12-03');
  assert.deepStrictEqual(C.applyShokaiReplies(d2, 2026, p2.entries, { s2: 'keep' }), { applied: 0, yes: 0, no: 0, skipped: 1 });
  assert.strictEqual(C.evaluationFor(d2, 's2', 2026).wish, 'no');
  // 台帳にいない人・読めない記入
  const p3 = C.planShokaiReplies(d2, 2026, [{ name: 'b', records: [{ _row: 2, number: '9999', name: '不明 さん', wish: '', wishRaw: '', note: '' },
    { _row: 3, number: '1002', name: '架空 太郎', wish: '', wishRaw: '検討中', unreadable: true, note: '' }] }], d2.settings, '2026-12-03');
  assert.deepStrictEqual(p3.entries.map((e) => e.status), ['notFound', 'unreadable']);
});

test('3年周期の年目を手で直す：任用と年度ごとの年数をそろえ、元の年目を残す', () => {
  const d = baseData();
  d.staff.push({ id: 's2', number: '1002', name: '架空 太郎' });
  const a = appt({ staffId: 's2', type: 'full', payType: 'monthly', yearInService: 2, recruitMethod: 'reappoint' });
  const n = appt({ staffId: 's2', type: 'full', payType: 'monthly', start: '2027-04-01', end: '2028-03-31', fiscalYear: 2027, yearInService: 3, recruitMethod: 'reappoint' });
  d.appointments.push(a, n);
  let r = C.setCycleYear(d, 's2', 2026, 1, '2026-12-03T00:00:00Z');
  assert.deepStrictEqual([r.changed, r.from, r.to, r.updatedNext.length], [true, 2, 1, 1]);
  assert.deepStrictEqual([n.yearInService, n.recruitMethod], [2, 'reappoint']);
  assert.deepStrictEqual([a.yearInService, a.recruitMethod, C.yearInServiceOf(d, a)], [1, 'public', 1]);
  assert.strictEqual(d.staff[1].cycleYears[2026], 1);
  assert.deepStrictEqual(d.staff[1].cycleYearsManual[2026], { from: 2, to: 1, at: '2026-12-03T00:00:00Z' });
  // もう一度直しても「元」は最初の値のまま。元に戻すと記録を消す
  C.setCycleYear(d, 's2', 2026, 3);
  assert.strictEqual(d.staff[1].cycleYearsManual[2026].from, 2);
  assert.strictEqual(C.publicRecruitFy(d, a, d.settings), 2027);
  C.setCycleYear(d, 's2', 2026, 2);
  assert.strictEqual(d.staff[1].cycleYearsManual[2026], undefined);
  assert.strictEqual(C.setCycleYear(d, 's2', 2026, 2).changed, false);
});

test('3年周期を直すと翌年度以降の任用の年目も直る（3年目なら翌年度は公募の1年目）', () => {
  const d = baseData();
  const mk = (fy, y, m) => appt({ type: 'full', payType: 'monthly', start: `${fy}-04-01`, end: `${fy + 1}-03-31`, fiscalYear: fy, yearInService: y, recruitMethod: m });
  const a = mk(2026, 2, 'reappoint');
  const n1 = mk(2027, 3, 'reappoint');
  const n2 = mk(2028, 1, 'public');
  d.appointments.push(a, n1, n2);
  // 2年目→1年目：翌年度 3→2、翌々年度は公募1年目→再度の任用3年目
  let r = C.setCycleYear(d, 's1', 2026, 1, null, d.settings);
  assert.deepStrictEqual([n1.yearInService, n1.recruitMethod, n2.yearInService, n2.recruitMethod], [2, 'reappoint', 3, 'reappoint']);
  assert.deepStrictEqual(r.updatedNext.map((x) => [x.fy, x.from, x.to]), [[2027, 3, 2], [2028, 1, 3]]);
  // 1年目→3年目：翌年度は公募の1年目、翌々年度は2年目
  r = C.setCycleYear(d, 's1', 2026, 3, null, d.settings);
  assert.deepStrictEqual([n1.yearInService, n1.recruitMethod, n2.yearInService, n2.recruitMethod], [1, 'public', 2, 'reappoint']);
  // 手で別の値にした翌年度の任用は変えずに知らせる
  n1.yearInService = 2; n1.recruitMethod = 'reappoint';
  r = C.setCycleYear(d, 's1', 2026, 2, null, d.settings);
  assert.deepStrictEqual([n1.yearInService, r.updatedNext.length, r.skippedNext.map((x) => [x.fy, x.year])], [2, 0, [[2027, 2]]]);
  // 年目が空欄（自動計算）の翌年度の任用：3年目にしたら公募の1年目にする
  const d2 = baseData();
  const b = mk(2026, 2, 'reappoint');
  const m1 = mk(2027, '', 'reappoint');
  d2.appointments.push(b, m1);
  assert.strictEqual(C.yearInServiceOf(d2, m1), 3);
  C.setCycleYear(d2, 's1', 2026, 3, null, d2.settings);
  assert.deepStrictEqual([m1.yearInService, m1.recruitMethod, C.yearInServiceOf(d2, m1)], [1, 'public', 1]);
});

test('新規採用者の資格取得手続き：対象の判定・説明・チェック', () => {
  const d = baseData();
  d.staff.push({ id: 's2', name: '架空 太郎' }, { id: 's3', name: '見本 次郎' }, { id: 's4', name: '例示 三郎', hireDate: '2020-04-01' });
  const full = appt({ staffId: 's2', type: 'full', payType: 'monthly', start: '2026-10-01', end: '2027-03-31', weeklyHours: 38.75 });
  const short = appt({ staffId: 's3', type: 'part', payType: 'hourly', start: '2026-11-01', end: '2027-03-31', weeklyHours: 15 });
  const prev = appt({ staffId: 's1', start: '2025-04-01', end: '2026-03-31', fiscalYear: 2025 });
  const cont = appt({ staffId: 's1', start: '2026-04-01', end: '2027-03-31' });
  const roster = appt({ staffId: 's4', start: '2026-04-01', end: '2027-03-31' });
  d.appointments.push(full, short, prev, cont, roster);
  // 前日まで任用がある・名簿の採用日が前 → 継続（新規採用ではない）
  assert.deepStrictEqual([full, short, cont, roster].map((a) => C.isNewHire(d, a)), [true, true, false, false]);
  // フルタイム：共済組合（短期）・厚生年金・雇用保険とも必要、今後の切替つき
  const ex = C.shutokuExplain(d, full, d.settings);
  assert.deepStrictEqual(ex.items.map((x) => x.need), ['yes', 'yes', 'yes']);
  assert.match(ex.items[0].reason, /フルタイム/);
  assert.strictEqual(ex.items[2].basis, '市マニュアル第Ⅶ章2');
  assert.deepStrictEqual(ex.switches.map((x) => x.label), ['雇用保険 → 退職手当（総合事務組合）', '共済組合（短期）→ 共済組合']);
  // 週15時間：社会保険・雇用保険とも対象外（理由に時間を示す）
  const ex2 = C.shutokuExplain(d, short, d.settings);
  assert.deepStrictEqual(ex2.items.map((x) => x.need), ['no', 'no', 'no']);
  assert.match(ex2.items[0].reason, /週15時間（20時間未満）/);
  assert.strictEqual(C.shutokuStatus(d, short, d.settings).done, true);
  // チェック
  assert.strictEqual(C.shutokuStatus(d, full, d.settings).left, 3);
  C.setShutoku(d, full, '共済(短期)', true, '2026-10-02');
  C.setShutoku(d, full, '厚生年金', true, '2026-10-02');
  assert.deepStrictEqual(full.shutoku, { '共済(短期)': '2026-10-02', '厚生年金': '2026-10-02' });
  assert.strictEqual(C.shutokuStatus(d, full, d.settings).left, 1);
  C.setShutoku(d, full, '厚生年金', false);
  assert.strictEqual(C.shutokuStatus(d, full, d.settings).left, 2);
  const list = C.newHireShutokuList(d, '2026-04-01', '2028-03-31', d.settings);
  assert.deepStrictEqual(list.map((x) => x.appt.staffId), ['s2', 's3']);
  // 手で入れた値が判定と違うときは、その旨を示す
  short.socialIns = '共済(短期)';
  assert.match(C.shutokuExplain(d, short, d.settings).items[0].reason, /任用の入力で社会保険が「共済\(短期\)」.*判定では「無」/);
});

test('採用試験の合格者から任用の下書きを作る（台帳にいれば同一人物）', () => {
  const d = baseData();
  d.staff[0].birth = '1990-01-01';
  const exam = { id: 'ex1', name: 'R9 事務補助員 選考', dept: '市民課', title: '事務補助員', type: 'part', examDate: '2027-01-20' };
  const def = C.hireDefaults(exam);
  assert.deepStrictEqual(def, { dept: '市民課', title: '事務補助員', kubun: 'part_monthly', start: '2027-04-01', end: '2028-03-31' });
  const known = C.hireDraftFromApplicant(d, exam, { id: 'p1', name: '山田　花子', birth: '1990-01-01' }, def, d.settings);
  assert.strictEqual(known.isNewStaff, false);
  assert.strictEqual(known.staff.id, 's1');
  const fresh = C.hireDraftFromApplicant(d, exam, { id: 'p2', name: '新人 一郎', kana: 'しんじん いちろう' }, { ...def, kubun: 'full' }, d.settings);
  assert.strictEqual(fresh.isNewStaff, true);
  assert.strictEqual(d.staff.length, 1); // data にはまだ入れない
  assert.deepStrictEqual([fresh.draft.type, fresh.draft.recruitMethod, fresh.draft.yearInService, fresh.draft.fiscalYear, fresh.draft.examId], ['full', 'public', 1, 2027, 'ex1']);
  assert.strictEqual(fresh.draft.socialIns, '共済(短期)'); // 自動の判定が入る
});

test('名簿から取り込んだ職員の新規採用の任用（区分・週の時間から保険を判定）', () => {
  const d = baseData();
  const st = { id: 's9', name: '新採 一子', hireDate: '2026-12-01', rosterDept: '会計課', rosterDeptCode: '110', rosterTitle: '事務補助員' };
  d.staff.push(st);
  const def = C.hireDefaultsFromStaff(st, '2026-04-01');
  assert.deepStrictEqual(def, { deptCode: '110', dept: '会計課', title: '事務補助員', kubun: 'part_monthly', start: '2026-12-01', end: '2027-03-31', weeklyHours: '' });
  const full = C.newHireDraft(d, st, { ...def, kubun: 'full' }, d.settings);
  assert.deepStrictEqual([full.type, full.weeklyHours, full.recruitMethod, full.yearInService, full.deptCode, full.socialIns, full.empIns], ['full', 38.75, 'public', 1, '110', '共済(短期)', '雇用保険']);
  const short = C.newHireDraft(d, st, { ...def, weeklyHours: '15' }, d.settings);
  assert.deepStrictEqual([short.weeklyHours, short.socialIns, short.empIns], [15, '無', '無']);
  assert.strictEqual(d.appointments.length, 0); // data にはまだ入れない
  // 採用日がない職員は既定の開始日（その年度末まで）
  assert.deepStrictEqual(C.hireDefaultsFromStaff({ id: 'x' }, '2026-04-01').end, '2027-03-31');
});

test('年休：月額パートは週29時間未満なら「1週間の勤務日数」が必要', () => {
  const d = baseData();
  const m = (over) => appt({ type: 'part', payType: 'monthly', yearInService: 1, ...over });
  // 週29時間以上：勤務日数が空欄でも「5日以上」の欄（ただし書）
  assert.strictEqual(C.annualLeaveDays(d, m({ weeklyHours: 30 }), d.settings), 10);
  // 週29時間未満で勤務日数が空欄：判定できない（警告）
  const blank = m({ weeklyHours: 24 });
  const info = C.annualLeaveInfo(d, blank, d.settings);
  assert.strictEqual(info.days, null);
  assert.match(info.reason, /週24時間（29時間未満）の月額パートは「1週間の勤務日数」を入れてください/);
  assert.ok(C.validateAppointment(blank, d, d.settings).some((i) => /年休の日数を決められません/.test(i.msg)));
  // 勤務日数を入れれば表のその欄
  assert.strictEqual(C.annualLeaveDays(d, m({ weeklyHours: 24, weeklyDays: 4 }), d.settings), 7);
  assert.strictEqual(C.annualLeaveDays(d, m({ weeklyHours: 24, weeklyDays: 5 }), d.settings), 10);
  assert.ok(!C.validateAppointment(m({ weeklyHours: 24, weeklyDays: 4 }), d, d.settings).some((i) => /年休の日数を決められません/.test(i.msg)));
  // 勤務時間も空欄
  assert.match(C.annualLeaveInfo(d, m({ weeklyHours: '' }), d.settings).reason, /週の勤務時間を入れてください/);
  // フルは従来どおり週5日
  assert.strictEqual(C.annualLeaveDays(d, appt({ type: 'full', payType: 'monthly', weeklyHours: 38.75, yearInService: 1 }), d.settings), 10);
});

test('xlsx の中身は一般的なZIPの形（英数字の名前にはUTF-8フラグ・拡張フィールドを付けない）', () => {
  const bytes = C.buildXlsx([{ name: '会計年度一覧', kind: 'list', header: '&L見出し', rows: [[1, 1, 'フル', '架空 太郎', { date: '1990-01-01' }, { date: '' }, '市民課', '事務', '', '可', { input: '' }, '-', '']] }]);
  const dv = new DataView(bytes.buffer);
  const names = [];
  let p = 0;
  while (dv.getUint32(p, true) === 0x04034b50) {
    const flag = dv.getUint16(p + 6, true);
    const size = dv.getUint32(p + 18, true);
    const nl = dv.getUint16(p + 26, true);
    const el = dv.getUint16(p + 28, true);
    names.push(new TextDecoder().decode(bytes.slice(p + 30, p + 30 + nl)));
    assert.deepStrictEqual([flag, el], [0, 0]);
    p += 30 + nl + el + size;
  }
  assert.deepStrictEqual(names, ['[Content_Types].xml', '_rels/.rels', 'docProps/core.xml', 'docProps/app.xml', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/worksheets/sheet1.xml']);
  // 日本語の名前（外側のZIP）にはUTF-8フラグを付ける
  const outer = C.zipFiles([{ name: '各課/01_市民課.xlsx', data: bytes }]);
  assert.strictEqual(new DataView(outer.buffer).getUint16(6, true), 0x0800);
});

test('基準日に在職していない人（退職済み・採用前）は照会・書き出し・再度の任用から除く', () => {
  const d = baseData();
  d.staff.push(
    { id: 's2', number: '1002', name: '退職 太郎', retireDate: '2026-10-31' },
    { id: 's3', number: '1003', name: '採用前 花子', hireDate: '2027-01-01' },
    { id: 's4', number: '1004', name: '途中終了 次郎' },
    { id: 's5', number: '1005', name: '退職予定 三郎', retireDate: '2026-12-31' },
  );
  const full = (over) => appt({ type: 'full', payType: 'monthly', weeklyHours: 38.75, yearInService: 1, ...over });
  const a1 = full({ staffId: 's1' });
  const a2 = full({ staffId: 's2' }); // 名簿では退職済みだが、任用は年度末まで（退職の登録漏れ）
  const a3 = full({ staffId: 's3', start: '2027-01-01' });
  const a4 = full({ staffId: 's4', end: '2026-09-30' });
  const a5 = full({ staffId: 's5' });
  d.appointments.push(a1, a2, a3, a4, a5);
  const asOf = '2026-12-07';
  const codes = [a1, a2, a3, a4, a5].map((a) => C.inServiceAt(d, a, asOf).code);
  assert.deepStrictEqual(codes, ['active', 'retired', 'notStarted', 'ended', 'active']);
  assert.strictEqual(C.inServiceAt(d, a5, asOf).retirePlanned, '2026-12-31');
  assert.match(C.inServiceAt(d, a2, asOf).reason, /退職済み（人事システムの退職日 R8\.10\.31）/);
  assert.match(C.inServiceAt(d, a3, asOf).reason, /採用前/);
  // 照会：在職中で未回答の人だけ。退職済み・採用前・退職予定は理由つきで除く
  const sh = C.shokaiTargets(d, 2026, d.settings, asOf);
  assert.deepStrictEqual(sh.targets.map((a) => a.staffId), ['s1']);
  assert.deepStrictEqual(sh.excluded.map((x) => x.code).sort(), ['ended', 'notStarted', 'retirePlanned', 'retired']);
  // 任用一覧（様式）：基準日指定なら在職者だけ（見出し1行＋在職2人）、指定なしは全員
  assert.strictEqual(C.ninyoIchiranRows(d, 2026, d.settings, { asOf }).length, 1 + 2);
  assert.strictEqual(C.ninyoIchiranRows(d, 2026, d.settings).length, 1 + 5);
  // 退職の登録漏れ（名簿の退職日より任用が長い）は点検で知らせる
  assert.ok(C.validateAppointment(a2, d, d.settings).some((i) => /退職日がR8\.10\.31ですが、任用はR9\.3\.31まで/.test(i.msg)));
  // 再度の任用：年度途中で終わった人・名簿の退職日がある人は対象外
  d.evaluations.push(...['s1', 's2', 's4', 's5'].map((sid) => ({ id: `e${sid}`, staffId: sid, fiscalYear: 2026, wish: 'yes', items: {} })));
  const plan = C.buildNextYearPlan(d, 2026, d.settings);
  const rec = Object.fromEntries(plan.map((p) => [p.staffId, p.recommend]));
  assert.deepStrictEqual([rec.s1, rec.s2, rec.s4, rec.s5], [true, false, false, false]);
  assert.ok(plan.find((p) => p.staffId === 's4').reasons.some((r) => /年度途中で退職/.test(r)));
});

test('職員名簿にいない在職中の職員を退職の確認対象にする', () => {
  const d = baseData();
  d.staff.push({ id: 's2', name: '残る 太郎' }, { id: 's3', name: '消えた 花子' }, { id: 's4', name: '退職済み 次郎' });
  const full = (over) => appt({ type: 'full', payType: 'monthly', weeklyHours: 38.75, yearInService: 1, ...over });
  const a3 = full({ staffId: 's3' });
  d.appointments.push(full({ staffId: 's1' }), full({ staffId: 's2' }), a3, full({ staffId: 's4', end: '2026-09-30' }));
  const t = '2026-12-07';
  // 名簿に s1・s2 だけ：在職中で名簿にいないのは s3（任期が終わった s4 は対象外）
  assert.deepStrictEqual(C.rosterAbsent(d, ['s1', 's2'], t).map((x) => x.staff.id), ['s3']);
  assert.strictEqual(C.rosterLooksFull(d, ['s1', 's2'], t), true); // 在職3人中2人が載っている
  assert.strictEqual(C.rosterLooksFull(d, ['s1'], t), false); // 一部の人だけの名簿
  C.applyRosterPresence(d, ['s1', 's2'], t);
  assert.deepStrictEqual(d.staff.find((s) => s.id === 's3').rosterMissing, { at: t });
  assert.strictEqual(d.staff.find((s) => s.id === 's1').rosterSeenAt, t);
  assert.deepStrictEqual(C.rosterMissingList(d, t).map((x) => x.staff.id), ['s3']);
  assert.ok(C.validateAppointment(a3, d, d.settings).some((i) => /最新の職員名簿（R8\.12\.7に取込）に載っていません/.test(i.msg)));
  // 「在職中（名簿漏れ）」にすれば一覧から外れる。次に全員分の名簿でまたいなければ、もう一度対象
  d.staff.find((s) => s.id === 's3').rosterMissing.confirmed = t;
  assert.strictEqual(C.rosterMissingList(d, t).length, 0);
  C.applyRosterPresence(d, ['s1', 's2'], '2027-01-10');
  assert.deepStrictEqual(C.rosterMissingList(d, '2027-01-10').map((x) => x.staff.id), ['s3']);
  // 退職を登録すれば外れる
  Object.assign(a3, { retireType: 'resign', retireDate: '2026-11-30', end: '2026-11-30', originalEnd: '2027-03-31' });
  assert.strictEqual(C.rosterMissingList(d, '2027-01-10').length, 0);
  // 名簿に戻ってきたら印を外す
  C.applyRosterPresence(d, ['s1', 's2', 's3'], '2027-02-01');
  assert.strictEqual(d.staff.find((s) => s.id === 's3').rosterMissing, undefined);
});

test('新規採用の続き：任用未登録の職員は、過年度に任用がある人・退職者を含めない', () => {
  const d = baseData();
  d.staff.push({ id: 'new1', name: '新規 一子' }, { id: 'old1', name: '過年 二郎' }, { id: 'ret1', name: '退職 三子', retireDate: '2025-03-31' },
    { id: 'can1', name: '取消 四郎' });
  d.appointments.push(appt({ staffId: 's1' }), appt({ staffId: 'old1', start: '2024-04-01', end: '2025-03-31' }),
    appt({ staffId: 'can1', status: 'canceled' }));
  assert.deepStrictEqual(C.unregisteredStaff(d).map((s) => s.id), ['new1', 'can1']);
  // 年度で絞った台帳の検索：未登録の人は出す。過年度の人・退職者は「表示していない該当者」として数える
  const r = C.staffSearch(d, 2026, '', true, ['new1', 'can1']);
  assert.deepStrictEqual(r.shown.map((s) => s.id).sort(), ['can1', 'new1', 's1']);
  assert.deepStrictEqual([r.hidden.length, r.hiddenOtherFy, r.hiddenRetired], [2, 1, 1]);
  const q = C.staffSearch(d, 2026, '過年', true, ['new1']);
  assert.deepStrictEqual([q.shown.length, q.hidden.map((s) => s.id)], [0, ['old1']]);
  assert.strictEqual(C.staffSearch(d, 2026, '過年', false, []).shown.length, 1);
  // かな・番号でも探せる（空白は無視）
  d.staff.find((s) => s.id === 'new1').kana = 'しんき いちこ';
  d.staff.find((s) => s.id === 'new1').number = '20001';
  assert.strictEqual(C.staffSearch(d, 2026, 'しんきいちこ', true, ['new1']).shown[0].id, 'new1');
  assert.strictEqual(C.staffSearch(d, 2026, '2000', true, ['new1']).shown[0].id, 'new1');
});

test('新規採用②の下書き：職員・年度ごとに保存し、登録済み・別の職員・削除された職員の下書きは使わない', () => {
  const d = baseData();
  d.staff.push({ id: 'n1', name: '新規 一子' }, { id: 'n2', name: '新規 二子' });
  const dr = C.makeHireDraft('n1', { staffId: 'n2', 'staffId-q': 'x', dept: '市民課', title: '事務補助', start: '2026-12-01', end: '2027-03-31', weeklyHours: '29', obj: {} }, 2026, '2026-12-15T01:00:00Z');
  // 職員はキーで決まり、フォームの職員欄（別の人）は持たない
  assert.deepStrictEqual([dr.staffId, dr.fy, dr.values.staffId, dr.values['staffId-q'], dr.values.dept, dr.values.obj], ['n1', 2026, undefined, undefined, '市民課', undefined]);
  // 年度は開始日から（開始日が翌年度なら翌年度の下書き）
  assert.strictEqual(C.makeHireDraft('n1', { start: '2027-04-01' }, 2026).fy, 2027);
  assert.strictEqual(C.makeHireDraft('n1', { start: '' }, 2026).fy, 2026);
  assert.strictEqual(C.hireDraftKey('n1', '2026'), 'n1:2026');
  assert.deepStrictEqual(C.hireDraftStatus(d, dr), { ok: true, code: 'ok' });
  const drafts = { 'n1:2026': dr, 'n2:2026': { ...dr }, 'zz:2026': { ...dr, staffId: 'zz' }, 'n2:2027': C.makeHireDraft('n2', { start: '2027-04-01', dept: '税務課' }, 2027) };
  // キーと中身の職員が違うもの（混入）・台帳にいない職員のものは除く
  let pr = C.pruneHireDrafts(d, drafts);
  assert.deepStrictEqual(Object.keys(pr.kept).sort(), ['n1:2026', 'n2:2027']);
  assert.deepStrictEqual(pr.dropped.sort(), ['n2:2026', 'zz:2026']);
  // 任用を登録したら（その年度）、その下書きは使わない。別の年度の下書きは残る
  d.appointments.push(appt({ staffId: 'n1', start: '2026-12-01' }));
  assert.strictEqual(C.hireDraftStatus(d, dr).code, 'registered');
  pr = C.pruneHireDrafts(d, pr.kept);
  assert.deepStrictEqual(Object.keys(pr.kept), ['n2:2027']);
  // 取消の任用は登録とみなさない・退職日がある人は使わない
  d.appointments[d.appointments.length - 1].status = 'canceled';
  assert.strictEqual(C.hireDraftStatus(d, dr).ok, true);
  d.staff.find((s) => s.id === 'n1').retireDate = '2026-12-31';
  assert.strictEqual(C.hireDraftStatus(d, dr).code, 'retired');
  assert.strictEqual(C.hireDraftStatus(d, { staffId: 'n1', fy: 0, values: {} }).code, 'invalid');
  // 続けられる職員：未登録の人＋下書きのある人（新しい下書き）
  const t = C.hireResumeTargets(d, { 'n2:2027': drafts['n2:2027'] });
  assert.deepStrictEqual(t.map((x) => [x.staff.id, !!x.draft, x.unregistered]), [['s1', false, true], ['n2', true, true]]); // n1 は退職日あり
});

test('ホームの次の作業：実際の未処理の数を数える', () => {
  const d = baseData();
  d.staff.push({ id: 's2', name: '架空 太郎' });
  d.appointments.push(appt({ staffId: 's1', type: 'full', payType: 'monthly' }), appt({ staffId: 's2', type: 'part', payType: 'hourly' }));
  d.evaluations.push({ id: 'e1', staffId: 's1', fiscalYear: 2026, wish: 'yes', overall: 'A', items: { a: 'A' } });
  const c = C.homeWorkCounts(d, 2026, '2026-12-15', d.settings, 2);
  assert.strictEqual(c.resume, 2);
  assert.strictEqual(c.wishMissing, 0); // 時間額パートは本人の希望の対象外
  assert.strictEqual(c.evalMissing, C.missingEvaluations(d, 2026).length);
  assert.strictEqual(c.rosterMissing, 0);
  d.staff[0].rosterMissing = { at: '2026-12-10' };
  assert.strictEqual(C.homeWorkCounts(d, 2026, '2026-12-15', d.settings, 0).rosterMissing, C.rosterMissingList(d, '2026-12-15').length);
});

test('速くするための索引：職員ごとの任用の索引を使っても、使わないときと結果が同じ', () => {
  // 架空のデータ：フル・パート、年度の切れ目なし・途切れ・公募・所属替え・取消・勤続開始日の入力・人事システムの在職期間
  const d = baseData();
  const add = (o) => d.appointments.push(appt(o));
  for (let i = 0; i < 40; i++) {
    const sid = `x${i}`;
    d.staff.push({ id: sid, number: String(50000 + i), name: `架空${i}`, hireDate: i % 5 === 0 ? '2023-04-01' : '' });
    const type = i % 3 === 0 ? 'full' : 'part';
    const payType = type === 'full' ? 'monthly' : ['monthly', 'hourly', 'daily'][i % 3];
    for (const y of [2023, 2024, 2025, 2026]) {
      if (i % 7 === 0 && y === 2024) continue; // 途切れ
      const start = i % 11 === 0 && y === 2026 ? '2026-10-01' : `${y}-04-01`;
      add({ staffId: sid, type, payType, start, end: `${y + 1}-03-31`, fiscalYear: y, dept: `課${i % 4}`, weeklyHours: type === 'full' ? 38.75 : 20 + (i % 10), yearInService: '', serviceStart: i === 13 && y === 2026 ? '2020-04-01' : '' });
    }
    if (i % 9 === 0) add({ staffId: sid, type, payType, start: '2026-10-01', end: '2027-03-31', fiscalYear: 2026, dept: '所属替え' });
    if (i % 13 === 0) add({ staffId: sid, type, payType, start: '2026-04-01', end: '2027-03-31', fiscalYear: 2026, status: 'canceled' });
    d.evaluations.push({ id: `e${i}`, staffId: sid, fiscalYear: 2026, wish: i % 4 ? 'yes' : '', overall: i % 2 ? 'B' : '', items: {} });
  }
  d.staff[3].employment = [{ kubun: 'full', start: '2022-04-01', end: '' }];
  const S = d.settings;
  const noIds = (x) => JSON.stringify(x, (k, v) => (k === 'id' || k === 'createdAt' ? undefined : v));
  // 1件ずつの計算（勤続・判定値）
  for (const a of d.appointments) {
    assert.deepStrictEqual(C.withStaffIndex(d, () => C.serviceStartOf(d, a)), C.serviceStartOf(d, a));
    assert.deepStrictEqual(C.withStaffIndex(d, () => C.serviceStartOf(d, a, true)), C.serviceStartOf(d, a, true));
    assert.deepStrictEqual(C.withStaffIndex(d, () => C.appointmentAutoValues(d, a, S)), C.appointmentAutoValues(d, a, S));
  }
  // 職員を変えた編集（同じIDの任用が別の職員の下に移る）
  const moved = { ...d.appointments[5], staffId: 'x20' };
  assert.deepStrictEqual(C.withStaffIndex(d, () => C.appointmentAutoValues(d, moved, S)), C.appointmentAutoValues(d, moved, S));
  // 集計（いくつかの日付で）
  for (const today of ['2026-04-01', '2026-09-15', '2026-12-16', '2027-03-20']) {
    assert.strictEqual(noIds(C.switchAlerts(d, today, S)), noIds(C.unindexed.switchAlerts(d, today, S)), `switchAlerts ${today}`);
    assert.strictEqual(noIds(C.homeWorkCounts(d, 2026, today, S, 0)), noIds(C.unindexed.homeWorkCounts(d, 2026, today, S, 0)), `homeWorkCounts ${today}`);
  }
  assert.strictEqual(noIds(C.buildNextYearPlan(d, 2026, S)), noIds(C.unindexed.buildNextYearPlan(d, 2026, S)));
  assert.strictEqual(noIds(C.recruitNeeds(d, 2026, S)), noIds(C.unindexed.recruitNeeds(d, 2026, S)));
  assert.strictEqual(noIds(C.yearEndView(d, 2027, '2026-12-16', S)), noIds(C.unindexed.yearEndView(d, 2027, '2026-12-16', S)));
  // 勤務を要する日の覚え：結果を変更しても次の結果に影響しない
  const w = C.workableDays(2026, 12, S);
  w.push('x');
  assert.ok(!C.workableDays(2026, 12, S).includes('x'));
  assert.deepStrictEqual(C.workableDays(2026, 12, S, '2026-12-20'), C.workableDays(2026, 12, S).filter((x) => x >= '2026-12-20'));
  // 日付の読み取りの覚え：返した日付を変えても次に影響しない
  const p1 = C.parseISO('2026-12-16');
  p1.setDate(1);
  assert.strictEqual(C.toISO(C.parseISO('2026-12-16')), '2026-12-16');
  assert.strictEqual(C.parseISO('2026-02-30'), null);
  assert.strictEqual(C.parseISO('2026-02-30'), null);
});

test('募集職種一覧：公募する職を担当課・職種・任用区分ごとにまとめ、総務課の様式（R資料・HP）のExcelを作る', () => {
  const X = require('../vendor/xlsx.core.min.js');
  const d = baseData();
  d.staff.push({ id: 'p1', name: '架空 一子' }, { id: 'p2', name: '架空 二子' }, { id: 'p3', name: '架空 三子' });
  const ap = (id, staffId, o) => ({ id, staffId, workplace: '', ...o });
  const items = [
    // 子ども未来課（保育所）の保育士：フル2人（後任）＋新規1人、パート1人
    { kind: 'auto', dept: '福祉部子ども未来課', deptCode: '300', title: '保育士', kubun: 'full', hours: 38.75, count: 1, decision: 'public', appt: ap('a1', 'p1', { workplace: '小友保育所' }) },
    { kind: 'auto', dept: '福祉部子ども未来課', deptCode: '300', title: '保育士', kubun: 'full', hours: 38.75, count: 1, decision: 'public', appt: ap('a2', 'p2', { workplace: '気仙保育所' }) },
    { kind: 'manual', dept: '福祉部子ども未来課', deptCode: '300', title: '保育士', kubun: 'full', hours: '', count: 1, decision: 'public', workplace: '小友保育所' },
    { kind: 'auto', dept: '福祉部子ども未来課', deptCode: '300', title: '保育士', kubun: 'part_monthly', hours: 35, count: 1, decision: 'public', appt: ap('a3', 'p3', { workplace: '小友保育所' }) },
    // 子ども未来課（本課）：新規2人
    { kind: 'manual', dept: '福祉部子ども未来課', deptCode: '300', title: '子育て相談員', kubun: 'part_monthly', hours: 30, count: 2, decision: 'public' },
    // 総務課：新規1人（パート30時間）・公募しない職は出さない
    { kind: 'manual', dept: '総務部総務課', deptCode: '100', title: '事務補助員', kubun: 'part_monthly', hours: 30, count: 1, decision: 'public' },
    { kind: 'manual', dept: '総務部総務課', deptCode: '100', title: '運転手', kubun: 'part_monthly', hours: 30, count: 1, decision: 'none' },
  ];
  let rows = C.boshuRows(d, items, d.settings, undefined, {});
  assert.deepStrictEqual(rows.map((r) => [r.code, r.deptLabel, r.title, r.count, r.kubunLabel]), [
    ['Ａ－１', '総務部\n総務課', '事務補助員', 1, 'パートタイム\n（週30時間）'],
    ['Ｂ－１', '福祉部\n子ども未来課', '子育て相談員', 2, 'パートタイム\n（週30時間）'],
    ['Ｃ－１', '福祉部\n子ども未来課\n（保育所）', '保育士', 3, 'フルタイム\n（週38.75時間）'],
    ['Ｃ－２', '福祉部\n子ども未来課\n（保育所）', '保育士', 1, 'パートタイム\n（週35時間）'],
  ]);
  assert.deepStrictEqual(rows.map((r) => r.remark), ['新規', '新規2人', '（再公募）\n架空 一子\n架空 二子\n新規1人', '（再公募）\n架空 三子']);
  assert.ok(rows.every((r) => r.requirement === C.BOSHU_DEFAULT_REQUIREMENT && r.duty === ''));
  // 保存した内容：並び順・一覧から外す行・HPに載せない行・書き直し、職種ごとの職務内容・応募要件
  const saved = {
    order: [rows[2].key, rows[3].key],
    rows: { [rows[0].key]: { include: false }, [rows[3].key]: { hp: false, remark: '（再公募）' }, [rows[2].key]: { count: 2 } },
  };
  const profiles = { [rows[2].profileKey]: { duty: '保育業務', requirement: '・普通自動車運転免許\n・保育士又は子育て支援員' } };
  rows = C.boshuRows(d, items, d.settings, saved, profiles);
  assert.deepStrictEqual(rows.map((r) => [r.code, r.title, r.count, r.include, r.hp]), [
    ['Ａ－１', '保育士', 2, true, true], ['Ａ－２', '保育士', 1, true, false], ['', '事務補助員', 1, false, true], ['Ｂ－１', '子育て相談員', 2, true, true],
  ]);
  assert.strictEqual(rows[0].duty, '保育業務');
  assert.strictEqual(rows[1].duty, '保育業務'); // 同じ職種（フル・パート）で共通
  assert.strictEqual(rows[1].remark, '（再公募）');
  // Excel：R資料（備考あり）と HP（HPに載せる行・備考の列なし）
  const wb = X.read(C.buildBoshuXlsx(rows, 2027), { type: 'array', cellNF: true });
  assert.deepStrictEqual(wb.SheetNames, ['R9資料', 'HP']);
  const r9 = X.utils.sheet_to_json(wb.Sheets['R9資料'], { header: 1, defval: '' });
  assert.deepStrictEqual(r9[0], C.BOSHU_HEADERS);
  assert.strictEqual(r9.length, 4); // 見出し＋3行（外した行は入れない）
  assert.deepStrictEqual(r9[1].slice(0, 5), ['Ａ－１', '福祉部\n子ども未来課\n（保育所）', '保育士', '保育業務', 2]);
  assert.strictEqual(wb.Sheets['R9資料'].E2.z, '#,##0"人"');
  assert.strictEqual(wb.Sheets['R9資料'].E2.w, '2人');
  assert.strictEqual(r9[1][7], '（再公募）\n架空 一子\n架空 二子\n新規1人');
  const hp = X.utils.sheet_to_json(wb.Sheets.HP, { header: 1, defval: '' });
  assert.deepStrictEqual(hp[0], C.BOSHU_HEADERS.slice(0, 7));
  assert.deepStrictEqual(hp.map((r) => r[0]), ['申込区分', 'Ａ－１', 'Ｂ－１']);
  assert.ok(hp.every((r) => r.length <= 7)); // 氏名の入る備考は HP に出さない
  assert.ok(!JSON.stringify(hp).includes('架空'));
  // 記号・担当課の表示
  assert.deepStrictEqual([C.boshuCode(0, 1), C.boshuCode(25, 3), C.boshuCode(26, 12)], ['Ａ－１', 'Ｚ－３', 'ＡＡ－１２']);
  assert.deepStrictEqual(['教育委員会事務局学校教育課', '農業委員会事務局', '市民課'].map((x) => C.boshuDeptLabel(x)), ['教育委員会事務局\n学校教育課', '農業委員会事務局', '市民課']);
  assert.strictEqual(C.boshuKubunLabel('part_monthly', ''), 'パートタイム');
});

test('職員検索：先頭のゼロを保持し、全角番号・空白・かなの違いに対応', () => {
  const d = baseData();
  d.staff[0].number = '0012';
  d.staff[0].kana = 'ヤマダ ハナコ';
  d.staff.push({ id: 's2', number: '００１３', name: '山田 花子' }, { id: 's3', name: '山田 花子' });
  const ids = (q) => C.staffSearch(d, 2026, q, false).shown.map((s) => s.id);
  assert.deepStrictEqual(ids('０ ０１２'), ['s1']);
  assert.deepStrictEqual(ids('0013'), ['s2']);
  assert.deepStrictEqual(ids('やまだはなこ'), ['s1']);
  assert.deepStrictEqual(ids('山田花子'), ['s1', 's2', 's3']);
});

test('退職手続き：退職事由によらず基本3項目、離職票は希望者だけ4項目目に加える', () => {
  assert.deepStrictEqual(C.RETIRE_PROCS.map((p) => p.key), ['jinji', 'rireki', 'soshitsu', 'rishoku']);
  for (const retireType of Object.keys(C.RETIRE_LABEL)) {
    const a = appt({ retireType, retireProcs: { jinji: true, rireki: true, soshitsu: true } });
    const progress = () => C.retirementProgress(a);
    assert.deepStrictEqual(progress(), { done: 3, total: 3, complete: false, pending: true, status: '希望未確認' });
    a.rishokuWish = 'no';
    assert.deepStrictEqual(progress(), { done: 3, total: 3, complete: true, pending: false, status: '希望なし' });
    a.rishokuWish = 'yes';
    assert.deepStrictEqual(progress(), { done: 3, total: 4, complete: false, pending: false, status: '希望あり・未送付' });
    a.retireProcs.rishoku = true;
    assert.deepStrictEqual(progress(), { done: 4, total: 4, complete: true, pending: false, status: '送付済み' });
  }
});

test('旧版の退職記録：送付チェックから本人希望を推定せず、廃止項目は数えない', () => {
  const d = baseData();
  const checks = { jinji: true, soshitsu: true, rishoku: true, copy: true, notice: true };
  d.appointments.push(appt({ retireType: 'expiry', retireProcs: { ...checks } }));
  const a = C.normalizeData(JSON.parse(JSON.stringify(d))).appointments[0];
  assert.deepStrictEqual(C.retirementProgress(a), { done: 2, total: 3, pending: true, complete: false, status: '希望未確認' });
  assert.deepStrictEqual(a.retireProcs, checks);
});

test('退職手続きの件数表示：希望未確認は基本3件済でも完了に見せない（希望なし3項目・希望あり4項目）', () => {
  const a = appt({ retireType: 'expiry', retireProcs: { jinji: true, rireki: true, soshitsu: true } });
  assert.strictEqual(C.retirementProgressText(a), '基本3件済・希望確認待ち');
  assert.strictEqual(C.retirementProgress(a).complete, false);
  a.retireProcs.rireki = false;
  assert.strictEqual(C.retirementProgressText(a), '基本2/3済・希望確認待ち');
  a.retireProcs.rireki = true;
  a.rishokuWish = 'no';
  assert.strictEqual(C.retirementProgressText(a), '3/3');
  a.rishokuWish = 'yes';
  assert.strictEqual(C.retirementProgressText(a), '3/4');
  a.retireProcs.rishoku = true;
  assert.strictEqual(C.retirementProgressText(a), '4/4');
});

test('退職の直すところ：希望未確認・希望あり未送付は離職票の欄へ、済んでいれば案内なし', () => {
  assert.strictEqual(C.retirementTodo(appt()), null);
  const a = appt({ retireType: 'expiry', retireProcs: { jinji: true, rireki: true, soshitsu: true } });
  assert.deepStrictEqual(C.retirementTodo(a), { focus: 'rishokuWish', text: '離職票の希望を確認' });
  a.rishokuWish = 'yes';
  assert.deepStrictEqual(C.retirementTodo(a), { focus: 'rishoku', text: '離職票を送付（希望あり）' });
  a.retireProcs.rishoku = true;
  assert.strictEqual(C.retirementTodo(a), null);
  a.rishokuWish = 'no';
  a.retireProcs.rireki = false;
  const t = C.retirementTodo(a);
  assert.strictEqual(t.focus, 'rireki');
  assert.match(t.text, /履歴シス/);
  // 旧版の送付チェックだけの記録から希望を推定しない
  const old = appt({ retireType: 'resign', retireProcs: { jinji: true, rireki: true, soshitsu: true, rishoku: true } });
  assert.strictEqual(C.retirementTodo(old).focus, 'rishokuWish');
  assert.strictEqual(old.rishokuWish, undefined);
});

test('退職手続きの保存：送付済みを外して希望しないにしたら外したまま、希望だけ変えたら実績を保持', () => {
  const saved = { jinji: true, rireki: true, soshitsu: true, rishoku: true, copy: true };
  // 送付済みを外す → 希望しない（送付の欄は隠れて表示中に含まれない）
  const off = C.mergeRetireProcs(saved, { jinji: true, rireki: true, soshitsu: true }, { rishoku: false });
  assert.strictEqual(off.rishoku, false);
  const back = appt({ retireType: 'expiry', rishokuWish: 'yes', retireProcs: off });
  assert.strictEqual(C.retirementProgress(back).status, '希望あり・未送付');
  // 希望だけ変更（送付の欄に触れない）→ 保存済みの実績を残す
  const keep = C.mergeRetireProcs(saved, { jinji: true, rireki: true, soshitsu: true }, {});
  assert.strictEqual(keep.rishoku, true);
  assert.strictEqual(keep.copy, true);
  // 保存済みは書き換えない
  assert.strictEqual(saved.rishoku, true);
});

test('退職・残留：同じ年度に退職して再採用した人の過去の任用も任用別に出し、見込みは最新の任用だけで数える', () => {
  const d = baseData();
  const past = appt({ id: 'p1', end: '2026-06-30', retireType: 'resign', retireDate: '2026-06-30', originalEnd: '2027-03-31', rishokuWish: 'yes', retireProcs: { jinji: true } });
  const cur = appt({ id: 'p2', start: '2026-10-01', end: '2027-03-31' });
  d.appointments.push(past, cur,
    appt({ id: 'p0', end: '2026-05-31', retireType: 'resign', retireDate: '2026-05-31', status: 'canceled' }), // 取消は出さない
    appt({ id: 'p3', fiscalYear: 2025, start: '2025-04-01', end: '2025-08-31', retireType: 'resign', retireDate: '2025-08-31' })); // 別の年度
  const { latest, past: pasts } = C.retireAppointmentsOfFy(d, 2026);
  assert.deepStrictEqual(latest.map((a) => a.id), ['p2']);
  assert.deepStrictEqual(pasts.map((a) => a.id), ['p1']);
  assert.deepStrictEqual(C.latestAppointmentsOfFy(d, 2026).map((a) => a.id), ['p2']);
  assert.strictEqual(C.recruitNeeds(d, 2026, d.settings).length, 0);
  assert.strictEqual(C.retirementProgress(pasts[0]).status, '希望あり・未送付');
  assert.strictEqual(C.retirementTodo(pasts[0]).focus, 'rishoku');
  // 退職登録のない過去の任用（所属替えなど）は出さない
  const d2 = baseData();
  d2.appointments.push(appt({ id: 'q1', end: '2026-09-30' }), appt({ id: 'q2', start: '2026-10-01' }));
  assert.deepStrictEqual(C.retireAppointmentsOfFy(d2, 2026).past, []);
});

test('再度の任用：外した選択は描き直し（draft.id が変わる）後も年度・職員IDで保持し、隠れた行は登録しない', () => {
  const d = baseData();
  d.staff.push({ id: 's2', number: '1002', name: '佐藤 一郎' }, { id: 's3', number: '1003', name: '鈴木 次郎' });
  for (const id of ['s1', 's2', 's3']) {
    d.appointments.push(appt({ id: `a-${id}`, staffId: id }));
    d.evaluations.push({ id: `e-${id}`, staffId: id, fiscalYear: 2026, items: {}, overall: 'B', wish: 'yes' });
  }
  const plans1 = C.buildNextYearPlan(d, 2026, d.settings);
  const plans2 = C.buildNextYearPlan(d, 2026, d.settings);
  assert.notStrictEqual(plans1[0].draft.id, plans2[0].draft.id);
  const unchecked = new Set([C.reappointCheckKey(2027, 's2')]);
  const all = new Set(['s1', 's2', 's3']);
  for (const plans of [plans1, plans2]) {
    const r = C.reappointSelection(plans, 2027, unchecked, all);
    assert.deepStrictEqual(r.picked.map((p) => p.staffId), ['s1', 's3']);
    assert.deepStrictEqual(r.hidden, []);
  }
  // 絞り込みで s3 が隠れている
  const r = C.reappointSelection(plans2, 2027, unchecked, new Set(['s1', 's2']));
  assert.deepStrictEqual(r.picked.map((p) => p.staffId), ['s1']);
  assert.deepStrictEqual(r.hidden.map((p) => p.staffId), ['s3']);
  // 別の年度の外した記録は使わない
  assert.strictEqual(C.reappointSelection(plans2, 2027, new Set([C.reappointCheckKey(2026, 's2')]), all).picked.length, 3);
  // 登録済み（already）・対象外は選ばない
  d.appointments.push(appt({ id: 'n-s1', start: '2027-04-01', end: '2028-03-31', fiscalYear: 2027, recruitMethod: 'reappoint' }));
  const plans3 = C.buildNextYearPlan(d, 2026, d.settings);
  assert.deepStrictEqual(C.reappointSelection(plans3, 2027, new Set(), all).picked.map((p) => p.staffId), ['s2', 's3']);
});

test('退職の記載と再度の任用希望が矛盾するときは要確認。一括登録には入れない', () => {
  const d = baseData();
  d.appointments.push(appt({payType:'monthly'}));
  const ev = { staffId:'s1', fiscalYear:2026, overall:'A', wish:'yes', retiredMark:true };
  d.evaluations.push(ev);
  const plan = () => C.buildNextYearPlan(d, 2026, d.settings)[0];
  assert.match(plan().reviewReason, /退職.*希望する/);
  assert.strictEqual(plan().recommend, false);
  assert.strictEqual(C.reappointSelection([plan()], 2027, new Set(), new Set(['s1'])).picked.length, 0);
  ev.wish='no';
  assert.strictEqual(plan().reviewReason, '');
  assert.strictEqual(plan().recommend, false);
  ev.wish='yes';
  ev.retiredMark=false;
  ev.retireIntent=true;
  assert.match(plan().reviewReason, /退職の意向/);
  assert.strictEqual(plan().recommend, false);
  ev.retireIntent=false;
  assert.strictEqual(plan().recommend, true);
});
test('評価欄と総合評価欄が併存しても退職の記載を拾い、所見の文章とは区別する', () => {
  const read=(grade,overall)=>C.parseHyokaIchiran([['氏名','評価','総合評価'],['試験 職員',grade,overall]], C.emptyData().settings).records[0];
  assert.ok(read('退職','A').retiredMark);
  assert.ok(read('','退職').retiredMark);
  assert.ok(!read('A','退職者の手続きを担当').retiredMark);
});

test('採用試験タブは既定で表示しない（旧データも同じ）。表示する設定は保存したまま読み込める', () => {
  assert.strictEqual(C.emptyData().settings.showExamTab, false);
  const old = C.emptyData(); delete old.settings.showExamTab;
  assert.strictEqual(C.normalizeData(old).settings.showExamTab, false);
  const on = C.emptyData(); on.settings.showExamTab = true;
  assert.strictEqual(C.normalizeData(on).settings.showExamTab, true);
});

test('退職手続きのやり残し：手続き・離職票の希望が残る退職者だけを退職日順に出し、1年より前の退職と取消は出さない', () => {
  const d = baseData();
  d.staff.push({ id: 's2', name: '架空 二郎' }, { id: 's3', name: '架空 三子' }, { id: 's4', name: '架空 四郎' }, { id: 's5', name: '架空 五子' });
  const all = { jinji: true, rireki: true, soshitsu: true };
  d.appointments.push(
    appt({ id: 'a1', retireType: 'resign', retireDate: '2027-01-31', end: '2027-01-31', rishokuWish: 'no', retireProcs: { jinji: true } }),
    appt({ id: 'a2', staffId: 's2', retireType: 'expiry', retireDate: '2026-12-10', end: '2026-12-10', rishokuWish: 'yes', retireProcs: { ...all } }),
    appt({ id: 'a3', staffId: 's3', retireType: 'resign', retireDate: '2026-11-30', end: '2026-11-30', rishokuWish: 'no', retireProcs: { ...all } }),
    appt({ id: 'a4', staffId: 's4', retireType: 'resign', retireDate: '2025-06-30', start: '2025-04-01', end: '2025-06-30', retireProcs: {} }),
    appt({ id: 'a5', staffId: 's5', retireType: 'resign', retireDate: '2026-10-31', end: '2026-10-31', status: 'canceled' }),
  );
  const list = C.retireTodoList(d, '2026-12-18');
  assert.deepStrictEqual(list.map((x) => x.appt.id), ['a2', 'a1']); // a3は全部済み、a4は1年より前、a5は取消
  const [a2, a1] = list;
  assert.deepStrictEqual(a2.items.map((x) => [x.key, x.done]), [['jinji', true], ['rireki', true], ['soshitsu', true], ['rishoku', false]]);
  assert.strictEqual(a2.passed, true);
  assert.deepStrictEqual([a1.left, a1.daysLeft, a1.passed, a1.items.length], [2, 44, false, 3]);
  // 希望が未確認なら、基本3件が済んでも残る
  d.appointments.find((a) => a.id === 'a3').rishokuWish = '';
  assert.ok(C.retireTodoList(d, '2026-12-18').some((x) => x.appt.id === 'a3' && x.wishPending && x.left === 1));
  assert.strictEqual(C.homeWorkCounts(d, 2026, '2026-12-18', d.settings, 0).retireLeft, 3);
});

test('人事評価と照会の照合で番号違い・同姓同名・重複番号を保留する', () => {
  const d = baseData();
  const match = (number, name = '山田花子') => C.matchImportStaff(d, {number, name});
  assert.equal(match('１００１').staff.id, 's1');
  assert.ok(match('01001').conflict);
  assert.ok(match('1001', '別人').conflict);
  d.staff.push({ id:'s2', number:'1002', name:'山田　花子' });
  assert.ok(match('').conflict);
  assert.equal(match('1002').staff.id, 's2');
  d.staff.push({ id:'s3', number:'1001', name:'別人' });
  assert.ok(match('1001').conflict);
});

test('退職登録後は任期を延長できない', () => {
  const a = appt({ end:'2026-06-30' });
  assert.equal(errors(C.validateRenewal(a, '2026-08-31')).length, 0);
  a.retireType = 'mid';
  a.retireDate = a.end;
  assert.match(errors(C.validateRenewal(a, '2026-08-31'))[0].msg, /退職/);
});

test('評価だけの削除では希望・備考・出典・退職の印を保持する', () => {
  const keep = { wish:'yes', wishNote:'本人確認済', wishSource:{file:'回答.xlsx'}, retiredMark:true, retireIntent:true };
  const ev = { ...keep, overall:'A', items:{a:1}, totalScore:20, periodGrades:['A'] };
  const out = C.clearEvaluationGrades(ev);
  for (const k of Object.keys(keep)) assert.deepEqual(out[k], keep[k]);
  assert.equal(out.overall, '');
  assert.deepEqual(out.items, {});
  assert.equal(out.totalScore, undefined);
  assert.equal(out.periodGrades, undefined);
  assert.equal(ev.overall, 'A');
});

test('照会の不一致行は除外し、採用した原本に応じた件数・備考・出典だけを登録する', () => {
  const d = baseData();
  d.appointments.push(appt({payType:'monthly'}));
  const file = (name, wish, number = '1001') => ({name, records:[{_row:2, number, name:'山田花子', wish, note:name}]});
  const files = [file('A','yes'), file('B','no'), file('C','yes','1002')];
  const {entries} = C.planShokaiReplies(d, 2026, files, d.settings, '2026-06-01');
  assert.equal(entries.filter(e=>e.status==='mismatch').length, 1);
  assert.equal(C.countShokaiChoices(entries, {}).applied, 0);
  assert.equal(C.countShokaiChoices(entries, {s1:'A#0'}).yes, 1);
  const choices = {s1:'B#0'};
  const counts = C.countShokaiChoices(entries, choices);
  assert.deepEqual(counts, { applied:1, yes:0, no:1, skipped:0 });
  assert.deepEqual(C.applyShokaiReplies(d, 2026, entries, choices), counts);
  const ev = d.evaluations[0];
  assert.equal(ev.wishSource.file, 'B');
  assert.equal(ev.wishSource.row, 2);
  assert.equal(ev.wishNote, 'B');
  assert.deepEqual(ev.wishRejected.map(r=>r.file), ['A']);
});

test('空欄の別ファイルの備考は記入のある回答に混ぜない', () => {
  const d = baseData();
  d.appointments.push(appt({ payType:'monthly' }));
  const record = {number:'1001', name:'山田花子', _row:2};
  const files = [
    {name:'全体.xlsx', records:[{...record, wish:'', note:'退職予定'}]},
    {name:'所属.xlsx', records:[{...record, wish:'yes', note:'確認済み'}]},
  ];
  const plan = C.planShokaiReplies(d, 2026, files, d.settings, '2026-06-01');
  C.applyShokaiReplies(d, 2026, plan.entries, {});
  assert.equal(d.evaluations[0].wishNote, '確認済み');
  assert.equal(d.evaluations[0].wishSource.file, '所属.xlsx');
});

test('名簿と簡易台帳の照合では、番号・氏名・生年月日の相違と同姓同名を保留する', () => {
  const d = baseData();
  const s = d.staff[0];
  s.birth = '1980-01-01';
  const match = r => C.matchRosterStaff(d, r);
  assert.equal(match({number:'１００１',name:'山田花子',birth:s.birth}).staff, s);
  for (const row of [{...s,number:'9999'}, {...s,name:'試験 職員'}, {...s,birth:'1980-01-02'}]) {
    const m = match(row);
    assert(!m.staff && m.conflict && m.candidates.includes(s));
  }
  d.staff.push({...s,id:'s2',number:'1002',birth:'1982-01-01'});
  assert(match({name:s.name}).conflict);
  assert.equal(match({name:s.name,birth:s.birth}).staff, s);
  d.staff.push({...s,id:'s3'});
  assert(match(s).conflict);
});

test('照合保留の職員に名簿不在の印を付けず、本当に不在の職員だけを抽出する', () => {
  const d = baseData();
  d.staff.push({id:'s2',name:'架空 二郎',number:'1002'});
  d.appointments.push(appt({}),appt({staffId:'s2'}));
  const missing = C.applyRosterPresence(d, [], '2026-12-21', ['s1']);
  assert.deepEqual(missing.map(x=>x.staff.id), ['s2']);
  assert(!d.staff[0].rosterMissing && !d.staff[0].rosterSeenAt);
});

test('同じ希望で備考が異なるときは採用したファイルだけを反映し、備考だけの変更は選択を待つ', () => {
  const d = baseData();
  d.appointments.push(appt({payType:'monthly'}));
  const file = (name,note) => ({name, records:[{_row:2,number:'1001',name:'山田花子',wish:'yes',note}]});
  const plan = files => C.planShokaiReplies(d, 2026, files, d.settings, '2026-06-01').entries;
  const entries = plan([file('A','現所属を希望'),file('B','異動希望')]);
  assert.equal(C.countShokaiChoices(entries,{}).applied,0);
  C.applyShokaiReplies(d,2026,entries,{s1:'B#0'});
  const ev = d.evaluations[0];
  assert.equal(ev.wishNote,'異動希望');
  assert.equal(ev.wishSource.file,'B');
  assert.deepEqual(ev.wishRejected.map(r=>r.note),['現所属を希望']);
  const update = plan([file('訂正版','異動先確認済')]);
  assert.equal(C.countShokaiChoices(update,{}).applied,0);
  C.applyShokaiReplies(d,2026,update,{s1:'reply'});
  assert.equal(ev.wishNote,'異動先確認済');
  assert.equal(ev.wishHistory.at(-1).note,'異動希望');
  assert.equal(ev.wishSource.file,'訂正版');
});

test('以前の退職歴を本人について確認したときだけ、再採用後の任用登録・下書きを許可する', () => {
  const d = baseData(), s = d.staff[0];
  Object.assign(s, {hireDate:'2026-04-01',retireDate:'2025-03-31'});
  const draft = C.makeHireDraft(s.id,{start:s.hireDate,dept:''},2026,'2026-04-01T00:00:00Z');
  assert.equal(C.unregisteredStaff(d).length,0);
  assert.equal(C.hireDraftStatus(d,draft).code,'retired');
  s.rehireConfirmed = {hireDate:s.hireDate,retireDate:s.retireDate};
  assert.deepEqual(C.unregisteredStaff(d),[s]);
  assert(C.hireDraftStatus(d,draft).ok);
  s.retireDate='2025-03-30';
  assert(C.isRetiredStaff(s));
  assert.equal(C.hireDraftStatus(d,draft).code,'retired');
});

test('再採用前の退職日は在職・翌年度の任用からの除外に使わず、今回の退職を優先する', () => {
  const d=baseData(), s=d.staff[0], a=appt({payType:'monthly'});
  d.appointments.push(a);
  Object.assign(s,{hireDate:a.start,retireDate:'2025-03-31'});
  s.rehireConfirmed={hireDate:s.hireDate,retireDate:s.retireDate};
  assert(C.inServiceAt(d,a,'2026-12-21').ok);
  assert(!C.buildNextYearPlan(d,2026,d.settings)[0].reasons.some(r=>r.includes('人事システムの退職日')));
  a.retireType='resign';a.retireDate='2026-10-01';
  assert.equal(C.inServiceAt(d,a,'2026-12-21').code,'retired');
  s.retireDate='2026-10-02';
  assert(C.isRetiredStaff(s));
  assert(C.buildNextYearPlan(d,2026,d.settings)[0].reasons.some(r=>r.includes('人事システムの退職日')));
});
