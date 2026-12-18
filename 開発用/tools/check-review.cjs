'use strict';
// node 開発用/tools/check-review.cjs（開発端末のPlaywrightとChromeで配布用HTMLを検査）
const { chromium } = require('playwright');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const file = pathToFileURL(path.resolve(__dirname, '../../会計年度任用職員管理.html')).href;
async function run() {
  const browser = await chromium.launch({channel:'chrome',headless:true,args:['--disable-background-networking','--disable-sync']});
  try {
    const ctx = await browser.newContext({viewport:{width:1280,height:740},locale:'ja-JP',timezoneId:'Asia/Tokyo'});
    await ctx.route('**/*', r => /^(file:|blob:|data:)/.test(r.request().url()) ? r.continue() : r.abort());
    const p = await ctx.newPage();
    p.setDefaultTimeout(5000);
    const errors=[], dialogs=[];
    p.on('pageerror', e=>errors.push(e.message));
    p.on('dialog', async d=>{
      dialogs.push(d.message());
      if(d.message().includes('保存先フォルダを選びます')) await d.dismiss();
      else await d.accept();
    });
    await p.goto(file);
    await p.waitForSelector('#global-fy option',{state:'attached'});
    const fy = await p.evaluate(()=>{
      const d=Core.emptyData();
      const fy=Core.fiscalYearOf(Core.toISO(new Date()));
      for(let i=1;i<=6;i++) {
        const id='s'+i;
        d.staff.push({id,name:'試験 職員'+i,kana:'かくう どうめい',number:String(i).padStart(4,'0'),birth:'1980-02-01'});
        const a={id:'a'+i,staffId:id,fiscalYear:fy,type:'part',payType:'monthly',start:fy+'-04-01',end:(fy+1)+'-03-31',
          dept:'試験課',title:'事務補助',weeklyHours:30,recruitMethod:'public',yearInService:1,baseAmount:150000,status:'',renewals:[]};
        d.appointments.push(a);
        if(i<=2) d.evaluations.push({id:'ev'+i,staffId:id,fiscalYear:fy,items:{},overall:'A',wish:'yes'});
      }
      localStorage.setItem('kaikei_ninyo_data_v1',JSON.stringify(d));
      localStorage.setItem('kaikei_ninyo_ui_v1',JSON.stringify({fy}));
      return fy;
    });
    const click=s=>p.click(s);
    const tab=t=>click('.tab-btn[data-tab="'+t+'"]');
    const open=i=>click('[data-retire=a'+i+']');
    const submit=async()=>{await click('#modal-submit');await p.waitForSelector('#modal.hidden',{state:'attached'});};
    const wish=v=>p.selectOption('#f-rishokuWish',v);
    const data=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('kaikei_ninyo_data_v1')));
    const appt=async id=>(await data()).appointments.find(a=>a.id===id);
    // 障害はテストのページ内だけに限定し、次の操作で書き込みを再開する。
    const quota=on=>p.evaluate(on=>{
      if(!window.originalWrite)window.originalWrite=Storage.prototype.setItem;
      Storage.prototype.setItem=on?function(k,v){
        if(k==='kaikei_ninyo_data_v1')throw new DOMException('Test quota','QuotaExceededError');
        return window.originalWrite.call(this,k,v);
      }:window.originalWrite;
    },on);
    await p.reload();
    const seed=await data();
    const reset=async(d=seed)=>{
      await quota(false);
      await p.evaluate(d=>localStorage.setItem('kaikei_ninyo_data_v1',JSON.stringify(d)),d);
      await p.reload();
      dialogs.length=0;
    };
    const ids=sel=>p.locator(sel).evaluateAll(ls=>ls.map(el=>el.dataset.intent||el.dataset.eval||el.dataset.planStaff));
    const ev=async id=>(await data()).evaluations.find(e=>e.staffId===id);
    const next=async()=>(await data()).appointments.filter(a=>a.fiscalYear===fy+1).map(a=>a.staffId);
    await tab('import');await p.selectOption('#import-kind','hyoka');
    await p.fill('#import-text',[['職員番号','氏名','年度','合計','評価','会計年度任用年数','再度の任用の希望','退職の意向'],
      ['0001','試験 職員1','R'+(fy-2018),'退職','退職','1','','']].map(r=>r.join('\t')).join('\n'));
    await click('#btn-import-paste');await click('#btn-import-run');
    assert.equal((await ev('s1')).retiredMark,true);
    await tab('reappoint');
    assert.match(await p.innerText('#reappoint-review'),/要確認 1人/);
    assert.match(await p.innerText('#reappoint-review'),/退職.*希望する/);
    assert.deepEqual(await ids('[data-plan-staff]'),['s2']);
    await p.fill('#reappoint-search','０００１');
    assert(await p.isVisible('[data-review-eval=s1]'));
    await click('#btn-reappoint-register');assert.deepEqual(await next(),[]);
    await p.fill('#reappoint-search','');
    const [dl]=await Promise.all([p.waitForEvent('download'),click('#btn-reappoint-export')]);
    const lists=await p.evaluate(b=>{
      const book=XLSX.read(b,{type:'base64'});
      return book.SheetNames.map(n=>[n,...XLSX.utils.sheet_to_json(book.Sheets[n],{header:1}).slice(1).map(r=>r[0])]);
    },fs.readFileSync(await dl.path()).toString('base64'));
    assert.deepEqual(lists,[['再度の任用','0002'],['要確認','0001']]);
    await click('#btn-reappoint-register');assert.deepEqual(await next(),['s2']);
    await click('[data-review-eval=s1]');await submit();assert(await p.isVisible('[data-review-eval=s1]'));
    await click('[data-review-eval=s1]');await p.check('#f-correctRetiredMark');await submit();
    assert.equal((await ev('s1')).retiredMark,false);
    assert.deepEqual(await ids('[data-plan-staff]'),['s1']);
    console.log('① 退職情報との矛盾・検索・Excel別シート・一括対象からの除外・訂正');
    await reset();
    await tab('retire');await open(6);await p.selectOption('#f-retireType','resign');await p.fill('#f-retireDate',fy+'-06-30');await wish('yes');await submit();
    const d=await data();
    d.appointments.push({...seed.appointments[5],id:'a6b',start:fy+'-10-01',dept:'再採用課'});
    await reset(d);await tab('retire');await open(6);
    await click('#retire-clear');
    assert.match(await p.innerText('#modal-errors'),/再採用課/);
    assert.equal((await appt('a6')).end,fy+'-06-30');
    await p.fill('#f-retireDate',fy+'-11-30');await click('#modal-submit');
    assert.match(await p.innerText('#modal-errors'),/重なります/);
    assert.equal((await appt('a6')).end,fy+'-06-30');
    await click('[data-retire-overlap=a6b]');await p.waitForSelector('#f-start');
    assert.equal(await p.inputValue('#f-start'),fy+'-10-01');
    await click('#modal-cancel');await open(6);await p.fill('#f-retireDate',fy+'-09-30');await submit();
    assert.equal((await appt('a6')).end,fy+'-09-30');
    d.appointments.at(-1).status='canceled';await reset(d);await tab('retire');await open(6);await click('#retire-clear');
    assert.equal((await appt('a6')).end,(fy+1)+'-03-31');
    console.log('② 退職取消・日付延長の重複を防止、修正先への移動、前日終了・取消済みは許可');
    await reset();await tab('reappoint');await p.uncheck('[data-plan-staff=s2]');await tab('settings');
    const changed=await data();changed.staff[0].name='復元用 職員';
    const restore=async()=>p.setInputFiles('#restore-file',{name:'dummy.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(changed))});
    await quota(true);await restore();await p.waitForFunction(()=>!document.querySelector('#restore-file').value);
    await p.waitForFunction(()=>!document.body.inert);
    for(let i=0;i<60 && dialogs.length<2;i++)await p.waitForTimeout(25);
    assert.match(dialogs.at(-1),/復元できませんでした/);
    assert.doesNotMatch(await p.innerText('#toast'),/復元しました/);
    assert.equal((await data()).staff[0].name,'試験 職員1');
    await tab('staff');assert.doesNotMatch(await p.innerText('#panel-staff'),/復元用 職員/);
    await tab('reappoint');assert(!await p.isChecked('[data-plan-staff=s2]'));
    await tab('settings');await quota(false);await restore();
    await p.waitForFunction(()=>document.querySelector('#toast').textContent.includes('復元しました'));
    await p.reload();assert.equal((await data()).staff[0].name,'復元用 職員');
    console.log('③ 復元失敗時のデータ・選択維持、再試行後の永続化');
    await reset();await tab('eval');await click('[data-eval=s4]');await p.selectOption('#f-overall','B');await p.fill('#f-comment','保持する');
    await quota(true);await click('#modal-submit');
    assert.match(await p.innerText('#modal-errors'),/保存できません/);
    assert.equal(await p.inputValue('#f-comment'),'保持する');assert.equal(await ev('s4'),undefined);
    await click('#modal-cancel');await quota(false);await tab('intent');await p.selectOption('[data-intent=s5][data-key=wish]','yes');
    assert.equal(await ev('s4'),undefined);assert.equal((await ev('s5')).wish,'yes');
    await tab('eval');await click('[data-eval=s1]');await p.selectOption('#f-overall','B');
    await quota(true);await click('#modal-submit');assert.equal((await ev('s1')).overall,'A');
    await quota(false);await submit();await p.reload();assert.equal((await ev('s1')).overall,'B');
    console.log('④ 人事評価の新規・編集時の保存失敗、別職員への混入防止、再試行');
    await reset();await tab('home');await click('[data-entry=wish]');
    const wishes='[data-key=wish][data-intent]:visible';
    assert.deepEqual(await ids(wishes),['s3','s4','s5','s6']);
    await p.selectOption('[data-intent=s3][data-key=wish]','yes');
    assert.deepEqual(await ids(wishes),['s4','s5','s6']);
    assert.equal(await p.evaluate(()=>document.activeElement.dataset.intent),'s4');
    await tab('home');await click('[data-entry=wish]');assert.deepEqual(await ids(wishes),['s4','s5','s6']);
    await tab('eval');await p.fill('#eval-search','0001');await tab('home');
    assert.match(await p.innerText('#home-entry [data-entry=eval-missing]'),/4人/);
    await click('#home-entry [data-entry=eval-missing]');
    assert(await p.isChecked('#eval-missing-only'));
    assert.deepEqual(await ids('[data-eval]:visible'),['s3','s4','s5','s6']);
    await click('[data-eval=s3]');await p.selectOption('#f-overall','C');await submit();
    assert.deepEqual(await ids('[data-eval]:visible'),['s4','s5','s6']);
    await tab('home');await click('#home-entry [data-entry=eval]');assert.equal((await ids('[data-eval]:visible')).length,6);
    console.log('⑤ 評語未入力の件数と一覧が一致、評価登録後の更新、通常入口は全員');
    await tab('intent');await quota(true);await p.selectOption('[data-intent=s4][data-key=wish]','no');
    assert.equal(await ev('s4'),undefined);await quota(false);
    for(const i of [4,5,6])await p.selectOption('[data-intent=s'+i+'][data-key=wish]','no');
    assert.deepEqual(await ids(wishes),[]);assert.match(await p.innerText('#intent-table'),/該当する職員はいません/);
    console.log('⑥ 未回答の更新・フォーカス移動・再表示と最後の1人、失敗時の復元');
    assert.deepEqual(errors,[]);
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
