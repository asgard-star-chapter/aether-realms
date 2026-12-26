'use strict';
const fs=require('node:fs');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const path=require('node:path');
const ops=[
  [
    "    if (vx !== 0 || vy !== 0) {\n      const _mn = getMapMin(map)",
    "    const _motionStartX = player.gx, _motionStartY = player.gy;\n    if (vx !== 0 || vy !== 0) {\n      const _mn = getMapMin(map)"
  ],
  [
    "      if (_curBlocked || isWalkablePreBg(map, _nx, _ny)) {",
    "      if (walkSegmentClear(map, player.gx, player.gy, _nx, _ny, _curBlocked)) {"
  ],
  [
    "if (isWalkablePreBg(map, _nx, player.gy)) { player.gx = _nx; _moved = true; }\n        if (isWalkablePreBg(map, player.gx, _ny)) { player.gy = _ny; _moved = true; }",
    "if (walkSegmentClear(map, player.gx, player.gy, _nx, player.gy, _curBlocked)) { player.gx = _nx; _moved = true; }\n        if (walkSegmentClear(map, player.gx, player.gy, player.gx, _ny, _curBlocked)) { player.gy = _ny; _moved = true; }"
  ],
  [
    "if (isWalkablePreBg(map, _tx, _ty)) {",
    "if (walkSegmentClear(map, player.gx, player.gy, _tx, _ty, _curBlocked)) {"
  ],
  [
    "if (isWalkablePreBg(map, _ex, _ey)) {",
    "if (_curBlocked && isWalkablePreBg(map, _ex, _ey) && walkSegmentClear(map, player.gx, player.gy, _ex, _ey, true)) {"
  ],
  [
    "          if (!_escaped) { player.gx = _nx; player.gy = _ny; }",
    "          // Do not force movement through blocked geometry."
  ],
  [
    "    // Pet companion (follows player OR zips",
    "    player.isMoving = Math.hypot(player.gx - _motionStartX, player.gy - _motionStartY) > 0.001;\n    if (!player.isMoving) player.walkAnim = 0;\n\n    // Pet companion (follows player OR zips"
  ],
  [
    "  let hitStopTimer = 0;",
    "  function walkSegmentClear(map, ax, ay, bx, by, allowMaskEscape = false) {\n    if (![ax,ay,bx,by].every(Number.isFinite)) return false;\n    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 0.12));\n    let inside = allowMaskEscape && !isWalkablePreBg(map, ax, ay);\n    const probeStart = { gx: ax, gy: ay };\n    resolveWorldCollisions(probeStart, map, 0.36);\n    let penetration = Math.hypot(probeStart.gx - ax, probeStart.gy - ay);\n    for (let i = 1; i <= n; i++) {\n      const x = ax + (bx - ax) * i / n, y = ay + (by - ay) * i / n;\n      const walkable = isWalkablePreBg(map, x, y);\n      if (!walkable && !inside) return false;\n      if (walkable) inside = false;\n      const probe = { gx: x, gy: y };\n      resolveWorldCollisions(probe, map, 0.36);\n      const depth = Math.hypot(probe.gx - x, probe.gy - y);\n      if (depth > 0.001 && depth >= penetration - 0.00001) return false;\n      penetration = depth;\n    }\n    return true;\n  }\n\n  let hitStopTimer = 0;"
  ],
  [
    "          drawChibi4Dir(ctx, pos.x, pos.y, rp.cls || 'vanguard', rp.dir || 'down', rp.walkAnim || 0, rp.swingAnim || 0, rp.castAnim || 0, 0.96, 'none');",
    "          drawChibi4Dir(ctx, pos.x, pos.y, rp.cls || 'vanguard', rp.dir || 'down', rp.walkAnim || 0, rp.swingAnim || 0, 0, 0.96, 'none', rp.castAnim || 0, rp.castColor || '#f5d68a');"
  ],
  [
    "rp.walkAnim += dt * 7.2;",
    "rp.walkAnim += dt * (rp.isRunning ? 11 : 7.2);"
  ],
  [
    "dir: player.dir || 'down'",
    "dir: player.facing || 'down'",
    3
  ],
  [
    "cls: player.cls || 'vanguard'",
    "cls: player.classId || 'vanguard'",
    3
  ],
  [
    "isMoving: Math.hypot(player.vx || 0, player.vy || 0) > 0.08 || !!player.moveTarget,",
    "isMoving: !!player.isMoving,"
  ]
];
const target=path.join(__dirname,'../index.html');
let s=fs.readFileSync(target,'utf8');
if(!s.includes('function walkSegmentClear(')){for(const [a,b,n=1] of ops){if(s.split(a).length-1!==n)throw Error('Patch anchor mismatch: '+a.slice(0,120));s=s.split(a).join(b);}}
let n=0;for(const m of s.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)){if(m[1].trim()){new vm.Script(m[1]);n++;}}
const source=s.slice(s.indexOf('  function walkSegmentClear('),s.indexOf('  let hitStopTimer = 0;'));
const context={Math,isWalkablePreBg:(_m,x)=>!(x>=1&&x<=2),resolveWorldCollisions:()=>{}};
vm.createContext(context);vm.runInContext(source,context);
assert.equal(context.walkSegmentClear({},0,0,3,0),false);
assert.equal(context.walkSegmentClear({},0,0,0.8,0),true);
assert.equal(context.walkSegmentClear({},1.5,0,2.5,0,true),true);
context.isWalkablePreBg=()=>true;context.resolveWorldCollisions=p=>{const d=Math.hypot(p.gx-1.5,p.gy);if(d<0.4){p.gx=1.5+(p.gx-1.5)*0.4/(d||1);p.gy=p.gy*0.4/(d||1);}};
assert.equal(context.walkSegmentClear({},0,0,3,0),false);
assert.equal(context.walkSegmentClear({},0,1,3,1),true);
assert.ok(s.includes('rp.castAnim || 0, rp.castColor'));
assert.ok(!s.includes("dir: player.dir || 'down'"));
fs.writeFileSync(target,s,'utf8');console.log(n+' inline scripts parsed; 7 gameplay checks passed');
