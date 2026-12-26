'use strict';
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const target=path.join(__dirname,'../index.html');
const ops=[
  [
    "  let hitStopTimer = 0;",
    "  // Bounded A* navigation: no teleporting across map geometry.\n  function findGroundRoute(map, ax, ay, gx, gy, maxNodes = 320) {\n    if (![ax, ay, gx, gy].every(Number.isFinite)) return null;\n    const mn = getMapMin(map), mx = getMapMax(map);\n    if (gx < mn || gx > mx || gy < mn || gy > mx) return null;\n    const startBlocked = !isWalkablePreBg(map, ax, ay);\n    if (walkSegmentClear(map, ax, ay, gx, gy, startBlocked)) return [{ gx, gy }];\n    const step = 0.8;\n    const key = (ix, iy) => ix + ',' + iy;\n    const heuristic = (x, y) => Math.hypot(gx - x, gy - y);\n    const start = { ix: 0, iy: 0, x: ax, y: ay, cost: 0, f: heuristic(ax, ay), prev: null };\n    const open = [start], best = new Map([[key(0,0), 0]]);\n    const dirs = [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];\n    let visited = 0;\n    while (open.length && visited < maxNodes) {\n      let bi = 0;\n      for (let i = 1; i < open.length; i++) if (open[i].f < open[bi].f) bi = i;\n      const node = open.splice(bi, 1)[0];\n      if (node.cost > best.get(key(node.ix,node.iy)) + 0.0001) continue;\n      visited++;\n      if (heuristic(node.x,node.y) <= 1.6 && walkSegmentClear(map,node.x,node.y,gx,gy)) {\n        const route = [{gx,gy}];\n        for (let q = node; q.prev; q = q.prev) route.push({gx:q.x,gy:q.y});\n        return route.reverse();\n      }\n      for (const [dx,dy] of dirs) {\n        const ix = node.ix + dx, iy = node.iy + dy, x = ax + ix*step, y = ay + iy*step;\n        if (x < mn || x > mx || y < mn || y > mx) continue;\n        const k = key(ix,iy), cost = node.cost + step*Math.hypot(dx,dy);\n        if (best.has(k) && best.get(k) <= cost + 0.0001) continue;\n        const escape = node === start && startBlocked;\n        if (!walkSegmentClear(map,node.x,node.y,x,y,escape)) continue;\n        // For diagonal steps require both adjacent cardinal directions.\n        if (dx && dy && (!walkSegmentClear(map,node.x,node.y,x,node.y,escape) ||\n          !walkSegmentClear(map,node.x,node.y,node.x,y,escape))) continue;\n        best.set(k,cost);\n        open.push({ix,iy,x,y,cost,f:cost+heuristic(x,y),prev:node});\n      }\n    }\n    return null;\n  }\n  let clickRoute = null;\n  function nextGroundWaypoint(map, target) {\n    const blocked = !isWalkablePreBg(map,player.gx,player.gy);\n    if (!clickRoute || clickRoute.map !== map || clickRoute.target !== target) {\n      clickRoute = {map,target,points:findGroundRoute(map,player.gx,player.gy,target.gx,target.gy),replans:0};\n    }\n    if (!clickRoute.points) return null;\n    while (clickRoute.points.length && Math.hypot(player.gx-clickRoute.points[0].gx,player.gy-clickRoute.points[0].gy) <= 0.14) clickRoute.points.shift();\n    if (!clickRoute.points.length) return null;\n    let next = clickRoute.points[0];\n    if (!walkSegmentClear(map,player.gx,player.gy,next.gx,next.gy,blocked)) {\n      if (clickRoute.replans >= 1) return null;\n      clickRoute.replans++;\n      clickRoute.points = findGroundRoute(map,player.gx,player.gy,target.gx,target.gy);\n      if (!clickRoute.points || !clickRoute.points.length) return null;\n      next = clickRoute.points[0];\n    }\n    return next;\n  }\n\n  let hitStopTimer = 0;"
  ],
  [
    "    } else if (player.moveTarget && !modalOpen) {\n      const dx = player.moveTarget.gx - player.gx, dy = player.moveTarget.gy - player.gy;\n      const dist = Math.hypot(dx, dy);\n      if (dist > 0.16) {\n        vx = (dx / dist) * d.speed; vy = (dy / dist) * d.speed;\n        player.facing = getFacingFromDelta(dx, dy);\n        player.walkAnim += dt * 11;\n      } else player.moveTarget = null;\n    }",
    "    } else if (player.moveTarget && !modalOpen) {\n      const target = player.moveTarget;\n      const remaining = Math.hypot(target.gx-player.gx,target.gy-player.gy);\n      const waypoint = remaining > 0.16 ? nextGroundWaypoint(map,target) : null;\n      if (waypoint) {\n        const dx = waypoint.gx-player.gx, dy = waypoint.gy-player.gy, dist = Math.hypot(dx,dy);\n        const speed = Math.min(d.speed,dist/Math.max(dt,0.001));\n        if (dist > 0.001) {\n          vx = dx/dist*speed; vy = dy/dist*speed;\n          player.facing = getFacingFromDelta(dx,dy);\n          player.walkAnim += dt*11;\n        }\n      } else {\n        if (remaining > 0.2) toast('此處沒有可通行路線，請選擇附近道路。','#fde68a');\n        player.moveTarget = null;\n        clickRoute = null;\n      }\n    }"
  ],
  [
    "    player.moveTarget = null; player.targetId = null;",
    "    player.moveTarget = null; player.targetId = null; clickRoute = null;"
  ],
  [
    "      player.moveTarget = null;\n      if (autoQuest) stopAutoQuest();",
    "      player.moveTarget = null;\n      clickRoute = null;\n      if (autoQuest) stopAutoQuest();"
  ]
];
let s=fs.readFileSync(target,'utf8');
if(!s.includes('function findGroundRoute(')){for(const [a,b] of ops){if(s.split(a).length!==2)throw Error('Patch anchor mismatch: '+a.slice(0,120));s=s.replace(a,b);}}
let n=0;for(const m of s.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)){if(m[1].trim()){new vm.Script(m[1]);n++;}}
const source=s.slice(s.indexOf('  function findGroundRoute('),s.indexOf('  let clickRoute = null;'));
const assert=require('node:assert/strict');
const fn = new Function('getMapMin','getMapMax','isWalkablePreBg','walkSegmentClear',source+';return findGroundRoute');
const map={};
let wall=(x,y)=>x>=2&&x<=3&&y<3.4;
const clear=(_m,a,b,c,d)=>{const n=Math.max(1,Math.ceil(Math.hypot(c-a,d-b)/.08));for(let i=0;i<=n;i++)if(wall(a+(c-a)*i/n,b+(d-b)*i/n))return false;return true;};
const route=fn(()=>0,()=>8,(_m,x,y)=>!wall(x,y),clear);
let direct=route(map,1,5,6,5);assert.equal(direct.length,1);
let detour=route(map,1,1,6,1);assert.ok(detour&&detour.length>1);let prev={gx:1,gy:1};for(const p of detour){assert.ok(clear(map,prev.gx,prev.gy,p.gx,p.gy));prev=p;}assert.equal(prev.gx,6);assert.equal(prev.gy,1);
wall=(x,y)=>x>=2&&x<=3;assert.equal(route(map,1,1,6,1),null);
assert.equal(route(map,1,1,9,1),null);
assert.equal(route(map,1,1,NaN,1),null);
console.log('Navigation checks passed: direct route, obstacle detour, every segment valid, unreachable and invalid target.');
fs.writeFileSync(target,s,'utf8');console.log(n+' inline scripts parsed');
