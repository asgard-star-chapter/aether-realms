'use strict';
const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');
const hp=path.join(__dirname,'../index.html');let html=fs.readFileSync(hp,'utf8');
const ops=[
  [
    "  function drawChibi4Dir(c, x, y, clsId, facing, walkAnim, swingAnim, hurtAnim, scale = 1, guardianId = 'none', castAnim = 0, castColor = '#fde047') {",
    "  // Actual directional sprite frames, rather than moving a single portrait.\n  const HERO_SHEET_PREFIX={vanguard:'vg',mage:'mage',ranger:'ranger',cleric:'cleric',assassin:'assassin',lancer:'lancer',berserker:'berserker',bard:'bard',druid:'druid'};\n  function heroFrame(cls,dir,walk,swing,cast,running){\n    const prefix=HERO_SHEET_PREFIX[cls];\n    if(!prefix)return null;\n    const row=dir==='up'?2:(dir==='left'||dir==='right'?1:0),flip=dir==='left'?-1:1;\n    if(cast>0||swing>0){\n      const duration=cast>0?.65:.24,remaining=cast>0?cast:swing;\n      const p=1-Math.max(0,Math.min(1,remaining/duration));\n      return {key:prefix+'_atk',cols:3,row,col:p<.3?0:p<.72?1:2,flip,state:cast>0?'cast':'attack',progress:p};\n    }\n    const moving=Number.isFinite(walk)&&walk>.01;\n    return {key:prefix+'_walk',cols:4,row,col:moving?Math.floor(walk/(Math.PI*.5))%4:1,flip,state:moving?(running?'run':'walk'):'idle',progress:0};\n  }\n  function heroArtPreference(mode,version){\n    // Preserve explicitly chosen new preferences; upgrade legacy portrait defaults.\n    if(mode==='classic')return 'classic';\n    if(mode==='painted'&&version===2)return 'painted';\n    return 'animated';\n  }\n  function renderHeroSheet(c,clsId,facing,walk,swing,hurt,cast,castColor,actor){\n    const frame=heroFrame(clsId,facing,walk,swing,cast,actor?.isRunning);\n    if(!frame||!spriteReady(frame.key))return false;\n    const im=SPRITES[frame.key],fw=im.naturalWidth/frame.cols,fh=im.naturalHeight/3;\n    const action=frame.state==='attack'||frame.state==='cast';\n    const bob=frame.state==='walk'||frame.state==='run'?Math.abs(Math.sin(walk))*2.4:0;\n    const lift=frame.state==='cast'?Math.sin(frame.progress*Math.PI)*3:0;\n    const lunge=frame.state==='attack'?Math.sin(frame.progress*Math.PI)*5:0;\n    if(frame.state==='cast'&&!actor?.hideSkillFx){\n      c.save();c.strokeStyle=/^#[0-9a-f]{6}$/i.test(castColor||'')?castColor:'#f5d68a';c.lineWidth=1.8;\n      c.globalAlpha=.4+Math.sin(frame.progress*Math.PI)*.5;\n      c.beginPath();c.ellipse(0,4,24,10,0,0,Math.PI*2);c.stroke();\n      c.setLineDash([4,5]);c.lineDashOffset=-globalTime*30;\n      c.beginPath();c.ellipse(0,4,30,13,0,0,Math.PI*2);c.stroke();c.restore();\n    }\n    c.save();\n    c.translate(facing==='left'?-lunge:facing==='right'?lunge:0,-bob-lift+(facing==='up'?-lunge*.4:facing==='down'?lunge*.4:0));\n    c.scale(frame.flip,1);\n    if(hurt>0)c.filter='brightness(1.5)';\n    const h=action?74:68,w=h*fw/fh;\n    c.imageSmoothingEnabled=true;\n    c.drawImage(im,frame.col*fw,frame.row*fh,fw,fh,-w/2,-h+9,w,h);\n    c.restore();\n    return true;\n  }\n\n  function drawChibi4Dir(c, x, y, clsId, facing, walkAnim, swingAnim, hurtAnim, scale = 1, guardianId = 'none', castAnim = 0, castColor = '#fde047', actor = null) {"
  ],
  [
    "    const cls = CLASSES[clsId];\n    c.save();\n    c.translate(x, y);",
    "    const cls = CLASSES[clsId] || CLASSES.vanguard;\n    const artMode=actor?.heroArtMode || 'animated';\n    const defeated=!!actor?.deadTimer;\n    c.save();\n    c.translate(x, y);"
  ],
  [
    "    // AI Hand-Painted Korean Chibi Hero Sprite (all 9 playable classes)",
    "    if(artMode==='animated'&&!defeated&&renderHeroSheet(c,clsId,facing,walkAnim,swingAnim,hurtAnim,castAnim,castColor,actor)){c.restore();return;}\n\n    // AI Hand-Painted Korean Chibi Hero Sprite (all 9 playable classes)"
  ],
  [
    "if (player.heroArtMode !== 'classic' && spriteReady(_hKey) && !(player.deadTimer > 0 && scale >= 1.0))",
    "if (artMode !== 'classic' && spriteReady(_hKey) && !defeated)"
  ],
  [
    "    if (player.deadTimer > 0 && scale >= 1.0) {",
    "    if (defeated) {"
  ],
  [
    "const gyGhost = -48 - (2.4 - player.deadTimer)",
    "const gyGhost = -48 - (2.4 - actor.deadTimer)"
  ],
  [
    "player.hurtAnim, 1.05, player.guardian, player.castAnim, player.castColor);",
    "player.hurtAnim, 1.05, player.guardian, player.castAnim, player.castColor, player);"
  ],
  [
    "rp.castAnim || 0, rp.castColor || '#f5d68a');",
    "rp.castAnim || 0, rp.castColor || '#f5d68a', {heroArtMode:'animated',isRunning:rp.isRunning,hideSkillFx:player.hideSkillFx});"
  ],
  [
    "sc, player.guardian || 'none', cast, castCol);",
    "sc, player.guardian || 'none', cast, castCol, player);"
  ],
  [
    "heroArtMode: (player.heroArtMode === 'classic' ? 'classic' : 'painted'),",
    "heroArtMode: heroArtPreference(player.heroArtMode,2),\n      heroArtVersion:2,"
  ],
  [
    "player.heroArtMode = (data.heroArtMode === 'classic' ? 'classic' : 'painted');",
    "player.heroArtMode = heroArtPreference(data.heroArtMode,data.heroArtVersion);"
  ],
  [
    "            <button id=\"ccHeroPaintedBtn\"",
    "            <button id=\"ccHeroAnimatedBtn\" type=\"button\" class=\"mini-btn ${(!player.heroArtMode || player.heroArtMode==='animated')?'amber':''}\" style=\"padding:4px 8px;font-size:11px\">⚔ 動態角色</button>\n            <button id=\"ccHeroPaintedBtn\""
  ],
  [
    "player.heroArtMode !== 'classic' ? 'amber' : ''",
    "player.heroArtMode === 'painted' ? 'amber' : ''"
  ],
  [
    "player.heroArtMode !== 'classic' ? 'font-weight:900;'",
    "player.heroArtMode === 'painted' ? 'font-weight:900;'"
  ],
  [
    ">✨ 手繪 WebP</button>",
    ">✨ 手繪立繪</button>"
  ],
  [
    "    document.getElementById('ccHeroPaintedBtn')?.addEventListener",
    "    document.getElementById('ccHeroAnimatedBtn')?.addEventListener('click',()=>{\n      player.heroArtMode='animated';if(currentAccount)saveCurrentAccount(true);openAppearanceModal(tab,pCls);\n    });\n    document.getElementById('ccHeroPaintedBtn')?.addEventListener"
  ],
  [
    "    player.castColor = sk.color;\n    const t = entities.find",
    "    player.castColor = sk.color;\n    if(mmoStatus==='online')mmoSend({type:'action',kind:'cast',color:sk.color});\n    const t = entities.find"
  ],
  [
    "    player.isMoving = Math.hypot(player.gx - _motionStartX, player.gy - _motionStartY) > 0.001;",
    "    const actualSpeed=Math.hypot(player.gx-_motionStartX,player.gy-_motionStartY)/Math.max(dt,.001);\n    player.isMoving = actualSpeed > 0.04;\n    player.isRunning = player.isMoving && actualSpeed>4.3;"
  ]
];
for(const [a,b] of ops){if(html.split(a).length!==2)throw Error('Hero animation patch anchor: '+a.slice(0,100));html=html.replace(a,b);}
let n=0;for(const m of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)){if(m[1].trim()){new vm.Script(m[1]);n++;}}
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
const src=html.slice(html.indexOf('  const HERO_SHEET_PREFIX='),html.indexOf('  function renderHeroSheet('));
const {heroFrame,heroArtPreference,HERO_SHEET_PREFIX}=new Function(src+';return {heroFrame,heroArtPreference,HERO_SHEET_PREFIX}')();
for(const prefix of Object.values(HERO_SHEET_PREFIX)){check(html.includes(prefix+'_walk: "data:image/'),'walk sheet');check(html.includes(prefix+'_atk: "data:image/'),'attack sheet');}
check(heroFrame('mage','up',0,0,0,false).row===2,'back');
check(heroFrame('mage','left',2,0,0,false).flip===-1,'left');
check(heroFrame('mage','right',2,0,0,false).col!==heroFrame('mage','right',4,0,0,false).col,'walk frames');
check(heroFrame('mage','down',0,.24,0,false).col===0,'attack windup');
check(heroFrame('mage','down',0,.02,0,false).col===2,'attack recovery');
check(heroFrame('mage','up',0,.1,.5,false).state==='cast','casting priority');
check(heroFrame('mage','down',2,0,0,true).state==='run','running');
check(heroArtPreference('painted',undefined)==='animated','legacy migration');
check(heroArtPreference('painted',2)==='painted','painted preference');
check(heroArtPreference('classic',2)==='classic','classic preference');
fs.writeFileSync(hp,html);console.log('Hero animation: 28 checks passed; '+n+' inline scripts parsed');
