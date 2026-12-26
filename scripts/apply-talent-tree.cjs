'use strict';
const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');
const file=path.join(__dirname,'../index.html');let html=fs.readFileSync(file,'utf8');
const ops=[
  [
    "  function getDerivedStats() {",
    "  // Norse constellation talents: finite earned points, independent of skill gold upgrades.\n  function talentDefinitions() {\n    return [\n      {id:'tyr',name:'提爾・戰意',branch:'戰鬥',icon:'⚔️',max:5,min:3,requires:null,desc:'每階攻擊力 +3%'},\n      {id:'thor',name:'索爾・雷霆',branch:'戰鬥',icon:'⚡',max:3,min:15,requires:'tyr',desc:'每階暴擊率 +2 個百分點'},\n      {id:'heimdall',name:'海姆達爾・守望',branch:'守護',icon:'🛡️',max:5,min:3,requires:null,desc:'每階防禦力 +4%'},\n      {id:'idunn',name:'伊登・生命',branch:'守護',icon:'🍃',max:3,min:15,requires:'heimdall',desc:'每階最大生命 +5%'},\n      {id:'freyr',name:'弗雷・旅途',branch:'探索',icon:'🌿',max:5,min:3,requires:null,desc:'每階移動速度 +2%'},\n      {id:'odin',name:'奧丁・智慧',branch:'探索',icon:'🔮',max:3,min:15,requires:'freyr',desc:'每階最大魔力 +5%、冷卻縮減 +2 個百分點'}\n    ];\n  }\n  function talentState(level,raw) {\n    const lv=Math.max(1,Math.floor(Number(level)||1));\n    const earned=Math.min(24,Math.floor(lv/3)), ranks={};\n    let left=earned;\n    for(const t of talentDefinitions()){\n      const n=Number(raw?.[t.id]);\n      const allowed=lv>=t.min&&(!t.requires||(ranks[t.requires]||0)>=3);\n      const rank=allowed&&Number.isFinite(n)?Math.min(t.max,left,Math.max(0,Math.floor(n))):0;\n      ranks[t.id]=rank;left-=rank;\n    }\n    return {earned,left,ranks};\n  }\n  function talentBonus(level,raw) {\n    const r=talentState(level,raw).ranks;\n    return {atk:r.tyr*.03,crit:r.thor*.02,def:r.heimdall*.04,hp:r.idunn*.05,speed:r.freyr*.02,mp:r.odin*.05,cdr:r.odin*.02};\n  }\n  function allocateTalent(level,raw,id) {\n    const state=talentState(level,raw),t=talentDefinitions().find(x=>x.id===id);\n    if(!t||state.left<=0||level<t.min||state.ranks[id]>=t.max||(t.requires&&state.ranks[t.requires]<3))return null;\n    state.ranks[id]++;\n    return state.ranks;\n  }\n\n  function getDerivedStats() {"
  ],
  [
    "    const pb = (typeof getPassiveBonus",
    "    const tb = talentBonus(player.lv,player.talentRanks);\n    const pb = (typeof getPassiveBonus"
  ],
  [
    "    atk *= (1 + pb.atkPct);",
    "    atk *= (1 + pb.atkPct) * (1 + tb.atk);"
  ],
  [
    "    def *= (1 + pb.defPct + (mb.defPct || 0));",
    "    def *= (1 + pb.defPct + (mb.defPct || 0)) * (1 + tb.def);"
  ],
  [
    " + pb.hpPct));",
    " + pb.hpPct) * (1 + tb.hp));"
  ],
  [
    " + pb.mpPct));",
    " + pb.mpPct) * (1 + tb.mp));"
  ],
  [
    " + pb.crit + (mb.crit || 0));",
    " + pb.crit + (mb.crit || 0) + tb.crit);"
  ],
  [
    " * (player.buffGale > 0 ? 1.32 : 1);",
    " * (player.buffGale > 0 ? 1.32 : 1) * (1 + tb.speed);"
  ],
  [
    " + (zs.cdr || 0)),",
    " + (zs.cdr || 0) + tb.cdr),"
  ],
  [
    "      skillLevels: Object.assign({}, player.skillLevels || {}),",
    "      skillLevels: Object.assign({}, player.skillLevels || {}),\n      talentRanks: talentState(player.lv,player.talentRanks).ranks,"
  ],
  [
    "    player.skillLevels = Object.assign({}, data.skillLevels || {});",
    "    player.skillLevels = Object.assign({}, data.skillLevels || {});\n    player.talentRanks = talentState(player.lv,data.talentRanks).ranks;"
  ],
  [
    "  function openMagicBookModal(tab = 'magic') {",
    "  function openTalentTree(){\n    const state=talentState(player.lv,player.talentRanks);\n    const defs=talentDefinitions();\n    const rows=['戰鬥','守護','探索'].map(branch=>'<div style=\"margin:10px 0 5px;font-weight:bold;color:#85510d\">'+branch+'</div>'+defs.filter(t=>t.branch===branch).map(t=>{\n      const rank=state.ranks[t.id],locked=player.lv<t.min||(t.requires&&state.ranks[t.requires]<3);\n      const req=t.requires?'・前置 '+defs.find(x=>x.id===t.requires).name+' 3 階':'';\n      return '<div class=\"list-row\" style=\"gap:8px;opacity:'+(locked?.65:1)+'\"><div style=\"flex:1\"><b>'+t.icon+' '+t.name+'　'+rank+'/'+t.max+'</b><div style=\"font-size:11px\">'+t.desc+'</div><div style=\"font-size:10px\">需求 Lv.'+t.min+req+'</div></div><button class=\"mini-btn amber\" data-talent=\"'+t.id+'\" '+(locked||rank>=t.max||state.left<1?'disabled':'')+'>投入 1 點</button></div>';\n    }).join('')).join('');\n    openModal('✦ 北歐星圖・天賦樹','<div style=\"padding:8px;border:1px solid #b8873a;border-radius:8px;margin-bottom:6px\">每 3 級獲得 1 點（上限 24 點）<br><b>剩餘 '+state.left+' / '+state.earned+' 點</b></div>'+rows+'<div style=\"display:flex;gap:8px;margin-top:12px\"><button class=\"mini-btn\" id=\"talentBack\">返回技能書</button><button class=\"mini-btn\" id=\"talentReset\">重置天賦（試玩免費）</button></div>',body=>{\n      body.querySelectorAll('[data-talent]').forEach(btn=>btn.addEventListener('click',()=>{\n        const next=allocateTalent(player.lv,player.talentRanks,btn.dataset.talent);\n        if(!next)return;\n        player.talentRanks=next;syncMaxStats(false);updateHud();if(currentAccount)saveCurrentAccount(true);openTalentTree();\n      }));\n      body.querySelector('#talentBack')?.addEventListener('click',()=>openMagicBookModal('reg'));\n      body.querySelector('#talentReset')?.addEventListener('click',()=>{\n        if(!window.confirm('重置全部天賦並返還點數？'))return;\n        player.talentRanks={};syncMaxStats(false);updateHud();if(currentAccount)saveCurrentAccount(true);openTalentTree();\n      });\n    });\n  }\n\n  function openMagicBookModal(tab = 'magic') {\n    if(tab==='talent'){openTalentTree();return;}"
  ],
  [
    "    <div style=\"font-size:10.5px;color:#8a4b06;margin-bottom:6px;\">持有：",
    "    <button data-sktab=\"talent\" class=\"mini-btn amber\" style=\"width:100%;margin-bottom:8px\">✦ 北歐星圖・天賦樹（${talentState(player.lv,player.talentRanks).left} 點可用）</button>\n    <div style=\"font-size:10.5px;color:#8a4b06;margin-bottom:6px;\">持有："
  ]
];
for(const [a,b] of ops){if(html.split(a).length!==2)throw Error('Talent patch anchor: '+a.slice(0,100));html=html.replace(a,b);}
let parsed=0;for(const m of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)){if(m[1].trim()){new vm.Script(m[1]);parsed++;}}
const logic=html.slice(html.indexOf('  // Norse constellation talents:'),html.indexOf('  function getDerivedStats() {'));
const check=(ok,label)=>{if(!ok)throw Error(label)};
const {talentState,talentBonus,allocateTalent}=new Function(logic+';return {talentState,talentBonus,allocateTalent}')();
check(talentState(1,{}).earned===0,'new character');
check(talentState(15,{}).left===5,'earned points');
check(allocateTalent(15,{},'thor')===null,'requires prerequisite');
let r={tyr:3};r=allocateTalent(15,r,'thor');check(r.thor===1,'unlock');
check(talentState(15,r).left===1,'point accounting');
check(Math.abs(talentBonus(15,r).atk-.09)<1e-9,'attack bonus');
check(talentBonus(15,r).crit===.02,'crit bonus');
check(talentState(3,{tyr:999,heimdall:999}).left===0,'overbudget clamp');
check(talentState(3,{thor:3}).ranks.thor===0,'locked restore');
check(talentState(150,{}).earned===24,'max points');
check(allocateTalent(15,{tyr:5},'tyr')===null,'rank cap');
check(allocateTalent(15,{},'unknown')===null,'unknown talent');
fs.writeFileSync(file,html);console.log('Norse talents: 12 checks passed; '+parsed+' inline scripts parsed');
