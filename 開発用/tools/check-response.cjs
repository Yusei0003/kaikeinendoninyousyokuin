'use strict';
// 配布HTMLを独立したChromeで開き、400人分の架空データだけで応答を確認する。
// node 開発用/tools/check-response.cjs [比較対象のHTML]（開発端末にPlaywrightとChromeが必要）
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const url = pathToFileURL(process.argv[2] ? path.resolve(process.argv[2]) : path.resolve(__dirname, '../../会計年度任用職員管理.html')).href;

async function check() {
  const browser = await chromium.launch({channel:'chrome', headless:true, args:['--disable-background-networking','--disable-sync']});
  try {
    const ctx = await browser.newContext({viewport:{width:1366,height:768}, timezoneId:'Asia/Tokyo', locale:'ja-JP'});
    await ctx.route('**/*', r => /^(file:|blob:|data:)/.test(r.request().url()) ? r.continue() : r.abort());
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', async d => {errors.push(d.message()); await d.dismiss();});
    await page.goto(url);
    await page.waitForSelector('#global-fy option', {state:'attached'});
    await page.evaluate(() => {
      const d = Core.emptyData();
      const fy = Core.fiscalYearOf(Core.toISO(new Date()));
      for (let i=1; i<=400; i++) {
        const staffId='s'+i;
        d.staff.push({id:staffId,name:'架空 同名',kana:'かくう どうめい',number:String(i).padStart(4,'0'),birth:'1990-01-01'});
        d.appointments.push({id:'a'+i,staffId,fiscalYear:fy,type:'part',payType:'monthly',start:fy+'-04-01',end:(fy+1)+'-03-31',
          dept:'試験課',title:'事務補助',weeklyHours:30,recruitMethod:'public',yearInService:1,baseAmount:150000,status:'',renewals:[]});
        if(i<=200)d.evaluations.push({id:'ev'+i,staffId,fiscalYear:fy,items:{},overall:'A',wish:'yes'});
      }
      localStorage.setItem('kaikei_ninyo_data_v1', JSON.stringify(d));
      localStorage.setItem('kaikei_ninyo_ui_v1', JSON.stringify({fy}));
    });
    await page.reload();
    await page.waitForSelector('#appoint-table [data-staff=s400]');
    // DOMイベント発火から、結果が反映された後の次の描画機会まで。検索待ち時間も含む。
    const times = await page.evaluate(async () => {
      const samples = {};
      const el = s => document.querySelector(s);
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      const measure = async (name, action, ready) => {
        await frame();
        const start = performance.now();
        action();
        while (!ready()) {
          if (performance.now() - start > 5000) throw Error(name + 'の反映タイムアウト');
          await frame();
        }
        await frame(); await frame();
        if (name) (samples[name] ||= []).push(Math.round(performance.now() - start));
      };
      const tab = t => measure('切替 '+t, () => el('.tab-btn[data-tab="'+t+'"]').click(),
        () => el('#panel-'+t+'.active .name-link'));
      const query = (t,v) => {
        const input=el('#'+t+'-search');
        input.focus();
        input.value=v;
        input.dispatchEvent(new Event('input', {bubbles:true}));
      };
      for (let round=0;round<5;round++) {
        for (const t of ['appoint','staff','intent','eval','reappoint','retire']) {
          if(round || t!=='appoint') await tab(t);
          const rows=()=>document.querySelectorAll('#panel-'+t+' tr:not([hidden]) .name-link');
          await measure('検索 '+t,()=>query(t,'０３９９'),()=> {
            const list=rows();
            return list.length===1 && list[0].dataset.staff==='s399';
          });
          await measure('解除 '+t,()=>query(t,''),()=>rows().length>=400);
          if(t==='reappoint') {
            const box=el('#reappoint-list [data-plan-id]');
            const before=box.checked;
            await measure('一括対象の変更',()=>box.click(),()=>box.checked!==before);
          }
          if(t==='retire') {
            await measure('退職画面を開く',()=>el('[data-retire="a1"]').click(),()=>el('#f-rishokuWish'));
            const box=el('[data-proc="jinji"]');
            const before=box.checked;
            await measure('手続きのチェック',()=>box.click(),()=>box.checked!==before);
            await measure('退職保存',()=>el('#modal-submit').click(),()=>el('#modal.hidden'));
            const a=JSON.parse(localStorage.getItem('kaikei_ninyo_data_v1')).appointments[0];
            if(a.retireProcs?.jinji===before || !a.retireType) throw Error('保存されていません');
          }
        }
      }
      // 旧版との比較では、新しい絞り込みがない場合は基本操作のみ測る。
      if (el('#reappoint-review')) {
        el('.tab-btn[data-tab="intent"]').click();
        const filter=el('#intent-filter');
        filter.value='missing';
        filter.dispatchEvent(new Event('change',{bubbles:true}));
        const wishes='[data-intent][data-key="wish"]';
        for(let i=0;i<5;i++){
          const field=el(wishes);
          const staff=field.dataset.intent;
          await measure('未回答を入力して次の人へ',()=>{
            field.value='yes';
            field.dispatchEvent(new Event('change',{bubbles:true}));
          },()=>!el('[data-intent="'+staff+'"]') && document.activeElement===el(wishes) && document.querySelectorAll(wishes).length===199-i);
        }
        for(let i=0;i<5;i++){
          el('.tab-btn[data-tab="home"]').click();
          await measure('ホームから評価未入力へ',()=>el('#home-entry [data-entry=eval-missing]').click(),
            ()=>el('#eval-missing-only').checked && document.querySelectorAll('[data-eval]').length===200-i);
          const b=el('[data-eval]');
          const sid=b.dataset.eval;
          b.click();
          el('#f-overall').value='A';
          await measure('人事評価を保存',()=>el('#modal-submit').click(),()=>el('#modal.hidden') && !el('[data-eval="'+sid+'"]'));
        }
      }
      return samples;
    });
    assert.deepEqual(errors,[]);
    const slow=[];
    for (const [name, samples] of Object.entries(times)) {
      const sorted=[...samples].sort((a,b)=>a-b);
      const median=sorted[Math.floor(sorted.length/2)], max=sorted.at(-1);
      console.log(name, median, max, samples.join(','));
      if(median>200 || max>500) slow.push(name);
    }
    if(slow.length) { console.error('要確認（中央値200ms超または最大500ms超）',slow);process.exitCode=1; }
  } finally { await browser.close(); }
}
check().catch(e=>{ console.error(e); process.exitCode=1; });
