'use strict';
// node 開発用/tools/check-retirement.cjs（開発端末のPlaywrightとChromeで配布用HTMLを検査）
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
        d.staff.push({id,name:'架空 同名',kana:'かくう どうめい',number:String(i).padStart(4,'0'),birth:'1980-02-01'});
        const a={id:'a'+i,staffId:id,fiscalYear:fy,type:'part',payType:'monthly',start:fy+'-04-01',end:(fy+1)+'-03-31',
          dept:'試験課',title:'事務補助',weeklyHours:30,recruitMethod:'public',yearInService:1,baseAmount:150000,status:'',renewals:[]};
        if(i===3||i===4) Object.assign(a,{retireType:'expiry',retireDate:a.end,retireProcs:{notice:true,jinji:true,soshitsu:true,rishoku:i===3}});
        d.appointments.push(a);
        if(i<=2) d.evaluations.push({id:'ev'+i,staffId:id,fiscalYear:fy,items:{},overall:'A',wish:'yes'});
      }
      d.appointments.push({...d.appointments[4],id:'a5b',start:fy+'-10-01',dept:'後任課'});
      d.appointments[4].end=fy+'-06-30';
      d.appointments.push({...d.appointments[3],id:'a4b',start:(fy+1)+'-04-01',end:(fy+2)+'-03-31',fiscalYear:fy+1,retireType:'',retireDate:'',retireProcs:{}});
      localStorage.setItem('kaikei_ninyo_data_v1',JSON.stringify(d));
      localStorage.setItem('kaikei_ninyo_ui_v1',JSON.stringify({fy}));
      return fy;
    });
    const click=s=>p.click(s);
    const tab=t=>click('.tab-btn[data-tab="'+t+'"]');
    const open=i=>click('[data-retire=a'+i+']');
    const submit=async()=>{await click('#modal-submit');await p.waitForSelector('#modal.hidden',{state:'attached'});};
    const wish=v=>p.selectOption('#f-rishokuWish',v);
    const filter=v=>p.selectOption('#retire-filter',v);
    const data=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('kaikei_ninyo_data_v1')));
    const appt=async id=>(await data()).appointments.find(a=>a.id===id);
    const row=i=>p.locator('#retire-table tr:has([data-retire=a'+i+'])');
    const send='[data-proc=rishoku]';
    const check2='#reappoint-list tr:has([data-staff=s2]) [data-plan-id]';
    const backup=async()=>{
      const [dl]=await Promise.all([p.waitForEvent('download'),click('#btn-header-backup')]);
      return fs.readFileSync(await dl.path());
    };
    // 障害はテストのページ内だけに限定し、次の操作で書き込みを再開する。
    const quota=on=>p.evaluate(on=>{
      if(!window.originalWrite)window.originalWrite=Storage.prototype.setItem;
      Storage.prototype.setItem=on?function(k,v){
        if(k==='kaikei_ninyo_data_v1')throw new DOMException('Test quota','QuotaExceededError');
        return window.originalWrite.call(this,k,v);
      }:window.originalWrite;
    },on);
    await p.reload();
    await tab('intent');await p.fill('#intent-search','0001');
    await tab('home');
    const missing = p.locator('[data-entry=wish]').first();
    const expected = parseInt(await missing.locator('strong').innerText(),10);
    assert(expected>0);
    await missing.click();
    assert.equal(await p.inputValue('#intent-search'),'');
    assert.equal(await p.locator('#intent-table .name-link:visible').count(),expected);
    console.log('⑥ ホームから未回答者へ移動');
    await tab('retire');await open(1);
    for(const key of ['jinji','rireki','soshitsu'])await p.check('[data-proc='+key+']');
    await quota(true);await click('#modal-submit');
    assert(await p.isVisible('#f-rishokuWish'));
    assert(await p.isChecked('[data-proc=rireki]'));
    assert.match(await p.innerText('#modal-body'),/保存でき|保存に失敗|再試行|保存容量/);
    assert(!(await appt('a1')).retireType);
    await quota(false);await submit();
    assert.match(await row(1).innerText(),/希望確認待ち|希望未確認/);
    assert.doesNotMatch(await row(1).innerText(),/3\/3/);
    await open(1);await wish('yes');await p.check(send);
    await quota(true);await click('#modal-submit');
    assert(await p.isVisible('#f-rishokuWish'));
    assert(await p.isChecked(send));assert.equal((await appt('a1')).rishokuWish,'');
    await quota(false);await submit();
    await open(1);await p.uncheck(send);await wish('no');await submit();
    await open(1);await wish('yes');assert(!await p.isChecked(send));await submit();
    await filter('send');assert(await row(1).isVisible());
    await filter('');await open(3);await wish('no');await submit();
    assert.equal((await appt('a3')).retireProcs.rishoku,true);
    console.log('④⑦ 送付の訂正・旧記録の保持・希望確認待ち');
    await open(1);await quota(true);await click('#retire-clear');
    assert(await p.isVisible('#retire-clear'));assert((await appt('a1')).retireType);
    await quota(false);await click('#retire-clear');assert(!(await appt('a1')).retireType);
    await tab('appoint');
    await p.fill('#appoint-search','000');await p.fill('#appoint-search','０００５');
    await p.waitForFunction(()=>document.querySelectorAll('#appoint-table [data-staff]').length===2);
    await click('tr:has([data-retire-row=a5]) .row-more summary');await click('[data-retire-row=a5]');
    await p.selectOption('#f-retireType','resign');await p.fill('#f-retireDate',fy+'-06-30');await wish('yes');await submit();
    await tab('retire');await filter('pending');await open(4);
    assert.match(await p.innerText('#modal-title'),/0004/);
    assert.equal(await p.evaluate(()=>document.activeElement.id),'f-rishokuWish');
    await wish('yes');await submit();await filter('send');
    assert.equal(await p.locator('#retire-table tbody tr:visible').count(),2);
    await open(5);assert.equal(await p.inputValue('#f-retireDate'),fy+'-06-30');
    assert(await p.locator('[data-proc=rishoku]:focus').count());
    await click('#modal-cancel');
    const [dl]=await Promise.all([p.waitForEvent('download'),click('#btn-retire-export')]);
    const rows=await p.evaluate(b=>{
      const wb=XLSX.read(b,{type:'base64'});
      return wb.SheetNames.flatMap(n=>XLSX.utils.sheet_to_json(wb.Sheets[n],{header:1}));
    },fs.readFileSync(await dl.path()).toString('base64'));
    assert(rows.some(r=>r.includes('0005') && r.includes(fy+'-06-30') && r.some(v=>String(v).includes('未送付'))));
    await open(4);assert(await p.locator('[data-proc=rishoku]:focus').count());
    await p.check(send);await submit();
    assert.equal((await appt('a4')).retireProcs.rishoku,true);
    assert.deepEqual((await appt('a4b')).retireProcs,{});
    assert.equal(await p.locator('#retire-table tbody tr:visible').count(),1);
    await filter('');await p.reload();await tab('retire');await filter('send');
    assert(await row(5).isVisible());
    console.log('②⑤ 過去の任用、Excel、翌年度採用者の編集先とフォーカス');
    await tab('reappoint');await p.uncheck(check2);const snap=await backup();
    assert(!await p.isChecked(check2));
    await click('#fy-chips [data-fy="'+(fy+1)+'"]');
    await click('#fy-chips [data-fy="'+fy+'"]');
    assert(!await p.isChecked(check2));
    await quota(true);await click('#btn-reappoint-register');
    assert.match(dialogs.at(-2),/0001/);
    assert.doesNotMatch(dialogs.at(-2),/0002/);
    assert.match(dialogs.at(-1),/登録できません|保存に失敗/);
    assert(!await p.isChecked(check2));
    const next=async()=>(await data()).appointments.filter(a=>a.start===(fy+1)+'-04-01' && a.recruitMethod==='reappoint');
    assert.equal((await next()).length,0);
    await quota(false);await click('#btn-reappoint-register');
    assert.deepEqual((await next()).map(a=>a.staffId),['s1']);
    await tab('settings');await p.setInputFiles('#restore-file',{name:'test.json',mimeType:'application/json',buffer:snap});
    await p.waitForFunction(()=>document.querySelector('#toast').textContent.includes('復元しました'));
    await tab('reappoint');assert(await p.isChecked(check2));
    assert.equal((await next()).length,0);
    // 大人数の登録前確認とキャンセル。表示中の選択者だけが実際に登録されること。
    const group=JSON.parse(snap);
    for(let i=7;i<=20;i++) {
      const id='s'+i;
      group.staff.push({...group.staff[0],id,number:String(i).padStart(4,'0')});
      group.appointments.push({...group.appointments[0],id:'a'+i,staffId:id});
      group.evaluations.push({...group.evaluations[0],id:'ev'+i,staffId:id});
    }
    await tab('settings');
    await p.setInputFiles('#restore-file',{name:'many.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(group))});
    await p.waitForFunction(()=>JSON.parse(localStorage.getItem('kaikei_ninyo_data_v1')).staff.length===20);
    await tab('reappoint');await p.uncheck(check2);
    await click('#btn-reappoint-register');
    assert.equal(await p.locator('#modal tbody tr').count(),15);
    await click('#reappoint-confirm-cancel');assert(!await p.isChecked(check2));
    await click('#btn-reappoint-register');await click('#reappoint-confirm-ok');
    assert.equal((await next()).length,15);
    assert(!(await next()).some(a=>a.staffId==='s2'));
    await p.reload();assert.equal((await next()).length,15);
    console.log('大人数の一括登録とキャンセル・年度切替');
    assert.deepEqual(errors,[]);
    console.log('①③ 一括選択の保持、保存障害からの再試行、復元後のリセット');
  } finally { await browser.close(); }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
