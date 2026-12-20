'use strict';
// node 開発用/tools/check-replies.cjs（開発端末のPlaywrightとChromeで配布用HTMLを検査）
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
    const ev=async id=>(await data()).evaluations.find(e=>e.staffId===id);
    const log=console.log, wait=(ms=120)=>p.waitForTimeout(ms);
    const shot=async(name,sel)=>{
      if(!process.argv[3])return;
      if(sel)await p.locator(sel).evaluate(e=>e.scrollIntoView({block:'center'}));
      await wait();await p.screenshot({path:path.join(process.argv[3],name+'.png')});
    };
    const answer=async(name,no,person,v,memo='')=>{
      const b=await p.evaluate(rows=>{
        const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(rows),'回答');
        return XLSX.write(wb,{type:'base64',bookType:'xlsx'});
      },[['職員番号','氏名','所属','再任用の希望の有無','備考'],[no,person,'試験課',v,memo]]);
      return {name:name+'.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from(b,'base64')};
    };
    const reply=async(...files)=>{await tab('intent');await click('#btn-intent-reply');await p.setInputFiles('#reply-files',files);await p.waitForSelector('#reply-stats')};
    const reply3=async(v,memo)=>answer('回答','0003','試験 職員3',v,memo);
    const evalImport=async(no,name,grade,wish='',years='1')=>{
      await tab('import');await p.selectOption('#import-kind','hyoka');
      await p.fill('#import-text',[['職員番号','氏名','年度','評価','会計年度任用年数','再度の任用の希望'],[no,name,'R'+(fy-2018),grade,years,wish]].map(r=>r.join('\t')).join('\n'));
      await click('#btn-import-paste');await p.waitForSelector('#btn-import-run');await wait();
    };
    await evalImport('9999','試験 職員1','D','希望しない');
    assert(await p.isDisabled('#btn-import-run'));
    assert.match(await p.innerText('#import-preview'),/要確認.*9999.*0001/s);
    await p.fill('#import-text',(await p.inputValue('#import-text'))+'\n0002\t試験 職員2\tR'+(fy-2018)+'\tB\t1\t希望しない');
    await click('#btn-import-paste');await shot('hyoka','.identity-hold');
    await click('#btn-import-run');
    assert.equal((await ev('s1')).overall,'A');assert.equal((await ev('s2')).overall,'B');
    assert.equal((await data()).staff.length,6);
    log('① 人事評価の番号不一致は保留、一致した行だけ更新');
    await reset();await tab('retire');await open(1);await p.selectOption('#f-retireType','resign');
    await p.fill('#f-retireDate',fy+'-06-30');await wish('yes');await submit();await tab('appoint');
    assert.equal(await p.locator('[data-renew=a1]').count(),0);
    await click('[data-retire-row=a1]');assert.equal(await p.inputValue('#f-retireDate'),fy+'-06-30');await click('#modal-cancel');
    const legacy=await data();legacy.appointments[0].end=(fy+1)+'-03-31';
    await reset(legacy);await tab('appoint');await p.fill('#appoint-search','0001');await wait(180);
    await p.evaluate(()=>{window.calls=0;window.print=()=>window.calls++});
    await click('[data-print=a1]');assert.equal(await p.evaluate(()=>window.calls),0);
    assert.match(dialogs.at(-1),/印刷を止め/);await submit();
    assert.equal((await appt('a1')).end,fy+'-06-30');
    await click('[data-print=a1]');assert.equal(await p.evaluate(()=>window.calls),1);
    await p.emulateMedia({media:'print'});assert.match(await p.innerText('body'),/試験 職員1 様.*6月30日 まで/s);
    await shot('print');await p.emulateMedia({media:'screen'});
    log('② 退職後の更新を禁止、旧データ不一致時の印刷防止、訂正後の氏名・終了日の照合');
    await reset();await tab('staff');await click('#staff-table [data-edit=s3]');
    await p.fill('#f-name','変更 職員3');await quota(true);await click('#modal-submit');
    assert.match(await p.innerText('#modal-errors'),/保存できません/);
    assert.equal(await p.inputValue('#f-name'),'変更 職員3');await shot('staff','#modal-errors');
    await click('#modal-cancel');await quota(false);await tab('intent');await p.selectOption('[data-intent=s4][data-key=wish]','yes');
    assert.equal((await data()).staff[2].name,'試験 職員3');
    await tab('staff');await click('#staff-table [data-edit=s3]');await p.fill('#f-name','変更 職員3');
    await quota(true);await click('#modal-submit');await quota(false);await submit();await p.reload();
    assert.equal((await data()).staff[2].name,'変更 職員3');
    log('③ 職員編集の保存失敗・取消・別職員の保存と再試行');
    await reset();await evalImport('0001','試験 職員1','退職');await click('#btn-import-run');await tab('eval');
    await click('#eval-table [data-del=ev1]');await shot('clear');
    await quota(true);await click('#eval-clear-grades');assert.equal((await ev('s1')).overall,'A');
    await quota(false);await click('#eval-clear-grades');await p.reload();
    const cleared=await ev('s1');assert.equal(cleared.overall,'');assert(cleared.retiredMark);assert.equal(cleared.wish,'yes');
    await tab('reappoint');assert(await p.isVisible('[data-review-eval=s1]'));
    await tab('eval');await click('#eval-table [data-del=ev1]');await click('#modal-body details summary');
    refuse=true;await click('#eval-remove-all');refuse=false;assert(await ev('s1'));
    await click('#eval-remove-all');assert.equal(await ev('s1'),undefined);assert(await ev('s2'));assert(await appt('a1'));
    log('④ 評価だけの削除と保存失敗、全削除のキャンセル・確定');
    const counts=async()=>p.locator('#reply-stats [data-reply-count]').evaluateAll(els=>els.map(el=>Number(el.textContent)));
    const addFile=async file=>p.setInputFiles('#reply-files',file);
    await reset();await reply(await answer('誤記','0003','試験 職員4','有'));
    assert.match(await p.innerText('[data-reply-mismatch]'),/職員4.*職員3/s);
    assert(await p.isDisabled('#reply-run'));await shot('mismatch','#reply-mismatch-note');
    await addFile(await answer('正常','0005','試験 職員5','無'));
    await p.waitForSelector('#reply-run:enabled');assert.deepEqual(await counts(),[1,0,1]);
    await click('#reply-run');assert.equal((await ev('s5')).wish,'no');assert.equal(await ev('s3'),undefined);assert.equal(await ev('s4'),undefined);
    log('① 照会の番号と氏名が食い違う行は保留。正常な行は取込可');
    await reset();const first=await reply3('無'),second=await reply3('有');
    assert.equal(first.buffer.length,second.buffer.length);
    await reply(first);await addFile(first);await p.waitForSelector('#reply-dup-note');
    assert.deepEqual(await counts(),[1,0,1]);
    await addFile(second);await p.waitForSelector('[data-reply-keep]');assert(await p.isDisabled('#reply-run'));
    await click('[data-reply-keep]');assert.deepEqual(await counts(),[1,0,1]);
    await addFile(second);await p.waitForSelector('[data-reply-replace]');await shot('replace','#reply-replace');
    await click('[data-reply-replace]');assert.deepEqual(await counts(),[1,1,0]);await click('#reply-run');
    await p.reload();assert.equal((await ev('s3')).wish,'yes');
    log('⑤ 同名・同サイズの訂正を検出、同一内容は案内、旧版維持と差し替えの両方を確認');
    await reset();
    const one=await answer('A_旧回答','0003','試験 職員3','無','退職予定');
    const two=await answer('B_訂正回答','0003','試験 職員3','有','継続希望');
    const diff=await answer('C_変更','0001','試験 職員1','無');
    await reply(one,two,diff);
    const pick='[data-reply-choice=s3]',keep='[data-reply-choice=s1]';
    assert.deepEqual(await counts(),[1,0,1]);
    await p.selectOption(keep,'keep');assert.deepEqual(await counts(),[0,0,0]);
    assert(await p.isDisabled('#reply-run'));
    await p.selectOption(pick,'A_旧回答.xlsx#0');assert.deepEqual(await counts(),[1,0,1]);
    await p.selectOption(pick,'B_訂正回答.xlsx#0');assert.deepEqual(await counts(),[1,1,0]);
    await p.selectOption(keep,'reply');assert.deepEqual(await counts(),[2,1,1]);
    await shot('choice','#reply-stats');
    await quota(true);await click('#reply-run');await p.waitForSelector('#reply-save-error');
    assert.deepEqual((await data()).evaluations,seed.evaluations);assert(await p.isEnabled('#reply-run'));
    assert.equal(await p.inputValue(pick),'B_訂正回答.xlsx#0');await shot('retry','#reply-save-error');
    await quota(false);await click('#reply-run');await p.waitForSelector('#reply-preview .success-text');
    await p.reload();const result=await ev('s3');
    assert.equal(result.wish,'yes');assert.equal(result.wishNote,'継続希望');assert.equal(result.wishSource.file,two.name);
    assert.deepEqual(result.wishRejected.map(x=>[x.file,x.wish,x.note]),[[one.name,'no','退職予定']]);
    assert.equal((await ev('s1')).wish,'no');assert.equal((await data()).evaluations.length,3);
    await tab('intent');await p.fill('#intent-search','０００３');await p.waitForSelector('.wish-source');
    assert.equal(await p.locator('.wish-source [title]').first().getAttribute('title'),two.name);
    assert.doesNotMatch(await p.innerText('.wish-source'),/退職予定/);
    const [dl]=await Promise.all([p.waitForEvent('download'),click('#btn-intent-export')]);
    const exported=await p.evaluate(b=>{
      const wb=XLSX.read(b,{type:'base64'});
      return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{header:1}).find(r=>r[0]==='0003');
    },require('node:fs').readFileSync(await dl.path()).toString('base64'));
    assert(exported.includes('継続希望'));assert(!exported.join(' ').includes('退職予定'));
    log('③⑥⑦ 保存失敗時の保持・再試行、採用した出典・備考、未採用の履歴、内訳、Excelを照合');
    await reset();await reply(one,two);await p.selectOption(pick,'B_訂正回答.xlsx#0');
    await addFile(await answer('B_訂正回答','0003','試験 職員3','有','希望再確認'));
    await p.waitForSelector('[data-reply-replace]');await click('[data-reply-replace]');
    assert.equal(await p.inputValue(pick),'');assert(await p.isDisabled('#reply-run'));
    log('⑤⑥ 差し替え前の選択を引き継がない');
    assert.deepEqual(errors,[]);
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
