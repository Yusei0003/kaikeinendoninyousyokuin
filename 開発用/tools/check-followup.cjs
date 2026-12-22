'use strict';
// node 開発用/tools/check-followup.cjs（開発端末のPlaywrightとChromeで配布用HTMLを検査）
const { chromium } = require('playwright');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const assert = require('node:assert/strict');
const file = pathToFileURL(process.argv[2] ? path.resolve(process.argv[2]) : path.resolve(__dirname,'../../会計年度任用職員管理.html')).href;
async function run() {
  const browser = await chromium.launch({channel:'chrome',headless:true,args:['--disable-background-networking','--disable-sync']});
  try {
    const ctx = await browser.newContext({viewport:{width:1280,height:740},locale:'ja-JP',timezoneId:'Asia/Tokyo'});
    await ctx.route('**/*', r => /^(file:|blob:|data:)/.test(r.request().url()) ? r.continue() : r.abort());
    const p = await ctx.newPage();
    p.setDefaultTimeout(5000);
    const errors=[], dialogs=[];
    let refuse=false;
    p.on('pageerror', e=>errors.push(e.message));
    p.on('dialog', async d=>{
      dialogs.push(d.message());
      if(refuse || d.message().includes('保存先フォルダを選びます')) await d.dismiss();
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
    const submit=async()=>{await click('#modal-submit');await p.waitForSelector('#modal.hidden',{state:'attached'});};
    const data=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('kaikei_ninyo_data_v1')));
    // 障害はテストのページ内だけに限定し、次の操作で書き込みを再開する。
    const quota=on=>p.evaluate(on=>{
      if(!window.originalWrite)window.originalWrite=Storage.prototype.setItem;
      Storage.prototype.setItem=on?function(k,v){
        if(k==='kaikei_ninyo_hire_drafts_v1')throw new DOMException('Test quota','QuotaExceededError');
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
    const ev=async id=>(await data()).evaluations.find(e=>e.staffId===id);
    const log=console.log, wait=(ms=120)=>p.waitForTimeout(ms);
    const shot=async(name,sel)=>{
      if(!process.argv[3])return;
      if(sel)await p.locator(sel).evaluate(e=>e.scrollIntoView({block:'center'}));
      await wait();await p.screenshot({path:path.join(process.argv[3],name+'.png')});
    };
    const paste=async(...rows)=>{
      await tab('import');await p.selectOption('#import-kind','hyoka');
      const cols=['職員番号','氏名','年度','期','評価','会計年度任用年数','再度の任用の希望'];
      await p.fill('#import-text',[cols,...rows].map(r=>r.join('\t')).join('\n'));
      await click('#btn-import-paste');await p.waitForSelector('#btn-import-run');
    };
    const row=(n,g,term='下期',y=fy)=>[String(n).padStart(4,'0'),'試験 職員'+n,'R'+(y-2018),term,g,'1',g==='D'?'希望しない':'希望する'];
    const runImport=async()=>{await click('#btn-import-run');await p.waitForSelector('#import-preview .success-text');await p.reload()};
    for(const reverse of [false,true]){
      await reset();
      const b=row(1,'B'),d=row(1,'D');
      await paste(...(reverse?[d,b]:[b,d]));
      assert(await p.isDisabled('#btn-import-run'));
      assert.match(await p.innerText('#hyoka-dup-box'),/2行目.*3行目/s);
      await p.check('#hyoka-dup-0-none');assert(await p.isDisabled('#btn-import-run'));
      await p.check('#hyoka-dup-0-'+(reverse?1:0));assert.equal(await p.innerText('#hyoka-import-count'),'1');
      if(!reverse)await shot('duplicate','#hyoka-dup-box');
      await runImport();assert.equal((await ev('s1')).overall,'B');assert.equal((await ev('s1')).wish,'yes');
    }
    await reset();await paste(row(1,'D',''),row(1,'B',''),row(2,'C'),row(2,'C'));
    assert.equal(await p.innerText('#hyoka-import-count'),'1');await runImport();
    assert.equal((await ev('s1')).overall,'A');assert.equal((await ev('s2')).overall,'C');
    await reset();await paste(row(1,'B','上期'),row(1,'D'),row(1,'C','下期',fy-1));
    assert.equal(await p.innerText('#hyoka-import-count'),'3');await runImport();
    assert.equal((await ev('s1')).overall,'D');
    assert.equal((await data()).evaluations.filter(e=>e.staffId==='s1').length,2);
    await reset();await paste(row(1,'B'),row(1,'D'));await p.check('#hyoka-dup-0-1');
    await click('#fy-chips [data-fy="'+(fy-1)+'"]');await click('#btn-preview-year');
    assert(await p.isDisabled('#btn-import-run'));await click('#fy-chips [data-fy="'+fy+'"]');
    await paste(row(99,'B'),[...row(99,'D').slice(0,1),'別の職員',...row(99,'D').slice(2)]);
    assert(await p.isDisabled('#btn-import-run'));assert.match(await p.innerText('#import-preview'),/要確認/);
    log('同一期の重複・逆順・期なし、選択・保留・一致、上期と下期、別年度、原本の別人を照合');
    await reset();await paste(row(99,'B'));await p.uncheck('#import-create-staff');
    assert(await p.isDisabled('#btn-import-run'));assert.match(await p.innerText('#hyoka-unregistered'),/0099/);
    await paste(row(99,'B'),row(2,'D'));assert(!await p.isChecked('#import-create-staff'));
    assert.equal(await p.innerText('#hyoka-import-count'),'1');await shot('auto-off','#hyoka-unregistered');await runImport();
    assert.equal((await data()).staff.length,6);assert.equal((await ev('s2')).overall,'D');
    await paste(row(99,'B'),row(99,'B'));await p.check('#import-create-staff');
    assert.match(await p.innerText('#import-preview'),/自動追加\s*1人/);await runImport();
    const added=(await data()).staff.filter(s=>s.number==='0099');
    assert.equal(added.length,1);assert.equal((await ev(added[0].id)).overall,'B');
    log('自動追加オフで保留・既存職員だけ更新、オンで未登録1人だけ追加');
    const blank=async()=>{await p.evaluate(()=>localStorage.clear());await p.reload();await p.waitForSelector('[data-work=manual]')};
    const manual=async()=>{
      await blank();await click('[data-work=manual]');await p.fill('#f-name','架空 新人');await p.fill('#f-number','0011');
    };
    const begin=async()=>{await manual();await click('#modal-submit');await p.waitForSelector('#f-dept')};
    const resume=async()=>{
      await click('#hire-pending button');await p.fill('.resume-query','００１１');await click('[data-resume]');await p.waitForSelector('#f-dept');
    };
    const drafts=()=>p.evaluate(()=>Object.values(JSON.parse(localStorage.getItem('kaikei_ninyo_hire_drafts_v1')||'{}')));
    await begin();
    for (const mode of ['auto','close','reload']) {
      await p.fill('#f-dept','取消予定課');await wait(700);assert.equal((await drafts())[0].values.dept,'取消予定課');
      await p.fill('#f-dept','');
      if(mode==='auto')await wait(700);
      if(mode==='auto')assert.equal((await drafts()).length,0);
      if(mode!=='reload'){await click('#modal-close');assert(!await p.isVisible('#modal'))}
      await p.reload();await resume();assert.equal(await p.inputValue('#f-dept'),'');
    }
    await p.fill('#f-dept','保存確認課');await p.fill('#f-title','窓口補助');await click('#modal-close');await click('[data-guard=save]');
    assert.match(await p.innerText('#hire-pending'),/下書き.*1人/);
    await tab('settings');assert.match(await p.innerText('#draft-backup-note'),/1件.*含まれません/s);
    await shot('notice','#draft-backup-note');
    await click('#draft-backup-note [data-draft-resume]');await p.waitForSelector('[data-resume]');
    assert.match(await p.innerText('#modal-body'),/0011/);await click('[data-resume]');await p.waitForSelector('#f-dept');
    assert.equal(await p.inputValue('#f-dept'),'保存確認課');
    await p.fill('#f-dept','上書き予定課');await wait(650);await p.fill('#f-dept','保存確認課');await click('#modal-close');await p.reload();
    assert.equal((await drafts())[0].values.dept,'保存確認課');
    const [dl]=await Promise.all([p.waitForEvent('download'),click('#btn-header-backup')]);
    const bytes=require('node:fs').readFileSync(await dl.path());
    assert.match(await p.innerText('#toast'),/下書き1件.*含まれません/s);
    assert(!bytes.toString().includes('保存確認課'));assert.equal(JSON.parse(bytes).staff[0].number,'0011');
    await blank();await tab('settings');await p.setInputFiles('#restore-file',{name:'test.json',mimeType:'application/json',buffer:bytes});
    await p.waitForSelector('#hire-pending button');await p.reload();await resume();
    assert.equal(await p.inputValue('#f-dept'),'');assert.equal(await p.inputValue('#f-title'),'');
    log('下書きの空欄戻し・即閉じ・即再読込・既存の上書き、件数・未完了一覧とJSON復元を照合');
    await p.fill('#f-dept','残す課');await wait(600);await quota(true);await p.fill('#f-dept','変更先');await wait(550);
    assert(await p.isVisible('.draft-save-ng'));await click('#modal-close');await click('[data-guard=save]');
    assert(await p.isVisible('#close-guard'));await click('[data-guard=discard]');assert(await p.isVisible('#close-guard'));
    assert.equal((await drafts())[0].values.dept,'残す課');await quota(false);await click('[data-guard=save]');
    assert.equal((await drafts())[0].values.dept,'変更先');
    log('下書きの容量不足、破棄失敗、入力保持と再試行を照合');
    await manual();await p.fill('#f-birth','2099-04-01');await p.fill('#f-hireDate','2026-04-01');await p.fill('#f-retireDate','2025-03-31');
    await click('#modal-submit');assert(await p.isVisible('#date-error-birth'));assert(!((await data())?.staff.length));
    await p.fill('#f-birth','2026-05-01');await click('#modal-submit');assert(await p.isVisible('#date-error-hireDate'));
    await p.fill('#f-birth','1990-04-01');await click('#modal-submit');await p.waitForSelector('#rehire-confirm');
    await p.check('#rehire-typo');await click('#modal-submit');assert(await p.isVisible('#date-error-retireDate'));
    await p.check('#rehire-past');await p.fill('#f-retireDate','2025-03-30');await click('#modal-submit');
    assert(!await p.isChecked('#rehire-past'));await shot('rehire','#rehire-confirm');
    await p.check('#rehire-past');await click('#modal-submit');await p.waitForSelector('#f-dept');
    assert.equal((await data()).staff[0].rehireConfirmed.retireDate,'2025-03-30');await click('#modal-close');
    await tab('staff');await click('#staff-table [data-edit]');await p.fill('#f-birth','2099-04-01');await click('#modal-submit');
    assert(await p.isVisible('#date-error-birth'));assert.equal((await data()).staff[0].birth,'1990-04-01');
    await p.fill('#f-birth','1990-04-01');await p.fill('#f-retireDate','');await p.fill('#f-hireDate','2090-04-01');await submit();
    assert.equal((await data()).staff[0].hireDate,'2090-04-01');assert(!(await data()).staff[0].rehireConfirmed);
    log('日付の矛盾、再採用の明示確認・日付変更後の再確認、台帳編集と将来の採用を照合');
    // 通常の人事評価様式にも同じ保留・選択ルールを適用する。
    const simple=async(kind,rows)=>{
      await tab('import');await p.selectOption('#import-kind',kind);
      await p.fill('#import-text',rows.map(r=>r.join('\t')).join('\n'));
      const load=async()=>{await click('#btn-import-paste');await p.waitForSelector('#btn-import-run');};
      if(kind==='evaluations')await measure('人事評価様式の重複確認',load);
      else await load();
    };
    const additional={};
    const measure=async(label,fn)=>{
      const start=performance.now();
      await fn();
      await p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
      (additional[label] ||= []).push(Math.round(performance.now()-start));
    };
    for(let i=0;i<5;i++){
      await reset();
      const list=[['0001','試験 職員1',fy,'B','確認した所見'],['0001','試験 職員1',fy,'D','別の所見']];
      await simple('evaluations',[['職員番号','氏名','年度','総合評価','所見'],...(i%2?list.reverse():list)]);
      assert(await p.isDisabled('#btn-import-run'));
      assert.match(await p.innerText('#hyoka-dup-box'),/確認した所見/);
      await measure('人事評価様式の採用行選択',()=>p.check('#hyoka-dup-0-'+(i%2?1:0)));
      if(!i)await shot('simple','#hyoka-dup-box');
      await runImport();assert.equal((await ev('s1')).overall,'B');assert.equal((await ev('s1')).comment,'確認した所見');
      await simple('staff',[['職員番号','氏名','生年月日'],['0099','未来 花子','2099/01/01']]);
      assert(await p.isDisabled('#btn-import-run'));assert.match(await p.innerText('#import-preview'),/未来の日付/);
      await simple('meibo',[['番号','区分CD','区分名','氏名','生年月日','採用日','退職日'],['0099','01','会計年度任用職員','架空 新人','1980/01/01','2026/04/01','2025/03/31']]);
      assert(await p.isDisabled('#btn-import-run'));assert.match(await p.innerText('#import-preview'),/過去の退職歴/);
      if(!i)await shot('hold-date','#btn-import-run');
    }
    log('additional',JSON.stringify(additional));
    await blank();
    await simple('meibo',[['番号','区分CD','区分名','氏名','生年月日'],['0007','01','会計年度任用職員','架空 甲','1999/01/01'],['0007','01','会計年度任用職員','架空 乙','1987/02/03']]);
    assert(await p.isDisabled('#btn-import-run'));assert.match(await p.innerText('#import-preview'),/原本内で職員番号が重複/);
    await shot('dupno','#btn-import-run');
    await blank();await click('[data-work=roster]');
    await p.fill('#modal #import-text','番号\t区分CD\t区分名\t氏名\t生年月日\n0007\t01\t会計年度任用職員\t架空 甲\t1999/01/01\n0008\t01\t会計年度任用職員\t架空 乙\t1987/02/03');
    await click('#modal #btn-import-paste');await click('#modal #btn-import-run');
    const field=p.locator('[data-bulk-row] .bulk-in[data-k="dept"]');
    await field.first().waitFor();assert.equal(await field.count(),2);
    await field.first().fill('消去');await field.last().fill('残す');await wait(570);
    assert.equal((await drafts()).length,2);
    await field.first().fill('');await click('#modal-close');await click('[data-guard=save]');
    assert.deepEqual((await drafts()).map(d=>d.values.dept),['残す']);
    refuse=true;await click('#btn-header-backup');refuse=false;
    assert.match(dialogs.at(-1),/下書きが1件.*含まれません/s);
    assert.deepEqual((await drafts()).map(d=>d.values.dept),['残す']);
    log('通常の人事評価、名簿の日付、番号重複、一括下書きとバックアップ中止を照合');
    await tab('staff');
    const draftRow = p.locator('#staff-table tbody tr').filter({hasText:'架空 乙'});
    assert.match(await draftRow.innerText(),/下書きあり/);
    await draftRow.locator('[data-hire-resume]').click();
    assert.equal(await p.inputValue('#f-dept'),'残す');
    await p.fill('#f-dept','破棄');await click('#modal-close');await click('[data-guard=discard]');
    assert.match(await draftRow.innerText(),/任用未登録/);
    assert.doesNotMatch(await draftRow.innerText(),/下書きあり/);
    log('下書きの破棄直後に職員台帳の行が更新されることを照合');
    assert.deepEqual(errors,[]);
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
