'use strict';
const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');
const hp=path.join(__dirname,'../index.html');let html=fs.readFileSync(hp,'utf8');
const ops=[
  [
    "  let camera = { x: 0, y: 0, shake: 0 };",
    "  function worldBackdropRect(size){\n    const bgW=1536,bgH=864;\n    return {bx:-bgW/2,by:size*TILE_H/2-bgH/2-20,bgW,bgH};\n  }\n  function clampCameraZoom(value){\n    const n=Number(value);return Number.isFinite(n)?Math.max(.8,Math.min(1.4,n)):1;\n  }\n  function cameraScreenToWorld(sx,sy,width,height,cam){\n    return {x:(sx-width/2)/cam.zoom+cam.x,y:(sy-height/2)/cam.zoom+cam.y};\n  }\n  function clampCameraAxis(value,center,worldSize,viewSize,zoom){\n    const half=Math.max(0,(worldSize-viewSize/zoom)/2);\n    return Math.max(center-half,Math.min(center+half,value));\n  }\n  function setCameraZoom(value){\n    camera.targetZoom=clampCameraZoom(value);\n    const label=document.getElementById('cameraZoomReset');\n    if(label)label.textContent=Math.round(camera.targetZoom*100)+'%';\n    try{localStorage.setItem('aether_camera_zoom_v2',String(camera.targetZoom));}catch{}\n  }\n  let camera = { x: 0, y: 0, shake: 0, zoom: 1, targetZoom: 1 };"
  ],
  [
    "    const _c = gridToIso(map.size / 2, map.size / 2);\n    const _bgW = Math.max(1536, Math.round(viewW * 1.15), Math.round(viewH * 16 / 9 * 1.08));\n    const _bgH = Math.round(_bgW * 9 / 16);\n    return { bx: _c.x - _bgW / 2, by: _c.y - _bgH / 2 - 20, bgW: _bgW, bgH: _bgH };",
    "    return worldBackdropRect(map.size);"
  ],
  [
    "    camera.x += (pIso.x - camera.x) * Math.min(1, dt * 6);\n    camera.y += (pIso.y - camera.y) * Math.min(1, dt * 6);\n    if (isPreBgMap(map)) {\n      const _cc = gridToIso(map.size / 2, map.size / 2);\n      const _cw = Math.max(1536, Math.round(viewW * 1.15), Math.round(viewH * 16 / 9 * 1.08));\n      const _ch = Math.round(_cw * 9 / 16);\n      const _minX = _cc.x - _cw / 2 + viewW / 2;\n      const _maxX = _cc.x + _cw / 2 - viewW / 2;\n      const _minY = _cc.y - _ch / 2 - 20 + viewH / 2;\n      const _maxY = _cc.y + _ch / 2 - 20 - viewH / 2;\n      if (_minX <= _maxX) camera.x = Math.max(_minX, Math.min(_maxX, camera.x));\n      else camera.x = _cc.x;\n      if (_minY <= _maxY) camera.y = Math.max(_minY, Math.min(_maxY, camera.y));\n      else camera.y = _cc.y - 20;\n    }",
    "    const follow=1-Math.exp(-Math.max(0,dt)*8);\n    camera.zoom+=(camera.targetZoom-camera.zoom)*follow;\n    camera.x+=(pIso.x-camera.x)*follow;\n    camera.y+=(pIso.y-camera.y)*follow;\n    if(isPreBgMap(map)){\n      const r=getPreBgRect(map);\n      camera.x=clampCameraAxis(camera.x,r.bx+r.bgW/2,r.bgW,viewW,camera.zoom);\n      camera.y=clampCameraAxis(camera.y,r.by+r.bgH/2,r.bgH,viewH,camera.zoom);\n    }"
  ],
  [
    "    ctx.translate(Math.round(viewW / 2 - camera.x + shX), Math.round(viewH / 2 - camera.y + shY));",
    "    ctx.translate(viewW/2+shX,viewH/2+shY);\n    ctx.scale(camera.zoom,camera.zoom);\n    ctx.translate(-camera.x,-camera.y);"
  ],
  [
    "      const _bgW = Math.max(1536, Math.round(viewW * 1.15), Math.round(viewH * 16 / 9 * 1.08));\n      const _bgH = Math.round(_bgW * 9 / 16);\n      const _bx = _c.x - _bgW / 2;\n      const _by = _c.y - _bgH / 2 - 20;",
    "      const {bgW:_bgW,bgH:_bgH,bx:_bx,by:_by}=getPreBgRect(map);"
  ],
  [
    "    for (let gy = 0; gy < n; gy++) {\n      for (let gx = 0; gx < n; gx++) {\n        let fill",
    "    for (let gy = 0; gy < n; gy++) {\n      for (let gx = 0; gx < n; gx++) {\n        const tileX=(gx-gy)*TILE_W/2,tileY=(gx+gy)*TILE_H/2;\n        if(Math.abs(tileX-camera.x)>viewW/(2*camera.zoom)+TILE_W*2 ||\n           Math.abs(tileY-camera.y)>viewH/(2*camera.zoom)+TILE_H*3)continue;\n        let fill"
  ],
  [
    "        const wx = sx - viewW / 2 + camera.x;\n        const wy = sy - viewH / 2 + camera.y;\n        const g = isoToGrid(wx, wy);",
    "        const w=cameraScreenToWorld(sx,sy,viewW,viewH,camera);\n        const g=isoToGrid(w.x,w.y);"
  ],
  [
    "      const ix = (e.clientX - rect.left) - viewW / 2 + camera.x;\n      const iy = (e.clientY - rect.top) - viewH / 2 + camera.y;\n      const { gx, gy } = isoToGrid(ix, iy);",
    "      const w=cameraScreenToWorld(e.clientX-rect.left,e.clientY-rect.top,viewW,viewH,camera);\n      const {gx,gy}=isoToGrid(w.x,w.y);"
  ],
  [
    "        <div class=\"toolbar-row\">\n          <button id=\"btnMapTeleport\"",
    "        <div id=\"cameraControls\" style=\"display:flex;gap:3px;padding:3px;background:rgba(34,28,20,.83);border:1px solid #b79b61;border-radius:7px;align-self:flex-end;\">\n          <button id=\"cameraZoomOut\" type=\"button\" aria-label=\"縮小遊戲視角\" style=\"min-width:30px;min-height:29px;color:#fff1ce;background:#51402b;border:1px solid #9d8150;border-radius:4px\">−</button>\n          <button id=\"cameraZoomReset\" type=\"button\" aria-label=\"重設遊戲視角\" style=\"min-width:45px;min-height:29px;color:#fff1ce;background:#51402b;border:1px solid #9d8150;border-radius:4px\">100%</button>\n          <button id=\"cameraZoomIn\" type=\"button\" aria-label=\"放大遊戲視角\" style=\"min-width:30px;min-height:29px;color:#fff1ce;background:#51402b;border:1px solid #9d8150;border-radius:4px\">＋</button>\n        </div>\n        <div class=\"toolbar-row\">\n          <button id=\"btnMapTeleport\""
  ],
  [
    "  function bindEvents() {\n    window.addEventListener('resize', resize);",
    "  function bindEvents() {\n    window.addEventListener('resize', resize);\n    try{setCameraZoom(localStorage.getItem('aether_camera_zoom_v2')||1);camera.zoom=camera.targetZoom;}catch{}\n    document.getElementById('cameraZoomOut')?.addEventListener('click',()=>setCameraZoom(camera.targetZoom-.1));\n    document.getElementById('cameraZoomIn')?.addEventListener('click',()=>setCameraZoom(camera.targetZoom+.1));\n    document.getElementById('cameraZoomReset')?.addEventListener('click',()=>setCameraZoom(1));"
  ]
];
for(const [a,b] of ops){if(html.split(a).length!==2)throw Error('Camera patch anchor: '+a.slice(0,100));html=html.replace(a,b);}
let n=0;for(const m of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)){if(m[1].trim()){new vm.Script(m[1]);n++;}}
const assert=(v,m)=>{if(!v)throw Error(m)};
const src=html.slice(html.indexOf('  function worldBackdropRect('),html.indexOf('  function setCameraZoom('));
const f=new Function('TILE_H',src+';return {worldBackdropRect,clampCameraZoom,cameraScreenToWorld,clampCameraAxis}')(42);
const r=f.worldBackdropRect(36);assert(r.bgW===1536&&r.bgH===864&&r.bx===-768,'fixed geometry');
assert(r.by===304,'world center');
assert(f.clampCameraZoom(2)===1.4,'upper zoom');assert(f.clampCameraZoom(.1)===.8,'lower zoom');
assert(f.clampCameraZoom(NaN)===1,'invalid zoom');
for(const z of [.8,1,1.4]){const cam={x:120,y:350,zoom:z};const w=f.cameraScreenToWorld(400+50*z,300-25*z,800,600,cam);assert(Math.abs(w.x-170)<1e-6&&Math.abs(w.y-325)<1e-6,'pointer inversion');}
assert(f.clampCameraAxis(500,0,1000,800,1)===100,'right bound');
assert(f.clampCameraAxis(-500,0,1000,800,1)===-100,'left bound');
assert(f.clampCameraAxis(500,7,1000,1200,1)===7,'oversized viewport');
assert(f.clampCameraAxis(500,0,1000,800,.8)===0,'zoom bound');
fs.writeFileSync(hp,html);console.log('Camera and world geometry: 12 checks passed; '+n+' inline scripts parsed');
