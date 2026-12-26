'use strict';
const assert = require('node:assert/strict');
const { chromium, webkit } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const os = require('node:os');
const http = require('node:http');
const { once } = require('node:events');
const root = path.resolve(__dirname, '..');
const api = 'http://127.0.0.1:18080';
const site = api;
const dir = fs.mkdtempSync(path.join(os.tmpdir(),'aether-browser-'));
const delay = ms => new Promise(r=>setTimeout(r,ms));
async function request(route,token,body) {
  const res = await fetch(api+route,{method:body===undefined?'GET':'POST',
    headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},
    body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(5000)});
  return {status:res.status,data:await res.json()};
}
async function ready() {
  for(let i=0;i<100;i++) {
    try{if((await request('/health')).status===200)return;}catch{}
    await delay(100);
  }
  throw Error('API did not start');
}
const staticServer = http.createServer((req,res)=>{
  const p = new URL(req.url,site).pathname;
  if(p==='/' || p==='/index.html'){res.setHeader('Content-Type','text/html; charset=utf-8');res.end(fs.readFileSync(path.join(root,'index.html')));return;}
  if(p==='/version.json'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({version:3063}));return;}
  res.writeHead(404);res.end();
});
const server = spawn(process.execPath,['server.js'],{cwd:root,env:{...process.env,DATABASE_URL:'',PORT:'18080',DATA_DIR:dir,AUTH_SECRET:'browser-ci-only'},stdio:'inherit'});
const baseChar = {name:'銀月奧丁',classId:'vanguard',gender:'m',lv:2,gold:612,exp:10,mapId:'town',inventory:[],stats:{str:10,dex:10,con:10,int:10,wis:10,cha:10}};
function roster(char){return {__isRoster:true,characters:[char],activeCharSlot:0,save:char};}
async function login(page,user,pass) {
  await page.locator('#gateTabLogin').click();
  await page.locator('#gateUser').fill(user);
  await page.locator('#gatePass').fill(pass);
  await page.locator('#gateSubmitBtn').click();
}
async function openAccount(page) {
  if(await page.locator('#noticeConfirmBtn').isVisible()) await page.locator('#noticeConfirmBtn').click();
  if(await page.locator('#btnAccount').isVisible()) await page.locator('#btnAccount').click();
  else {
    await page.locator('#bdBtnMore').click();
    await page.locator('[data-mm="account"]').click();
  }
  await page.locator('#btnAcctSaveNow').waitFor({state:'visible',timeout:15000});
}
async function freshContext(browser, mobile, seed) {
  const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1280,height:900},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'});
  await context.route('**/*',r=>{const url=new URL(r.request().url());return ['127.0.0.1','localhost'].includes(url.hostname)?r.continue():r.abort();});
  await context.addInitScript(({url,seed})=>{
    window.__heroFrameDraws=0;
    const original=CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage=function(...args){
      if(args.length===9 && args[0] instanceof HTMLImageElement && Math.abs(args[4]*3-args[0].naturalHeight)<.01 && (Math.abs(args[3]*4-args[0].naturalWidth)<.01||Math.abs(args[3]*3-args[0].naturalWidth)<.01))window.__heroFrameDraws++;
      return original.apply(this,args);
    };
    localStorage.setItem('aether_mmo_cfg_v1',JSON.stringify({url,channel:1}));
    if(seed && !localStorage.getItem('aether_realms_accounts_v1')) {
      localStorage.setItem('aether_realms_accounts_v1',JSON.stringify(seed));
      localStorage.setItem('aether_realms_last_acct_v1',Object.keys(seed)[0]);
    }
  },{url:'ws://127.0.0.1:18080',seed});
  const page=await context.newPage();
  page.on('pageerror',e=>console.log('Browser error:',e.message));
  page.on('dialog',d=>d.dismiss());
  await page.goto(site,{waitUntil:'domcontentloaded',timeout:60000});
  await page.locator('#arUpdateOverlay').waitFor({state:'hidden',timeout:20000});
  if(await page.locator('#noticeConfirmBtn').isVisible())await page.locator('#noticeConfirmBtn').click();
  // The intro CTA is intentionally animated. Freeze CSS animation only in the test.
  await page.addStyleTag({content: '* { animation: none !important; transition: none !important; }'});
  await page.locator('#arBtnEnterGame').click();
  await page.locator('#arTitleScreen').waitFor({state:'hidden',timeout:20000});
  await page.locator('#gateSubmitBtn').waitFor({state:'visible',timeout:20000});
  return {context,page};
}
async function exercise(engine,mobile,label) {
  const user='ci_'+label,pass='browser-ci-pass';
  const reg=await request('/api/auth/register',null,{username:user,password:pass});
  assert.equal(reg.status,201);
  const token=reg.data.token;
  const saved=await request('/api/character',token,{data:roster(baseChar),expectedUpdatedAt:null});
  assert.equal(saved.status,200);
  const browser=await engine.launch({headless:true});
  try {
    const stale={...baseChar,lv:1,gold:120};
    const {context,page}=await freshContext(browser,mobile,{[user]:{passHash:'obsolete',characters:[stale],save:stale,activeCharSlot:0}});
    try {
      await login(page,user,pass);
      await page.locator('#charSelectScreen').waitFor({state:'visible',timeout:20000});
      await page.locator('#csInfoLv').waitFor({state:'visible'});
      assert.match(await page.locator('#csInfoLv').innerText(),/Lv\.2/);
      const stored=await page.evaluate(u=>JSON.parse(localStorage.getItem('aether_realms_accounts_v1'))[u],user);
      assert.equal(stored.characters[0].gold,612);
      assert.equal(stored.cloudRecoveryBackup.characters[0].gold,120);
      await page.locator('#csBtnEnter').click();
      await page.locator('#gameHud').waitFor({state:'visible',timeout:20000});
      if(await page.locator('#noticeConfirmBtn').isVisible()) await page.locator('#noticeConfirmBtn').click();
      assert.match(await page.locator('#hudGold').innerText(),/612/);
      await page.waitForFunction(()=>window.__heroFrameDraws>3,{},{timeout:15000});
      console.log(label+': directional sprite frames drawn in real game canvas');
      await page.locator('#cameraZoomIn').click();
      assert.equal(await page.locator('#cameraZoomReset').innerText(),'110%');
      await page.locator('#cameraZoomOut').click();
      assert.equal(await page.locator('#cameraZoomReset').innerText(),'100%');
      await page.locator('#cameraZoomOut').click();
      assert.equal(await page.locator('#cameraZoomReset').innerText(),'90%');
      await page.locator('#cameraZoomReset').click();
      assert.equal(await page.locator('#cameraZoomReset').innerText(),'100%');
      assert.equal(await page.evaluate(()=>localStorage.getItem('aether_camera_zoom_v2')),'1');
      console.log(label+': zoom controls and saved preference passed');
      const posted=page.waitForResponse(r=>r.url()===api+'/api/character'&&r.request().method()==='POST'&&r.status()===200,{timeout:40000});
      await openAccount(page);
      await page.locator('#btnAcctSaveNow').click();
      const ack=await posted;
      assert.equal((await ack.json()).ok,true);
      const latest=await request('/api/character',token);
      assert.equal(latest.data.character.characters[0].lv,2);
      assert.equal(latest.data.character.characters[0].gold,612);
      // Freeze the first client before opening the competing device. Its 20s
      // autosave can otherwise advance the revision during slow mobile startup.
      await context.close();
      const {context:other,page:otherPage}=await freshContext(browser,mobile,null);
      let competingRevision;
      try {
        await login(otherPage,user,pass);
        await otherPage.locator('#charSelectScreen').waitFor({state:'visible',timeout:20000});
        await otherPage.locator('#csBtnEnter').click();
        await otherPage.locator('#gameHud').waitFor({state:'visible',timeout:20000});
        if(await otherPage.locator('#noticeConfirmBtn').isVisible()) await otherPage.locator('#noticeConfirmBtn').click();
        // Hold the second device's writes at the network boundary so the
        // external update wins deterministically, even if an autosave starts.
        let releaseWrites;
        const hold = new Promise(r=>{releaseWrites=r;});
        await other.route(api+'/api/character',async r=>{
          if(r.request().method()==='POST') await hold;
          await r.continue();
        });
        competingRevision=(await request('/api/character',token)).data.updatedAt;
        const bumped=await request('/api/character',token,{data:roster({...baseChar,lv:3,gold:700}),expectedUpdatedAt:competingRevision});
        assert.equal(bumped.status,200);
        const rejected=otherPage.waitForResponse(r=>r.url()===api+'/api/character'&&r.request().method()==='POST'&&r.status()===409,{timeout:40000});
        releaseWrites();
        await openAccount(otherPage);
        await otherPage.locator('#btnAcctSaveNow').click();
        await rejected;
        const final=await request('/api/character',token);
        assert.equal(final.data.character.characters[0].lv,3);
        assert.equal(final.data.character.characters[0].gold,700);
      } finally {await other.close();}
    } finally {await context.close();}
  } finally {await browser.close();}
  console.log(label+': real browser login, stale local cache recovery, save and cross-device conflict passed');
}
(async()=>{
  try {
    await ready();
    await exercise(chromium,false,'desktop');
    await exercise(webkit,true,'mobile');
  } finally {
    staticServer.close();
    if(server.exitCode===null){const done=once(server,'exit');server.kill();await done;}
    fs.rmSync(dir,{recursive:true,force:true});
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
