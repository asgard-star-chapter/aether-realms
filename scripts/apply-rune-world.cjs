'use strict';
const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');
const hp=path.join(__dirname,'../index.html');let html=fs.readFileSync(hp,'utf8');
const ops=[
  [
    "    sanctum: {\n      id: 'sanctum',",
    "    rune_forest: {\n      id:'rune_forest',name:'盧恩密林',sub:'推薦 Lv.3–7・古老符文之路',reqLv:3,\n      size:42,safe:false,tiledIso:true,bgTop:'#355a48',bgSide:'#203a30',tileA:'#567b58',tileB:'#4a704d',\n      portals:[{gx:3,gy:21,to:'meadow',tx:29,ty:18,label:'返回翠綠原野',color:'#86efac'},\n        {gx:39,gy:21,to:'rune_crypt',tx:3,ty:15,label:'盧恩地宮 (Lv.7)',color:'#c4b5fd'}],\n      npcs:[],props:[\n        {t:'tree',gx:9,gy:7},{t:'tree',gx:12,gy:12},{t:'tree',gx:10,gy:30},{t:'tree',gx:15,gy:35},\n        {t:'tree',gx:29,gy:7},{t:'tree',gx:31,gy:14},{t:'tree',gx:32,gy:31},{t:'tree',gx:27,gy:35},\n        {t:'ruin_pillar',gx:18,gy:16},{t:'ruin_pillar',gx:24,gy:16},{t:'ruin_pillar',gx:18,gy:26},{t:'ruin_pillar',gx:24,gy:26},\n        {t:'lamp',gx:6,gy:19},{t:'lamp',gx:36,gy:19},{t:'signpost',gx:21,gy:18}],\n      spawns:[{type:'sprite',count:10},{type:'darkslime',count:8},{type:'skeleton',count:6},{type:'golem',count:3}]\n    },\n    rune_crypt: {\n      id:'rune_crypt',name:'盧恩地宮',sub:'推薦 Lv.7–11・古代守護者試煉',reqLv:7,\n      size:30,safe:false,tiledIso:true,bgTop:'#38354c',bgSide:'#211e35',tileA:'#55536d',tileB:'#46445d',\n      runeCenter:{gx:15,gy:13},\n      portals:[{gx:3,gy:15,to:'rune_forest',tx:36,ty:21,label:'返回盧恩密林',color:'#86efac'},\n        {gx:27,gy:15,to:'town',tx:18,ty:25,label:'返回晨曦廣場',color:'#fde68a'}],\n      npcs:[],props:[\n        {t:'pillar',gx:8,gy:8},{t:'pillar',gx:8,gy:22},{t:'pillar',gx:22,gy:8},{t:'pillar',gx:22,gy:22},\n        {t:'ruin_pillar',gx:12,gy:9},{t:'ruin_pillar',gx:18,gy:9},{t:'ruin_pillar',gx:12,gy:21},{t:'ruin_pillar',gx:18,gy:21},\n        {t:'lamp',gx:6,gy:13},{t:'lamp',gx:24,gy:13},{t:'rock',gx:5,gy:5},{t:'rock',gx:25,gy:25}],\n      spawns:[{type:'skeleton',count:8},{type:'golem',count:6},{type:'icegolem',count:4},{type:'boss',count:1}]\n    },\n    sanctum: {\n      id: 'sanctum',"
  ],
  [
    "{ gx: 33.2, gy: 18, to: 'ruins', tx: 5.5, ty: 18, label: '幽光遺蹟 (Lv.4–8)', color: '#c084fc' }",
    "{ gx: 33.2, gy: 18, to: 'ruins', tx: 5.5, ty: 18, label: '幽光遺蹟 (Lv.4–8)', color: '#c084fc' },\n        { gx: 18, gy: 29, to: 'rune_forest', tx: 6, ty: 21, label: '盧恩密林 (Lv.3)', color: '#86efac' }"
  ],
  [
    "        const id = btn.dataset.goto;\n        changeMap(id, coords[id][0], coords[id][1]); closeModal();",
    "        const id = btn.dataset.goto;\n        const destination = MAPS[id];\n        if (!destination) return;\n        const req=getMapReqLv(id);\n        if (player.lv<req){toast('需要 Lv.'+req+' 才能前往 '+destination.name,'#fca5a5');return;}\n        const point=coords[id] || (destination.portals.length?[destination.portals[0].gx+2.5,destination.portals[0].gy]:[destination.size/2,destination.size/2]);\n        closeModal();transitionToMap(id,point[0],point[1]);"
  ],
  [
    "    entities.push({\n      uid: nextUid++, type: typeKey, name: t.name, lv: t.lv,",
    "    if (map.id==='rune_forest'||map.id==='rune_crypt') {\n      for(let tries=0;tries<24;tries++){\n        const probe={gx,gy};resolveWorldCollisions(probe,map,t.isBoss?.65:.34);\n        if(Math.hypot(probe.gx-gx,probe.gy-gy)<.001 && map.portals.every(p=>Math.hypot(gx-p.gx,gy-p.gy)>3))break;\n        gx=4+Math.random()*(map.size-8);gy=4+Math.random()*(map.size-8);\n      }\n      const probe={gx,gy};resolveWorldCollisions(probe,map,t.isBoss?.65:.34);gx=probe.gx;gy=probe.gy;\n    }\n    entities.push({\n      uid: nextUid++, type: typeKey, name: t.name, lv: t.lv,"
  ],
  [
    "      town:       ['#5db5f0', '#a9dcf7', '#fff2cf'],",
    "      rune_forest: ['#3d786a','#81aa91','#e4e5b5'],\n      rune_crypt: ['#25243d','#4e4b71','#a7a0b6'],\n      town:       ['#5db5f0', '#a9dcf7', '#fff2cf'],"
  ],
  [
    "      if (m.safe || m.id.startsWith('temple_')) return;",
    "      if (m.safe || m.id.startsWith('temple_') || curLv<getMapReqLv(m.id)) return;"
  ]
];
for(const [a,b] of ops){if(html.split(a).length!==2)throw Error('Map patch anchor: '+a.slice(0,100));html=html.replace(a,b);}
let n=0;for(const m of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)){if(m[1].trim()){new vm.Script(m[1]);n++;}}
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
const a=html.indexOf('  const MAPS = {'),b=html.indexOf('  // Phase-2 Global Upgrade:',a);
const maps=new Function(html.slice(a,b)+';return MAPS')();
const typesStart=html.indexOf('  const MONSTER_TYPES = {'), typesEnd=html.indexOf('\n  };',typesStart)+5;
const types=new Function(html.slice(typesStart,typesEnd)+';return MONSTER_TYPES')();
for(const id of ['rune_forest','rune_crypt']){
 const m=maps[id];check(m&&m.tiledIso&&m.size>=30,'map size');
 check(m.portals.every(p=>maps[p.to]&&p.gx>0&&p.gy>0&&p.gx<m.size&&p.gy<m.size),'portal targets and bounds');
 check(m.spawns.every(p=>types[p.type]&&p.count>0),'monster types');
 check(m.props.every(p=>p.gx>0&&p.gy>0&&p.gx<m.size&&p.gy<m.size),'props bounds');
}
check(maps.meadow.portals.some(p=>p.to==='rune_forest'),'entry');
check(maps.rune_crypt.spawns.some(p=>types[p.type].isBoss),'boss encounter');
check(maps.rune_forest.reqLv===3&&maps.rune_crypt.reqLv===7,'level gates');
fs.writeFileSync(hp,html);console.log('Rune world expansion: 11 checks passed; '+n+' inline scripts parsed');
