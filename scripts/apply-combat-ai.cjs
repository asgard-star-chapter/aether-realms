'use strict';
const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');
const file=path.join(__dirname,'../index.html');let html=fs.readFileSync(file,'utf8');
const ops=[
  [
    "function walkSegmentClear(map, ax, ay, bx, by, allowMaskEscape = false)",
    "function walkSegmentClear(map, ax, ay, bx, by, allowMaskEscape = false, radius = 0.36)"
  ],
  [
    "    resolveWorldCollisions(probeStart, map, 0.36);",
    "    resolveWorldCollisions(probeStart, map, radius);"
  ],
  [
    "      resolveWorldCollisions(probe, map, 0.36);",
    "      resolveWorldCollisions(probe, map, radius);"
  ],
  [
    "function findGroundRoute(map, ax, ay, gx, gy, maxNodes = 320)",
    "function findGroundRoute(map, ax, ay, gx, gy, maxNodes = 320, radius = 0.36)"
  ],
  [
    "walkSegmentClear(map, ax, ay, gx, gy, startBlocked)",
    "walkSegmentClear(map, ax, ay, gx, gy, startBlocked, radius)"
  ],
  [
    "walkSegmentClear(map,node.x,node.y,gx,gy)",
    "walkSegmentClear(map,node.x,node.y,gx,gy,false,radius)"
  ],
  [
    "walkSegmentClear(map,node.x,node.y,x,y,escape)",
    "walkSegmentClear(map,node.x,node.y,x,y,escape,radius)"
  ],
  [
    "walkSegmentClear(map,node.x,node.y,x,node.y,escape)",
    "walkSegmentClear(map,node.x,node.y,x,node.y,escape,radius)"
  ],
  [
    "walkSegmentClear(map,node.x,node.y,node.x,y,escape)",
    "walkSegmentClear(map,node.x,node.y,node.x,y,escape,radius)"
  ],
  [
    "  let hitStopTimer = 0;",
    "  // Client-side combat AI. Shared rewards remain subject to server handling.\n  let mobRouteBudget = 0;\n  function monsterIntent(m, p) {\n    const dist = Math.hypot(p.gx-m.gx,p.gy-m.gy);\n    const homeDist = Math.hypot(m.gx-m.homeX,m.gy-m.homeY);\n    const aggro = m.isBoss ? 10 : 4.2;\n    const leash = m.isBoss ? 18 : 9;\n    if (m.aiState === 'return' && homeDist > 0.65) return 'return';\n    if (homeDist > leash || (m.aiState === 'chase' && dist > aggro*1.65)) return 'return';\n    if (dist <= aggro || (m.aiState === 'chase' && dist <= aggro*1.65)) return 'chase';\n    return 'wander';\n  }\n  function monsterStep(m,map,gx,gy,speed,dt,allowRoute=true) {\n    const dx=gx-m.gx,dy=gy-m.gy,dist=Math.hypot(dx,dy);\n    if(dist < 0.04 || speed <= 0) return false;\n    const radius=m.isBoss?0.65:0.34, escape=!isWalkablePreBg(map,m.gx,m.gy);\n    const amount=Math.min(dist,speed*dt);\n    const tryStep=(x,y)=>{\n      const dd=Math.hypot(x-m.gx,y-m.gy);\n      if(dd<0.001)return false;\n      const nx=m.gx+(x-m.gx)/dd*Math.min(dd,amount);\n      const ny=m.gy+(y-m.gy)/dd*Math.min(dd,amount);\n      if(!walkSegmentClear(map,m.gx,m.gy,nx,ny,escape,radius))return false;\n      m.facing=getFacingFromDelta(nx-m.gx,ny-m.gy);m.gx=nx;m.gy=ny;return true;\n    };\n    if(tryStep(gx,gy)){m.navPoints=null;return true;}\n    if(allowRoute && (m.navDelay||0)<=0 && mobRouteBudget>0) {\n      mobRouteBudget--;\n      m.navDelay=0.85;\n      m.navPoints=findGroundRoute(map,m.gx,m.gy,gx,gy,100,radius);\n    }\n    if(m.navPoints) {\n      while(m.navPoints.length && Math.hypot(m.navPoints[0].gx-m.gx,m.navPoints[0].gy-m.gy)<0.12)m.navPoints.shift();\n      if(m.navPoints.length && tryStep(m.navPoints[0].gx,m.navPoints[0].gy))return true;\n    }\n    for(const angle of [0.55,-0.55,1.05,-1.05]) {\n      const a=Math.atan2(dy,dx)+angle;\n      if(tryStep(m.gx+Math.cos(a)*amount,m.gy+Math.sin(a)*amount))return true;\n    }\n    return false;\n  }\n  function advanceMonsterWindup(m,dt,canHit) {\n    if(!(m.windup>0))return false;\n    m.windup=Math.max(0,m.windup-dt);\n    if(m.windup>0)return false;\n    m.atkCd=m.isBoss?(m.enraged?0.78:1.05):1.35;\n    return !!canHit;\n  }\n\n  let hitStopTimer = 0;"
  ],
  [
    "    // Monsters AI\n    for (const m of entities) {\n      m.bob += dt * 4.5;\n      if (m.hurtFlash > 0) m.hurtFlash -= dt;\n      if (m.atkCd > 0) m.atkCd -= dt;\n      if (m.slow > 0) m.slow -= dt;\n      if (m.stun > 0) { m.stun -= dt; continue; }\n\n      const dist = Math.hypot(player.gx - m.gx, player.gy - m.gy);\n      const spd = m.spd * (m.slow > 0 ? 0.5 : 1);\n      if (dist < (m.isBoss ? 10 : 4.2)) {\n        m.facing = getFacingFromDelta(player.gx - m.gx, player.gy - m.gy);\n        if (dist > m.r + 0.65) {\n          m.gx += ((player.gx - m.gx) / dist) * spd * dt;\n          m.gy += ((player.gy - m.gy) / dist) * spd * dt;\n        } else if (m.atkCd <= 0) { m.atkCd = m.isBoss ? (m.enraged ? 0.78 : 1.05) : 1.35; damagePlayer(Math.round(m.atk * getLevelDiffMeta(player.lv, m.lv).dmgMult)); }\n        if (m.isBoss) {\n          m.bossSkillCd -= dt;\n          if (m.bossSkillCd <= 0) {\n            m.bossSkillCd = m.enraged ? 2.0 : 2.8;\n            effects.push({ kind: 'telegraph', gx: player.gx, gy: player.gy, r: m.enraged ? 2.4 : 2.1, dmg: m.atk * (m.enraged ? 1.85 : 1.65), life: 0.95, maxLife: 0.95, trig: false });\n            AudioFX.bossRoar();\n          }\n        }\n      } else {\n        m.wanderTimer -= dt;\n        if (m.wanderTimer <= 0) { m.wanderTimer = 1.6 + Math.random() * 2; m.wanderAngle = Math.random() * Math.PI * 2; }\n        const nx = m.gx + Math.cos(m.wanderAngle) * spd * 0.35 * dt;\n        const ny = m.gy + Math.sin(m.wanderAngle) * spd * 0.35 * dt;\n        if (Math.hypot(nx - m.homeX, ny - m.homeY) < 2.6) { m.gx = nx; m.gy = ny; }\n      }\n      resolveWorldCollisions(m, map, m.isBoss ? 0.65 : 0.34);\n      for (let oi = 0; oi < entities.length; oi++) {\n        const om = entities[oi];\n        if (om === m || om.hp <= 0) continue;\n        const sep = (m.isBoss || om.isBoss) ? 0.95 : 0.56;\n        const sdx = m.gx - om.gx, sdy = m.gy - om.gy;\n        const sd = Math.hypot(sdx, sdy);\n        if (sd > 0.001 && sd < sep) {\n          const push = (sep - sd) * 0.25;\n          m.gx += (sdx / sd) * push;\n          m.gy += (sdy / sd) * push;\n        }\n      }\n    }\n",
    "    // Monsters AI: local encounter states, obstacle-aware movement and dodgeable hits.\n    mobRouteBudget=2;\n    for (const m of entities) {\n      if(m.hp<=0)continue;\n      m.bob += dt * 4.5;\n      m.navDelay=Math.max(0,(m.navDelay||0)-dt);\n      if (m.hurtFlash > 0) m.hurtFlash -= dt;\n      if (m.atkCd > 0) m.atkCd -= dt;\n      if (m.slow > 0) m.slow -= dt;\n      if (m.stun > 0) { m.stun -= dt; m.windup=0; continue; }\n      if(!Number.isFinite(m.homeX)||!Number.isFinite(m.homeY)){m.homeX=m.gx;m.homeY=m.gy;}\n      const state=monsterIntent(m,player);\n      if(state!==m.aiState){m.navPoints=null;m.navDelay=0;}\n      m.aiState=state;\n      const dist=Math.hypot(player.gx-m.gx,player.gy-m.gy);\n      const spd=m.spd*(m.slow>0?0.5:1);\n      const reach=m.r+0.65;\n      const inReach=dist<=reach+0.12;\n      const sight=inReach && walkSegmentClear(map,m.gx,m.gy,player.gx,player.gy,false,0);\n      if(state==='chase') {\n        m.facing=getFacingFromDelta(player.gx-m.gx,player.gy-m.gy);\n        if(m.windup>0){\n          if(advanceMonsterWindup(m,dt,inReach&&sight))\n            damagePlayer(Math.round(m.atk*getLevelDiffMeta(player.lv,m.lv).dmgMult));\n        } else if(inReach&&sight && m.atkCd<=0) {\n          m.windup=m.isBoss?0.46:0.34;\n        } else if(!inReach || !sight) {\n          monsterStep(m,map,player.gx,player.gy,spd,dt);\n        }\n        if(m.isBoss) {\n          m.bossSkillCd-=dt;\n          if(m.bossSkillCd<=0){\n            m.bossSkillCd=m.enraged?2.0:2.8;\n            effects.push({kind:'telegraph',gx:player.gx,gy:player.gy,r:m.enraged?2.4:2.1,dmg:m.atk*(m.enraged?1.85:1.65),life:0.95,maxLife:0.95,trig:false});\n            AudioFX.bossRoar();\n          }\n        }\n      } else if(state==='return') {\n        m.windup=0;\n        monsterStep(m,map,m.homeX,m.homeY,spd*1.15,dt);\n      } else {\n        m.windup=0;\n        m.wanderTimer-=dt;\n        if(m.wanderTimer<=0){m.wanderTimer=1.6+Math.random()*2;m.wanderAngle=Math.random()*Math.PI*2;}\n        const nx=m.gx+Math.cos(m.wanderAngle)*spd*0.35*dt;\n        const ny=m.gy+Math.sin(m.wanderAngle)*spd*0.35*dt;\n        if(Math.hypot(nx-m.homeX,ny-m.homeY)<2.6)monsterStep(m,map,nx,ny,spd*0.35,dt,false);\n      }\n      resolveWorldCollisions(m,map,m.isBoss?0.65:0.34);\n      for(const om of entities){\n        if(om===m||om.hp<=0)continue;\n        const sep=m.isBoss||om.isBoss?0.95:0.56;\n        const dx=m.gx-om.gx,dy=m.gy-om.gy,sd=Math.hypot(dx,dy);\n        if(sd>0.001&&sd<sep){\n          const push=(sep-sd)*0.25,nx=m.gx+dx/sd*push,ny=m.gy+dy/sd*push;\n          if(walkSegmentClear(map,m.gx,m.gy,nx,ny,false,m.isBoss?0.65:0.34)){m.gx=nx;m.gy=ny;}\n        }\n      }\n    }\n"
  ],
  [
    "    const isWindup = (m.atkTimer > 0 && m.atkTimer < 0.36) || (m.telegraph > 0);",
    "    const isWindup = m.windup > 0 || (m.telegraph > 0);"
  ],
  [
    "    // Dynamic shadow shrinks/expands with jump height",
    "    if(m.windup>0){\n      const total=m.isBoss?0.46:0.34,progress=Math.max(0,Math.min(1,1-m.windup/total));\n      c.save();c.strokeStyle='#fb7185';c.lineWidth=2.5;\n      c.globalAlpha=0.55+progress*0.45;\n      c.beginPath();c.ellipse(0,4,pr+9,(pr+9)*0.48,0,-Math.PI/2,-Math.PI/2+Math.PI*2*progress);c.stroke();\n      c.fillStyle='#fecdd3';c.font='bold 13px sans-serif';c.textAlign='center';c.fillText('!',0,-pr-17);c.restore();\n    }\n    // Dynamic shadow shrinks/expands with jump height"
  ]
];
for(const [a,b] of ops){if(html.split(a).length!==2)throw Error('Combat patch anchor: '+a.slice(0,100));html=html.replace(a,b);}
let parsed=0;for(const m of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)){if(m[1].trim()){new vm.Script(m[1]);parsed++;}}
const logic=html.slice(html.indexOf('  // Client-side combat AI.'),html.indexOf('  let hitStopTimer = 0;'));
const check=(ok,label)=>{if(!ok)throw Error(label)};
const make=new Function('isWalkablePreBg','walkSegmentClear','findGroundRoute','getFacingFromDelta',logic+';return {monsterIntent,monsterStep,advanceMonsterWindup,setBudget:n=>mobRouteBudget=n}');
const ai=make(()=>true,(_m,a,b,c,d)=>!(a<2&&c>=2),()=>null,()=> 'right');
const m={gx:0,gy:0,homeX:0,homeY:0,r:.3,atkCd:0};
check(ai.monsterIntent(m,{gx:3,gy:0})==='chase','aggro');
m.aiState='chase';check(ai.monsterIntent(m,{gx:6,gy:0})==='chase','hysteresis');
check(ai.monsterIntent(m,{gx:10,gy:0})==='return','disengage');
m.gx=10;check(ai.monsterIntent(m,{gx:10,gy:0})==='return','leash');
m.aiState='return';m.gx=5;check(ai.monsterIntent(m,{gx:5,gy:0})==='return','return persists');
m.gx=0;check(ai.monsterStep(m,{},1,0,2,.1)&&Math.abs(m.gx-.2)<1e-6,'movement');
m.gx=1.95;ai.setBudget(1);ai.monsterStep(m,{},4,0,2,.1);check(m.gx<2,'no wall crossing');
m.windup=.34;check(!ai.advanceMonsterWindup(m,.2,true),'windup delay');check(!ai.advanceMonsterWindup(m,.2,false)&&m.atkCd===1.35,'dodge');
m.windup=.1;check(ai.advanceMonsterWindup(m,.1,true),'hit once');check(!ai.advanceMonsterWindup(m,.1,true),'no repeat hit');
fs.writeFileSync(file,html);console.log('Combat AI: 11 checks passed; '+parsed+' inline scripts parsed');
