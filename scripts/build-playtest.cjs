'use strict';
require('./apply-combat-ai.cjs');
require('./apply-talent-tree.cjs');
require('./apply-world-visuals.cjs');
require('./apply-rune-world.cjs');
require('./apply-hero-animation.cjs');
require('./apply-camera-world.cjs');
// Build only on the isolated preview branch. No production data or secrets.
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const htmlPath=path.join(root,'index.html'), serverPath=path.join(root,'server.js');
let html=fs.readFileSync(htmlPath,'utf8'), server=fs.readFileSync(serverPath,'utf8');
function replace(src,a,b){if(src.split(a).length!==2)throw Error('Preview anchor: '+a);return src.replace(a,b);}
html=replace(html,"const CLOUD_BASE_FALLBACK = 'https://aether-realms-v2.onrender.com';","const CLOUD_BASE_FALLBACK = location.origin;");
html=replace(html,"const DEFAULT_MMO_URL = 'wss://aether-realms-v2.onrender.com';","const DEFAULT_MMO_URL = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host;");
html=replace(html,"  function getMmoHttpBase() {","  function getMmoHttpBase() { return location.origin; }\n  function getUnusedProductionMmoHttpBase() {");
html=replace(html,"    const cleanUrl = String(url || '').trim();","    const cleanUrl = DEFAULT_MMO_URL;");
html=replace(html,"    const _saved = JSON.parse(localStorage.getItem(MMO_KEY) || 'null');","    const _saved = null; // Never reuse saved server addresses in preview.");
html=replace(html,"<h1>星界紀元</h1>","<h1>星界紀元</h1><div style=\"color:#fde68a;font-size:14px;margin:10px 0\">獨立試玩服・進度可能重置，請使用新帳號</div>");
html=replace(html,"await navigator.serviceWorker.register('./sw.js', { scope: './' });","/* Preview deliberately disables service-worker caching. */");
for(const m of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)){if(m[1].trim())new vm.Script(m[1]);}
const guard = "if (reqUrl === '/health' || reqUrl === '/') {";
server=replace(server,guard,`if (req.method === 'GET' || req.method === 'HEAD') {
    if (reqUrl === '/' || reqUrl === '/index.html') {
      res.setHeader('Content-Type','text/html; charset=utf-8');
      res.setHeader('Cache-Control','no-store');
      res.setHeader('Content-Security-Policy',"connect-src 'self' wss://aether-realms-playtest-20261226.onrender.com; object-src 'none'; base-uri 'self'; frame-ancestors 'none'");
      if(req.method==='HEAD'){res.end();return;}
      res.end(fs.readFileSync(path.join(__dirname,'index.html'))); return;
    }
    if (reqUrl === '/version.json') {
      res.setHeader('Content-Type','application/json');
      res.setHeader('Cache-Control','no-store');
      res.end(JSON.stringify({version:3063})); return;
    }
    // Only explicit public asset extensions in the project root or media directory.
    if (/^\\/(?:media\\/)?[a-zA-Z0-9_.-]+\\.(?:png|jpe?g|webp|gif|mp4|mp3|ogg|webmanifest)$/i.test(reqUrl)) {
      const file=path.join(__dirname,reqUrl.slice(1));
      try {
        const info=fs.statSync(file), actual=fs.realpathSync(file);
        if(info.isFile() && actual.startsWith(__dirname+path.sep)) {
          const mime={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',gif:'image/gif',mp4:'video/mp4',mp3:'audio/mpeg',ogg:'audio/ogg',webmanifest:'application/manifest+json'};
          res.setHeader('Content-Type',mime[path.extname(file).slice(1).toLowerCase()]);
          res.setHeader('Content-Length',info.size);
          if(req.method==='HEAD'){res.end();return;}
          fs.createReadStream(file).pipe(res); return;
        }
      } catch {}
    }
  }
  if (reqUrl === '/health') {`);
server=replace(server,"const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));","if (process.env.DATABASE_URL) throw new Error('Preview must not use external database');\nconst DATA_DIR = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'aether-preview-'));");
new vm.Script(server);
fs.writeFileSync(htmlPath,html);
fs.writeFileSync(serverPath,server);
console.log('Preview build validated; separate temporary storage and same-origin game server.');
