'use strict';
const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');
const hp=path.join(__dirname,'../index.html'),sp=path.join(__dirname,'../server.js');let html=fs.readFileSync(hp,'utf8'),server=fs.readFileSync(sp,'utf8');
const ops=[
  [
    "  function drawChibi4Dir(c, x, y,",
    "  // Cosmetic-only gear data; never grants inventory or combat stats.\n  function gearVisual(equip) {\n    const result={};\n    for(const slot of ['weapon','helmet','armor','cloak']){\n      const item=equip?.[slot];\n      if(!item)continue;\n      const rarity=['common','fine','rare','legend'].includes(item.rarity)?item.rarity:'common';\n      const enhance=Math.max(0,Math.min(15,Math.floor(Number(item.enh||item.enhance)||0)));\n      result[slot]={rarity,enhance};\n    }\n    return result;\n  }\n  function gearVisualPalette(rarity){\n    return ({common:'#b6b3a5',fine:'#74be8c',rare:'#74baff',legend:'#ffd16a'})[rarity]||'#b6b3a5';\n  }\n  function drawGearVisual(c,x,y,clsId,facing,walk,swing,gear,scale=1){\n    if(!gear||!Object.keys(gear).length)return;\n    c.save();c.translate(x,y);c.scale(scale,scale);\n    const flip=facing==='left'?-1:1, bob=walk>0.01?-Math.abs(Math.sin(walk*8))*4:Math.sin(globalTime*2.8)*1.1;\n    c.translate(0,bob);\n    if(gear.cloak){\n      c.save();c.globalAlpha=.8;c.fillStyle=gearVisualPalette(gear.cloak.rarity);\n      c.beginPath();c.moveTo(-10,-34);c.quadraticCurveTo(-21,-21,-20+Math.sin(globalTime*5)*3,-5);c.lineTo(-9,-10);c.lineTo(-3,-30);c.closePath();c.fill();c.restore();\n    }\n    if(gear.armor){\n      c.strokeStyle=gearVisualPalette(gear.armor.rarity);c.lineWidth=2.4;\n      for(const side of [-1,1]){c.beginPath();c.moveTo(side*6,-36);c.lineTo(side*12,-32);c.lineTo(side*10,-27);c.stroke();}\n      c.beginPath();c.moveTo(-8,-19);c.lineTo(8,-19);c.stroke();\n    }\n    if(gear.helmet){\n      c.strokeStyle=gearVisualPalette(gear.helmet.rarity);c.lineWidth=2.5;\n      c.beginPath();c.ellipse(0,-48,10,4.5,0,Math.PI,Math.PI*2);c.stroke();\n      c.fillStyle=c.strokeStyle;c.beginPath();c.moveTo(-9,-49);c.lineTo(-12,-55);c.lineTo(-5,-50);c.closePath();c.fill();\n      c.beginPath();c.moveTo(9,-49);c.lineTo(12,-55);c.lineTo(5,-50);c.closePath();c.fill();\n    }\n    if(gear.weapon){\n      const w=gear.weapon,col=gearVisualPalette(w.rarity);\n      const key=getEquipSpriteKey('weapon',{rarity:w.rarity,classId:clsId});\n      const angle=(swing>0?Math.sin(Math.min(1,swing/.24)*Math.PI)*1.1:0)*flip;\n      c.save();c.translate(flip*20,-22);c.rotate(angle+flip*.22);\n      if(w.rarity==='legend'||w.enhance>=5){c.shadowColor=col;c.shadowBlur=7+Math.min(w.enhance,12);}\n      if(spriteReady(key)){const im=SPRITES[key],h=35,ww=h*im.naturalWidth/Math.max(1,im.naturalHeight);c.drawImage(im,-ww/2,-h/2,ww,h);}\n      else {c.strokeStyle=col;c.lineWidth=4;c.beginPath();c.moveTo(0,8);c.lineTo(0,-22);c.stroke();c.strokeStyle='#e8d3a0';c.lineWidth=3;c.beginPath();c.moveTo(-6,0);c.lineTo(6,0);c.stroke();}\n      c.restore();\n    }\n    c.restore();\n  }\n\n  function drawChibi4Dir(c, x, y,"
  ],
  [
    "            if (player.tintHue) ctx.filter = 'none';\n          }\n          ctx.restore();",
    "            if (player.tintHue) ctx.filter = 'none';\n            if (!player.deadTimer && player.heroArtMode !== 'classic') drawGearVisual(ctx,0,0,player.classId,player.facing,player.walkAnim,player.swingAnim,gearVisual(player.equip),1.05);\n          }\n          ctx.restore();"
  ],
  [
    "rp.castAnim || 0, rp.castColor || '#f5d68a');\n          ctx.save();",
    "rp.castAnim || 0, rp.castColor || '#f5d68a');\n          drawGearVisual(ctx,pos.x,pos.y,rp.cls,rp.dir,rp.walkAnim,rp.swingAnim,rp.gear,0.96);\n          ctx.save();"
  ],
  [
    "          hairStyle: player.hairStyle || 'bow',\n          hairColor: player.hairColor || '#f472b6',\n          seedMobs:",
    "          hairStyle: player.hairStyle || 'bow',\n          hairColor: player.hairColor || '#f472b6',\n          gear: gearVisual(player.equip),\n          seedMobs:"
  ],
  [
    "        isMoving: !!player.isMoving,\n        isRunning: !!player.isRunning",
    "        isMoving: !!player.isMoving,\n        gear: gearVisual(player.equip),\n        isRunning: !!player.isRunning"
  ],
  [
    "      ex.name = data.name || ex.name;",
    "      ex.name = data.name || ex.name;\n      ex.gear = data.gear || {};"
  ],
  [
    "        castColor: '#f5d68a',\n        bubble: null",
    "        castColor: '#f5d68a',\n        gear: data.gear || {},\n        bubble: null"
  ],
  [
    "    player.swingAnim = 0.24;\n    player.comboStep",
    "    player.swingAnim = 0.24;\n    if(mmoStatus==='online')mmoSend({type:'action',kind:'swing',color:cls.color});\n    player.comboStep"
  ],
  [
    "    const pIso = gridToIso(player.gx, player.gy);\n    const tIso = t ? gridToIso(t.gx, t.gy) : pIso;",
    "    if(mmoStatus==='online')mmoSend({type:'action',kind:'cast',color:player.castColor});\n    const pIso = gridToIso(player.gx, player.gy);\n    const tIso = t ? gridToIso(t.gx, t.gy) : pIso;"
  ],
  [
    "    currentMapId = mapId;\n    portalCooldown = 2.0;",
    "    currentMapId = mapId;\n    const visited = normalizeVisitedMaps(player.visitedMaps, MAPS);\n    const firstVisit = !visited.includes(mapId);\n    player.visitedMaps = firstVisit ? [...visited,mapId] : visited;\n    if(firstVisit && gameStarted) toast('✦ 首次探索：'+map.name,'#fde68a');\n    portalCooldown = 2.0;"
  ],
  [
    "  function openMapModal() {",
    "  function normalizeVisitedMaps(raw,maps){\n    return [...new Set((Array.isArray(raw)?raw:[]).filter(id=>typeof id==='string'&&Object.prototype.hasOwnProperty.call(maps,id)))];\n  }\n  function openExplorationJournal(){\n    const visited=normalizeVisitedMaps(player.visitedMaps,MAPS);\n    const maps=Object.values(MAPS);\n    const groups=[['已探索',maps.filter(m=>visited.includes(m.id))],['尚未探索',maps.filter(m=>!visited.includes(m.id))]];\n    const rows=groups.map(([label,items])=>'<h4 style=\"margin:8px 0;color:#85510d\">'+label+'（'+items.length+'）</h4>'+items.map(m=>'<div class=\"list-row\"><div><b>'+m.name+'</b><div style=\"font-size:11px\">'+m.sub+'</div></div><span>'+(visited.includes(m.id)?'✓':'◇')+'</span></div>').join('')).join('');\n    openModal('✦ 九界探索誌','<div style=\"margin-bottom:10px\">探索進度 <b>'+visited.length+' / '+maps.length+'</b><div style=\"height:8px;background:#d9c7a0;border-radius:5px\"><div style=\"height:8px;background:#548a61;border-radius:5px;width:'+Math.round(100*visited.length/Math.max(1,maps.length))+'%\"></div></div></div>'+rows+'<button class=\"mini-btn\" id=\"journalBack\">返回傳送陣</button>',body=>body.querySelector('#journalBack')?.addEventListener('click',openMapModal));\n  }\n\n  function openMapModal() {"
  ],
  [
    "    openModal('🗺️ 星界傳送陣', html, (body) => {",
    "    openModal('🗺️ 星界傳送陣', '<button class=\"mini-btn amber\" id=\"openJournal\" style=\"width:100%;margin-bottom:8px\">✦ 九界探索誌</button>'+html, (body) => {\n      body.querySelector('#openJournal')?.addEventListener('click',openExplorationJournal);"
  ],
  [
    "      mapId: currentMapId || 'town',\n      updatedAt:",
    "      mapId: currentMapId || 'town',\n      visitedMaps: normalizeVisitedMaps(player.visitedMaps,MAPS),\n      updatedAt:"
  ],
  [
    "    player.name = data.name || '星辰旅人';\n    player.lv",
    "    player.name = data.name || '星辰旅人';\n    player.visitedMaps=normalizeVisitedMaps(data.visitedMaps,MAPS);\n    player.lv"
  ],
  [
    "        if (Math.hypot(gx - n.gx, gy - n.gy) < 0.9) { n.role === 'shop' ? openShopModal() : openFaithModal(); return; }",
    "        if (Math.hypot(gx-n.gx,gy-n.gy)<0.9) {\n          if(Math.hypot(player.gx-n.gx,player.gy-n.gy)>1.85){\n            if(autoQuest)stopAutoQuest();\n            player.moveTarget={gx:n.gx,gy:n.gy};\n            toast('靠近 '+n.name+' 後按對話','#fde68a');\n          }else if(n.role==='shop')openShopModal();\n          else if(n.role==='job')openJobNpcModal();\n          else if(n.role==='realm')openRealmNpcModal(n.realmId||'yggdrasil');\n          else openFaithModal();\n          return;\n        }"
  ]
];
const sop=[
  [
    "function publicState(p) {",
    "function sanitizeGearVisual(raw){\n  const result={};\n  if(!raw||typeof raw!=='object'||Array.isArray(raw))return result;\n  for(const slot of ['weapon','helmet','armor','cloak']){\n    const it=raw[slot];if(!it||typeof it!=='object')continue;\n    result[slot]={rarity:['common','fine','rare','legend'].includes(it.rarity)?it.rarity:'common',enhance:Math.max(0,Math.min(15,Math.floor(Number(it.enhance)||0)))};\n  }\n  return result;\n}\nfunction publicState(p) {"
  ],
  [
    "    hairStyle: p.hairStyle, hairColor: p.hairColor,",
    "    hairStyle: p.hairStyle, hairColor: p.hairColor,\n    gear: p.gear || {},"
  ],
  [
    "        hairColor: cleanText(msg.hairColor || '#f472b6', 16),",
    "        hairColor: cleanText(msg.hairColor || '#f472b6', 16),\n        gear: sanitizeGearVisual(msg.gear),"
  ],
  [
    "      p.isMoving = !!msg.isMoving; p.isRunning = !!msg.isRunning;",
    "      p.isMoving = !!msg.isMoving; p.isRunning = !!msg.isRunning;\n      if(msg.gear!==undefined)p.gear=sanitizeGearVisual(msg.gear);"
  ]
];
function apply(s,ops){for(const [a,b] of ops){if(s.split(a).length!==2)throw Error('World patch anchor: '+a.slice(0,100));s=s.replace(a,b);}return s;}
html=apply(html,ops);server=apply(server,sop);let parsed=0;for(const m of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)){if(m[1].trim()){new vm.Script(m[1]);parsed++;}}new vm.Script(server);
const check=(ok,label)=>{if(!ok)throw Error(label)};
const extract=(src,a,b)=>src.slice(src.indexOf(a),src.indexOf(b,src.indexOf(a)));
const vis=new Function(extract(html,'  function gearVisual(','  function drawGearVisual(')+';return {gearVisual,gearVisualPalette}')();
const clean=new Function(extract(server,'function sanitizeGearVisual(','function publicState(')+';return sanitizeGearVisual')();
const journal=new Function(extract(html,'  function normalizeVisitedMaps(','  function openExplorationJournal(')+';return normalizeVisitedMaps')();
const raw={weapon:{rarity:'legend',enh:99,gold:99999},helmet:{rarity:'bad'},random:{rarity:'legend'}};
const v=vis.gearVisual(raw);
check(v.weapon.enhance===15,'cap');check(v.helmet.rarity==='common','fallback');check(!v.random&&!v.weapon.gold,'only cosmetics');
check(clean({weapon:{rarity:'rare',enhance:-4,atk:9999}}).weapon.enhance===0,'server cap');
check(!clean({weapon:{rarity:'rare',atk:9999}}).weapon.atk,'no stats');check(Object.keys(clean(null)).length===0,'null');
check(vis.gearVisualPalette('legend')==='#ffd16a','palette');
check(JSON.stringify(journal(['town','town','bad','__proto__','meadow'],{town:{},meadow:{}}))==='["town","meadow"]','journal unique');
check(journal(null,{}).length===0,'old save');
fs.writeFileSync(hp,html);fs.writeFileSync(sp,server);console.log('Equipment and exploration: 9 checks passed; '+parsed+' inline scripts parsed');
