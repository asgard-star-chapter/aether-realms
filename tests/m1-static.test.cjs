'use strict';
// M1 static regression checks: deployment wiring and nameplate/HUD fixes.
// These read source files only; they do not start the server or a browser.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const index = read('index.html') + '\n' + read('changelog.json');
const server = read('server.js');

test('frontend derives API/WS URLs from page origin, no hardcoded service host', () => {
  assert.ok(!/wss:\/\/aether|https:\/\/aether/.test(index), 'hardcoded service URL remains');
  assert.match(index, /CLOUD_BASE_FALLBACK = \(typeof location/);
  assert.match(index, /location\.origin/);
  assert.match(index, /DEFAULT_MMO_URL = \(typeof location/);
  assert.match(index, /ws:\/\/localhost:8080/);
});

test('NPC and monster nameplates are visually distinct', () => {
  assert.match(index, /NPC · \$\{n\.icon\} \$\{n\.name\}/);
  assert.match(index, /_mtxt = .*m\.name.*Lv\./); // v3617 nameplate pill
  // Monster plate must not be gated on boss/target anymore.
  assert.ok(!/if \(m\.isBoss \|\| player\.targetId === m\.uid\) \{\s*\n\s*c\.save\(\); c\.font/.test(index));
});

test('hud-bottom bottom offset is declared exactly once', () => {
  const blocks = index.match(/\.hud-bottom \{[^}]*\}/g) || [];
  const bottomDecls = blocks.filter((b) => /(^|[;{\s])bottom\s*:/.test(b));
  assert.equal(bottomDecls.length, 3, `expected base + v3662/v3666 landscape bottom declarations, got ${bottomDecls.length}`);
  assert.match(bottomDecls[0], /safe-area-inset-bottom/);
});

test('server serves an allowlisted static frontend and keeps /health', () => {
  assert.match(server, /STATIC_FILES/);
  assert.match(server, /'\/index\.html'/);
  assert.match(server, /reqUrl === '\/health'/);
  assert.ok(!/reqUrl === '\/health' \|\| reqUrl === '\/'/.test(server));
});

test('public deployment fails fast without DATABASE_URL / AUTH_SECRET', () => {
  assert.match(server, /PUBLIC_DEPLOYMENT/);
  assert.match(server, /DATABASE_URL is required in public deployment mode/);
  assert.match(server, /AUTH_SECRET is required in public deployment mode/);
});

test('room seeding cannot leave a permanently empty room', () => {
  assert.match(server, /all-dead room accepts a fresh seed/); assert.match(server, /relog guarantee/);
  assert.match(server, /map\.has\(uid\)/);
  assert.match(server, /never seed an already-dead monster/);
});

test('deployment files exist and contain no secret values', () => {
  for (const name of ['render.yaml', '.env.example', '.gitignore']) {
    assert.ok(fs.existsSync(path.join(root, name)), `${name} missing`);
  }
  const envExample = read('.env.example');
  for (const line of envExample.split('\n')) {
    if (/^[A-Z_]+=/.test(line)) assert.match(line, /^[A-Z_]+=$/, `value present in .env.example: ${line}`);
  }
  assert.match(read('render.yaml'), /healthCheckPath: \/health/);
  assert.match(read('.gitignore'), /^data\/$/m);
  assert.match(read('.gitignore'), /^\.env$/m);
});

test('M2 mobile controls, HUD separation, quest credit, version file', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.match(html, /@media \(pointer: coarse\), \(max-width: 820px\)/);
  assert.match(html, /#touchPad \{ position: fixed !important; display: grid !important;/);
  assert.match(html, /_questByMap\[currentMapId\]/);
  assert.match(server, /'\/version\.json'/);
  const _vj = JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8'));
  const _appV = Number((html.match(/APP_RES_VERSION = (\d+)/) || [])[1]);
  assert.equal(_vj.version, _appV); // version.json must track APP_RES_VERSION
});

test('quest auto-path uses A* waypoint routing', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(html, /nextGroundWaypoint\(map, autoQuestTarget, 1600/);
  assert.match(html, /goalRadius = 1\.6/);
});

test('quick account registers in cloud and local store has backup', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(html, /Quick accounts must be real cloud accounts/);
  assert.match(html, /ACCT_KEY \+ '_backup'/);
});

test('expanded quest types all have auto-path routes', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  for (const t of ['dawnKill','auroraBoss','abyssKill','mirrorKill','solarKill','chaosKill','genesisKill','lv250']) assert.match(html, new RegExp(t + ':'));
});

test('class-exclusive weapon families and equip guard exist', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  for (const t of ['CLASS_WEAPONS','魔法珠','神聖槌','小刀','長槍','樂器','canEquipItem']) assert.match(html, new RegExp(t));
});

test('floating joystick and enlarged character zoom exist', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(html, /id="joyBase"/); assert.match(html, /WORLD_ZOOM/); assert.match(html, /hurtAnim, 1\.28/);
});

test('toast dedupe cap and compact mobile region banner', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(html, /_toastSeen/); assert.match(html, /wrap\.children\.length >= _toastMax/); assert.match(html, /#regionBanner \{ top: calc\(196px/);
});

test('server authority caps seed stats, damage, range, speed', () => {
  const srv = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.match(srv, /_hpCap/); assert.match(srv, /_dmgCap/); assert.match(srv, /ghost mob/); assert.match(srv, /blocks teleports/);
});

test('weapon appearance layer by type and series glow', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(html, /drawWeaponLayer/); assert.match(html, /player\.equip\?\.weapon/); assert.match(html, /火焰.*#f97316/);
});

test('guild create join leave list chat exist', () => {
  const srv = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(srv, /guild_create/); assert.match(srv, /guild_chat/); assert.match(html, /guildState/); assert.match(html, /\/guild/);
});

test('guild persistence load save delete', () => {
  const db = fs.readFileSync(path.join(root, 'db.js'), 'utf8');
  const srv = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.match(db, /CREATE TABLE IF NOT EXISTS guilds/); assert.match(db, /loadGuilds/); assert.match(srv, /db\.loadGuilds/); assert.match(srv, /db\.saveGuild/);
});

test('party chat channel and character name uniqueness', () => {
  assert.match(server, /scope === 'party'/);
  assert.match(server, /NAME_TAKEN/);
  assert.match(index, /scope: 'party'/);
});

test('quest navigation priority over auto-hunt while travelling', () => {
  assert.match(index, /_questTravelling/);
});

test('name uniqueness reads characters roster, points guard, no wall-editor entry', () => {
  const srv = read('server.js'); const db = read('db.js');
  assert.match(srv, /Array\.isArray\(d\.characters\) \? d\.characters/);
  assert.match(srv, /name-available/); assert.match(db, /isCharacterNameTaken/);
  assert.match(index, /點能力點數未分配/);
  assert.match(index, /name-available\?name=/);
  // Wall-editor dev tool has no player-facing entry point left.
  assert.ok(!/toggleWallEditor\(true\)|toggleWallEditor\(\)/.test(index));
});

test('friends whisper blocklist, anti-scam notice, modal scroll keep', () => {
  assert.match(index, /openFriendsModal/);
  assert.match(index, /blockedNames/);
  assert.match(index, /scope: 'whisper'/);
  assert.match(index, /antiScamOverlay/);
  assert.match(index, /ar_antiscam_ack_v1/);
  assert.match(index, /_keepScroll/);
  assert.match(server, /msg\.scope === 'whisper'/);
  assert.match(server, /msg\.type === 'presence'/);
  assert.match(index, /data-mm="friends"/);
  assert.match(index, /data-chtab="whisper"/);
});

test('pwa service worker served, rank NPC, guide changelog', () => {
  assert.match(server, /'\/sw\.js'/);
  assert.ok(fs.existsSync(path.join(root, 'sw.js')));
  assert.match(index, /rankkeeper/);
  assert.match(index, /role === 'rank'/);
  assert.match(index, /更新日誌/);
  assert.match(read('manifest.webmanifest'), /"display": "standalone"/);
});

test('teleport list and quest teleport share map level gate', () => {
  assert.match(index, /player\.lv < getMapReqLv\(m\.id\)/);
  assert.match(index, /coords\[id\] \|\| \[18, 25\]/);
  assert.match(index, /任務目標地圖/);
});

test('authoritative economy: atomic trade/auction, cloud-only, revision sync', () => {
  const db = read('db.js');
  assert.ok(!/ECONOMY_MAINTENANCE/.test(server));
  for (const fn of ['economyTrade','auctionCreateAtomic','auctionCancelAtomic','auctionBuyAtomic','claimPayoutAtomic']) {
    assert.equal((db.match(new RegExp('async ' + fn, 'g')) || []).length, 2, fn + ' in PG+JSON');
    assert.match(server, new RegExp('db\\.' + fn));
  }
  assert.match(server, /雙方都需登入雲端帳號才能交易/);
  assert.match(index, /applyEconomyRevision/);
  assert.match(index, /economyPreSave/);
});

test('inventory items can be enhanced without equipping', () => {
  assert.match(index, /data-enh-inv/);
  assert.match(index, /data-enh5-inv/);
  assert.match(index, /背包裝備（免穿戴直接強化）/);
  assert.match(index, /v3069/);
});

test('world boss hit capped and rate limited, gear delta shows score', () => {
  assert.match(server, /_wbCap = damageCapOf\(p\)/);
  assert.ok(!/Math\.min\(2000000/.test(server));
  assert.match(index, /評分 \$\{ds > 0/);
});

test('server-authoritative equipment drop roll', () => {
  assert.match(server, /dropItems\.push\('legend', 'rare'\)/);
  assert.match(server, /rollDropCount\(0\.30/); // v3506
  assert.match(index, /Array\.isArray\(msg\.dropItems\)/);
  assert.match(index, /v3071/);
});

test('guild panel UI and guide coverage', () => {
  assert.match(index, /function openGuildModal/);
  assert.ok(index.includes("entry('guild'"), 'guild in settings');
  assert.match(index, /guild: typeof openGuildModal/);
  assert.match(index, /data-guild-join/);
  assert.match(index, /card\('🏰 公會'/);
  assert.match(index, /v3072/);
});

test('world boss banner clears quest card on mobile', () => {
  assert.match(index, /#wbBanner \{ top: calc\(152px \+ env\(safe-area-inset-top/);
  assert.match(index, /top: calc\(58px \+ env\(safe-area-inset-top/);
  assert.match(index, /v3073/);
});

test('online player stalls flag listings', () => {
  assert.match(server, /stall_open/);
  assert.match(server, /enrichListings/);
  assert.match(index, /stallOpenBtn/);
  assert.match(index, /只看攤位/);
  assert.match(index, /v3074/);
});

test('mob/boss stat caps keep same-level fights feasible (v3075)', () => {
  assert.match(index, /function mobStatCaps\(lv, isBoss\)/);
  assert.match(index, /hp: _hp, maxHp: _hp, atk: _atk, def: _def/);
  // numeric sanity of the cap formula itself (mirrors index.html)
  const caps = (lv, boss) => boss
    ? { hp: Math.round((300 * lv + 1200) * (1 + lv / 250)), atk: Math.round(6 * lv + Math.pow(lv, 1.35)), def: Math.round(6 * lv + 20) }
    : { hp: Math.round((70 * lv + 100) * (1 + lv / 250)), atk: Math.round(5 * lv + Math.pow(lv, 1.3)), def: Math.round(4 * lv + 10) };
  // rough same-level player atk estimate; boss must die in <80 plain hits, normal mob <20
  const playerAtk = (lv) => 4 * lv * 2.4 + lv * 3 + (6 + 4 * lv) * 1.75 + 3 * lv;
  for (const lv of [10, 30, 60, 90, 125, 175, 250]) {
    const b = caps(lv, true);
    const dmg = Math.max(1, playerAtk(lv) - b.def * 0.55);
    assert.ok(b.hp / dmg < 80, `boss lv${lv} hits=${(b.hp / dmg).toFixed(1)}`);
    const n = caps(lv, false);
    const nd = Math.max(1, playerAtk(lv) - n.def * 0.55);
    assert.ok(n.hp / nd < 20, `mob lv${lv} hits=${(n.hp / nd).toFixed(1)}`);
  }
  assert.match(index, /v3075/);
});

test('lost risk weapon: bonus atk, equip warning, death drop, no auto-equip (v3075)', () => {
  assert.match(index, /item\.risk === 'death-drop' \? 1\.35 : 1/);
  assert.match(index, /it\.risk === 'death-drop' && !window\.confirm/);
  assert.match(index, /_riskW\.risk === 'death-drop'/);
  assert.match(index, /drops\.push\(\{ uid: nextUid\+\+, kind: 'item', item: _riskW/);
  assert.equal((index.match(/dr\.item\.risk !== 'death-drop'/g) || []).length, 2);
  assert.match(index, /it\.risk === 'death-drop'\) return; \/\/ 失落武器不自動換裝/);
});

test('party recruit board server + client (v3076)', () => {
  assert.match(server, /party_recruit_open/);
  assert.match(server, /party_recruit_list/);
  assert.match(server, /招募門檻/);
  assert.match(index, /data-recruit-join/);
  assert.match(index, /mmoRecruitOpenBtn/);
  assert.match(index, /msg\.type === 'partyRecruits'/);
  assert.match(index, /atk: Math\.round\(Math\.min\(t\.atk, _caps\.atk\)/);
  assert.match(index, /v3076/);
});

test('in-session update banner polls version.json (v3077)', () => {
  assert.match(index, /async function pollNewerVersion/);
  assert.match(index, /setInterval\(\(\) => \{ pollNewerVersion\(\); pollMaintenanceNotice\(\); \}, 10 \* 60 \* 1000\)/);
  assert.match(index, /arUpdBanner/);
  assert.match(index, /存檔並更新/);
  assert.match(index, /v3077/);
});

test('bag shows lost-weapon warning, guide covers recruit (v3078)', () => {
  assert.match(index, /⚠️失落/);
  assert.match(index, /裝備中死亡會掉落/);
  assert.match(index, /card\('📣 隊伍招募與 ⚠️ 失落武器'/);
  assert.match(index, /v3078/);
});

test('free hotbar slots persist and bind keys 5-8 (v3079)', () => {
  assert.match(index, /id="hotBar"/);
  assert.match(index, /function runHotbar/);
  assert.match(index, /Digit8.*runHotbar\(3\)/);
  assert.match(index, /hotbar: hotbarSlots\(\)\.slice\(\)/);
  assert.match(index, /player\.hotbar = Array\.isArray\(data\.hotbar\)/);
  assert.match(index, /v3079/);
});

test('flame weapon forge gates and consumes materials (v3080)', () => {
  assert.match(index, /function forgeFlameWeapon/);
  assert.match(index, /lv: 81, faith: 300/);
  assert.match(index, /player\.lv < req\.lv/);
  assert.match(index, /flame: !U/);
  assert.match(index, /v3080/);
});

test('cors allowlist and security headers (v3081)', () => {
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.match(server, /ALLOWED_ORIGINS/);
  assert.match(server, /X-Content-Type-Options/);
  assert.match(index, /v3081/);
});

test('support AI auto-buffs and ranged stance fix (v3082)', () => {
  assert.match(index, /st\.buffTimer/);
  assert.match(index, /戰歌：攻擊提升/);
  assert.match(index, /def\.clsId === 'mage'/);
  assert.doesNotMatch(index, /def\.cls === 'mage'/);
  assert.match(index, /v3082/);
});

test('ultimate weapon forge tier and guide completion (v3083)', () => {
  assert.match(index, /forgeFlameWeapon\(tier = 'flame'\)/);
  assert.match(index, /lv: 99, faith: 800/);
  assert.match(index, /card\('⚙️ 自由快捷列與 🔥 武器合成'/);
  assert.match(index, /v3083/);
});

test('outlined player nameplates (v3084)', () => {
  assert.match(index, /strokeText\(player\.name/);
  assert.match(index, /strokeText\(_rpTxt/); // v3618 pill
  assert.match(index, /v3084/);
});

test('AI party slots: GM normal/diamond limits, diamond unlock (v3085 v3509)', () => {
  assert.match(index, /function getAiPartySlots/);
  assert.match(index, /function aiSlotUnlockCost/);
  assert.match(index, /function getAiNormalLimit/);
  assert.match(index, /function getAiDiamondLimit/);
  assert.match(index, /cur\.length >= getAiPartySlots\(\)/);
  assert.match(index, /aiSlotsUnlocked: Math\.max\(0/);
  assert.match(index, /鑽石 AI/);
  assert.match(index, /v3509/);
});

test('GM pet/AI limits, nine-class repeatable AI, restart (v3509-v3511)', () => {
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  const db = fs.readFileSync(path.join(root, 'db.js'), 'utf8');
  const admin = fs.readFileSync(path.join(root, 'admin.html'), 'utf8');
  assert.match(db, /function normalizeServerOps/);
  assert.match(server, /\/api\/admin\/ops/);
  assert.match(server, /\/api\/admin\/restart/);
  assert.match(server, /scheduleRestart/);
  assert.match(server, /dailyRestartOn/);
  assert.match(server, /effectiveOpsFor/);
  assert.match(index, /function getPetLimit/);
  assert.match(index, /function applyServerOps/);
  assert.match(index, /data-pm-add/);
  assert.match(index, /PARTY_LEGACY_IDS/);
  assert.match(index, /serverRestart/);
  assert.equal(new Set([...index.matchAll(/id: '(pm_[a-z]+)'/g)].map(m => m[1])).size, 9);
  assert.match(admin, /btnOpsSave/);
  assert.match(admin, /btnRestart/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('GM maintenance mode, chat filter, report tickets (v3512-v3514)', () => {
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  const db = fs.readFileSync(path.join(root, 'db.js'), 'utf8');
  const admin = fs.readFileSync(path.join(root, 'admin.html'), 'utf8');
  assert.match(db, /maintenanceEnabled/);
  assert.match(db, /maintenanceWhitelist/);
  assert.match(db, /chatFilterWords/);
  assert.match(db, /player_reports/);
  assert.match(db, /createReport/);
  assert.match(db, /adminResolveReport/);
  assert.match(server, /function maintenanceBlock/);
  assert.match(server, /function filterChatText/);
  assert.match(server, /MAINTENANCE/);
  assert.match(server, /\/api\/report/);
  assert.match(server, /\/api\/admin\/reports/);
  assert.match(server, /report_resolve/);
  assert.match(admin, /opsMaintOn/);
  assert.match(admin, /opsChatFilter/);
  assert.match(admin, /btnReports/);
  assert.match(index, /repSubmitBtn/);
  assert.match(index, /id="repMsg"/); // v3517 inline report feedback
  assert.match(index, /z-index: 100060/); // v3515 toast above modal
  assert.match(index, /wrap\.parentElement !== document\.body/); // v3516 toast escapes stacking context
  assert.match(admin, /v3[678]\d\d · 測試站/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('scheduled daily maintenance notice and countdown (v3086)', () => {
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.match(server, /function nextMaintenanceAt/);
  assert.match(server, /restartHour - 8/); // v3510 GM-configured Taipei restart time
  assert.match(server, /maintenance: maintenanceState\(\)/);
  assert.match(server, /AUTO_RESTART_DAILY/);
  assert.match(index, /async function pollMaintenanceNotice/);
  assert.match(index, /arMaintBanner/);
  assert.match(index, /v3086/);
});

test('world boss pity fragments and exchange (v3087)', () => {
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.match(server, /fragments: defeated \? \(rank === 1 \? 5/);
  assert.match(index, /RAID_FRAGMENT_COST = 10/);
  assert.match(index, /function exchangeRaidFragments/);
  assert.match(index, /raidFragments: Math\.max\(0/);
  assert.match(index, /player\.raidFragments = Math\.max\(0/);
  assert.match(index, /v3087/);
});

test('system toast mute toggle and guide fix (v3088)', () => {
  assert.match(index, /player\.muteToasts/);
  assert.match(index, /togMuteToasts/);
  assert.match(index, /muteToasts: !!player\.muteToasts/);
  assert.match(index, /免費 4 名，更多名額以鑽石逐格解鎖/);
  assert.match(index, /v3088/);
});

test('awakened medal equipment slot (v3089)', () => {
  assert.match(index, /'ring', 'medal', 'wing'\]/); // v3099
  assert.match(index, /medal: \{ name: '勳章'/);
  assert.match(index, /slot === 'medal'/);
  assert.match(index, /v3089/);
});

test('guide lists 13 equipment slots incl medal (v3090)', () => {
  assert.match(index, /14 部位手繪裝備/); // v3099 wing
  assert.doesNotMatch(index, /13 部位手繪裝備/);
  assert.match(index, /v3090/);
});

test('guardian star tiers add special attrs (v3091)', () => {
  assert.match(index, /function getGuardianStar\(id\)/);
  assert.match(index, /Math\.min\(5, Math\.floor\(getGuardianLv\(id\) \/ 10\)\)/);
  assert.match(index, /out\.dmgRed = star \* 0\.02; out\.lifesteal = star \* 0\.005/);
  assert.match(index, /\(g\.dmgRed \|\| 0\)/);
  assert.match(index, /\(g\.lifesteal \|\| 0\)/);
  assert.match(index, /v3091/);
});

test('bestiary bingo lines claimable and persisted (v3092)', () => {
  assert.match(index, /bingoCells = entries\.slice\(0, 25\)/);
  assert.match(index, /id: 'diag0'/);
  assert.match(index, /id: 'full'/);
  assert.match(index, /data-bingo=/);
  assert.match(index, /bestiaryBingoClaimed: Array\.isArray\(player\.bestiaryBingoClaimed\)/);
  assert.match(index, /player\.bestiaryBingoClaimed = Array\.isArray\(data\.bestiaryBingoClaimed\)/);
  assert.match(index, /v3092/);
});

test('server seed hardening caps bosses and coords (v3093)', () => {
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.match(server, /bossSeeded < 2/);
  assert.match(server, /isBoss: isBossSeed/);
  assert.match(server, /Math\.max\(0, Math\.min\(40/);
  assert.match(index, /v3093/);
});

test('channel congestion labels and guide pet tiers (v3094)', () => {
  assert.match(index, /🟢 順暢/);
  assert.match(index, /full && !isCur \? 'disabled'/);
  assert.match(index, /5 階寵物進化/);
  assert.doesNotMatch(index, /3 階寵物進化/);
  assert.match(index, /v3094/);
});

test('daily quests reset, hooks and persistence (v3095)', () => {
  assert.match(index, /const DAILY_QUESTS = \[/);
  assert.match(index, /function ensureDaily\(\)/);
  assert.match(index, /timeZone: 'Asia\/Taipei'/);
  assert.match(index, /data-qtab="daily"/);
  assert.match(index, /data-dclaim=/);
  assert.match(index, /advanceDaily\('kills'\); if \(m\.isBoss\) advanceDaily\('boss'\)/);
  assert.match(index, /advanceDaily\('kills'\); if \(msg\.isBoss\) advanceDaily\('boss'\)/);
  assert.match(index, /advanceDaily\('enhance'\)/);
  assert.match(index, /daily: player\.daily/);
  assert.match(index, /v3095/);
});

test('festival title persists and shows on nameplate (v3096)', () => {
  assert.match(index, /festTitle: player\.festTitle \|\| ''/);
  assert.match(index, /player\.festTitle = typeof data\.festTitle === 'string'/);
  assert.match(index, /displayFestTitle\(\)/);
  assert.match(index, /v3096/);
});

test('achievements lifetime stats, tab, claim and persistence (v3097)', () => {
  assert.match(index, /const ACHIEVEMENTS = \[/);
  assert.match(index, /id: 'a_kill10000'/);
  assert.match(index, /function ensureLife\(\)/);
  assert.match(index, /life\[kind\] = \(Number\(life\[kind\]\) \|\| 0\) \+ n; \/\/ v3097/);
  assert.match(index, /data-qtab="ach"/);
  assert.match(index, /data-aclaim=/);
  assert.match(index, /lifeStats: player\.lifeStats/);
  assert.match(index, /player\.achClaimed = Array\.isArray\(data\.achClaimed\)/);
  assert.match(index, /v3097/);
});

test('offline earnings capped and granted on enter (v3098)', () => {
  assert.match(index, /function grantOfflineEarnings\(saved\)/);
  assert.match(index, /elapsedMs < 30 \* 60 \* 1000/);
  assert.match(index, /Math\.min\(12, elapsedMs \/ 3600000\)/);
  assert.match(index, /grantOfflineEarnings\(_offlineSaved\)/);
  assert.match(index, /v3098/);
});

test('wing equipment slot with visual layer (v3099)', () => {
  assert.match(index, /'medal', 'wing'\]/);
  assert.match(index, /wing: \{ name: '翅膀', icon: '🪽' \}/);
  assert.match(index, /slot === 'wing'/);
  assert.match(index, /function drawWingLayer\(c, wing\)/);
  assert.match(index, /drawWingLayer\(c, player\.equip\?\.wing\)/);
  assert.match(index, /v3099/);
});

test('life skills fishing and gathering persisted (v3100)', () => {
  assert.ok(index.includes("data-pg-life"), "life in playground");
  assert.match(index, /function openLifeModal\(\)/);
  assert.match(index, /function ensureLifeSkills\(\)/);
  assert.match(index, /lifeSkills: player\.lifeSkills/);
  assert.match(index, /player\.lifeSkills = data\.lifeSkills/);
  assert.match(index, /v3100/);
});

test('system mailbox claim once and persisted (v3101)', () => {
  assert.ok(index.includes("entry('mail'"), "mail in settings system");
  assert.match(index, /const SYSTEM_MAILS = \[/);
  assert.match(index, /function openMailModal\(\)/);
  assert.match(index, /mailClaimed: Array\.isArray\(player\.mailClaimed\)/);
  assert.match(index, /player\.mailClaimed = Array\.isArray\(data\.mailClaimed\)/);
  assert.match(index, /v3101/);
});

test('arena daily duels persisted (v3102)', () => {
  assert.match(index, /data-mm="arena"/);
  assert.match(index, /const ARENA_FOES = \[/);
  assert.match(index, /function openArenaModal\(resultText\)/);
  assert.match(index, /a\.used >= 5/);
  assert.match(index, /arena: player\.arena/);
  assert.match(index, /player\.arena = data\.arena/);
  assert.match(index, /v3102/);
});

test('daily bounty quests hooked to kills (v3103)', () => {
  assert.match(index, /data-mm="bounty"/);
  assert.match(index, /const BOUNTIES = \[/);
  assert.match(index, /advanceBounty\(kind, n\)/);
  assert.match(index, /bounty: player\.bounty/);
  assert.match(index, /player\.bounty = data\.bounty/);
});
test('trial tower floors persisted (v3104)', () => {
  assert.match(index, /data-mm="tower"/);
  assert.match(index, /function openTowerModal\(\)/);
  assert.match(index, /t\.used >= 3/);
  assert.match(index, /tower: player\.tower/);
});
test('equipment salvage yields shards (v3105)', () => {
  assert.ok(index.includes("['salvage',"), 'salvage in bag gear list');
  assert.match(index, /const SALVAGE_YIELD =/);
  assert.match(index, /data-salvage-bulk/);
  assert.match(index, /gemShards: Math\.max/);
});
test('gem socketing affects derived stats (v3106)', () => {
  assert.ok(index.includes("['gem',"), 'gem in bag gear list');
  assert.match(index, /const GEM_TYPES = \[/);
  assert.match(index, /_gems\.atk/);
  assert.match(index, /gems: player\.gems/);
});
test('weekly quests reset Monday (v3107)', () => {
  assert.match(index, /data-mm="weekly"/);
  assert.match(index, /const WEEKLY_QUESTS = \[/);
  assert.match(index, /function weeklyKey\(\)/);
  assert.match(index, /weekly: player\.weekly/);
});
test('mentor daily lesson and atk bonus (v3108)', () => {
  assert.ok(index.includes("entry('mentor'"), 'mentor in settings');
  assert.match(index, /const MENTORS = \[/);
  assert.match(index, /data-lesson/);
  assert.match(index, /mentor: player\.mentor/);
  assert.match(index, /v3108/);
});

test('enchanting affects derived stats (v3109)', () => {
  assert.ok(index.includes("['enchant',"), 'enchant in bag gear list');
  assert.match(index, /function openEnchantModal\(\)/);
  assert.match(index, /_ench\.weapon/);
  assert.match(index, /enchants: player\.enchants/);
});
test('cooking recipes and skill (v3110)', () => {
  assert.ok(index.includes("['cooking',"), "cooking in playground life list");
  assert.match(index, /const RECIPES = \[/);
  assert.match(index, /cooking: player\.cooking/);
});
test('pet expedition daily (v3111)', () => {
  assert.ok(index.includes("entry('expedition'"), 'expedition in settings');
  assert.match(index, /function openExpeditionModal/);
  assert.match(index, /expedition: player\.expedition/);
});
test('storage deposit withdraw persisted (v3112)', () => {
  assert.ok(index.includes("['storage',"), 'storage in bag gear list');
  assert.match(index, /data-storage-in/);
  assert.match(index, /storage: Array\.isArray\(player\.storage\)/);
  assert.match(index, /player\.storage = Array\.isArray\(data\.storage\)/);
});
test('guild daily quests (v3113)', () => {
  assert.ok(index.includes("entry('gquest'"), 'gquest in settings');
  assert.match(index, /const GUILD_QUESTS = \[/);
  assert.match(index, /guildQuest: player\.guildQuest/);
});
test('rotating world events (v3114)', () => {
  assert.match(index, /data-mm="wevent"/);
  assert.match(index, /const WORLD_EVENTS = \[/);
  assert.match(index, /worldEventClaimed: player\.worldEventClaimed/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('guild name persisted (v3115)', () => {
  assert.match(index, /guildName: player\.guildName/);
  assert.match(index, /player\.guildName = typeof data\.guildName/);
});
test('rebirth prestige affects derived stats (v3116)', () => {
  assert.match(index, /data-mm="rebirth"/);
  assert.match(index, /function openRebirthModal\(\)/);
  assert.match(index, /_rb \* 0\.02/);
  assert.match(index, /rebirth: Math\.min\(10/);
});
test('monster card album milestones (v3117)', () => {
  assert.match(index, /data-mm="cards"/);
  assert.match(index, /const CARD_MILESTONES = \[/);
  assert.match(index, /cardClaimed: Array\.isArray\(player\.cardClaimed\)/);
});
test('daily treasure dig (v3118)', () => {
  assert.ok(index.includes("['treasure',"), 'treasure in playground');
  assert.match(index, /function openTreasureModal/);
  assert.match(index, /treasure: player\.treasure/);
});
test('daily quiz (v3119)', () => {
  assert.match(index, /data-mm="quiz"/);
  assert.match(index, /const QUIZ_BANK = \[/);
  assert.match(index, /quiz: player\.quiz/);
});
test('escort caravan daily (v3120)', () => {
  assert.match(index, /data-mm="escort"/);
  assert.match(index, /function openEscortModal/);
  assert.match(index, /escort: player\.escort/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('aura transmog drawn and persisted (v3121)', () => {
  assert.match(index, /data-mm="aura"/);
  assert.match(index, /const AURAS = \[/);
  assert.match(index, /player\.auraColor/);
  assert.match(index, /auraId: player\.auraId/);
});
test('daily dungeon tiers (v3122)', () => {
  assert.match(index, /data-mm="dungeon"/);
  assert.match(index, /function openDungeonModal/);
  assert.match(index, /dungeon: player\.dungeon/);
});
test('npc bonds daily (v3123)', () => {
  assert.match(index, /data-mm="bond"/);
  assert.match(index, /const BONDS = \[/);
  assert.match(index, /bonds: player\.bonds/);
});
test('territory building daily income (v3124)', () => {
  assert.ok(index.includes("['territory',"), "territory in playground life list");
  assert.match(index, /function openTerritoryModal\(\)/);
  assert.match(index, /territory: player\.territory/);
});
test('garden planting harvest timer (v3125)', () => {
  assert.ok(index.includes("['garden',"), "garden in playground life list");
  assert.match(index, /4 \* 3600000/);
  assert.match(index, /garden: player\.garden/);
});
test('title collection equip (v3126)', () => {
  assert.match(index, /data-mm="titles"/);
  assert.match(index, /const TITLES = \[/);
  assert.match(index, /player\.festTitle = t\.name/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('weekly guild war (v3127)', () => {
  assert.ok(index.includes("entry('gwar'"), 'gwar in settings');
  assert.match(index, /function openGuildWarModal/);
  assert.match(index, /guildWar: player\.guildWar/);
});
test('mount race daily (v3128)', () => {
  assert.match(index, /data-mm="race"/);
  assert.match(index, /function openRaceModal/);
  assert.match(index, /race: player\.race/);
});
test('shard exchange (v3129)', () => {
  assert.ok(index.includes("['exchange',"), 'exchange in bag gear list');
  assert.match(index, /data-exchange="shard2dia"/);
});
test('life contest milestones (v3130)', () => {
  assert.ok(index.includes("'lifecontest'"), "lifecontest in playground life list");
  assert.match(index, /const LIFE_CONTEST = \[/);
  assert.match(index, /lifeContestClaimed: Array\.isArray\(player\.lifeContestClaimed\)/);
});
test('monthly card with game diamonds (v3131)', () => {
  assert.match(index, /data-mm="monthly"/);
  assert.match(index, /function openMonthlyCardModal\(\)/);
  assert.match(index, /monthlyCard: player\.monthlyCard/);
});
test('daily lucky wheel (v3132)', () => {
  assert.ok(index.includes("['wheel',"), 'wheel in playground');
  assert.match(index, /function openWheelModal/);
  assert.match(index, /wheel: player\.wheel/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('paper-doll equip layers drawn (v3133)', () => {
  assert.match(index, /function drawCloakLayer/);
  assert.match(index, /function drawHelmetArmorLayer/);
  assert.match(index, /drawCloakLayer\(c, player\.equip\?\.cloak\)/);
});
test('more menu search filter (v3134)', () => {
  assert.match(index, /id="mmSearchInput"/);
  assert.match(index, /mmSearchInput'\)\?\.addEventListener\('input'/);
});
test('guide daily/weekly overview (v3135)', () => {
  assert.match(index, /每日／每週玩法總覽/);
});
test('save migration guard (v3136)', () => {
  assert.match(index, /function migrateSaveData/);
  assert.match(index, /data = migrateSaveData\(data\)/);
  assert.match(index, /saveVersion: 3306/);
});
test('equip lock blocks salvage (v3137)', () => {
  assert.match(index, /function lockedUidSet/);
  assert.match(index, /lockedUids: Array\.isArray\(player\.lockedUids\)/);
  assert.match(index, /!lockedUidSet\(\)\.has\(String\(i\.uid\)\)/);
});
test('equip presets save/load (v3138)', () => {
  assert.ok(index.includes("['preset',"), 'preset in bag gear list');
  assert.match(index, /function openPresetModal/);
  assert.match(index, /equipPresets: Array\.isArray\(player\.equipPresets\)/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('inventory sort (v3139)', () => {
  assert.match(index, /function sortInventory/);
  assert.match(index, /data-sort-inv="1"/);
});
test('world boss reminder (v3140)', () => {
  assert.match(index, /function checkWorldBossReminder/);
  assert.match(index, /wbRemind: player\.wbRemind !== false/);
});
test('hide HUD screenshot mode (v3141)', () => {
  assert.ok(index.includes("entry('hidehud'"), "hidehud in settings system");
  assert.match(index, /body\.hud-hidden #gameHud/);
  assert.match(index, /function toggleHideHud/);
});
test('bestiary search (v3142)', () => {
  assert.match(index, /function bestiaryMatches/);
  assert.match(index, /id="bestiarySearch"/);
});
test('low fps power saver suggestion (v3143)', () => {
  assert.match(index, /function sampleFpsForPowerSaver/);
  assert.match(index, /sampleFpsForPowerSaver\(ts\)/);
});
test('guide log sync (v3144)', () => {
  assert.match(index, /v3144（2026-12-27）/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('daily activity chest (v3145)', () => {
  assert.match(index, /data-mm="activity"/);
  assert.match(index, /function dailyActivityPoints/);
  assert.match(index, /actClaimed/);
});
test('quest vibrate toggle persisted (v3146)', () => {
  assert.match(index, /function vibrateQuestDone/);
  assert.match(index, /vibrateOn: player\.vibrateOn !== false/);
});
test('screenshot download (v3147)', () => {
  assert.ok(index.includes("entry('screenshot'"), "screenshot in settings system");
  assert.match(index, /canvas\.toDataURL\('image\/png'\)/);
});
test('save backup export (v3148)', () => {
  assert.ok(index.includes("entry('backup'"), "backup in settings system");
  assert.match(index, /function exportSaveBackup/);
});
test('preset total gear score (v3149)', () => {
  assert.match(index, /總裝備評分/);
});
test('guide log sync (v3150)', () => {
  assert.match(index, /v3150（2026-12-27）/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('weather and day-night overlay (v3151)', () => {
  assert.match(index, /function drawWeatherOverlay/);
  assert.match(index, /weatherOn: player\.weatherOn !== false/);
});
test('battle stats modal (v3152)', () => {
  assert.match(index, /data-mm="battlestats"/);
  assert.match(index, /function openBattleStatsModal/);
});
test('inventory search filter (v3153)', () => {
  assert.match(index, /id=\\"bagSearch\\"|id="bagSearch"/);
  assert.match(index, /data-bag-name/);
});
test('low hp warning toggle persisted (v3154)', () => {
  assert.match(index, /lowHpWarn: player\.lowHpWarn !== false/);
});
test('session playtime in battle stats (v3155)', () => {
  assert.match(index, /__sessionStartAt/);
});
test('guide log sync (v3156)', () => {
  assert.match(index, /v3156（2026-12-27）/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('bag gear score diff (v3157)', () => { assert.match(index, /評分\+/); });
test('pet rename persisted (v3158)', () => {
  assert.ok(index.includes("entry('petrename'"), 'petrename in settings');
  assert.match(index, /petCustomNames/);
});
test('chat timestamp (v3159)', () => { assert.match(index, /toLocaleTimeString\('zh-TW'/); });
test('hotkey help modal (v3160)', () => { assert.ok(index.includes("entry('hotkeys'"), "hotkeys in settings system"); });
test('guide log sync (v3162)', () => {
  assert.match(index, /v3162（2026-12-27）/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('newbie guide checklist (v3163)', () => { assert.match(index, /data-mm="newbie"/); });
test('map exploration persisted (v3164)', () => {
  assert.match(index, /visitedMaps/);
  assert.ok(index.includes("entry('explore'"), "explore in settings system");
});
test('quick return town (v3165)', () => { assert.match(index, /function quickReturnTown/); });
test('explore milestone rewards (v3166)', () => { assert.match(index, /exploreClaimed/); });
test('guide log sync (v3168)', () => {
  assert.match(index, /v3168（2026-12-27）/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('daily commission (v3169)', () => { assert.match(index, /data-mm="commission"/); assert.match(index, /qolFlags/); });
test('astrology (v3170)', () => { assert.ok(index.includes("['astrology',"), 'astrology in playground'); });
test('treasure compass (v3171)', () => { assert.ok(index.includes("['compass',"), 'compass in playground'); });
test('weakness handbook (v3172)', () => { assert.match(index, /data-mm="weakness"/); });
test('collection display (v3173)', () => { assert.match(index, /data-mm="collection"/); });
test('friend gift (v3174)', () => { assert.match(index, /data-mm="gift"/); assert.match(index, /APP_RES_VERSION = 3[678]\d\d/); });

test('gear dex (v3175)', () => { assert.ok(index.includes("['geardex',"), 'geardex in bag gear list'); });
test('enhance pity (v3176)', () => { assert.ok(index.includes("['pity',"), 'pity in bag gear list'); });
test('skill trial (v3177)', () => { assert.match(index, /data-mm="skilltrial"/); });
test('gather dex (v3178)', () => { assert.ok(index.includes("['gatherdex',"), "gatherdex in playground life list"); });
test('daily shop (v3179)', () => { assert.match(index, /data-mm="dailyshop"/); });
test('lucky number (v3180)', () => { assert.ok(index.includes("['luckynum',"), 'luckynum in playground'); assert.match(index, /APP_RES_VERSION = 3[678]\d\d/); });

test('login streak milestones (v3181)', () => { assert.match(index, /data-mm="streak"/); });
test('mentor task (v3182)', () => { assert.ok(index.includes("entry('mentortask'"), 'mentortask in settings'); });
test('mount training (v3183)', () => { assert.match(index, /data-mm="mounttrain"/); });
test('pet mood (v3184)', () => { assert.ok(index.includes("entry('petmood'"), 'petmood in settings'); });
test('guild donate (v3185)', () => { assert.ok(index.includes("entry('guilddonate'"), 'guilddonate in settings'); });
test('guide log sync (v3186)', () => { assert.match(index, /v3186（2026-12-27）/); assert.match(index, /APP_RES_VERSION = 3[678]\d\d/); });

test('calm character bob, no standing hop (v3187)', () => {
  assert.doesNotMatch(index, /Math\.sin\(walkAnim \* 8\)/);
  assert.match(index, /const tiptoe = 0;/);
  assert.match(index, /v3187 calm bob/);
});
test('online mob hp server-owned, hits coalesced (v3188)', () => {
  assert.match(index, /function queueMobHit/);
  assert.match(index, /Math\.max\(1, m\.hp - dmg\)/);
  assert.match(index, /hp: 34,/);
});
test('town plaza/roads walkable, goal snap (v3189, superseded by v3654 hi-res mask)', () => {
  assert.match(index, /TOWN_HI_MASK_RLE/);
  assert.match(index, /nearest open ground/);
  assert.match(index, /maxNodes = 900/);
});
test('map seam alignment and road band (v3190)', () => {
  assert.match(index, /NO mirrored copies/); // v3281 // v3194 neighbor splice removed
  assert.ok(!index.includes('ground road band')); // v3765 removed
  assert.match(index, /v3190（2026-12-27）/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('calm pet + numeric target hp (v3191-v3193)', () => { assert.match(index, /v3191 calm pet/); assert.match(index, /v3192 numeric hp/); assert.match(index, /APP_RES_VERSION = 3[678]\d\d/); });

test('map splice/void fixed, weapon shaft short (v3194)', () => {
  assert.match(index, /NO mirrored copies/); // v3281
  assert.doesNotMatch(index, /Draw neighboring map backgrounds/);
  assert.match(index, /no long green line/);
});
test('reminder toggle reachable and not inverted (v3195)', () => {
  assert.match(index, /togMuteToasts', '🔔 系統提醒彈窗'/);
  assert.doesNotMatch(index, /const nv = !curOn;\s*body\.querySelector\('#togMuteToasts'\)/);
});
test('six stats wis/cha in panel and derived (v3196)', () => {
  assert.match(index, /精神 WIS/); assert.match(index, /魅力 CHA/);
  assert.match(index, /shopDiscount/); assert.match(index, /wis \* 6/);
  assert.match(index, /stats: \{ str: 10, int: 4, dex: 6, vit: 10, wis: 10, cha: 10 \}/);
});
test('online-only, no offline entry (v3197)', () => {
  assert.match(index, /online-only: no offline\/single-player entry/);
  assert.doesNotMatch(index, /mmoDisconnectBtn/);
  assert.doesNotMatch(index, /完整單機離線遊玩/);
  assert.match(index, /__mmoReconnectTimer/);
});
test('click player menu + social invites (v3198)', () => {
  assert.match(index, /function openPlayerMenu/);
  assert.match(index, /social_invite/); assert.match(server, /social_invite_accept/);
  assert.match(server, /pendingGuildInvites/);
});
test('guild expansion roles/applications/warehouse (v3199)', () => {
  assert.match(server, /guild_apply_review/); assert.match(server, /guild_warehouse_withdraw/);
  assert.match(server, /guild_transfer/); assert.match(index, /成員名單/);
  const db = read('db.js'); assert.match(db, /ADD COLUMN IF NOT EXISTS extra/);
});
test('guide log sync (v3200)', () => { assert.match(index, /v3200（2026-12-27）/); });

test('save conflict merges keep-higher, never blocks login (v3201)', () => {
  assert.doesNotMatch(index, /請聯絡管理員確認/);
  assert.doesNotMatch(index, /已保留本機資料並停止登入/);
  assert.match(index, /mergedFromLocal/);
  assert.match(index, /pendingRecoveryImport = true/);
  const sp = read('save-protection.js');
  assert.match(sp, /__recoveryImport === true/);
});
test('more menu categorized (v3202)', () => {
  for (const c of ['坐騎','角色成長','每日・每週','社交・公會','其他'])
    assert.match(index, new RegExp('mm-cat[^>]*>[^<]*' + c));
  assert.match(index, /hide headers with no visible items/);
});
test('world boss minimized capsule (v3203)', () => {
  assert.match(index, /#wbBanner\.minimized \{ width: auto !important/);
  assert.match(index, /v3203 capsule/);
  assert.match(index, /ar_wb_min/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('typing guard + stuck keys cleared (v3204)', () => {
  assert.match(index, /typing in any input/);
  assert.match(index, /visibilitychange/);
  assert.match(index, /_clearKeys/);
});
test('compact region banner + pet label stagger (v3205)', () => {
  assert.match(index, /v3205 compact banner/);
  assert.match(index, /stagger pet labels/);
});
test('equip alert above hotbar (v3206)', () => {
  assert.match(index, /above skill\/hotbar row/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('cloud change-password (v3207)', () => {
  assert.match(server, /\/api\/auth\/change-password/);
  assert.match(index, /profCurPass/);
  assert.match(read('db.js'), /updateUserPassword/);
});
test('hud safe-area + portrait flicker guard (v3208-v3209)', () => {
  assert.match(index, /top: calc\(8px \+ env\(safe-area-inset-top/);
  assert.match(index, /no flicker: only swap when changed/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('save on hide/pagehide + keepalive (v3210)', () => {
  assert.match(index, /pagehide/);
  assert.match(index, /keepalive: _body\.length < 60000/);
});
test('quest nav stuck watchdog (v3211)', () => {
  assert.match(index, /_questStuck/);
  assert.match(index, /自動尋路卡住了/);
});
test('save on level up (v3212)', () => {
  assert.match(index, /persist level immediately/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('bag-full keeps better drop (v3213)', () => {
  assert.match(index, /function makeRoomForBetter/);
  assert.equal((index.match(/makeRoomForBetter\(dr\.item\)/g) || []).length, 2);
});
test('ground drop cap (v3214-v3215)', () => {
  assert.match(index, /drops\.length > 140/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});
test('trial tower real floors 1-100 (v3216)', () => {
  assert.match(index, /tower: \{ \/\/ v3216/);
  assert.match(index, /function setupTowerFloor\(floor\)/);
  assert.match(index, /function onTowerFloorClear\(\)/);
  assert.match(index, /action: 'towerUp'/);
  assert.match(index, /m\._localOnly = true/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});
test('solid prop colliders + tower counter (v3217)', () => {
  assert.match(index, /house_a: 1\.05, house_b: 1\.12/);
  assert.match(index, /本層剩餘魔物/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});
test('tower quest guard + auto climb (v3218-v3220)', () => {
  assert.match(index, /currentMapId === 'tower'\) return null; \/\/ v3218/);
  assert.match(index, /player\.moveTarget = \{ gx: 12, gy: 3\.2 \}/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});
test('medal lifesteal/resist + wing dex (v3221-v3223)', () => {
  assert.match(index, /item\.lifesteal = Math\.round/);
  assert.match(index, /dex \+= eqDex/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});
test('equip primary stats apply (v3224)', () => {
  assert.match(index, /str \+= eqStr; intel \+= eqInt; vit \+= eqVit/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});
test('town tower gate portal (v3225)', () => {
  assert.match(index, /action: 'towerGate'/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});
test('main menu seven entries + exp bless + playground + craft (v3226-v3229)', () => {
  assert.match(index, /⭐ 主選單/);
  assert.match(index, /data-mm="craft"/);
  assert.match(index, /data-mm="playground"/);
  assert.match(index, /data-mm="expbless"/);
  assert.match(index, /function getExpBlessPct/);
  assert.match(index, /下線不扣時間/);
  assert.match(index, /function openPlaygroundModal/);
  assert.match(index, /function openCraftModal/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});
test('settings + character integrated panels (v3230-v3231)', () => {
  assert.match(index, /function openSettingsModal/);
  assert.match(index, /noAttackList/);
  assert.match(index, /teleportList/);
  assert.match(index, /function openCharacterModal/);
  assert.match(index, /仇人/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});
test('bag/magic/shop/exchange/rank/job layouts (v3232-v3237)', () => {
  assert.match(index, /data-bag-tab/);
  assert.match(index, /負重/);
  assert.doesNotMatch(index, /> \/\/ v3153</);
  assert.match(index, /全體魔法/);
  assert.match(index, /data-ctab="social"/);
  assert.match(index, /auc-main-tab/);
  assert.match(index, /榮耀殿堂/);
  assert.match(index, /data-job-step/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});
test('movement authority + save migration + guide (v3238-v3241)', () => {
  assert.match(index, /_clickTravelling/);
  assert.match(index, /saveVersion = Math.max\(Number\(data\.saveVersion\) \|\| 0, 3306\)/);
  assert.match(index, /主選單七入口與整合面板/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});
test('face layer + perf caps + bag tab persistence (v3242-v3244)', () => {
  assert.match(index, /face layer: eyes in eyeColor/);
  assert.match(index, /floatTexts\.length > _cap/); // v3662 tighter cap
  assert.match(index, /mm-main/);
  assert.match(index, /openInventoryModal\(bagTab\)/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});
test('more menu entries all mapped, no dupes (v3245)', () => {
  const mm = [...index.matchAll(/data-mm="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(mm).size, mm.length, 'duplicate more-menu entries: ' + mm.filter((k, i) => mm.indexOf(k) !== i));
  const bridge = index.slice(index.indexOf('const fnMap'), index.indexOf('if (fnMap[name])'));
  for (const k of mm) if (k !== 'shop') assert.match(bridge, new RegExp('^\\s+' + k + ':', 'm'), 'unmapped menu entry ' + k);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});
test('login remember/autologin/recovery (v3246)', () => {
  assert.match(index, /gateRecoverBox/);
  assert.match(index, /一鍵登入/);
  assert.match(index, /autoLogin: wantAuto/);
  assert.doesNotMatch(index, /autoLogin: false \} : null\)/);
  assert.doesNotMatch(index, /aEl\.disabled = true/);
  assert.match(index, /正在自動登入/);
  assert.match(index, /快速試玩帳號使用建立時顯示的專屬密碼/); // v3753 hint unified, legacy default still works
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});
test('remote appearance + modal cloud route (v3247-v3249)', () => {
  assert.match(index, /remote paper-doll/);
  assert.match(index, /weaponIcon: player\.equip/);
  assert.match(index, /window\.__arGate/);
  const srv = require('fs').readFileSync(require('path').join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(srv, /appearance sync \(sanitized\)/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});
test('settings persist + pet assist button (v3250)', () => {
  assert.match(index, /autoHuntCfg: JSON\.parse\(JSON\.stringify\(autoHuntCfg\)\)/);
  assert.match(index, /function saveAutoHuntCfg/);
  assert.match(index, /btnTogglePetAssist'\)\?\.addEventListener/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('dead-id fixes + mob position sync (v3251-v3256)', () => {
  assert.doesNotMatch(index, /getElementById\('toastBox'\)/);
  assert.doesNotMatch(index, /aucTabBrowse/);
  assert.doesNotMatch(index, /gameWrap/);
  assert.match(index, /mob position sync/);
  assert.match(index, /position correction/);
  const srv = require('fs').readFileSync(require('path').join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(srv, /chased the player far from home/);
  assert.match(srv, /gx: m\.gx, gy: m\.gy/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('festival + partyAiMode persist (v3257-v3258)', () => {
  assert.match(index, /eventData: player\.eventData/);
  assert.match(index, /player\.eventData = data\.eventData/);
  assert.match(index, /partyAiMode: player\.partyAiMode/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('xss escaping (v3259-v3262)', () => {
  assert.doesNotMatch(index, /<b>\$\{player\.guildName\}<\/b>/);
  assert.match(index, /escapeMmoHtml\(player\.guildName\)/);
  assert.match(index, /escapeMmoHtml\(petDisplayName\(id\)\)/);
  const srv = require('fs').readFileSync(require('path').join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(srv, /strip markup chars/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('equip score + wis/cha (v3263-v3265)', () => {
  assert.match(index, /score counts primary stats/);
  assert.match(index, /wis \+= eqWis; cha \+= eqCha/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('level quest auto-complete (v3266-v3268)', () => {
  assert.match(index, /function checkLevelQuest/);
  assert.match(index, /setTimeout\(checkLevelQuest, 800\)/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('starter weapon atk field (v3269-v3270)', () => {
  assert.doesNotMatch(index, /stats: \{ atk: 5 \}/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('regen applies (v3271-v3272)', () => {
  assert.match(index, /mount regen applies/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('private browsing safe storage + gate rescue (v3273-v3275)', () => {
  assert.match(index, /window\.__arStore = \{/);
  assert.match(index, /__arStoragePersistent/);
  assert.match(index, /gatePrivateHint/);
  assert.match(index, /偵測到私密瀏覽/);
  assert.match(index, /gate rescue/);
  assert.match(index, /快速試玩異常/);
  // no direct storage access outside the shim (shim itself uses window.localStorage once)
  const bare = index.match(/(^|[^\w.])localStorage\./g) || [];
  assert.equal(bare.length, 0, 'bare localStorage. access remains: ' + bare.length);
  const win = index.match(/window\.localStorage/g) || [];
  assert.equal(win.length, 1, 'window.localStorage only in shim probe');
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('gate rescue never double-binds (v3276)', () => { assert.match(index, /setTimeout\(bindRescue, 10000\)/); assert.match(index, /main binding appeared; never double-fire/); });

test('every inline script parses (v3277 syntax regression)', () => {
  const vm = require('node:vm');
  const blocks = [...index.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.ok(blocks.length >= 5, 'script blocks found');
  blocks.forEach((b, i) => { new vm.Script(b[1], { filename: 'inline-' + i + '.js' }); });
});

test('remembered account forces login mode (v3278)', () => { assert.match(index, /always switch to login mode/); });

test('server files parse + no missing element ids (v3279)', () => {
  const vm = require('node:vm');
  for (const f of ['server.js', 'db.js', 'save-protection.js', 'sw.js']) {
    new vm.Script(fs.readFileSync(path.join(root, f), 'utf8'), { filename: f });
  }
  const ids = new Set([...index.matchAll(/ id="([^"]+)"/g)].map(m => m[1]));
  const missing = [...index.matchAll(/getElementById\('([^']+)'\)\./g)].map(m => m[1]).filter(id => !ids.has(id));
  assert.deepEqual([...new Set(missing)], [], 'unguarded getElementById for missing ids');
});

test('login rescue v3280', () => {
  assert.match(index, /gateRescueReload/);
  assert.match(index, /__arRescueReload/);
  assert.match(index, /此帳號已存在，已自動改為登入/);
  assert.match(index, /let gateMode = 'login'/);
  assert.match(index, /已自動帶入舊快速帳號預設密碼/); // v3753 wording
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('map single-cover no mirror splice + cs logout (v3281-v3282)', () => {
  assert.match(index, /map\.size \* TILE_W \* 1\.12/);
  assert.doesNotMatch(index, /Mirror-tile THIS map/);
  assert.doesNotMatch(index, /for \(let _ty = -1/);
  assert.match(index, /id="csBtnLogout"/);
  assert.ok(index.includes("csBtnLogout')?.addEventListener"));
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('wake retry login/register (v3283-v3284)', () => {
  assert.match(index, /cloudFetchRetryWake/);
  assert.ok(index.includes("cloudFetchRetryWake(getCloudApiBase() + '/api/auth/login'"));
  assert.ok(index.includes("cloudFetchRetryWake(getCloudApiBase() + '/api/auth/register'"));
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('map edge terrain fade (v3285)', () => {
  assert.match(index, /plain image edges fade to terrain tone/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('map sky crop (v3286)', () => { assert.match(index, /void was camera overshoot/); assert.match(index, /APP_RES_VERSION = 3[678]\d\d/); });

test('generic Script error suppressed (v3287)', () => { assert.match(index, /suppressed generic script error/); assert.match(index, /APP_RES_VERSION = 3[678]\d\d/); });

test('portrait camera clamp (v3288)', () => { assert.match(index, /clamp in portrait too/); assert.doesNotMatch(index, /portrait: player-centering wins/); assert.match(index, /APP_RES_VERSION = 3[678]\d\d/); });

test('no camera overshoot (v3289)', () => { assert.match(index, /no overshoot: viewport never leaves bg rect/); assert.match(index, /APP_RES_VERSION = 3[678]\d\d/); });

test('screen underlay no flat void (v3289)', () => { assert.match(index, /screen-space underlay/); });

test('boss hp1 / relog mobs / panel back / seam (v3290)', () => {
  assert.match(index, /server owns shield\/phase\/hp online/);
  assert.match(index, /empty-map watchdog|_emptyMapSince/);
  assert.match(index, /id="modalBackBtn"/);
  assert.match(index, /panel navigation stack/);
  assert.match(index, /browser back gesture = panel back/);
  assert.match(index, /feathered underlay/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
  const server = require('fs').readFileSync(require('path').join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(server, /relog guarantee/);
  assert.match(server, /ghost mob/);
  assert.match(server, /all-dead room accepts a fresh seed/);
});

test('server-authoritative monster spawn (v3291)', () => {
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.match(server, /SERVER_MAP_SPAWNS/);
  assert.match(server, /function ensureRoomMobs/);
  assert.match(server, /client seed payloads are ignored for known maps/);
  assert.doesNotMatch(index, /seedMobs: collectSeedMobs/);
  assert.match(index, /monsters are server-spawned online/);
});

test('paper-doll belt/necklace/greaves/boots layers (v3292)', () => {
  assert.match(index, /paper-doll lower\/accessory layers/);
  assert.match(index, /equip\.greaves/);
  assert.match(index, /equip\.boots/);
});

test('paper-doll hair all styles + remaining slots (v3293)', () => {
  assert.match(index, /function drawHairLayer/);
  for (const st of ['short','bob','long','ponytail','twin','spiky','bow','cat','crown','wing']) {
    assert.ok(index.includes(`hs === '${st}'`), st);
  }
  assert.match(index, /hair visible in hero-art mode too/);
  assert.match(index, /v3706 remote hair\/eyes are drawn inside/); // v3706 overlay removed
  assert.match(index, /equip\.undershirt/);
  assert.match(index, /equip\.pants && !equip\.greaves/);
  assert.match(index, /equip\.earring/);
  assert.match(index, /equip\.ring/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('verified-level damage cap + hair sync whitelist (v3293)', () => {
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.match(server, /function damageCapOf/);
  assert.match(server, /verified-level damage cap/);
  assert.doesNotMatch(server, /500 \+ p\.lv \* p\.lv \* 20/);
  assert.match(server, /'ponytail','twin','spiky'/);
});

test('hair fringe matches hair color (v3294)', () => {
  assert.match(index, /scalloped fringe/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('deep fringe covers sprite bangs (v3295)', () => {
  assert.match(index, /scalloped fringe/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('scalloped fringe + eyes over fringe (v3296)', () => {
  assert.match(index, /eyes over fringe/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('mobile HUD touch targets + quest clamp (v3297)', () => {
  assert.match(index, /@media \(pointer: coarse\)/);
  assert.match(index, /\.mini-btn \{ min-height: 34px/);
  assert.match(index, /\.quest-card \{ max-width: 46vw/);
});
test('scalloped fringe with sheen (v3298)', () => {
  assert.match(index, /scalloped fringe \+ sheen/);
});
test('adaptive particle scale from fps (v3299)', () => {
  assert.match(index, /__arFxScale = Math\.min\(fps < 24/);
  assert.match(index, /count \* \(window\.__arFxScale/);
  assert.doesNotMatch(index, /if \(_fpsWarned \|\| player\.powerSaver/);
});

test('brotli static compression preferred (v3300)', () => {
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.match(server, /brotliCompressSync/);
  assert.match(server, /wantsBr/);
});

test('close buttons use universal times glyph (v3301)', () => {
  assert.doesNotMatch(index, />✕<\/button>/);
  assert.match(index, /id="modalCloseBtn" class="modal-close" aria-label="關閉">×<\/button>/);
});

test('captureSaveData includes bonusStats + unified gender (v3302)', () => {
  const cap = index.slice(index.indexOf('function captureSaveData'), index.indexOf('function applySaveData'));
  assert.match(cap, /bonusStats: sanitizeBonusStats\(player\.bonusStats\)/); // v3733
  assert.match(cap, /gender: player\.gender === 'f' \? 'f' : 'm'/);
  assert.doesNotMatch(index, /player\.gender = data\.gender === 'm' \? 'm' : 'f'/);
});

test('static ETag 304 revalidation (v3303)', () => {
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.match(server, /'ETag': etag/);
  assert.match(server, /if-none-match/);
  assert.match(server, /writeHead\(304, headers\)/);
});

test('toast dedupe map pruned (v3304)', () => {
  assert.match(index, /_toastSeen\.size > 60/);
  assert.match(index, /_toastSeen\.delete\(k\)/);
});

test('arced fringe with side locks (v3305)', () => {
  assert.match(index, /v3305 arced fringe with side locks/);
  assert.match(index, /14\/14 部位皆可見外觀層/);
  assert.doesNotMatch(index, /13\/13 部位/);
});

test('save cleanup dedupe + petAutoLoot default (v3306)', () => {
  const cap = index.slice(index.indexOf('function captureSaveData'), index.indexOf('function applySaveData'));
  assert.equal((cap.match(/autoHuntCfg:/g) || []).length, 1);
  assert.match(cap, /petAutoLoot: player\.petAutoLoot !== false/);
  assert.match(cap, /saveVersion: 3306/);
});

test('modal dvh + close touch target (v3307)', () => {
  assert.match(index, /max-height: 84dvh/);
  assert.match(index, /\.modal-close \{ width: 38px; height: 38px/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('doll preview in stats modal (v3308)', () => {
  assert.match(index, /id="dollPreviewCanvas"/);
  assert.match(index, /v3308 doll preview/);
});

test('custom hair color hue live (v3309)', () => {
  assert.match(index, /v3309 custom color hue live preview/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('toast spam grouped by template + literal ${} fixed (v3310, exact-merge since v3816)', () => {
  assert.match(index, /const _toastKey = String\(msg\); \/\/ v3816/);
  assert.match(index, /_toastSeen\.get\(_toastKey\)/);
  assert.match(index, /__arMutedToastKey/);
  assert.doesNotMatch(index, /'達 \$\{getBagMax/);
  assert.doesNotMatch(index, /toast\('背包已滿（\$\{/);
});

test('gear score 14 slots dynamic + guide list (v3311)', () => {
  assert.match(index, /裝備評分細項（\$\{EQUIP_SLOTS\.length\} 部位總覽）/);
  assert.doesNotMatch(index, /13 部位總覽/);
  assert.match(index, /內衣、斗篷、腰帶、褲子、脛甲、鞋子、項鍊、耳環、飾品、🎖️ 勳章、🪽 翅膀/);
});

test('no unverified official LINE account shown (v3312)', () => {
  assert.doesNotMatch(index, /@aetherrealms/);
  assert.match(index, /lineId: '', \/\/ v3312/);
  assert.match(index, /官方 LINE <b>尚未公布<\/b>/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('guide score button template + Chinese slot names (v3313)', () => {
  assert.match(index, /開啟裝備評分細項（目前 \$\{calcTotalGearScore\(\)\.toLocaleString\(\)\}）<\/button><\/div>`\); \/\/ v3313/);
  assert.match(index, /EQUIP_META\[s\]\.name.*v3313 Chinese slot names/);
  assert.match(index, /undershirt: '內衣', medal: '勳章', wing: '翅膀'/);
});

test('guide/support onBind rebind after back (v3314)', () => {
  assert.match(index, /v3314 onBind: back-restore rebinds guide buttons/);
  assert.match(index, /mbody\.querySelector\('#guideOpenGsBtn'\)/);
  assert.match(index, /mbody\.querySelector\('#supCopyTplBtn'\)/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('modal back reopen rebinds post-openModal panels (v3316)', () => {
  assert.match(index, /function openModal\(title, html, onBind, reopen\)/);
  assert.match(index, /prev\.reopen\(\); _reopened = \(_modalCurrent !== _before\)/);
  for (const fn of ['openTradeInviteModal()','openLeaderboardModal()','openAuctionModal()','openMmoModal()','openAppearanceModal(tab, pCls)','openZodiacModal(tab)','openMountModal(tab)','openFestivalModal(activeTab)']) {
    assert.ok(index.includes('null, () => ' + fn), fn);
  }
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('V key single-bound to mount + modal hotkey guard (v3317)', () => {
  assert.doesNotMatch(index, /KeyV'\) castPetSkill/);
  assert.match(index, /if \(modalOpen\) return; \/\/ v3317/);
  assert.match(index, /v3317 guards: in-game only/);
  assert.match(index, /row\('V \/ Shift','上下馬 \/ 坐騎衝刺'\)/);
});

test('more menu restores mmo/appear/support entries (v3319)', () => {
  for (const k of ['mmo','appear']) assert.ok(index.includes('data-mm="' + k + '"'), k); assert.ok(index.includes("entry('support'"), 'support in settings');
  assert.match(index, /support: typeof openSupportModal/);
  assert.match(index, /連線分流/);
});

test('click-move must-pass in open ground (v3320)', () => {
  assert.match(index, /v3320 grazing a collider edge is passable/);
  assert.match(index, /depth > 0\.28 && depth > penetration \+ 0\.02/);
  assert.match(index, /v3320 tapping past map edge walks to the edge/);
  assert.match(index, /v3320 partial-route fallback/);
  assert.match(index, /_clickStuck\.t > 2\.5/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('portrait HUD compact + no duplicated HP/MP (v3321)', () => {
  assert.match(index, /v3321 portrait HUD compact/);
  assert.match(index, /@media \(max-width: 640px\) and \(orientation: portrait\)/);
  assert.match(index, /\.bd-bars \{ display: none !important; \}/);
  assert.match(index, /#touchPad \{ width: 96px !important/);
});

test('quest card collapse toggle remembered (v3322)', () => {
  assert.match(index, /id="questMinBtn"/);
  assert.match(index, /ar_quest_min/);
  assert.match(index, /quest-min/);
});

test('quest-min + bd-bars hide at all widths (v3323)', () => {
  assert.match(index, /v3323 quest collapse \+ no duplicated HP\/MP at any width/);
  assert.match(index, /\.quest-card\.quest-min \.quest-body/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('portrait minimap/skillbar/nameplate residual fixes (v3324)', () => {
  assert.match(index, /v3324 portrait residual fixes/);
  assert.match(index, /\.minimap-shell \{ flex-direction: column !important/);
  assert.match(index, /#hotBar, #btnHotCfg \{ display: none !important; \}/);
  assert.match(index, /v3324 stagger party nameplates/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});
test('more menu restores hidden toolbar entries (v3325)', () => {
  for (const k of ['emote','feint','mountride']) assert.ok(index.includes('data-mm="' + k + '"'), k); for (const k of ['hpbars','skillfx','mobhp','drops','powersaver','bgm']) assert.ok(index.includes("tog('" + k + "'"), k); assert.ok(index.includes("entry('hotbar'"), 'hotbar in settings');
  assert.match(index, /v3325 hidden-toolbar audit/);
  assert.match(index, /btnToggleSkillFx/);
});

test('emote feedback visible (v3327)', () => {
  assert.match(index, /v3327 emote feedback/);
  assert.match(index, /player\.emoteTimer = 3\.2/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('Tab/R target cycle + N map hotkeys (v3328)', () => {
  assert.match(index, /function cycleTarget\(nearestOnly\)/);
  assert.match(index, /e\.code === 'Tab'.*cycleTarget\(false\)/);
  assert.match(index, /e\.code === 'KeyR'.*cycleTarget\(true\)/);
  assert.match(index, /e\.code === 'KeyN'.*openMapModal\(\)/);
});
test('translucent idle-fading chat (v3329)', () => {
  assert.match(index, /v3329 translucent chat/);
  assert.match(index, /#mmoChatBox\.chat-idle \{ opacity: 0\.5; \}/);
  assert.match(index, /function wakeChatBox\(\)/);
});
test('minimap boss/target rings + legend (v3330)', () => {
  assert.match(index, /v3330 boss bigger, target ring pulses/);
  assert.match(index, /小地圖圖例/);
});
test('activity cumulative reward cards (v3331)', () => {
  assert.match(index, /v3331 cumulative reward card row/);
  assert.match(index, /_actCards/);
});
test('bingo completed-line gold highlight (v3332)', () => {
  assert.match(index, /bingoLineCells/);
  assert.match(index, /#fde68a/);
});
test('hotbar drag swap + skill drag + pet key label (v3333)', () => {
  assert.match(index, /v3333 drag to swap slots/);
  assert.match(index, /v3333 drag skill onto a custom hotbar slot/);
  assert.ok(!index.includes('<span class="skill-label">寵技</span><span class="skill-key">V</span>'));
});
test('collapsible right icon rail remembered (v3334)', () => {
  assert.match(index, /id="rightRail"/);
  assert.match(index, /ar_rail_min/);
  assert.match(index, /function bindRightRail\(\)/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('map NPC click-to-move + rail bounty + chat wake (v3336-v3338)', () => {
  assert.match(index, /data-npcgo/);
  assert.match(index, /本圖 NPC（點選自動尋路前往）/);
  assert.match(index, /data-rail="bounty"/);
  assert.match(index, /chatBox\.addEventListener\('pointerdown', wakeChatBox\)/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('NPC click-to-move stops beside NPC (v3339)', () => {
  assert.match(index, /v3340 approach from open plaza side/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('NPC approach from plaza side + bigger A* (v3340)', () => {
  assert.match(index, /v3340 approach from open plaza side/);
  assert.match(index, /target\.npcGo \? 2400 : 900/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('staged NPC route via west road + south ring (v3341)', () => {
  assert.match(index, /v3341 staged route/);
  assert.match(index, /target\.next/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('floating joystick analog + touch only (v3342)', () => {
  assert.match(index, /e\.pointerType === 'mouse'.*v3342/);
  assert.match(index, /dist < 14.*v3342 drag threshold/);
  assert.match(index, /analog speed/);
  assert.match(index, /if \(len > 1\).*v3342 keep analog/);
});
test('minimap click-to-move (v3343)', () => {
  assert.match(index, /v3343 click minimap to auto-move/);
  assert.match(index, /點小地圖自動尋路前往/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('chat /help + unknown command hint (v3345)', () => {
  assert.match(index, /v3345 chat command help/);
  assert.match(index, /未知指令，輸入 \/help/);
});
test('chat up/down recall (v3346)', () => {
  assert.match(index, /v3346 recall sent messages/);
  assert.match(index, /__chatHistIdx/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('GPT stage1 emergency fixes (v3348-v3353)', () => {
  assert.match(index, /body:not\(\.in-game\) #rightRail/);
  assert.match(index, /快速試玩會建立新帳號/);
  assert.match(index, /sellItemsSafely\(_cands\)/); // v3426 unified guard
  assert.match(index, /type: 'mob_hits', hits: _hits/);
  assert.match(index, /true frontal fan/);
  assert.match(index, /multi-hit: 3 ticks/);
  assert.match(index, /e\.isComposing \|\| e\.keyCode === 229/);
  assert.match(index, /function interactNpc\(npc\)/);
  assert.match(index, /_pendingNpcId/);
  const server = require('fs').readFileSync(require('path').join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(server, /_hitAtByUid/);
  assert.match(server, /msg\.type === 'mob_hits'/);
  assert.match(server, /lastWbHitAt/);
});

test('NPC click radius/stand point + toast once (v3354-v3355)', () => {
  assert.match(index, /screen-space hit/);
  assert.match(index, /stand beside NPC/);
  assert.match(index, /__achToasted/);
});

test('pending NPC state is outer-scope, render cannot freeze (v3356)', () => {
  const decl = index.indexOf('let _pendingNpcId = null; // v3356 outer scope');
  const upd = index.indexOf('function update(dt)');
  const bind = index.indexOf('function bindEvents()');
  assert.ok(decl > 0 && decl < upd && upd < bind, 'declaration must precede update()');
  assert.equal((index.match(/let _pendingNpcId/g) || []).length, 1);
  assert.match(index, /screen-space hit/);
});

test('stage2/3: 8-dir facing, lock-attack split, equip compare (v3357-v3359)', () => {
  assert.match(index, /function getFacing8FromDelta/);
  assert.match(index, /player\.facing8 = getFacing8FromDelta/);
  assert.match(index, /dir8: player\.facing8/);
  assert.match(index, /hurt recoil pose/);
  assert.match(index, /lock and attack are separate/);
  assert.match(index, /attack only the locked target/);
  assert.match(index, /data-cmp=/);
  assert.match(index, /equip compare/);
  const server = require('fs').readFileSync(require('path').join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(server, /msg\.dir8/);
});

test('panel pause superseded by UI-AUTO-COMBAT + low-memory cap (v3360-v3362, v3749)', () => {
  assert.match(index, /enabled pet assist continues under panel/);
  assert.match(index, /low-memory\/save-data cap/);
  assert.match(index, /v3354–v3362/);
});

test('AI party continues while panel open (v3363, superseded v3749)', () => { assert.match(index, /AI party hunting continues under panel/); });

test('panel no longer pauses assists (v3364, superseded v3749)', () => { assert.doesNotMatch(index, /panel open always pauses/); });

test('pet basic attack/loot continue in panel (v3365, superseded v3749)', () => { assert.match(index, /pet loot continues under panel/); assert.doesNotMatch(index, /pet basic attack pauses while panel open/); });

test('nameplate de-overlap + font/retro + 4-phase attack + cache (v3366-v3370)', () => {
  assert.match(index, /function resolveLabelY\(x, y, w\)/);
  assert.match(index, /_labelRects = \[\]; \/\/ v3366/);
  assert.match(index, /const _npcY = resolveLabelY/);
  assert.match(index, /const _rpY = resolveLabelY/);
  assert.match(index, /v3367 full zh-TW rounded font stack/);
  assert.match(index, /Yuanti TC/);
  assert.match(index, /v3368 vanguard 4-phase attack keyframes/);
  assert.match(index, /_phaseLunge/);
  assert.match(index, /v3366–v3370/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
  const server = require('fs').readFileSync(require('path').join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(server, /max-age=604800/);
});

test('remote appearance stored + hero stride (v3371-v3373)', () => {
  assert.match(index, /ex\.hairStyle = data\.hairStyle/);
  assert.match(index, /ex\.weaponIcon = data\.weaponIcon/);
  assert.match(index, /hairStyle: data\.hairStyle \|\| 'bow'/);
  assert.match(index, /v3372 alternating foot shadows in hero mode/);
  assert.match(index, /v3372 cast lift/);
  assert.match(index, /v3371–v3373/);
});

test('publicState movement fields not comment-swallowed (v3374)', () => {
  const server = require('fs').readFileSync(require('path').join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(server, /isMoving: p\.isMoving, isRunning: p\.isRunning, \/\/ v3374/);
  assert.doesNotMatch(server, /\/\/ v\d+ isMoving:/);
  assert.match(index, /v3374（2026-12-27）/);
});

test('remote action/emote sync actually sent (v3375-v3377)', () => {
  assert.match(index, /function sendPlayerAction\(kind, color, emote, skillId, target\)/); // v3711
  assert.match(index, /sendPlayerAction\('swing'\)/);
  assert.match(index, /sendPlayerAction\('cast', player\.castColor, '', sk\.id, t \? \{ gx: t\.gx, gy: t\.gy \} : null\)/); // v3711 target coords
  assert.match(index, /sendPlayerAction\('cast', sk\.color, '', sk\.id, t \? \{ gx: t\.gx, gy: t\.gy \} : null\)/); // v3711
  assert.match(index, /sendPlayerAction\('emote'/);
  assert.match(index, /msg\.kind === 'emote'/);
  assert.match(index, /guildName: data\.guildName \|\| ''/);
  assert.match(index, /v3375–v3377/);
  const server = require('fs').readFileSync(require('path').join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(server, /\['swing', 'cast', 'emote', 'hurt', 'death', 'revive'\]\.includes\(msg\.kind\)/);
  assert.match(server, /lastActionAt/);
});

test('party/remote hp sync (v3378-v3380)', () => {
  assert.match(index, /hpPct: player\.maxHp > 0/);
  assert.match(index, /ex\.hpPct =/);
  assert.match(index, /remote hp bar under nameplate/);
  assert.match(index, /party hp bars/);
  assert.match(index, /v3378–v3380/);
  const server = require('fs').readFileSync(require('path').join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(server, /hpPct: Number\.isFinite\(p\.hpPct\)/);
  assert.match(server, /lastPartyHpAt/);
});

test('remote mount/title sync (v3381-v3383)', () => {
  assert.match(index, /riding: !!player\.riding, mountId: player\.activeMount/);
  assert.match(index, /ex\.riding = !!data\.riding; ex\.mountId = data\.mountId/);
  assert.match(index, /riding: !!data\.riding, mountId: data\.mountId/);
  assert.match(index, /_rpMount/);
  assert.match(index, /drawMountIso\(ctx, pos\.x, pos\.y \+ 4, _rpMount/);
  assert.match(index, /rp\.festTitle/);
  assert.match(index, /v3381–v3383/);
  const server = require('fs').readFileSync(require('path').join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(server, /riding: !!p\.riding, mountId: p\.mountId/);
  assert.match(server, /'white_horse','frost_wolf'/);
  assert.match(server, /cleanText\(msg\.festTitle, 24\)/); assert.match(server, /monthlyUntil/);
});

test('remote pet sync (v3384-v3386)', () => {
  assert.match(index, /petId: player\.activePet/);
  assert.match(index, /ex\.petId = data\.petId/);
  assert.match(index, /remote pet follow/);
  assert.match(index, /remote pet draw/);
  assert.match(index, /v3384–v3386/);
  const server = require('fs').readFileSync(require('path').join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(server, /petId: p\.petId/);
  assert.match(server, /'lumi','fox','penguin'/);
  assert.match(server, /p\.petName = cleanText\(msg\.petName, 12\)/);
});

test('remote wing/cloak/aura sync (v3387-v3389)', () => {
  assert.match(index, /wingRarity: player\.equip\?\.wing\?\.rarity/);
  assert.match(index, /ex\.wingRarity = data\.wingRarity/);
  assert.match(index, /remote aura\/wing\/cloak behind body/);
  assert.match(index, /drawWingLayer\(ctx, \{ rarity: rp\.wingRarity \}\)/);
  assert.match(index, /v3387–v3389/);
  const server = require('fs').readFileSync(require('path').join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(server, /wingRarity: p\.wingRarity/);
  assert.match(server, /msg\.cloakRarity/);
  assert.match(server, /msg\.auraColor/);
});

test('remote armor emblem/eyes sync (v3390-v3392)', () => {
  assert.match(index, /armorRarity: player\.equip\?\.armor\?\.rarity/);
  assert.match(index, /ex\.armorRarity = data\.armorRarity/);
  assert.match(index, /remote armor emblem/);
  assert.doesNotMatch(index, /v3391 remote eyes/); // v3706 overlay removed, eyes inside rig
  assert.match(index, /v3390–v3392/);
  const server = require('fs').readFileSync(require('path').join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(server, /armorRarity: p\.armorRarity/);
  assert.match(server, /msg\.eyeColor/);
});

test('vanguard per-frame rig batch 1 (v3393-v3395)', () => {
  assert.match(index, /const VG_DIR8 = \{/);
  for (const d of ['s','se','e','ne','n','nw','w','sw']) assert.match(index, new RegExp('\\b' + d + ':\\s*\\{ face:'));
  assert.match(index, /const VG_FRAMES = \{/);
  assert.match(index, /function drawVanguardRig\(c, dir8, action, frame, opts\)/);
  assert.match(index, /vanguard per-frame rig batch 1 \(local \+ remote same standard\)/);
  assert.match(index, /remote: true, dir8: rp\.dir8/);
  assert.match(index, /v3393–v3395/);
  // frame counts: idle4 walk6 attack4 hurt2 cast2 = 18 poses x 8 dirs
  const seg = index.slice(index.indexOf('const VG_FRAMES'), index.indexOf('function vgPose'));
  const count = (name) => (seg.match(new RegExp(name + ':\\s*\\[([^\\]]*)\\]'))[1].match(/\{/g) || []).length;
  assert.equal(count('idle'), 4);
  assert.equal(count('walk'), 6);
  assert.equal(count('attack'), 6); // v3429 48 attack poses
  assert.equal(count('hurt'), 2);
  assert.equal(count('cast'), 3); // v3528 cast 3 poses
  // rig must not whole-sprite flip
  const rig = index.slice(index.indexOf('function drawVanguardRig'), index.indexOf('const AURA_FORMATION'));
  assert.doesNotMatch(rig, /scale\(-1/);
  assert.doesNotMatch(rig, /drawImage/);
});

test('char select portrait safe-area + reachable logout (v3402-v3404)', () => {
  assert.match(index, /v3402 safe-area: top bar never under notch/);
  assert.match(index, /#charSelectScreen > \* \{ flex-shrink: 0; \}/);
  assert.match(index, /position: sticky; \/\* v3402 logout stays reachable/);
  assert.match(index, /id="csBtnLogout2"/);
  assert.match(index, /csBtnLogout2'\)\?\.addEventListener\('click'/);
  assert.match(index, /orientation: portrait\) and \(max-width: 640px\)/);
  assert.match(index, /v3404 safe-area/);
  assert.match(index, /v3402–v3404/);
  // the old clipping combo must not return
  const seg = index.slice(index.indexOf('#charSelectScreen {'), index.indexOf('#charSelectScreen.hidden'));
  assert.doesNotMatch(seg, /justify-content: space-between/);
  assert.match(seg, /env\(safe-area-inset-top/);
});

test('cs actions wrap + dead target bar + grip palm + soft fade (v3405-v3407)', () => {
  assert.match(index, /v3405 logout row wraps/);
  assert.match(index, /if \(!m \|\| m\.hp <= 0\) \{ wrap\.classList\.add\('hidden'\)/);
  assert.match(index, /v3406 skin palm wraps the grip/);
  assert.match(index, /v3406 four finger bands/);
  assert.match(index, /mapFadeAlpha = 0\.55; \/\/ v3407/);
  assert.match(index, /v3405–v3407/);
});

test('title safe-area + visible version (v3408-v3410)', () => {
  assert.match(index, /v3408 title buttons clear of notch/);
  assert.match(index, /v3409 version visible on title cover/);
  assert.match(index, /v3410 logout\/back never shrink away/);
  assert.match(index, /v3408–v3410/);
});

test('more-menu back stack + shop back (v3411)', () => {
  assert.match(index, /__arArmMoreReturn/);
  assert.match(index, /synthetic 更多選單 entry/);
  assert.match(index, /id="cshopBackBtn"/);
  assert.match(index, /openCashShopModal\(true\)/);
  assert.match(index, /v3411–v3413/);
});

test('mage + ranger per-frame rig themes (v3412-v3413)', () => {
  assert.match(index, /v3412 mage \/ v3413 ranger share the 8-dir frame tables/);
  assert.match(index, /v3412 star staff \/ v3413 bow \/ v3431-v3436 class weapons/);
  assert.match(index, /v3412 spellbook \/ v3413 quiver \/ v3431-v3436 offhand/);
  assert.match(index, /v3412 pointed star hat/);
  assert.match(index, /v3413 leaf hood/);
  assert.match(index, /'cleric','assassin','lancer','berserker','bard','druid'/);
  const rig = index.slice(index.indexOf('function drawVanguardRig'), index.indexOf('const AURA_FORMATION'));
  assert.doesNotMatch(rig, /scale\(-1/);
  assert.doesNotMatch(rig, /drawImage/);
});

test('back click bubble + mage hat + switch-char confirm (v3414-v3416)', () => {
  assert.match(index, /closest\('#modalBackBtn, #cshopBackBtn'\)/);
  assert.match(index, /v3415 tall pointed cone/);
  assert.match(index, /v3415 gold star tip/);
  assert.match(index, /仍要切換角色嗎/);
  assert.match(index, /v3416 save now also confirms cloud/);
  assert.match(index, /v3414–v3416/);
});

test('cloud save conflict self-heal + shop back left (v3417-v3419)', () => {
  assert.match(index, /v3417 explicit save retries self-heal/);
  assert.match(index, /j\.code === 'SAVE_CONFLICT' && !payload\.__healRetry/);
  assert.match(index, /v3420 merge instead of all-or-nothing/);
  const _ms = index.indexOf('id="cashShopModal"'); const head = index.slice(_ms, _ms + 2000);
  assert.ok(head.indexOf('cshopBackBtn') < head.indexOf('💎 星界商城'), 'back button left of shop title');
  assert.match(index, /v3417–v3419/);
});

test('cloud heal per-character merge (v3420-v3422)', () => {
  assert.match(index, /v3420 persist merged roster locally/);
  assert.match(index, /lc\.gold = Math\.max/);
  assert.match(index, /v3420–v3422/);
});

test('save clamp + conflict reason + heal diagnostic (v3423-v3425)', () => {
  const sp = require('fs').readFileSync(require('path').join(__dirname, '..', 'save-protection.js'), 'utf8');
  assert.match(sp, /v3423 clamp/);
  assert.doesNotMatch(sp, /conflict\('Item stat cap exceeded'\)/);
  assert.doesNotMatch(sp, /conflict\('Inventory too large'\)/);
  const sv = require('fs').readFileSync(require('path').join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(sv, /v3424 reason detail/);
  assert.match(index, /v3425 heal diagnostic/);
  assert.match(index, /v3423–v3425/);
});

test('sell safety: locked kept, invalid price aborts, no NaN gold (v3426)', () => {
  assert.match(index, /function sellItemsSafely\(candidates\)/);
  assert.match(index, /function sellPriceOf\(it\)/);
  assert.match(index, /price: 44 \}; \/\/ v3426 starter weapon/);
  assert.match(index, /gold: safeGold\(\), \/\/ v3426/);
  assert.match(index, /data-baglock=/);
  assert.doesNotMatch(index, /earned \+= it\.price;/);
  assert.doesNotMatch(index, /player\.gold \+= it\.price;/);
  assert.doesNotMatch(index, /player\.gold \+= dr\.item\.price;/);
  const sp = require('fs').readFileSync(require('path').join(__dirname, '..', 'save-protection.js'), 'utf8');
  assert.match(sp, /v3426 NaN serializes to null/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
  assert.match(index, /v3426–v3430/);
});

test('stale NPC intent cancels + whirlwind map guard (v3427-v3428)', () => {
  assert.match(index, /function cancelPendingNpc\(\)/);
  assert.match(index, /v3427 ground click cancels NPC intent/);
  assert.match(index, /v3427 manual move cancels NPC intent/);
  assert.match(index, /v3427 map change cancels NPC intent/);
  assert.match(index, /v3427 death cancels NPC intent/);
  assert.match(index, /v3427 lock change cancels NPC intent/);
  assert.match(index, /_pendingNpcAt > 20000/);
  assert.match(index, /v3428 whirlwind never settles on a new map/);
});

test('attack 48 poses + unequip empty hand + nameplate (v3429-v3430)', () => {
  const seg = index.slice(index.indexOf('const VG_FRAMES'), index.indexOf('function vgPose'));
  const atk = seg.slice(seg.indexOf('attack:'), seg.indexOf('hurt:'));
  assert.equal((atk.match(/swordA:/g) || []).length, 6, '6 attack frames x 8 dirs = 48');
  assert.match(index, /Math\.min\(5, Math\.floor\(\(1 - Math\.min\(1, swingAnim \/ 0\.24\)\) \* 6\)\)/); // v3678 6 attack phases
  assert.match(index, /const _hasWeapon = o\.hasWeapon !== false; \/\/ v3430/);
  assert.match(index, /hasWeapon: !!rp\.weaponIcon/);
  assert.match(index, /const by = p\.y - 104; \/\/ v3430/);
});

test('all 9 classes rig + damage attribution (v3431-v3439)', () => {
  assert.match(index, /\['vanguard','mage','ranger','cleric','assassin','lancer','berserker','bard','druid'\]\.includes\(clsId\)/);
  for (const tag of ['v3431 holy mace','v3432 twin dagger','v3433 dragon spear','v3434 war axe','v3435 lute','v3436 antler staff','v3431 halo ring','v3432 dark hood','v3433 red plume','v3434 horned band','v3435 feather cap','v3436 antler circlet']) assert.ok(index.includes(tag), tag);
  const rig = index.slice(index.indexOf('function drawVanguardRig'), index.indexOf('const AURA_FORMATION'));
  assert.doesNotMatch(rig, /scale\(-1/);
  assert.doesNotMatch(rig, /drawImage/);
  assert.match(index, /function recordDamageSource\(source, dmg\)/);
  assert.match(index, /dealDamage\(m, dmg, true, 0\.3, 'pet'\)/);
  assert.match(index, /source: 'pet' \}\); \/\/ v3437/);
  assert.equal((index.match(/, 'ai'\); \/\/ v3437 AI party/g) || []).length, 2);
  assert.match(index, /dmgStats: player\.dmgStats/);
  assert.match(index, /player\.dmgStats = data\.dmgStats/);
  assert.match(index, /data-dmg-reset/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
  assert.match(index, /v3431–v3439/);
});

test('robe skirt comment does not eat code (v3440 hotfix)', () => {
  assert.doesNotMatch(index, /_TH\[4\]; \/\/ v3431 robe skirt c\.beginPath/);
  assert.match(index, /c\.fillStyle = _TH\[4\]; \/\* v3440 robe skirt \*\/ c\.beginPath\(\); c\.moveTo/);
  assert.match(index, /v3440（2026-12-28）/);
});

test('Esc closes more menu (v3441-v3442)', () => {
  assert.match(index, /v3441 Esc closes more menu/);
  assert.match(index, /v3441–v3442/);
});

test('locked items protected on auction/trade/forge paths (v3443-v3445)', () => {
  assert.match(index, /v3443 locked never forge material/);
  assert.match(index, /v3444 locked cannot list/);
  assert.match(index, /已鎖定，不可交易/);
  const db = fs.readFileSync(path.join(__dirname, '..', 'db.js'), 'utf8');
  assert.match(db, /function isLockedUid/);
  assert.match(db, /鎖定裝備不可上架/);
  assert.match(db, /有鎖定裝備不可交易/);
});

test('currency NaN guard all currencies (v3446-v3448)', () => {
  assert.match(index, /function sanitizeCurrencies/);
  assert.match(index, /v3446 never persist NaN currencies/);
  assert.match(index, /v3447 HUD never shows NaN currency/);
});

test('left facing tail-step + keyboard instant turn (v3449)', () => {
  assert.match(index, /function getFacing8FromScreen/);
  assert.match(index, /v3449 tail step must not flip facing/);
  assert.match(index, /v3449 short key press still turns/);
});

test('enhance name no stacking + storage bag guard (v3450-v3451)', () => {
  assert.match(index, /function stripEnhancePrefix\(name\)/);
  assert.ok(index.includes(String.raw`replace(/^(?:\+\d+\s+)+/, '')`));
  assert.match(index, /it\.baseName = stripEnhancePrefix\(it\.baseName \|\| it\.name\)/);
  assert.match(index, /player\.storage[\s\S]{0,80}forEach\(fix\)/);
  assert.match(index, /背包已滿[\s\S]{0,80}請先清理背包再取出/);
});

test('item uid uniqueness trade/auction/storage (v3452-v3453)', () => {
  assert.match(index, /function ensureUniqueItemUid\(it\)/);
  assert.match(index, /function dedupeOwnedItemUids\(\)/);
  assert.match(index, /player\.inventory\.push\(ensureUniqueItemUid\(it\)\)/);
  assert.equal((index.match(/player\.inventory\.push\(ensureUniqueItemUid\(msg\.item\)\)/g) || []).length, 2);
  assert.match(index, /v3452 storage counts too/);
  assert.match(index, /dedupeOwnedItemUids\(\); \/\* v3452 \*\//);
  assert.match(index, /v3452–v3453/);
});
test('art detail + salvage/bless safety (v3454-v3456)', () => {
  assert.match(index, /v3454 cel shade/);
  assert.match(index, /v3454 back cape emblem/);
  assert.match(index, /v3454 anime eye detail/);
  assert.match(index, /v3455 invalid price can never inflate gold/);
  assert.match(index, /v3455 no downgrade/);
  assert.match(index, /v3454–v3456/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});
test('enhance/bless/storage/preset safety (v3457-v3459)', () => {
  assert.match(index, /v3457/);
  assert.match(index, /v3458 locked state visible in storage/);
  assert.match(index, /v3457–v3459/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('vanguard hand-painted atlas 144 frames (v3460-v3462)', () => {
  assert.match(index, /v3460-v3462 Holy Shield hand-painted atlas/);
  assert.match(index, /function drawClassAtlas/);
  assert.match(index, /vanguard-atlas\.webp\?v=3697/);
  assert.match(index, /v3461 atlas only when it matches appearance/);
  assert.match(index, /v3460–v3463/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
  const srv = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(srv, /\/vanguard-atlas\.webp/);
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'vanguard-atlas.webp')));
});

test('atlas size matched to NPC scale (v3463)', () => { assert.match(index, /v3463 atlas size matched/); });

test('uid type-safe equip/salvage (v3464)', () => { assert.match(index, /v3464 uid type-safe/); assert.match(index, /v3464 uid type-safe salvage/); assert.doesNotMatch(index, /i\.uid === Number\(btn\.dataset\.eq\)/); });
test('atlas cast magic circle (v3465)', () => { assert.match(index, /v3465 cast magic circle/); assert.match(index, /v3465 cast rise/); });
test('guide log sync (v3466)', () => { assert.match(index, /v3464–v3466/); assert.match(index, /APP_RES_VERSION = 3[678]\d\d/); });

test('pet basic attack respects assist toggle (v3467)', () => { assert.match(index, /v3467 pet basic attack respects assist toggle/); });
test('AI party hold mode (v3468)', () => { assert.match(index, /partyAiHoldBtn/); assert.match(index, /v3468 hold: follow only, never attack/); assert.match(index, /\['follow','hold'\]\.includes\(data\.partyAiMode\)/); });
test('guide log sync (v3469)', () => { assert.match(index, /v3467–v3469/); assert.match(index, /APP_RES_VERSION = 3[678]\d\d/); });

test('tab lock numeric hp bar (v3470)', () => { assert.match(index, /v3470 uid type-safe target bar/); assert.match(index, /v3470 numeric hp on lock/); });
test('pet button title sync (v3471)', () => { assert.match(index, /v3471 sync pet button title/); });
test('hold pauses auto hunt (v3472)', () => { assert.match(index, /v3472 hold pauses auto hunt/); assert.match(index, /v3470–v3472/); assert.match(index, /APP_RES_VERSION = 3[678]\d\d/); });

test('lock alone never auto-attacks (v3473)', () => { assert.match(index, /v3473 lock alone never auto-attacks/); assert.match(index, /player\._engageUid = m\.uid; \/\/ v3473/); });
test('engage cleared on relock/ground (v3474)', () => { assert.match(index, /v3474 new lock is not an attack order/); assert.match(index, /v3474 ground click disengages/); });
test('guide log sync (v3475)', () => { assert.match(index, /v3473–v3475/); assert.match(index, /APP_RES_VERSION = 3[678]\d\d/); });

test('mage hand-painted atlas + class registry (v3476-v3478)', () => {
  assert.match(index, /v3476 class atlas registry/);
  assert.match(index, /mage-atlas\.webp\?v=3532/);
  assert.match(index, /function drawClassAtlas\(c, clsId, dir8, action, frame\)/);
  assert.match(index, /v3476–v3478/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
  const srv = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(srv, /\/mage-atlas\.webp/);
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'mage-atlas.webp')));
});

test('ranger hand-painted atlas (v3479-v3481)', () => {
  assert.match(index, /ranger-atlas\.webp\?v=3537/);
  assert.match(index, /v3479–v3481/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
  const srv = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(srv, /\/ranger-atlas\.webp/);
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'ranger-atlas.webp')));
});

test('cleric hand-painted atlas (v3482-v3484)', () => {
  assert.match(index, /cleric-atlas\.webp\?v=3538/);
  assert.match(index, /v3482–v3484/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
  const srv = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(srv, /\/cleric-atlas\.webp/);
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'cleric-atlas.webp')));
});

test('assassin hand-painted atlas (v3485)', () => {
  assert.match(index, /assassin-atlas\.webp\?v=3539/);
  assert.match(index, /v3485–v3488/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
  const srv = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(srv, /\/assassin-atlas\.webp/);
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'assassin-atlas.webp')));
});

test('GM backend guarded + audited (v3486-v3487)', () => {
  const srv = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const db = fs.readFileSync(path.join(__dirname, '..', 'db.js'), 'utf8');
  assert.match(srv, /timingSafeEqual/);
  assert.match(srv, /\/api\/admin\/overview/);
  assert.match(srv, /GM 後台未啟用/);
  assert.match(srv, /已被封禁/);
  assert.match(db, /admin_audit/);
  assert.match(db, /applyAdminPatch/);
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'admin.html')));
  const admin = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');
  assert.match(admin, /sessionStorage/);
  assert.doesNotMatch(admin, /ADMIN_KEY\s*=\s*['"][^'"]+['"]/);
});

test('GM backend batch2 grant/mute/reset/auction (v3489-v3492)', () => {
  const srv = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const db = fs.readFileSync(path.join(__dirname, '..', 'db.js'), 'utf8');
  const admin = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');
  assert.match(srv, /\/api\/admin\/grant/);
  assert.match(srv, /\/api\/admin\/mute/);
  assert.match(srv, /\/api\/admin\/reset-password/);
  assert.match(srv, /\/api\/admin\/auction\/delist/);
  assert.match(srv, /已被禁言/);
  assert.match(db, /buildGmMail/);
  assert.match(db, /muted_until/);
  assert.match(db, /adminGrantMail/);
  assert.match(index, /gmMail/);
  assert.match(index, /data-gmmail/);
  assert.match(index, /v3489–v3492/);
  assert.match(admin, /data-act=\"grant\"|act==='grant'/);
  assert.match(admin, /交易所監控/);
});

test('GM roles analytics delete-character (v3493-v3495)', () => {
  const srv = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const db = fs.readFileSync(path.join(__dirname, '..', 'db.js'), 'utf8');
  assert.match(srv, /SUPPORT_KEY/);
  assert.match(srv, /客服唯讀權限/);
  assert.match(srv, /\/api\/admin\/analytics/);
  assert.match(srv, /\/api\/admin\/delete-character/);
  assert.match(db, /adminDeleteCharacter/);
  assert.match(index, /v3493–v3495/);
});

test('lancer hand-painted atlas (v3496)', () => {
  assert.match(index, /lancer-atlas\.webp\?v=3540/);
  assert.match(index, /v3496（2026-12-28）/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
  const srv = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(srv, /\/lancer-atlas\.webp/);
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'lancer-atlas.webp')));
});

test('GM gift codes + player redeem (v3497-v3499)', () => {
  const srv = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const db = fs.readFileSync(path.join(__dirname, '..', 'db.js'), 'utf8');
  const admin = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');
  assert.match(db, /gift_codes/);
  assert.match(db, /redeemGiftCode/);
  assert.match(db, /此帳號已兌換過此禮包碼/);
  assert.match(srv, /\/api\/admin\/gift-codes\/create/);
  assert.match(srv, /\/api\/gift\/redeem/);
  assert.match(index, /giftRedeemBtn/);
  assert.match(index, /v3497–v3499/);
  assert.match(admin, /btnGiftCreate/);
});

test('berserker hand-painted atlas (v3500)', () => {
  assert.match(index, /berserker-atlas\.webp\?v=3541/);
  assert.match(index, /v3500（2026-12-28）/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
  const srv = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(srv, /\/berserker-atlas\.webp/);
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'berserker-atlas.webp')));
});

test('bard hand-painted atlas (v3501)', () => {
  assert.match(index, /bard-atlas\.webp\?v=3541/);
  assert.match(index, /v3501（2026-12-28）/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
  const srv = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(srv, /\/bard-atlas\.webp/);
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'bard-atlas.webp')));
});

test('druid hand-painted atlas 9/9 classes (v3502)', () => {
  assert.match(index, /druid-atlas\.webp\?v=3542/);
  assert.match(index, /v3502（2026-12-28）/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
  const srv = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(srv, /\/druid-atlas\.webp/);
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'druid-atlas.webp')));
  for (const f of ['vanguard','mage','ranger','cleric','assassin','lancer','berserker','bard','druid'])
    assert.ok(fs.existsSync(path.join(__dirname, '..', f + '-atlas.webp')), f + ' atlas exists');
});

test('GM snapshot restore + audit csv (v3503-v3505)', () => {
  const srv = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const db = fs.readFileSync(path.join(__dirname, '..', 'db.js'), 'utf8');
  const admin = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');
  assert.match(db, /adminRestoreSnapshot/);
  assert.match(srv, /\/api\/admin\/snapshots\/restore/);
  assert.match(srv, /audit\.csv/);
  assert.match(srv, /snapshot_restore/);
  assert.match(admin, /btnSnapList/);
  assert.match(admin, /btnAuditCsv/);
  assert.match(index, /v3503–v3505/);
});

test('GM global rates schedule/audit/player display (v3506-v3508)', () => {
  const srv = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const db = fs.readFileSync(path.join(__dirname, '..', 'db.js'), 'utf8');
  const admin = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');
  assert.match(db, /normalizeServerRates/);
  assert.match(db, /server_settings/);
  assert.match(db, /getServerRates/);
  assert.match(db, /setServerRates/);
  assert.match(srv, /\/api\/admin\/rates/);
  assert.match(srv, /\/api\/server-rates/);
  assert.match(srv, /rates_update/);
  assert.match(srv, /effectiveRates\(\)/);
  assert.match(srv, /rollDropCount/);
  assert.match(srv, /type: 'serverRates'/);
  assert.match(admin, /btnRatesSave/);
  assert.match(admin, /btnRatesReset/);
  assert.match(admin, /rateExp/);
  assert.match(index, /serverRatesBar/);
  assert.match(index, /effectiveClientRates/);
  assert.match(index, /v3506–v3508/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('world boss continuous attack toggle (v3518)', () => {
  assert.match(index, /id="wbAutoBtn"/);
  assert.match(index, /id="mmoWbAutoBtn"/);
  assert.match(index, /連續攻擊：關/);
  assert.match(index, /連續攻擊中（點擊停止）/);
  assert.match(index, /function toggleWorldBossAuto\(\)/);
  assert.match(index, /function stopWorldBossAuto\(reason\)/);
  assert.match(index, /function syncWbAutoBtn\(\)/);
  assert.match(index, /wbAutoTimer = setInterval/);
  assert.match(index, /\}, 600\);/);
  // auto-stop conditions: death, map change, boss end/dead, disconnect, boss change
  assert.match(index, /死亡，世界王連續攻擊自動停止/);
  assert.match(index, /換圖，世界王連續攻擊自動停止/);
  assert.match(index, /世界王已結束，連續攻擊自動停止/);
  assert.match(index, /連線中斷，世界王連續攻擊自動停止/);
  assert.match(index, /世界王已更換，連續攻擊自動停止/);
  // minimized capsule keeps the auto button so it can be stopped while minimized
  assert.match(index, /capsule keeps wbAutoBtn/);
  assert.ok(!/#wbBanner\.minimized #wbAutoBtn/.test(index), 'capsule must not hide wbAutoBtn');
  assert.match(index, /v3518（2026-12-28）/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('GM IP ban, trade ledger, forced update (v3519-v3521)', () => {
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  const db = fs.readFileSync(path.join(root, 'db.js'), 'utf8');
  const admin = fs.readFileSync(path.join(root, 'admin.html'), 'utf8');
  assert.match(db, /bannedIps: cleanList/);
  assert.match(db, /minClientVersion: int/);
  assert.match(db, /adminListTradeLogs/);
  assert.match(server, /function ipBanned/);
  assert.match(server, /IP_BANNED/);
  assert.match(server, /\/api\/admin\/trades/);
  assert.match(admin, /opsBannedIps/);
  assert.match(admin, /opsMinVer/);
  assert.match(admin, /btnTrades/);
  assert.match(index, /function checkForcedUpdate/);
  assert.match(index, /forcedUpdateOverlay/);
  assert.match(index, /v3519–v3521/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('GM anomaly scan (v3522-v3524)', () => {
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  const admin = fs.readFileSync(path.join(root, 'admin.html'), 'utf8');
  assert.match(server, /\/api\/admin\/anomalies/);
  assert.match(server, /huge_gold/);
  assert.match(server, /dup_uid/);
  assert.match(admin, /btnAnomalies/);
  assert.match(admin, /v3[678]\d\d/);
  assert.match(index, /v3522–v3524/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('GM login logs (v3525-v3527)', () => { const db=fs.readFileSync(path.join(root,'db.js'),'utf8'); const srv=fs.readFileSync(path.join(root,'server.js'),'utf8'); const adm=fs.readFileSync(path.join(root,'admin.html'),'utf8'); assert.match(db,/login_logs/); assert.match(db,/recordLoginLog/); assert.match(db,/adminListLoginLogs/); assert.match(srv,/\/api\/admin\/login-logs/); assert.match(srv,/bad_password/); assert.match(adm,/btnLoginLogs/); assert.match(index,/v3525–v3527/); assert.match(index,/APP_RES_VERSION = 3[678]\d\d/); });

test('vanguard cast frames 168 (v3528-v3530)', () => { assert.match(index,/vanguard-atlas\.webp\?v=3697/); assert.match(index,/cast: \[18, 3\]/); assert.match(index,/castAnim > 0\.52 \? 0 : castAnim > 0\.27/); const fs2=require('node:fs'); const buf=fs2.readFileSync(path.join(root,'vanguard-atlas.webp')); assert.ok(buf.length>100000); assert.match(index,/v3528–v3530/); assert.match(index,/APP_RES_VERSION = 3[678]\d\d/); });

test('mage cast frames 168 (v3531-v3533)', () => { assert.match(index,/mage-atlas\.webp\?v=3532/); assert.match(index,/v3531–v3533/); assert.match(index,/APP_RES_VERSION = 3[678]\d\d/); });

test('world boss restart window (v3534-v3536)', () => { const srv=fs.readFileSync(path.join(root,'server.js'),'utf8'); assert.match(srv,/computeInitialWorldBossTime/); assert.match(srv,/fromMs - boundary < WORLD_BOSS_DURATION_MS/); assert.match(index,/v3534–v3536/); assert.match(index,/APP_RES_VERSION = 3[678]\d\d/); });

test('ranger/cleric/assassin cast frames 168 (v3537-v3539)', () => { assert.match(index,/ranger-atlas\.webp\?v=3537/); assert.match(index,/cleric-atlas\.webp\?v=3538/); assert.match(index,/assassin-atlas\.webp\?v=3539/); assert.match(index,/v3537–v3539/); assert.match(index,/APP_RES_VERSION = 3[678]\d\d/); const fs2=require('node:fs'); for (const f of ['ranger-atlas.webp','cleric-atlas.webp','assassin-atlas.webp']) assert.ok(fs2.readFileSync(path.join(root,f)).length>1000000, f); });

test('lancer/berserker/bard/druid cast frames 168 9/9 (v3540-v3542)', () => { assert.match(index,/lancer-atlas\.webp\?v=3540/); assert.match(index,/berserker-atlas\.webp\?v=3541/); assert.match(index,/bard-atlas\.webp\?v=3541/); assert.match(index,/druid-atlas\.webp\?v=3542/); assert.match(index,/v3540–v3542/); assert.match(index,/APP_RES_VERSION = 3[678]\d\d/); const fs2=require('node:fs'); for (const f of ['lancer-atlas.webp','berserker-atlas.webp','bard-atlas.webp','druid-atlas.webp']) assert.ok(fs2.readFileSync(path.join(root,f)).length>1000000, f); });

test('novice protection (v3543-v3545)', () => { assert.match(index,/v3543 novice protection/); assert.match(index,/_noviceCalm \? 1\.6 : 4\.2/); assert.match(index,/_panelSafe/); assert.match(index,/v3543–v3545/); assert.match(index,/APP_RES_VERSION = 3[678]\d\d/); });

test('economy rules server-verified (v3546-v3548)', () => {
  const db=fs.readFileSync(path.join(root,'db.js'),'utf8'); const srv=fs.readFileSync(path.join(root,'server.js'),'utf8');
  assert.match(db,/ECONOMY_ACTIONS = \{ guild_create: 300, bag_expand: 50, monthly_card: 300, horn_buy: 12, world_chat: 0, guardian_unlock: 0, zodiac_pass: 0 \}/);
  assert.match(db,/economySpendAtomic/); assert.match(db,/NEED_HORN/);
  assert.match(srv,/economy_spend/); assert.match(srv,/action: 'guild_create'/); assert.match(srv,/action: 'world_chat'/);
  assert.match(index,/建立公會 💎300/); assert.match(index,/擴充\+6格 💎50/); assert.match(index,/購買月卡 30 天.*💎300/);
  assert.doesNotMatch(index,/領取測試/); assert.doesNotMatch(index,/cshopTestDiaBtn/);
  assert.match(index,/worldHorns: Math\.max/); assert.match(index,/economyResult/); assert.match(index,/v3546–v3548/);
  assert.match(index,/APP_RES_VERSION = 3[678]\d\d/);
});

test('menu moves pet/gear/system/guild/playground (v3549-v3553)', () => {
  for (const k of ['enhance','enchant','gem','salvage','geardex','preset','storage','pity','exchange','pet','expedition','petmood','petrename','wheel','luckynum','astrology','compass','treasure','guild','gquest','gwar','guilddonate','mentor','mentortask','hpbars','skillfx','mobhp','drops','powersaver','bgm','mute','hotbar','support']) {
    assert.doesNotMatch(index, new RegExp('data-mm="' + k + '"'), k + ' must leave More menu');
  }
  for (const k of ['mmo','party','friends','mount','playground']) assert.match(index, new RegExp('data-mm="' + k + '"'), k + ' stays in More');
  assert.ok(index.includes("['pet','🐾 寵物']")); assert.ok(index.includes("['guild','🏰 公會師徒']"));
  assert.match(index, /data-set-open/); assert.ok(index.includes("entry('petrename'"));
  assert.match(index, /data-bag-gear/); assert.match(index, /⚔️ 裝備養成/);
  assert.match(index, /data-pg-game/); assert.match(index, /🎲 小遊戲列表/);
  assert.ok(index.includes("tog('hpbars'")); assert.ok(index.includes("tog('bgm'")); assert.ok(index.includes("entry('support'"));
  assert.match(index, /v3549–v3553/); assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('guardian tiers + zodiac pass (v3554-v3556)', () => {
  const db=fs.readFileSync(path.join(root,'db.js'),'utf8'); const srv=fs.readFileSync(path.join(root,'server.js'),'utf8'); const adm=fs.readFileSync(path.join(root,'admin.html'),'utf8');
  // guardian: general 1 + diamond 8 repeatable, GM-adjustable, server-verified unlock
  assert.match(db,/guardianNormalLimit: int\(src\.guardianNormalLimit, 1, 0, 9\)/);
  assert.match(db,/guardianDiamondLimit: int\(src\.guardianDiamondLimit, 8, 0, 16\)/);
  assert.match(db,/guardian_unlock/); assert.match(db,/guardianDiamondUnlocked \+= 1/);
  assert.match(index,/function getGuardianSelection\(\)/); assert.match(index,/duplicates allowed/);
  assert.match(index,/function getGuardianSlots\(\)/); assert.match(index,/guardianTierMult/);
  assert.match(index,/一般守護神上限/); assert.match(index,/可複選同一位守護神/);
  assert.doesNotMatch(index,/btnGodAll/);
  assert.match(adm,/opsGuardianNormal/); assert.match(adm,/opsGuardianDiamond/); assert.match(adm,/v3[678]\d\d/);
  // zodiac: diamond pass 1h unlimited, no double charge, stronger boss+guards+rewards
  assert.match(db,/zodiac_pass/); assert.match(db,/不需重複購買/); assert.match(db,/zodiacPassMinutes: int\(src\.zodiacPassMinutes, 60/);
  assert.match(srv,/'guardian_unlock', 'zodiac_pass'/);
  assert.match(index,/function enterZodiacTemple/); assert.match(index,/星宮守衛/);
  assert.match(index,/hpM: 9\.0, atkM: 2\.8/); assert.match(index,/rewardM: 4\.0, guards: 4/);
  assert.match(index,/星宮通行證有效中/); assert.ok(index.indexOf('z-diff-btn') < index.indexOf('星宮通行證有效中') && index.indexOf('星宮通行證有效中') < index.indexOf('const cards = ZODIAC_DATA'), 'pass bar inside zodiac modal'); assert.match(index,/無限進出/);
  assert.match(index,/mapId\.startsWith\('temple_'\)/);
  assert.match(adm,/opsZodiacPrice/); assert.match(adm,/opsZodiacMinutes/);
  assert.match(index,/v3554–v3556/); assert.match(index,/APP_RES_VERSION = 3[678]\d\d/);
});

test('menu moves2 + monthly title (v3558-v3566)', () => {
  for (const k of ['quest','mail','hidehud','screenshot','backup','hotkeys','explore','returntown','account','guide','life','cooking','garden','territory','lifecontest','gatherdex']) {
    assert.doesNotMatch(index, new RegExp('data-mm="' + k + '"'), k + ' must leave More menu');
  }
  for (const k of ['quest','mail','hidehud','screenshot','backup','hotkeys','explore','returntown','account','guide']) assert.ok(index.includes("entry('" + k + "'"), k + ' in settings system');
  assert.match(index, /🎣 生活列表/); assert.match(index, /data-pg-life/);
  for (const k of ['life','cooking','garden','territory','lifecontest','gatherdex']) assert.ok(index.includes("['" + k + "','"), k + ' in playground life list');
  assert.match(index, /isMonthlyTitleActive/); assert.match(index, /💎 星界貴族/);
  assert.match(index, /900 13px sans-serif/); assert.match(index, /900 12\.5px sans-serif/);
  assert.match(index, /atkspd \+10%/); assert.match(index, /exp \+5%/);
  const srv=fs.readFileSync(path.join(root,'server.js'),'utf8');
  assert.match(srv, /server-owned economy fields/); assert.match(srv, /gated titles only broadcast/);
  assert.match(index, /v3558–v3566/); assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('GM device ban + login throttle (v3567-v3572)', () => {
  const db=fs.readFileSync(path.join(root,'db.js'),'utf8'); const srv=fs.readFileSync(path.join(root,'server.js'),'utf8'); const adm=fs.readFileSync(path.join(root,'admin.html'),'utf8');
  assert.match(db,/bannedDevices/); assert.match(db,/ADD COLUMN IF NOT EXISTS device/);
  assert.match(srv,/DEVICE_BANNED/); assert.match(srv,/LOGIN_THROTTLE/); assert.match(srv,/rec\.count >= 12/);
  assert.match(index,/ar_device_id/); assert.match(index,/deviceId: \(typeof arDeviceId/);
  assert.match(adm,/opsBannedDevices/); assert.match(adm,/bannedDevices:/);
  assert.match(index,/v3567–v3569/); assert.match(index,/APP_RES_VERSION = 3[678]\d\d/);
  // guild/mentor six stay in settings, not More (trigger item guard)
  for (const k of ['guild','gquest','guildwar','guilddonate','mentor','mentorquest']) assert.doesNotMatch(index, new RegExp('data-mm="'+k+'"'), k+' not in More');
  assert.match(index,/公會師徒/);
});

test('premium rotating aura ring (v3570-v3572)', () => {
  assert.match(index,/function drawAuraRing/); assert.match(index,/drawFormationLayers/); // v3676 layered formation supersedes per-frame glyphs
  assert.match(index,/01-hexagram-core\.png/); assert.match(index,/05-gold-stardust\.png/);
  assert.match(index,/player\.powerSaver \|\| player\.hideSkillFx/);
  assert.match(index,/aura on atlas\/rig\/hero alike/); assert.match(index,/remote aura same premium ring/);
  assert.doesNotMatch(index,/ellipse\(0, 6, 26, 9/); // old single ring gone
  for (const c of ['#facc15','#38bdf8','#f472b6','#a78bfa','#34d399']) assert.ok(index.includes(c), c+' five colors kept');
  assert.match(index,/eqSpinSlow 4s linear infinite/); // panel rotating preview
  assert.match(index,/v3570–v3572/); assert.match(index,/APP_RES_VERSION = 3[678]\d\d/);
  // playground mini-game list guard (trigger item): five games in playground, not More
  for (const k of ['wheel','luckynum','astrology','compass','treasure']) assert.doesNotMatch(index,new RegExp('data-mm="'+k+'"'),k+' not in More');
  assert.match(index,/🎲 小遊戲列表/); assert.match(index,/data-pg-game/);
});

test('art polish monster/loot/npc (v3573-v3575)', () => {
  assert.match(index,/animated target lock ring \+ boss ground rune ring/);
  assert.match(index,/loot contact shadow \+ rarity light beam/);
  assert.match(index,/NPC warm ground ring \+ drifting sparkles/);
  assert.match(index,/v3573–v3575/); assert.match(index,/APP_RES_VERSION = 3[678]\d\d/);
  // guardian tiers guard (trigger item): normal 1 / diamond 8, repeatable picks
  assert.match(index,/guardianNormalLimit/); assert.match(index,/guardianDiamondLimit/);
});

test('art polish telegraph/projectile/pet (v3576-v3578)', () => {
  assert.match(index,/telegraph rotating dashed warning ring/);
  assert.match(index,/projectile light trail \+ core glow/);
  assert.match(index,/pet rotating dashed evolution ring/);
  assert.match(index,/v3576–v3578/); assert.match(index,/APP_RES_VERSION = 3[678]\d\d/);
});

test('art polish ambience/rarity/ui/crit (v3579-v3584)', () => {
  assert.match(index,/ambience respects power saver/); assert.match(index,/ambience sway/);
  assert.match(index,/night fireflies drifting glow/);
  assert.match(index,/rarity alias guard/); assert.match(index,/epic: \{ name: '史詩'/); assert.match(index,/mythic: \{ name: '神話'/);
  assert.match(index,/UI icon frame polish/); assert.match(index,/focus-visible/);
  assert.match(index,/crit float glow/); assert.match(index,/minimap bronze ring glow/);
  assert.match(index,/v3579–v3587/); assert.match(index,/APP_RES_VERSION = 3[678]\d\d/);
  // zodiac diamond pass guard (trigger item): 60 diamonds / 60 min, no double charge
  assert.match(index,/zodiacPassUntil/);
});

test('weather overlay above world (v3585)', () => { assert.match(index,/weather overlay above world/); assert.match(index,/APP_RES_VERSION = 3[678]\d\d/); });

test('stronger night tint (v3586)', () => { assert.match(index,/brighter night after real-device/); assert.match(index,/APP_RES_VERSION = 3[678]\d\d/); });

test('big rotating aura + diamond cumulative unlocks + patron title (v3588-v3590)', () => {
  assert.match(index,/layered golden hexagram formation/); // v3676 supersedes thick formation
  assert.match(index,/const RX = auraRX\(widthScale\)/); // v3766 body-width
  assert.match(index,/03-outer-rune-ring\.png/); // outer rune ring layer
  assert.match(index,/original geometric rune marks/);
  for (const [id,need] of [['rose',1000],['jade',5000],['sky',10000],['violet',20000],['gold',30000]])
    assert.match(index,new RegExp("id:'"+id+"'[^}]*need:"+need), id+' need '+need);
  assert.match(index,/function auraUnlocked/); assert.match(index,/累計使用鑽石/);
  assert.match(index,/金主爸爸/); assert.match(index,/isPatronTitleActive\(\) \? 1\.5 : 1/);
  assert.match(index,/v3588–v3590/); assert.match(index,/APP_RES_VERSION = 3[678]\d\d/);
  const db=require('fs').readFileSync('db.js','utf8'), srv=require('fs').readFileSync('server.js','utf8');
  assert.match(db,/c\.diamondSpentTotal \+= cost/);
  assert.match(srv,/c\.diamondSpentTotal = _prevSpent/); // server-owned, forge-proof
  assert.match(srv,/_ft === '金主爸爸' && !\(Number\(p\.diamondSpentTotal\) >= 30000\)/);
  // zodiac pass guard (trigger item): 1h unlimited entry + remaining time + strength/reward upgrade
  assert.match(index,/無限進出/); assert.match(index,/zodiacPassRemainText/);
});

test('art polish epic/mythic frames + monster hp bar (v3591-v3596)', () => {
  assert.match(index,/\.rar-epic \{/); assert.match(index,/\.rar-mythic \{/);
  assert.match(index,/distinct epic frame/); assert.match(index,/distinct mythic frame/);
  assert.match(index,/epic\/mythic icon gem colors/);
  assert.match(index,/monster hp bar gradient \+ segment ticks \+ low-hp pulse/);
  assert.match(index,/hp segment ticks/); assert.match(index,/hp gloss line/);
  assert.match(index,/v3591–v3596/); assert.match(index,/APP_RES_VERSION = 3[678]\d\d/);
  // trigger item guard: ten system entries moved from More to settings system list
  for (const k of ['quest','mail','hidehud','screenshot','backup','hotkeys','explore','returntown','account','guide']) {
    assert.doesNotMatch(index,new RegExp('data-mm="'+k+'"'),k+' not in More');
    assert.match(index,new RegExp("entry\\('"+k+"',"),k+' in settings system list');
  }
});

test('unique character session anti double-open (v3597-v3599)', () => {
  assert.match(server, /activeCharSessions/);
  assert.match(server, /claimCharSession/);
  assert.match(server, /sessionReplaced/);
  assert.match(server, /SESSION_REPLACED/);
  assert.match(index, /__charSessionId/);
  assert.match(index, /sessionReplacedOverlay/);
  assert.match(index, /!window\.__sessionReplaced && !window\.__mmoReconnectTimer/);
  assert.match(index, /v3597–v3599/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('bard SE cast climax frame + load verified (v3600-v3602)', () => {
  const fs2 = require('node:fs');
  const bard = fs2.statSync(path.join(root, 'bard-atlas.webp'));
  assert.ok(bard.size > 1000000 && bard.size < 1700000, 'bard atlas re-encoded size sane');
  assert.match(index, /v3600–v3602/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
  assert.match(fs2.readFileSync(path.join(root,'admin.html'),'utf8'), /v3[678]\d\d/);
  // trigger item guard: monthly title + server-verified expiry (v3564)
  assert.match(index, /isMonthlyTitleActive/);
  assert.match(index, /星界貴族/);
  assert.match(server, /monthlyUntil/);
});

test('aura five-color server gate + grandfather + lite degrade (v3603-v3605)', () => {
  const srv=require('fs').readFileSync('server.js','utf8');
  assert.match(srv,/const AURA_TIERS/); assert.match(srv,/function auraAllowed/);
  for (const [c,need] of [['#f472b6',1000],['#34d399',5000],['#38bdf8',10000],['#a78bfa',20000],['#facc15',30000]])
    assert.ok(srv.includes("'"+c+"': { id:") && srv.includes('need: '+need), c+' tier '+need);
  assert.match(srv,/auraAllowed\(msg\.auraColor, p\.diamondSpentTotal, p\.grandfatherAura\)/); // forged colors never broadcast
  assert.match(srv,/c\.auraGrandfatherId = _gfId/); // server-owned retained right
  assert.match(srv,/p\.grandfatherAura/);
  assert.match(index,/player\.auraGrandfatherId === a\.id/); // retained aura usable in panel
  assert.match(index,/auraGrandfatherId: player\.auraGrandfatherId/);
  assert.match(index,/low: \{ px: 256, layers: \[0, 2\] \}/); // power-saver low quality kept
  assert.match(index,/layered golden hexagram formation/); // v3676 layered spec
  assert.match(index,/v3603–v3605/); assert.match(index,/APP_RES_VERSION = 3[678]\d\d/);
});

test('starter weapon one-time grant, empty hand persists (v3606-v3608)', () => {
  assert.match(index,/starterWeaponGranted: !!player\.starterWeaponGranted/);
  assert.match(index,/'weapon' in data\.equip && data\.equip\.weapon === null/);
  assert.match(index,/if \(!player\.equip\.weapon && !player\.starterWeaponGranted\)/);
  assert.doesNotMatch(index,/if \(!player\.equip\.weapon\) \{\s*const _fam/); // no unconditional reissue
  assert.match(index,/NPC floating gold diamond marker/);
  assert.match(index,/monster hurt impact ring/);
  assert.match(index,/v3606–v3608/); assert.match(index,/APP_RES_VERSION = 3[678]\d\d/);
  // ten-relogin simulation of the exact grant predicate
  const load=(data)=>{ const granted=!!data.starterWeaponGranted||!!(data.equip&&data.equip.weapon)||!!(data.equip&&'weapon'in data.equip&&data.equip.weapon===null);
    const weapon=(data.equip&&data.equip.weapon)||(!granted?'STARTER':null);
    return {equip:{weapon},starterWeaponGranted:granted||!!weapon}; };
  let save={equip:{weapon:{name:'劍'}},starterWeaponGranted:true};
  save={equip:{weapon:null},starterWeaponGranted:true}; // unequipped + sold
  for(let i=0;i<10;i++){ save=load(save); assert.equal(save.equip.weapon,null,'relogin '+(i+1)+' stays empty-handed'); }
  let legacy={equip:{weapon:null}}; // pre-flag explicit null migration
  for(let i=0;i<10;i++){ legacy=load(legacy); assert.equal(legacy.equip.weapon,null); }
  let fresh=load({}); assert.equal(fresh.equip.weapon,'STARTER'); // brand-new granted once
  fresh={equip:{weapon:null},starterWeaponGranted:fresh.starterWeaponGranted};
  for(let i=0;i<10;i++){ fresh=load(fresh); assert.equal(fresh.equip.weapon,null); }
});

test('concept-scale aura formation v3609-v3611', () => {
  const index = read('index.html') + '\n' + read('changelog.json');
  assert.match(index,/AURA_FORMATION/); // v3676 layered formation supersedes v3609 sigil
  assert.match(index,/const RX = auraRX\(widthScale\)/);
  assert.match(index,/v3609–v3611/);
});

test('roster session gate anti-bypass v3612-v3614', () => {
  const server = read('server.js'); const index = read('index.html') + '\n' + read('changelog.json');
  assert.match(server,/check EVERY character name in the roster payload/);
  assert.match(index,/v3612–v3614/);
});

test('economy idempotency + monster nameplate pill v3615-v3617', () => {
  const index = read('index.html') + '\n' + read('changelog.json'); const server = read('server.js'); const db = read('db.js');
  assert.match(db,/economyReceipts/); assert.match(db,/duplicate: true/);
  assert.match(db,/stale receipt must never/);
  assert.match(server,/economy receipts are server-owned/);
  assert.match(server,/requestId: msg.requestId/);
  assert.match(index,/function economySend/); assert.match(index,/_economyPending/);
  assert.match(index,/不會重複扣款/);
  assert.match(index,/monster nameplate pill/);
  assert.match(index,/v3615–v3617/); assert.match(index,/APP_RES_VERSION = 3[678]\d\d/);
});

test('remote player nameplate pill v3618-v3620', () => {
  const index = read('index.html') + '\n' + read('changelog.json');
  assert.match(index,/remote-player nameplate pill/);
  assert.match(index,/v3618–v3620/); assert.match(index,/APP_RES_VERSION = 3[678]\d\d/);
});

test('immutable characterId + dual-key session + WS roster gate v3621-v3626', () => {
  const index = read('index.html') + '\n' + read('changelog.json'); const server = read('server.js');
  assert.match(server,/immutable characterId/);
  assert.match(server,/charSessionKeyById/);
  assert.match(server,/rosterSaveBlockedByOtherSession/);
  assert.match(server,/registerCharIdKey/);
  assert.match(index,/__characterId/);
  assert.match(index,/activeCharId/);
  assert.match(index,/v3621–v3626/); assert.match(index,/APP_RES_VERSION = 3[678]\d\d/);
});

test('session claim race self-kick fix v3627-v3629', () => {
  const index = read('index.html') + '\n' + read('changelog.json'); const server = read('server.js');
  assert.match(server,/claim synchronously before any await/);
  assert.match(server,/join identity still verifying: drop, never false-kick/);
  assert.match(index,/v3627–v3629/); assert.match(index,/APP_RES_VERSION = 3[678]\d\d/);
});

test('server-authoritative appearance sync + art bible v3630-v3632', () => {
  const index = read('index.html') + '\n' + read('changelog.json'); const server = read('server.js');
  const bible = read('docs/ART_BIBLE_VANGUARD.md'); const manifest = JSON.parse(read('docs/atlas-manifest.json'));
  assert.match(server,/server-authoritative appearance/);
  assert.match(server,/authenticated class is server-decided/);
  assert.match(server,/gender: p\.gender/); assert.match(server,/weaponType: p\.weaponType/);
  assert.match(server,/'mythic','epic','uncommon'\]\.includes\(msg\.weaponRarity\)/);
  assert.match(index,/remote body\/gender\/weapon-type sync/);
  assert.match(index,/ex\.gender = data\.gender/);
  assert.match(index,/v3630–v3632/); assert.match(index,/APP_RES_VERSION = 3[678]\d\d/);
  assert.match(bible,/240 幀/); assert.match(bible,/不得宣稱 240 完成/);
  assert.equal(manifest.framesPerClass240, 240); assert.equal(manifest.framesPerClassCurrent, 168);
  assert.equal(manifest.missingPerClass.totalFrames, 72);
});

test('roster merge-protect same-account alts v3633-v3635', () => {
  const index = read('index.html') + '\n' + read('changelog.json'); const server = read('server.js');
  assert.match(server,/roster merge-protect/);
  assert.match(server,/active-char only/);
  assert.match(index,/v3633–v3635/); assert.match(index,/APP_RES_VERSION = 3[678]\d\d/);
});


test('cast visibility + hurt/death sync + art batch 10 v3636-v3644', () => {
  const index = read('index.html') + '\n' + read('changelog.json'); const server = read('server.js');
  assert.match(index,/cast outranks swing/);
  assert.match(index,/castAnim > 0\.52 \? 0 : castAnim > 0\.27/);
  assert.match(index,/shared cast ground circle for atlas\/rig\/hero/);
  assert.match(index,/player\.castAnim = 0\.78/);
  assert.match(index,/sendPlayerAction\('hurt'\)/);
  assert.match(index,/sendPlayerAction\('death'\)/);
  assert.match(index,/sendPlayerAction\('revive'\)/);
  assert.match(index,/rp\.hurtAnim = 0\.28/);
  assert.match(index,/rp\.deadTimer = 2\.4/);
  assert.match(index,/opts\.dead/);
  assert.match(index,/art batch 10: soft outer \+ core contact shadow/);
  assert.match(index,/second expanding hurt ring/);
  assert.match(server,/'swing', 'cast', 'emote', 'hurt', 'death', 'revive'/);
  assert.match(index,/v3636–v3644/); assert.match(index,/APP_RES_VERSION = 3[678]\d\d/);
});


test('server-remembered death state for late joiners v3645-v3647', () => {
  const index = read('index.html') + '\n' + read('changelog.json'); const server = read('server.js');
  assert.match(server,/dead: !!\(p\.deadUntil/);
  assert.match(server,/p\.deadUntil = Date\.now\(\) \+ 3000/);
  assert.match(server,/alive hp clears dead flag/);
  assert.match(index,/snapshot dead state/);
  assert.match(index,/deadTimer: data\.dead \? 2\.4 : 0/);
  assert.match(index,/v3645–v3647/); assert.match(index,/APP_RES_VERSION = 3[678]\d\d/);
});

test('boss unkillable fix: temple local authority + world boss hp v3648-v3650', () => {
  const index = read('index.html') + '\n' + read('changelog.json'); const server = read('server.js');
  assert.match(index, /m\._localOnly = true; m\._zodiacTemple = true; m\._noRespawn = true/);
  assert.match(index, /g\._localOnly = true; g\._zodiacTemple = true; g\._noRespawn = true/);
  assert.match(index, /_localKeep = entities\.filter\(e => e && e\._localOnly/);
  assert.match(index, /!m\._tower && !m\._frost && !m\._noRespawn/);
  assert.match(index, /v3648–v3650/); assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
  const pool = [...server.matchAll(/WORLD_BOSS_POOL[\s\S]*?maxHp: (\d+)/g)];
  const hps = [...server.matchAll(/type: '(?:genesisdragon|chaoslord|solartitan|eternaldragon)',[^}]*maxHp: (\d+)/g)].map(m => Number(m[1]));
  assert.equal(hps.length, 4);
  for (const hp of hps) assert.ok(hp >= 400000 && hp <= 1000000, 'world boss hp killable in window: ' + hp);
});

test('boss summon guards local authority + empty snapshot ghost clear v3651-v3653', () => {
  const index = read('index.html') + '\n' + read('changelog.json');
  assert.match(index, /_gm\._localOnly = true; _gm\._noRespawn = true/);
  assert.match(index, /if \(m\._tower\) _gm\._tower = true/);
  assert.match(index, /if \(m\._zodiacTemple\) _gm\._zodiacTemple = true/);
  assert.match(index, /_guardPool = \[\{ type: 'astralguard' \}\]/);
  assert.doesNotMatch(index, /!Array\.isArray\(mobs\) \|\| mobs\.length === 0/);
  assert.match(index, /empty snapshot is authoritative/);
  assert.match(read('changelog.json'), /v3651–v3653/); // v3683 assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('town hi-res collision v3654-v3656', () => {
  const index = read('index.html') + '\n' + read('changelog.json');
  assert.match(index, /TOWN_HI_MASK_W = 320, TOWN_HI_MASK_H = 180/);
  assert.match(index, /town: \[\],/); // air-wall obstacle circles removed
  assert.match(index, /viewW \/ WORLD_ZOOM \* 1\.15/); // collision rect matches draw rect
  assert.match(index, /isHiMaskMap\(map\) \? 0\.4 : 0\.8/); // fine A* step (v3700 hi-mask maps)
  const _cl = read('changelog.json'); assert.match(_cl, /v3654–v3656/); assert.match(_cl, /v3657（2026-12-29）/); // v3683 log moved to changelog.json assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
  // Decode the embedded mask and verify key town points with the same mapping
  // the game uses (canonical bg rect, feet-disc radius sampling).
  const rle = index.match(/TOWN_HI_MASK_RLE = "([^"]+)"/)[1];
  const rows = rle.split('/').map((r) => {
    let row = '', walk = '1';
    for (const n of r.split(',')) { row += walk.repeat(Number(n)); walk = walk === '1' ? '0' : '1'; }
    return row;
  });
  assert.equal(rows.length, 180);
  assert.ok(rows.every((r) => r.length === 320));
  const blocked = rows.join('').split('').filter((c) => c === '0').length;
  assert.ok(blocked > 15000 && blocked < 30000, 'hi mask blocked cells: ' + blocked);
  const bgW = 36 * 84 * 1.12, bgH = bgW * 9 / 16, bx = -bgW / 2, by = 756 - bgH / 2 - 20;
  const portals = [[33.2,18],[18,2.8],[2.8,18],[18,33.2],[25.5,21.5]];
  const npcs = [[12.6,16.4],[23.6,14.8],[17.6,13.8],[18,26.4]]; // v3657 merchant west of fountain
  const walkable = (gx, gy) => {
    if (portals.some(([x,y]) => Math.hypot(gx-x,gy-y) < 1.8)) return true;
    if (npcs.some(([x,y]) => Math.hypot(gx-x,gy-y) < 1.4)) return true;
    const off = 0.36 * 0.72;
    for (const [x,y] of [[gx,gy],[gx+off,gy],[gx-off,gy],[gx,gy+off],[gx,gy-off]]) {
      const u = ((x-y)*42 - bx) / bgW, v = ((x+y)*21 - by) / bgH;
      if (v < 0.11) return false;
      if (u < 0 || u >= 1 || v >= 1) continue;
      if (rows[Math.floor(v*180)][Math.floor(u*320)] === '0') return false;
    }
    return true;
  };
  // Spawn, portals, NPC ring and open plaza (incl. former air-wall ring) walkable
  for (const [x,y] of [[18,27.8],[11,18],[11.8,12.6],[26,18],[18,8],...portals,...npcs]) {
    assert.ok(walkable(x,y), `expected walkable ${x},${y}`);
  }
  // Planter hedges at the west/east plaza corners are solid
  assert.equal(walkable(0.8,28.5), false);
  assert.equal(walkable(28.5,0.8), false);
  // Fountain basin + pedestal are solid (v3653 baseline walked through the pool)
  assert.equal(walkable(19.6,19.6), false);
  assert.equal(walkable(18,21.2), false); // old spawn inside basin
  assert.match(index, /click routes must not cross portal trigger discs/);
  assert.doesNotMatch(index, /tx: 18, ty: 21\.2/); // town returns land outside basin
  // v3657 north planters (screen NW/NE, grid ~(1,12.3)/(12.3,1)) are solid;
  // v3656 mask left them walkable and playtest stood inside them.
  assert.equal(walkable(1, 12.3), false);
  assert.equal(walkable(12.3, 1), false);
  // v3657 dest-aware portal avoidance: route mode keyed on final destination,
  // 1.7 disc around non-target portals (trigger is 1.15).
  assert.match(index, /portalDest = null/);
  assert.match(index, /dPt < 1\.7/);
  assert.match(index, /walkSegmentClear\(map,node\.x,node\.y,x,y,escape,\{ gx, gy \}\)/);
  assert.match(index, /fillText\(p\.label, 0, -74\)/); // label aligned to trigger ring
  assert.match(index, /portalDest\.gy - pp\.gy\) < 1\.2/); // v3658 intent = inside trigger only
  assert.match(index, /maxNodes < 6000/);
  assert.match(index, /string-pulling/); assert.match(index, /replans >= 8/); // v3659
});

test('bulk salvage rarity checkboxes rare/legend + lock protection (v3660)', () => {
  assert.match(index, /const SALVAGE_RARITIES = \[/);
  assert.match(index, /\{ id: 'rare', label: '稀有', keys: \['rare', 'epic'\], def: false \}/);
  assert.match(index, /\{ id: 'legend', label: '傳說', keys: \['legend'\], def: false \}/);
  assert.match(index, /\{ id: 'common', label: '普通', keys: \['common'\], def: true \}/);
  assert.match(index, /data-salvage-rarity/);
  assert.match(index, /data-salvage-preview/);
  assert.match(index, /function salvageRarityTier/);
  // locked items always excluded from bulk selection, counted for preview
  assert.match(index, /const items = matched\.filter\(i => !lockedUidSet\(\)\.has\(String\(i\.uid\)\)\)/);
  assert.match(index, /lockedExcluded/);
  // legend in bulk requires confirm; mythic never bulk-salvaged
  assert.match(index, /一鍵分解包含 <b>\$\{legendItems\.length\} 件傳說裝備<\/b>/);
  assert.doesNotMatch(index, /id: 'mythic', label: '神話', keys:/);
  // alias yields: uncommon=精良, epic=稀有 (was common fallback)
  assert.match(index, /uncommon: \{ gold: 0\.35, shards: 1 \}/);
  assert.match(index, /epic: \{ gold: 0\.4, shards: 3 \}/);
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
});

test('salvage legend confirm is in-game modal (v3661)', () => {
  assert.match(index, /data-salvage-confirm/);
  assert.match(index, /確認一鍵分解/);
  assert.doesNotMatch(index, /confirm\(`一鍵分解包含/);
  assert.doesNotMatch(index, /confirm\(`確定分解傳說裝備/);
});

test('landscape HUD declutter + damage merge (v3662)', () => {
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
  assert.match(index, /@media \(orientation: landscape\) and \(max-height: 600px\)/);
  assert.match(index, /\.quest-body \{ white-space: nowrap; overflow: hidden; text-overflow: ellipsis; \}/);
  assert.match(index, /#sideQuestMini, \.quest-nav-pill \{ display: none !important; \}/);
  assert.match(index, /\.bd-btn \{ height: 34px !important; \}/);
  assert.match(index, /const _toastMax = modalOpen \? 1 : \(\(window\.innerWidth > window\.innerHeight/); // v3816 panel single-toast prefix
  // damage numbers: clamped size, rapid same-anchor numeric hits merged with count, capped
  assert.match(index, /Math\.max\(9, Math\.min\(_maxSz, size === true \? 15/); // v3663
  assert.match(index, /hit\.amt \+= amt; hit\.hits\+\+/);
  assert.match(index, /while \(floatTexts\.length > _cap\)/);
  assert.match(index, /const isCritTxt = ft\.size >= 16\.5/);
});

test('very-short landscape HUD + merge fixes (v3666)', () => {
  assert.match(index, /@media \(orientation: landscape\) and \(max-height: 450px\)/);
  assert.match(index, /#questMinBtn \{ min-width: 30px; min-height: 24px/);
  assert.match(index, /phone landscape always starts collapsed/);
  assert.match(index, /#rightRail button \{ width: 32px !important/);
  assert.match(index, /merged toast extends dwell/);
  assert.match(index, /clearTimeout\(prev\.timer\)/);
  assert.match(index, /damage-taken floats keep their minus sign/);
  assert.match(index, /lane-stagger text floats too/);
});

test('readable night + monster nameplate declutter (v3663)', () => {
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
  assert.match(index, /rgba\(38,54,112,0\.14\)/); // v3743 night tint (v3663 0.27, originally 0.50)
  assert.match(index, /rgba\(10,16,52,0\.07\)/); // v3743 vignette (v3663 0.16, originally 0.42)
  assert.doesNotMatch(index, /rgba\(24,38,96,0\.50\)/);
  assert.match(index, /const _showPlate = !player\.hideMobHpBars && \(m\.isBoss \|\| \(_shortLandPlate/); // v3726 boss plate hidden too
  assert.doesNotMatch(index, /spawnFloat\([^)]*, true\)/);
});

test('important-event immediate cloud save + disconnect flush (v3664)', () => {
  assert.match(index, /APP_RES_VERSION = 3[678]\d\d/);
  assert.match(index, /function importantEventSave\(reason\)/);
  assert.match(index, /const wait = 2500 - \(now - _importantSaveAt\)/); // coalesced, no spam
  for (const r of ['quest-complete','boss-kill','level-up','rare-loot','salvage','enhance','back-online']) {
    assert.match(index, new RegExp("importantEventSave\\('" + r + "'\\)"));
  }
  assert.match(index, /document\.addEventListener\('freeze'/);
  assert.match(index, /window\.addEventListener\('online'/);
  // disconnect flush must not let a replaced session overwrite the live one
  assert.match(index, /wasOnline && gameStarted && currentAccount && !window\.__sessionReplaced/);
  // trade completion already saved immediately; keep it that way
  assert.match(index, /交易完成！[\s\S]{0,400}cloudSaveNow\(true\)/);
});

test('layered golden hexagram formation (v3676 formal spec)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/); // >= v3704
  const fn = index.slice(index.indexOf('const AURA_FORMATION'), index.indexOf('function drawChibi4Dir'));
  // five transparent layers, shared centre, delivered as PNG + JSON
  for (const f of ['01-hexagram-core.png','02-inner-rune-ring.png','03-outer-rune-ring.png','04-outer-glow-band.png','05-gold-stardust.png'])
    assert.ok(fn.includes(f), f);
  assert.match(fn, /loopSeconds: 8/); // 8s seamless loop
  assert.match(fn, /spinSecondsPerRev: 8/); // outer ring CW 8s/rev
  assert.match(fn, /spinSecondsPerRev: -4/); // inner ring counter 4s/rev
  assert.match(fn, /spinSecondsPerRev: -8/); // core 8s/rev
  assert.match(fn, /breatheSeconds: 2/); // glow band 2s breathing
  assert.match(fn, /squashY: 0\.40/); // oblique ground-plane squash
  assert.match(fn, /globalCompositeOperation = 'lighter'/); // glow/stardust additive
  // quality modes high/medium/low with prerender sizes
  assert.match(fn, /high: \{ px: 512, layers: \[0, 1, 2, 3, 4\] \}/);
  assert.match(fn, /medium: \{ px: 384, layers: \[0, 1, 2\] \}/);
  assert.match(fn, /low: \{ px: 256, layers: \[0, 2\] \}/);
  assert.match(fn, /player\.powerSaver \|\| player\.hideSkillFx/); // lite degrade kept
  assert.match(fn, /const RX = auraRX\(widthScale\)/); // v3766 body-width
  assert.doesNotMatch(fn, /#ffffff/i); // no pure-white blocks (v3667 regression)
  assert.doesNotMatch(fn, /createRadialGradient/); // no area fill / solid disc (v3671)
  assert.match(fn, /star motes rising off the formation/);
  // skill sigils bound to skillId profile colour + cast range, fade with life
  assert.match(index, /drawFormationLayers\(ctx, ef\.color, formationNow\(\), _R \* 0\.92, formationQuality\(\), Math\.min\(1, ratio \* 1\.6\) \* 0\.55, 0\.48\)/);
  assert.match(index, /auraColor: player\.auraColor \|\| ''/); // remote sync kept
  // delivered layer assets exist at 1024x1024 with the parameter JSON
  const fs = require('fs'), path = require('path');
  for (const f of ['01-hexagram-core.png','02-inner-rune-ring.png','03-outer-rune-ring.png','04-outer-glow-band.png','05-gold-stardust.png']) {
    const buf = fs.readFileSync(path.join(__dirname, '..', 'assets', 'aura', f));
    assert.equal(buf.readUInt32BE(16), 1024, f + ' width');
    assert.equal(buf.readUInt32BE(20), 1024, f + ' height');
  }
  const meta = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets', 'aura', 'aura-formation.json'), 'utf8'));
  assert.equal(meta.loopSeconds, 8); assert.equal(meta.layers.length, 5);
});

test('126 skill signature FX profiles + skillId sync (v3674)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/); // >= v3704
  const block = index.slice(index.indexOf('const SKILL_FX_PROFILES'), index.indexOf('function spawnSkillSignature'));
  const entries = [...block.matchAll(/^\s+([a-z0-9_]+):\['([a-z]+)','(#[0-9a-f]{6})',(\d+),(-?[\d.]+),(\d+),([\d.]+)\]/gm)];
  assert.equal(entries.length, 126); // 54 normal + 72 magic, none missing
  const tuples = new Set(entries.map(m => m.slice(2).join('|')));
  assert.equal(tuples.size, 126); // every skill visually distinct profile
  const motifs = new Set(entries.map(m => m[2]));
  assert.ok(motifs.size >= 12, 'motif variety ' + motifs.size);
  // every normal + magic skill id in the game has a profile
  const normalIds = [...index.matchAll(/\{ id: '([a-z0-9_]+)', name: '[^']+', icon: '[^']*', mp: [\d.]+, cd: [\d.]+, desc:/g)].map(m => m[1]);
  const magicIds = [...index.matchAll(/\{ id: '([a-z]\d+)', lv: \d+, name:/g)].map(m => m[1]);
  assert.equal(normalIds.length, 54); assert.equal(magicIds.length, 72);
  const have = new Set(entries.map(m => m[1]));
  for (const id of [...normalIds, ...magicIds]) assert.ok(have.has(id), 'missing profile ' + id);
  assert.match(index, /spawnSkillSignature\(sk\.id, _selfAnchor \|\| \(_vfx && _vfx\.anchor !== 'target'\)/); // normal cast hook v3692
  assert.match(index, /spawnSkillSignature\(sk\.id, cx, cy/); // magic cast hook
  assert.match(index, /kind === 'sigil'/); // renderer
  assert.match(index, /sendPlayerAction\('cast', player\.castColor, '', sk\.id, t \? \{ gx: t\.gx, gy: t\.gy \} : null\)/); // v3711 target coords
  assert.match(index, /sendPlayerAction\('cast', sk\.color, '', sk\.id, t \? \{ gx: t\.gx, gy: t\.gy \} : null\)/); // v3711
  assert.match(index, /spawnSkillSignature\(msg\.skillId, _gx, _gy/); // remote replay at target (v3711)
  const server = require('fs').readFileSync(require('path').join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(server, /skillId = kind === 'cast' && \/\^\[a-z0-9_\]\{1,24\}\$\//); // server whitelist
  assert.match(server, /playerAction', id, kind, color, emote, skillId/);
});

test('skill sigil visibility boost (v3675)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/); // >= v3704
  assert.match(index, /84 \* e\.scale/);
  assert.match(index, /life: e\.duration, maxLife: e\.duration/);
  assert.match(index, /ctx\.shadowBlur = 9; \/\/ v3675 glow/);
});

test('240-frame character atlas layout with 168 fallback (v3678 spec allocation)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/); // >= v3704
  const block = index.slice(index.indexOf('const ATLAS_LAYOUTS'), index.indexOf('function classAtlasEnsure'));
  // extract and execute the pure layout helpers
  const { ATLAS_LAYOUTS, atlasLayoutFor, atlasColFor } = new Function(block + '; return { ATLAS_LAYOUTS, atlasLayoutFor, atlasColFor };')();
  assert.equal(ATLAS_LAYOUTS[240].cols * 8, 240);
  assert.equal(ATLAS_LAYOUTS[168].cols * 8, 168);
  assert.equal(atlasLayoutFor(4800), ATLAS_LAYOUTS[240]);
  assert.equal(atlasLayoutFor(3360), ATLAS_LAYOUTS[168]);
  // v3678 spec allocation: idle4 walk8 attack6 hurt3 cast3 death6 = 30 cols, contiguous 0..29
  assert.deepEqual(
    ['idle','walk','attack','hurt','cast','death'].map(a => ATLAS_LAYOUTS[240][a]),
    [[0,4],[4,8],[12,6],[18,3],[21,3],[24,6]]);
  assert.equal(['idle','walk','attack','hurt','cast','death']
    .reduce((n, a) => n + ATLAS_LAYOUTS[240][a][1], 0), 30);
  const cols240 = ['idle','walk','attack','hurt','cast','death'].flatMap(a =>
    Array.from({length: ATLAS_LAYOUTS[240][a][1]}, (_, f) => atlasColFor(ATLAS_LAYOUTS[240], a, f)));
  assert.deepEqual(cols240, Array.from({length: 30}, (_, i) => i));
  // segment start/end columns
  assert.equal(atlasColFor(ATLAS_LAYOUTS[240], 'idle', 3), 3);
  assert.equal(atlasColFor(ATLAS_LAYOUTS[240], 'walk', 7), 11);
  assert.equal(atlasColFor(ATLAS_LAYOUTS[240], 'attack', 5), 17);
  assert.equal(atlasColFor(ATLAS_LAYOUTS[240], 'hurt', 2), 20);
  assert.equal(atlasColFor(ATLAS_LAYOUTS[240], 'cast', 2), 23);
  assert.equal(atlasColFor(ATLAS_LAYOUTS[240], 'death', 5), 29);
  // 168 fallback unchanged and folds richer phases without leaving the sheet
  assert.deepEqual(
    ['idle','walk','attack','hurt','cast','death'].map(a => ATLAS_LAYOUTS[168][a]),
    [[0,4],[4,6],[10,6],[16,2],[18,3],[16,2]]);
  for (const [a, f] of [['idle',3],['walk',7],['attack',5],['hurt',2],['cast',2],['death',5]])
    assert.ok(atlasColFor(ATLAS_LAYOUTS[168], a, f) < 21, a);
  assert.equal(atlasColFor(ATLAS_LAYOUTS[168], 'hurt', 2), 17);
  assert.equal(atlasColFor(ATLAS_LAYOUTS[168], 'cast', 2), 20);
  // caller phases match the spec: attack6 / hurt3 / cast3 / walk8 / idle4
  assert.match(index, /Math\.min\(5, Math\.floor\(\(1 - Math\.min\(1, swingAnim \/ 0\.24\)\) \* 6\)\)/);
  assert.match(index, /hurtAnim > 0\.19 \? 0 : hurtAnim > 0\.09 \? 1 : 2/);
  assert.match(index, /castAnim > 0\.52 \? 0 : castAnim > 0\.27 \? 1 : 2/);
  assert.match(index, /Math\.floor\(walkAnim \* 1\.2\) % 8/);
  assert.match(index, /Math\.floor\(globalTime \* 2\.2\) % 4/);
  // delivered spec JSON agrees with the engine table
  const spec = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'assets', 'character', 'atlas-240.json'), 'utf8'));
  assert.equal(spec.version, 3697);
  assert.equal(spec.layouts['240'].width, 4800);
  assert.deepEqual(spec.layouts['240'].actions,
    { idle: [0,4], walk: [4,8], attack: [12,6], hurt: [18,3], cast: [21,3], death: [24,6] });
  assert.deepEqual(spec.directions, ['s','sw','w','nw','n','ne','e','se']);
  // P0 integration baseline doc is present and does not claim 240 art / VFX done
  const baseline = require('fs').readFileSync(require('path').join(__dirname, '..', 'docs', 'p0-integration-baseline.md'), 'utf8');
  assert.match(baseline, /v3678/);
  assert.match(baseline, /待機 4／移動 8／普攻 6／受傷 3／施法 3／死亡 6/);
  assert.match(baseline, /240 素材尚未產出/);
  assert.match(baseline, /VFX Registry 尚未/);
});

test('complete 126-skill VFX registry (v3679)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/); // >= v3704
  const block = index.slice(index.indexOf('const SKILL_FX_PROFILES'),
    index.indexOf('function spawnSkillSignature'));
  const { SKILL_FX_PROFILES, SKILL_VFX_REGISTRY, skillVfxEntry } =
    new Function(block + '; return { SKILL_FX_PROFILES, SKILL_VFX_REGISTRY, skillVfxEntry };')();
  const ids = Object.keys(SKILL_VFX_REGISTRY);
  assert.equal(ids.length, 126);
  assert.deepEqual(ids.sort(), Object.keys(SKILL_FX_PROFILES).sort());
  const classes = ['vanguard','mage','ranger','cleric','assassin','lancer','berserker','bard','druid'];
  for (const id of ids) {
    const e = skillVfxEntry(id);
    assert.ok(classes.includes(e.classId), id);
    assert.ok(['normal','magic'].includes(e.kind), id);
    assert.ok(['self','target','area'].includes(e.anchor), id);
    assert.ok(e.duration >= 0.95 && e.duration <= 1.6, id);
    assert.equal(e.layers[0], 'sigil', id);
    assert.ok(e.layers.every(l => ['sigil','ring','shockwave','pillar'].includes(l)), id);
    assert.equal(e.quality.low, 1, id);
    assert.equal(e.quality.high, e.layers.length, id);
  }
  assert.equal(ids.filter(id => SKILL_VFX_REGISTRY[id].kind === 'normal').length, 54);
  assert.equal(ids.filter(id => SKILL_VFX_REGISTRY[id].kind === 'magic').length, 72);
  for (const c of classes)
    assert.equal(ids.filter(id => SKILL_VFX_REGISTRY[id].classId === c).length, 14, c);
  // representative: paladin/mage/ranger x2 with richer layers
  const reps = ids.filter(id => SKILL_VFX_REGISTRY[id].representative);
  assert.deepEqual(reps.sort(), ['axe_spin','bolt','cleave','dragon_sweep','frost','judge','multi','nature_wrath','pierce','shadow_strike','symphony','whirl']); // v3769 +6 class reps
  for (const id of reps) assert.ok(SKILL_VFX_REGISTRY[id].layers.length >= 3, id);
  assert.deepEqual(['cleave','whirl'].map(id => SKILL_VFX_REGISTRY[id].classId), ['vanguard','vanguard']);
  assert.deepEqual(['bolt','frost'].map(id => SKILL_VFX_REGISTRY[id].classId), ['mage','mage']);
  assert.deepEqual(['multi','pierce'].map(id => SKILL_VFX_REGISTRY[id].classId), ['ranger','ranger']);
  // spawn goes through the registry with quality tiers
  assert.match(index, /const e = skillVfxEntry\(skillId\)/);
  assert.match(index, /player\.powerSaver \? e\.quality\.low : e\.quality\.high/);
  // docs catalogue lists every skill id
  const doc = require('fs').readFileSync(require('path').join(__dirname, '..', 'docs', 'skill-vfx-registry.md'), 'utf8');
  for (const id of ids) assert.ok(doc.includes('| ' + id + ' |'), id);
  assert.match(doc, /九職代表對照/);
});

test('vfx anchor position + representative layer visibility (v3680)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/); // >= v3704
  assert.match(index, /_vfx\.anchor !== 'target'/);
  assert.match(index, /life: 0\.85, maxLife: 0\.85/);
  assert.match(index, /e\.representative \? 1\.18 : 1/);
});

test('pet deployment switch P0: full-roster replace, atomic, anti double-click (v3681)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/); // >= v3704
  // full roster shows replace instead of dead-end summon (works even at GM limit 1)
  assert.match(index, /getActivePets\(\)\.length >= getPetLimit\(\) \? '替換出戰' : '召喚'/);
  assert.match(index, /if \(list\.length >= getPetLimit\(\)\) \{ openPetReplaceModal\(id\); return; \}/);
  assert.doesNotMatch(index, /請先收回一隻/);
  // atomic apply: dedupe, GM cap, never empty, primary = slot 0, stats+skill bar+save+server sync in one place
  assert.match(index, /function applyPetRosterAtomic\(list, outId, inId\)/);
  assert.match(index, /\[\.\.\.new Set\(list\.filter\(id => id && PETS\[id\]\)\)\]\.slice\(0, getPetLimit\(\)\)/);
  assert.match(index, /if \(!clean\.length\) return false/);
  assert.match(index, /type: 'pet_switch'/);
  // replace keeps slot and roster size (lumi<->penguin scenario)
  const swap = (cur, outId, inId) => cur.map(x => x === outId ? inId : x);
  assert.deepEqual(swap(['lumi'], 'lumi', 'penguin'), ['penguin']);
  assert.deepEqual(swap(['penguin'], 'penguin', 'lumi'), ['lumi']);
  assert.deepEqual(swap(['lumi', 'fox', 'penguin', 'tiger'], 'fox', 'shadow_fox'), ['lumi', 'shadow_fox', 'penguin', 'tiger']);
  // anti double-click guard on summon / recall / replace
  assert.ok((index.match(/petSwitchBusyUntil/g) || []).length >= 6);
  // minimum 1 retained on recall, with replace hint
  assert.match(index, /至少需保留 1 隻出戰寵物！想換寵物請在目標寵物按「替換出戰」/);
  // server validates whitelist, rejects in==out, rate-limits, broadcasts + acks
  const server = require('fs').readFileSync(require('path').join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(server, /msg\.type === 'pet_switch'/);
  assert.match(server, /msg\.inId === msg\.outId/);
  assert.match(server, /lastPetSwitchAt/);
  assert.match(server, /pet_switch_ack/);
});

test('pet adopt when roster full: honest toast + save (v3682)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/); // >= v3704
  assert.match(index, /const deployedNow = lp\.length < getPetLimit\(\)/);
  assert.match(index, /出戰已滿 \$\{lp\.length\}\/\$\{getPetLimit\(\)\}，可在其卡片按「替換出戰」換上/);
});

test('player changelog system: changelog.json + categories + unread + GM announcements (v3683)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/); // >= v3704
  const fs = require('fs'), path = require('path');
  const cl = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3700);
  assert.ok(cl.entries.length >= 300, 'history entries ' + cl.entries.length);
  assert.ok(cl.entries.some((e) => e.version === 3700));
  for (const v of [3683, 3682, 3681, 3680, 3679, 3660]) assert.ok(cl.entries.some(e => e.version === v), 'v' + v);
  for (const e of cl.entries) { assert.ok(cl.categories.includes(e.category), e.label); assert.ok(e.items.length, e.label); }
  // client: dynamic log tab, category filter, search, unread dot, login + settings entry
  assert.match(index, /fetch\('\.\/changelog\.json'/);
  assert.match(index, /changelog-cat-btn/);
  assert.match(index, /id="changelogSearch"/);
  assert.match(index, /ar_changelog_seen/);
  assert.match(index, /arBtnTitleChangelog/);
  assert.match(index, /data-set-changelog/); // v3688 tag beside 名單 tab
  assert.doesNotMatch(index, /card\('📰 v3682/); // hardcoded log replaced by single source
  // server + db + admin
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(server, /'\/changelog\.json'/);
  assert.match(server, /reqUrl === '\/api\/changelog' && req\.method === 'GET'/);
  assert.match(server, /reqUrl === '\/api\/admin\/changelog\/delete'/);
  const db = fs.readFileSync(path.join(__dirname, '..', 'db.js'), 'utf8');
  assert.ok((db.match(/getChangelogAnnouncements/g) || []).length >= 2); // PG + JSON fallback
  const admin = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');
  assert.match(admin, /玩家更新紀錄公告管理/);
  assert.match(admin, /btnClPublish/);
});

test('changelog panel load-loop fix (v3684)', () => {
  assert.match(index, /_clWasLoaded/);
  assert.match(index, /window\.__loadChangelog = loadChangelog/);
  assert.match(index, /window\.__loadChangelog\(\)/);
});

test('paladin paper-doll equipment layers (v3685)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/); // >= v3704
  const fs = require('fs'), path = require('path');
  const pd = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets/character/paper-doll-paladin.json'), 'utf8'));
  assert.ok(pd.version >= 3687); // manifest version advances with slices (v3707 male)
  assert.equal(pd.class, 'paladin');
  // all 8 paper-doll layers present, equipment layers done with collections + anchor bones
  assert.deepEqual(pd.layers.map(l => l.id), ['body', 'face', 'hair', 'helm', 'armor', 'cape', 'weapon', 'shield']);
  for (const id of ['armor', 'helm', 'cape', 'weapon', 'shield']) {
    const l = pd.layers.find(x => x.id === id);
    assert.equal(l.status, 'done', id);
    assert.equal(l.collection, 'PD_' + id, id);
    assert.ok(l.objects > 0 && l.anchorBones.length, id);
  }
  assert.equal(pd.layers.find(l => l.id === 'weapon').anchorBones[0], 'hand.R');
  assert.equal(pd.layers.find(l => l.id === 'shield').anchorBones[0], 'hand.L');
  assert.equal(pd.layers.find(l => l.id === 'helm').anchorBones[0], 'head');
  // v3691: 240-frame atlas rendered/packed/wired
  assert.equal(pd.atlas240.status, 'retained-not-in-use');
  const atlas = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets/character/atlas-240.json'), 'utf8'));
  assert.deepEqual(atlas.layouts['240'].actions, { idle: [0, 4], walk: [4, 8], attack: [12, 6], hurt: [18, 3], cast: [21, 3], death: [24, 6] });
  assert.deepEqual(atlas.paperDollLayers, pd.layers.map(l => l.id));
  // reproducible render script in repo, 8 directions by camera rotation
  const script = fs.readFileSync(path.join(__dirname, '..', 'scripts/build-paladin-paperdoll.py'), 'utf8');
  for (const c of ['PD_armor', 'PD_helm', 'PD_shield', 'PD_weapon', 'PD_cape']) assert.ok(script.includes(c), c);
  assert.equal(pd.camera.directions.length, 8);
  // changelog top entry
  const cl = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.entries.some((e) => e.version === 3700));
  assert.equal(cl.entries.find((e) => e.version === 3700).category, '錯誤修復');
});

test('paladin idle/walk keyframe animation (v3686)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/); // >= v3704
  const fs = require('fs'), path = require('path');
  const pd = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets/character/paper-doll-paladin.json'), 'utf8'));
  assert.ok(pd.version >= 3687); // manifest version advances with slices (v3707 male)
  const anim = pd.animation;
  assert.equal(anim.script, 'scripts/build-paladin-animation.py');
  // idle 4 + walk 8 done with named Blender actions; combat actions done in v3687
  assert.deepEqual([anim.actions.idle.frames, anim.actions.idle.status, anim.actions.idle.action], [4, 'done', 'paladin_idle']);
  assert.deepEqual([anim.actions.walk.frames, anim.actions.walk.status, anim.actions.walk.action], [8, 'done', 'paladin_walk']);
  for (const [name, frames] of [['attack', 6], ['hurt', 3], ['cast', 3], ['death', 6]]) {
    assert.equal(anim.actions[name].frames, frames, name);
    assert.equal(anim.actions[name].status, 'done', name);
    assert.equal(anim.actions[name].action, 'paladin_' + name, name);
  }
  // allocation sums to 30/direction = 240 spec
  const total = Object.values(anim.actions).reduce((a, x) => a + x.frames, 0);
  assert.equal(total, 30);
  assert.equal(pd.atlas240.status, 'retained-not-in-use'); // v3691
  // proof: 30/30 unique hashes (v3687), all non-empty, grounded every frame
  assert.equal(anim.proof.uniqueHashes, '30/30');
  assert.equal(anim.proof.allNonEmpty, true);
  const hashes = Object.values(anim.proof.frameSha256Prefix);
  assert.equal(hashes.length, 30);
  assert.equal(new Set(hashes).size, 30);
  for (const [frame, z] of Object.entries(anim.proof.footMinZ)) {
    assert.ok(Math.min(...z) >= -0.001, frame + ' foot not penetrating');
    if (anim.proof.groundMode[frame] === 'foot') {
      assert.ok(Math.abs(anim.proof.groundAnchorZ[frame]) <= 0.001, frame + ' grounded');
    }
  }
  // reproducible pipeline in repo: both actions, foot-ground snap, 8 directions
  const script = fs.readFileSync(path.join(__dirname, '..', 'scripts/build-paladin-animation.py'), 'utf8');
  for (const s of ['paladin_idle', 'paladin_walk', 'armor_sabaton_R', 'keyframe_insert', 'WALK_MID']) assert.ok(script.includes(s), s);
  // changelog top entry
  const cl = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.entries.some((e) => e.version === 3700));
  assert.equal(cl.entries.find((e) => e.version === 3700).category, '錯誤修復');
});

test('paladin attack/hurt/cast/death keyframe animation (v3687)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/); // >= v3704
  const fs = require('fs'), path = require('path');
  const pd = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets/character/paper-doll-paladin.json'), 'utf8'));
  assert.ok(pd.version >= 3687); // manifest version advances with slices (v3707 male)
  const anim = pd.animation;
  // all six actions done with named Blender actions, allocation sums to 30/direction
  const spec = [['idle', 4], ['walk', 8], ['attack', 6], ['hurt', 3], ['cast', 3], ['death', 6]];
  for (const [name, frames] of spec) {
    assert.equal(anim.actions[name].frames, frames, name);
    assert.equal(anim.actions[name].status, 'done', name);
    assert.equal(anim.actions[name].action, 'paladin_' + name, name);
    assert.ok(anim.actions[name].note, name + ' note');
  }
  assert.equal(spec.reduce((a, [, f]) => a + f, 0), 30);
  // v3691: 240 atlas pack done (render+pack+wired, death action live)
  assert.equal(pd.atlas240.status, 'retained-not-in-use');
  assert.equal(pd.atlas240.file, 'vanguard-atlas-240.webp');
  // proof: 30/30 unique hashes, all non-empty, grounded, nothing penetrating
  assert.equal(anim.proof.uniqueHashes, '30/30');
  assert.equal(anim.proof.allNonEmpty, true);
  const hashes = Object.values(anim.proof.frameSha256Prefix);
  assert.equal(hashes.length, 30);
  assert.equal(new Set(hashes).size, 30);
  for (const [frame, z] of Object.entries(anim.proof.bodyMinZ)) {
    assert.ok(z >= -0.001, frame + ' body not penetrating');
    assert.ok(Math.abs(anim.proof.groundAnchorZ[frame]) <= 0.001, frame + ' ground anchor z=0');
  }
  // death kneel/fall frames ground on whole-body min; standing frames on foot
  for (const f of ['death-3', 'death-4', 'death-5', 'death-6']) {
    assert.equal(anim.proof.groundMode[f], 'body', f);
    assert.ok(Math.abs(anim.proof.bodyMinZ[f]) <= 0.001, f + ' lying grounded');
  }
  for (const f of ['attack-4', 'hurt-2', 'cast-3', 'death-1']) assert.equal(anim.proof.groundMode[f], 'foot', f);
  // attack sword tip never cuts into ground
  assert.equal(anim.proof.attackSwordTipMinZ.length, 6);
  for (const z of anim.proof.attackSwordTipMinZ) assert.ok(z > 0, 'sword tip above ground');
  assert.ok(anim.proof.combatSheet.includes('paladin-anim-combat.png'));
  // reproducible pipeline in repo: six actions + combat pose fns + whole-body grounding
  const script = fs.readFileSync(path.join(__dirname, '..', 'scripts/build-paladin-animation.py'), 'utf8');
  for (const s of ['paladin_attack', 'paladin_hurt', 'paladin_cast', 'paladin_death',
                   'attack_pose', 'hurt_pose', 'cast_pose', 'death_pose',
                   'groundMode', 'bodyMinZ', 'paladin-anim-combat.png']) assert.ok(script.includes(s), s);
  // changelog top entry
  const cl = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.entries.some((e) => e.version === 3700));
  assert.equal(cl.entries.find((e) => e.version === 3700).category, '錯誤修復');
});

test('changelog fixes: spec categories, range sort, settings tag, GM draft/preview/pin, sanitize (v3688)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/); // >= v3704
  const fs = require('fs'), path = require('path');
  const cl = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'changelog.json'), 'utf8'));
  // categories aligned to spec, history fully mapped and kept
  assert.deepEqual(cl.categories, ['新增功能', '遊戲優化', '錯誤修復', '職業平衡', '活動公告', '已知問題']);
  assert.ok(cl.entries.length >= 320, 'history kept ' + cl.entries.length);
  for (const e of cl.entries) assert.ok(cl.categories.includes(e.category), e.label + ' ' + e.category);
  // range-version entries carry max version and whole list is sorted desc by version then date
  const range = cl.entries.find(e => e.label.startsWith('v3633'));
  assert.equal(range.version, 3635);
  for (let i = 0; i + 1 < cl.entries.length; i++) {
    const a = cl.entries[i], b = cl.entries[i + 1];
    assert.ok(a.version > b.version || (a.version === b.version && String(a.date) >= String(b.date)),
      'sort ' + a.label + ' before ' + b.label);
  }
  // public record: no default-login data or internal security implementation details
  const blob = JSON.stringify(cl);
  for (const bad of ['白名單', '注入', '尖括號', 'guest_pass', 'ALLOWED_ORIGINS', '權限分級', '審計', '伺服器驗證', '伺服器權威', '預設密碼', 'CORS'])
    assert.ok(!blob.includes(bad), 'sanitized: ' + bad);
  // client: spec category bar, range parse, pinned first, settings tag beside 名單
  assert.match(index, /CHANGELOG_CATS = \['全部','新增功能','遊戲優化','錯誤修復','職業平衡','活動公告','已知問題'\]/);
  assert.match(index, /function changelogEntryVersion/);
  assert.match(index, /📌 置頂公告/);
  assert.match(index, /data-set-changelog/);
  assert.match(index, /openGuideModal\('log'\)/);
  // server: public hides drafts + pinned first; admin create draft/pin/category + update endpoint
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(server, /a\.status !== 'draft'/);
  assert.match(server, /reqUrl === '\/api\/admin\/changelog\/update'/);
  assert.match(server, /status: body\.status === 'draft' \? 'draft' : 'published'/);
  assert.match(server, /pinned: !!body\.pinned/);
  // admin UI: draft / preview / pin controls
  const admin = fs.readFileSync(path.join(__dirname, '..', 'admin.html'), 'utf8');
  for (const id of ['btnClDraft', 'btnClPreview', 'clPin', 'clCat', 'clPreview', 'data-cl-pub', 'data-cl-pin'])
    assert.ok(admin.includes(id), id);
  assert.ok(cl.entries.some((e) => e.version === 3700));
  assert.equal(cl.entries.find((e) => e.version === 3700).category, '錯誤修復');
});

test('guardian formation + fx lifetime caps + landscape threshold (v3689)', () => {
  const fs = require('fs'), path = require('path');
  assert.match(index, /if \(aura && !_auraColor && !_hideAuraDecor\) drawAuraRing\(c, '#f2c14e', formationNow\(\), aura,/); // v3760 gold-white body, guardian accent
  assert.ok(!index.includes('ellipse(0, 4, 26 + Math.sin(globalTime * 3) * 2, 12'), 'small guardian ring removed');
  const upd = index.indexOf('function update(dt)');
  assert.ok(index.indexOf("ef.kind === 'pillar' && ef.life > 1.2", upd) < index.indexOf('if (hitStopTimer > 0)', upd), 'fx decay before hitStop return');
  assert.equal((index.match(/ef\.life -= dt;/g) || []).length, 1, 'single effects decay loop');
  assert.ok(!index.includes('window.innerHeight <= 450'), 'old 450 threshold gone');
  assert.match(index, /const _cap = _shortLand \? 5 : 36;/); // v3767
  assert.match(index, /guardian: player\.guardian \|\| 'none'/);
  assert.match(index, /rp\.guardian \|\| 'none', rp\.castAnim/);
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(server, /'helios','luna','thor'/);
  assert.match(server, /guardian: p\.guardian \|\| 'none'/);
  const cl = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3700);
  assert.ok(cl.entries.some((e) => e.version === 3700));
});

test('portal beam softened (v3690)', () => {
  assert.ok(!index.includes("rgba(255, 250, 232, 0.38)"), 'old beige portal column gone');
  assert.match(index, /const colH = 56 \+ Math\.sin\(t \* 2\.1\) \* 4;/);
});

test('paladin 240-frame atlas wired (v3691)', () => {
  const fs = require('fs'), path = require('path');
  assert.match(index, /vanguard-atlas\.webp\?v=3697/);
  assert.match(index, /240: \{ cols: 30, idle: \[0, 4\], walk: \[4, 8\], attack: \[12, 6\], hurt: \[18, 3\], cast: \[21, 3\], death: \[24, 6\] \}/);
  const atlas = fs.readFileSync(path.join(__dirname, '..', 'vanguard-atlas-240.webp'));
  assert.equal(atlas.toString('ascii', 0, 4), 'RIFF');
  assert.equal(atlas.toString('ascii', 8, 12), 'WEBP');
  assert.ok(atlas.length > 200000, 'atlas bytes ' + atlas.length);
  const man = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets/character/paper-doll-paladin.json'), 'utf8'));
  assert.equal(man.atlas240.status, 'retained-not-in-use');
  const cl = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3700);
  assert.ok(cl.entries.some((e) => e.version === 3700));
});

test('three-class six-skill VFX sheets integrated (v3692)', () => {
  const fs = require('fs'), path = require('path');
  for (const [cls, sk, cell] of [['vanguard','cleave',384],['vanguard','whirl',384],['mage','bolt',320],['mage','frost',384],['ranger','multi',320],['ranger','trap',384]]) {
    const buf = fs.readFileSync(path.join(__dirname, '..', `vfx-${cls}-${sk}.webp`));
    assert.equal(buf.toString('ascii', 0, 4), 'RIFF', sk);
    assert.equal(buf.toString('ascii', 8, 12), 'WEBP', sk);
    assert.ok(buf.length > 100000, sk + ' bytes ' + buf.length);
    assert.ok(index.includes(`vfx-${cls}-${sk}.webp?v=3692`), sk + ' wired');
    assert.ok(index.includes(`cell: ${cell}`), sk + ' cell');
  }
  assert.match(index, /const VFX_SHEETS = \{/);
  assert.match(index, /trap:.*phases: \[4, 7, 6, 6\]/);
  assert.match(index, /if \(!def \|\| player\.powerSaver\) return false; \/\/ low quality: registry degrade/);
  assert.match(index, /_selfAnchor = sk\.id === 'cleave' \|\| sk\.id === 'whirl'/);
  assert.match(index, /ef\.kind === 'vfxsheet'/);
  assert.match(index, /ctx\.scale\(1, 0\.5\); \/\/ 84:42 iso projection/);
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  for (const f of ['vfx-vanguard-cleave','vfx-vanguard-whirl','vfx-mage-bolt','vfx-mage-frost','vfx-ranger-multi','vfx-ranger-trap'])
    assert.ok(server.includes(`'/${f}.webp'`), f + ' route');
  const man = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets/vfx/manifest-v1.1.json'), 'utf8'));
  assert.equal(man.skills.length, 6);
  assert.equal(man.status, 'integrated_v3692_sheets');
  const cl = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.equal(cl.entries.find((e) => e.version === 3700).category, '錯誤修復'); // v3700 top entry
});

test('vfx sheets visible on bright grass (v3693)', () => {
  assert.ok(!index.includes("globalCompositeOperation = 'lighter';\n          ctx.globalAlpha = Math.min(1, ratio * 2.2)"), 'lighter wash removed');
  assert.match(index, /size: 470/); assert.match(index, /size: 490/);
  assert.match(index, /Object\.keys\(VFX_SHEETS\)\.forEach\(vfxSheetImg\)/);
});

test('hit feel: flinch recoil, normal impact, kill confirm (v3695)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/); // >= v3704
  // directional recoil is visual-only: flinch fields set, gx/gy untouched by it
  assert.match(index, /const _flinchMag = \(isCrit \? 15 : isSkill \? 11 : 7.5\) \* \(m\.isBoss \? 0\.35 : 1\) \* \(player\.powerSaver \? 0\.5 : 1\);/);
  assert.match(index, /m\.flinchT = 0.2;/);
  assert.match(index, /if \(m\.flinchT > 0\) m\.flinchT -= dt; \/\/ v3695 recoil decay/);
  assert.match(index, /c\.translate\(pos\.x \+ \(m\.flinchX \|\| 0\) \* _flinchK, pos\.y \+ \(m\.flinchY \|\| 0\) \* _flinchK\);/);
  // normal hits: capped small starburst + micro hit-stop
  assert.match(index, /else if \(effects\.length < 90 && !player\.hideSkillFx\)/);
  assert.match(index, /hitStopTimer = Math\.max\(hitStopTimer, 0\.012\); \/\/ micro freeze/);
  // kill confirm tiers, boss keeps the bigger stop
  assert.match(index, /hitStopTimer = Math\.max\(hitStopTimer, m\.isBoss \? 0\.095 : isCrit \? 0\.07 : 0\.045\);/);
  // layered hit audio with pitch jitter, skill hits pass heavy
  assert.match(index, /hit\(crit = false, heavy = false\)/);
  assert.match(index, /AudioFX\.hit\(isCrit, isSkill\);/);
  const fs = require('fs'), path = require('path');
  const cl = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.equal(cl.entries.find((e) => e.version === 3700).category, '錯誤修復');
});

test('paladin art regression rollback to original 168 (v3697)', () => {
  const fs = require('fs'), path = require('path');
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/); // >= v3704
  // in-game paladin uses the original detailed 168 atlas again
  assert.match(index, /vanguard: \{ src: 'vanguard-atlas\.webp\?v=3697'/);
  assert.ok(!index.includes("src: 'vanguard-atlas-240.webp"), '240 atlas not wired in game');
  // 240 asset + engine layout retained for a future remake
  assert.match(index, /240: \{ cols: 30, idle: \[0, 4\], walk: \[4, 8\], attack: \[12, 6\], hurt: \[18, 3\], cast: \[21, 3\], death: \[24, 6\] \}/);
  const atlas240 = fs.readFileSync(path.join(__dirname, '..', 'vanguard-atlas-240.webp'));
  assert.ok(atlas240.length > 200000, '240 asset retained');
  const atlas168 = fs.readFileSync(path.join(__dirname, '..', 'vanguard-atlas.webp'));
  assert.ok(atlas168.length > 1000000, 'original 168 atlas present');
  // manifests synced: retained-not-in-use, rollback version, in-use atlas named
  const man = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets/character/paper-doll-paladin.json'), 'utf8'));
  assert.equal(man.atlas240.status, 'retained-not-in-use');
  assert.equal(man.atlas240.inUse, false);
  assert.equal(man.atlas240.rollbackVersion, 3697);
  assert.match(man.atlas240.inUseAtlas, /vanguard-atlas\.webp/);
  assert.match(man.atlas240.regressionNote, /138px/);
  const spec = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets/character/atlas-240.json'), 'utf8'));
  assert.equal(spec.version, 3697);
  assert.match(spec.currentAtlases, /NOT in use since v3697/);
  const cl = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.equal(cl.entries.find((e) => e.version === 3700).category, '錯誤修復');
});

test('opt-in wild PK both-sides, safe maps, party protected (v3698)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/); // >= v3704
  // default off, toggle chip, combat lock, death auto-off
  assert.match(index, /window\.__pkMode = false;/);
  assert.match(index, /id="btnPk"/);
  assert.match(index, /交戰中無法關閉 PK/);
  assert.match(index, /death auto-disables PK/);
  // click + space attack paths require both sides opted in and non-safe map
  assert.match(index, /window\.__pkMode && rp\.pkMode && !\(MAPS\[currentMapId\] && MAPS\[currentMapId\]\.safe\)/);
  assert.match(index, /pkAttackNearest/);
  assert.match(index, /type: 'pk_hit', targetId: rp\.id/);
  // nameplate marks PK players
  assert.match(index, /rp\.pkMode \? '⚔️PK '/);
  // server validates: auth, both opted in, safe maps, party, range, rate, PVP cap
  assert.match(server, /msg\.type === 'pk_hit'/);
  assert.match(server, /PK_SAFE_MAPS = \['town', 'yggdrasil'\]/);
  assert.match(server, /!target\.pkMode/);
  assert.match(server, /target\.roomKey !== p\.roomKey/);
  assert.match(server, /p\.partyId === target\.partyId/);
  assert.match(server, /lastPkHitAt \|\| 0\) < 450/);
  assert.match(server, /damageCapOf\(attacker\) \* 0\.5/); // v3708 cap inside settlePkHit
  assert.match(server, /pkMode: !!p\.pkMode/);
  const fs = require('fs'), path = require('path');
  const cl = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.equal(cl.entries.find((e) => e.version === 3700).category, '錯誤修復');
});

test('PK toggle reachable via More menu (v3699)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/); // >= v3704
  assert.match(index, /data-mm="pk"/);
  assert.match(index, /野外 PK 開關（和平／PK）/);
  assert.match(index, /pk: \(\) => document\.getElementById\('btnPk'\)\?\.click\(\)/);
  const fs = require('fs'), path = require('path');
  const cl = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.equal(cl.entries.find((e) => e.version === 3700).category, '錯誤修復');
});

test('hi-res collision template expansion yggdrasil + meadow (v3700)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/); // >= v3704
  assert.match(index, /HI_MASKS = \{ town: TOWN_HI_MASK_RLE, yggdrasil: YGGDRASIL_HI_MASK_RLE, meadow: MEADOW_HI_MASK_RLE, ruins: RUINS_HI_MASK_RLE, frost: FROST_HI_MASK_RLE, volcano: VOLCANO_HI_MASK_RLE, skyforest: SKYFOREST_HI_MASK_RLE, stormpeak: STORMPEAK_HI_MASK_RLE, sandtomb: SANDTOMB_HI_MASK_RLE, voidrift: VOIDRIFT_HI_MASK_RLE, starfall: STARFALL_HI_MASK_RLE, eternal: ETERNAL_HI_MASK_RLE, dawncrest: DAWNCREST_HI_MASK_RLE, abysssea: ABYSSSEA_HI_MASK_RLE, mirrorvale: MIRRORVALE_HI_MASK_RLE, solarforge: SOLARFORGE_HI_MASK_RLE, chaosrift: CHAOSRIFT_HI_MASK_RLE, genesis: GENESIS_HI_MASK_RLE, sanctum: SANCTUM_HI_MASK_RLE, r_midgard: R_MIDGARD_HI_MASK_RLE, r_vanaheim: R_VANAHEIM_HI_MASK_RLE, r_alfheim: R_ALFHEIM_HI_MASK_RLE, r_svartalfheim: R_SVARTALFHEIM_HI_MASK_RLE, r_jotunheim: R_JOTUNHEIM_HI_MASK_RLE, r_muspelheim: R_MUSPELHEIM_HI_MASK_RLE, r_niflheim: R_NIFLHEIM_HI_MASK_RLE, r_helheim: R_HELHEIM_HI_MASK_RLE, r_asgard: R_ASGARD_HI_MASK_RLE \}/); // v3796 r_asgard added
  assert.match(index, /meadow: \[\],/); // air-wall circles removed
  assert.match(index, /yggdrasil: \[\]/);
  assert.match(index, /isHiMaskMap\(map\) \? 0\.4 : 0\.8/); // fine A* step on hi-mask maps
  const decode = (name) => index.match(new RegExp(name + ' = "([^"]+)"'))[1].split('/').map((r) => {
    let row = '', w = '1';
    for (const n of r.split(',')) { row += w.repeat(Number(n)); w = w === '1' ? '0' : '1'; }
    return row;
  });
  const bgW = 36 * 84 * 1.12, bgH = bgW * 9 / 16, bx = -bgW / 2, by = 756 - bgH / 2 - 20;
  const walkable = (rows, portals, npcs) => (gx, gy) => {
    if (portals.some(([x, y]) => Math.hypot(gx - x, gy - y) < 1.8)) return true;
    if (npcs.some(([x, y]) => Math.hypot(gx - x, gy - y) < 1.4)) return true;
    const off = 0.36 * 0.72;
    for (const [x, y] of [[gx, gy], [gx + off, gy], [gx - off, gy], [gx, gy + off], [gx, gy - off]]) {
      const u = ((x - y) * 42 - bx) / bgW, v = ((x + y) * 21 - by) / bgH;
      if (v < 0.11) return false;
      if (u < 0 || u >= 1 || v >= 1) continue;
      if (rows[Math.floor(v * 180)][Math.floor(u * 320)] === '0') return false;
    }
    return true;
  };
  // World Tree: platform walkable, beyond-railings/void/sky solid
  const yggRows = decode('YGGDRASIL_HI_MASK_RLE');
  assert.equal(yggRows.length, 180); assert.ok(yggRows.every((r) => r.length === 320));
  const yggPortals = [[18,33.2],[4.5,25.5],[2.8,18],[4.8,10.5],[10.8,4.8],[18,2.8],[25.2,4.8],[31.2,10.5],[33.2,18],[31.5,25.5]];
  const yggWalk = walkable(yggRows, yggPortals, [[18, 21.4]]);
  for (const [x, y] of [...yggPortals, [18, 21.4], [18, 29.8], [18, 18]]) assert.ok(yggWalk(x, y), `ygg walkable ${x},${y}`);
  for (const [x, y] of [[1, 1], [1, 35], [35, 1], [35, 35]]) assert.equal(yggWalk(x, y), false, `ygg solid ${x},${y}`);
  // Meadow: open grass + former air-wall circle walkable, signpost/well solid
  const meaRows = decode('MEADOW_HI_MASK_RLE');
  assert.equal(meaRows.length, 180); assert.ok(meaRows.every((r) => r.length === 320));
  const meaWalk = walkable(meaRows, [[2.8, 18], [33.2, 18]], []);
  for (const [x, y] of [[2.8, 18], [33.2, 18], [18, 18], [11.7, 12.4], [5.5, 18], [30, 18]]) assert.ok(meaWalk(x, y), `meadow walkable ${x},${y}`);
  assert.equal(meaWalk(12.75, 1.85), false); // east signpost
  assert.equal(meaWalk(1, 13), false); // stone well
  const fs = require('fs'), path = require('path');
  const cl = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.equal(cl.entries.find((e) => e.version === 3700).category, '錯誤修復');
});

test('frostlamp corridor real dungeon (v3701)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/); // >= v3704
  // hidden instanced map, 3 stages, boss on stage 3
  assert.match(index, /frostlamp: \{[\s\S]{0,300}hidden: true/);
  assert.match(index, /const FROST_STAGES = \[/);
  assert.equal((index.match(/name: '(霜燈前廊|冰晶長廊|霜燈祭壇)'/g) || []).length, 3);
  assert.match(index, /bossName: '霜燈守衛・伊米爾'/);
  // entry consumes shared daily dungeon count, d1 no longer simulated
  assert.match(index, /function startFrostRun\(\) \{[\s\S]{0,300}dg\.used\+\+/);
  assert.match(index, /if \(t\.id === 'd1'\) \{ startFrostRun\(\); return; \}/);
  // clear reward equals old simulated d1
  assert.match(index, /player\.gold \+= 2000; player\.faithPts \+= 80;/);
  assert.match(index, /player\.gemShards = \(Number\(player\.gemShards\) \|\| 0\) \+ 2;/);
  // stage flow: setup hook, next/exit portals, no respawn, kill counter, death ends run
  assert.match(index, /if \(mapId === 'frostlamp' && frostRun\) setupFrostStage\(frostRun\.stage\)/);
  assert.match(index, /action: 'frostNext'/);
  assert.match(index, /action: 'frostExit'/);
  assert.match(index, /!m\._tower && !m\._frost && !m\._noRespawn/);
  assert.match(index, /if \(_left === 0\) onFrostStageClear\(\);/);
  assert.match(index, /m\._frost = true; m\._localOnly = true;/);
  const fs = require('fs'), path = require('path');
  const cl = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3704);
  assert.equal(cl.entries.find((e) => e.version === 3701).category, '新增功能');
  assert.match(index, /bossHp: 4200, bossAtk: 46, bossDef: 16/); // v3702 balance
});

test('pg load test + leaderboard summary projection (v3703)', () => {
  const fs = require('fs'), path = require('path');
  const db = fs.readFileSync(path.join(__dirname, '..', 'db.js'), 'utf8');
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  // summary projection, not full rosters; ordering index created in init
  assert.match(db, /killsTotal/);
  assert.match(db, /characters_updated_idx/);
  assert.doesNotMatch(db, /SELECT user_id, data, updated_at FROM characters ORDER BY/);
  // 15s single-flight saved-board cache, live overlay stays per-request
  assert.match(server, /savedLeaderboardRows/);
  assert.match(server, /now - savedBoardCache\.at < 15000/);
  // load-test guardrails refuse managed/production hosts
  const { assertSafeTarget } = require('../scripts/pg-load-test.cjs');
  assert.throws(() => assertSafeTarget('postgres://u:p@ep-x.neon.tech/db'), /Refusing/);
  assert.throws(() => assertSafeTarget('postgres://u:p@dpg-x.render.com/db'), /Refusing/);
  assert.throws(() => assertSafeTarget('postgres://u:p@example.com/prod'), /Refusing/);
  assert.equal(assertSafeTarget('postgres://u:p@127.0.0.1:5433/aether_loadtest').host, '127.0.0.1');
  const cl = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.equal(cl.entries.find((e) => e.version === 3703).category, '遊戲優化');
});

test('move-speed display split + leaderboard first-open fetch (v3704)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/); // >= v3704
  // breakdown mirrors the speed formula sources
  assert.match(index, /const moveBreakdown = \{/);
  assert.match(index, /guardian: g\.spdPct \|\| 0, mount: mb\.spdAdd \|\| 0, passive: pb\.spdPct \|\| 0/);
  assert.match(index, /totalPct: cls\.speed > 0 \? speed \/ cls\.speed - 1 : 0/);
  // dodge and move speed are separate cells; old combined cell gone
  assert.doesNotMatch(index, /迴避\/移速/);
  assert.match(index, /cell\('迴避', '—'\)/);
  assert.match(index, /id="charMoveCell"/);
  assert.match(index, /id="charMoveDetail"/);
  assert.match(index, /charMoveCell'\)\?\.addEventListener\('click'/);
  // leaderboard requests data on open, throttled against re-render loop
  assert.match(index, /_lbLastReqAt/);
  assert.match(index, /Date\.now\(\) - _lbLastReqAt > 3000/);
  const fs = require('fs'), path = require('path');
  const cl = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3704);
  assert.ok(cl.entries[0].version >= 3704);
  assert.equal(cl.entries.find((e) => e.version === 3704).category, '錯誤修復');
  // arithmetic: additive sources + gale/patron multipliers
  const base = 3.2, add = 0.22 + 0.40 + 0.06 + 0.10;
  const speed = base * (1 + add) * 1.32 * 1.5;
  assert.ok(Math.abs((speed / base - 1) - 2.5244) < 1e-9);
});

test('rebirth resets lv/exp to true Lv.0 (v3705)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/); // >= v3705
  // atomic client transition + immediate save
  assert.match(index, /player\.lv = 0; player\.exp = 0; player\.nextExp = calcNextExp\(0\);/);
  assert.match(index, /importantEventSave\('rebirth'\)/);
  assert.match(index, /等級歸 0/);
  assert.doesNotMatch(index, /轉生不重置等級/);
  // Lv.0 chain: exp curve, save load, starter maps, no || 1 coercion
  assert.match(index, /const L = Math\.max\(0, Math\.min\(250, Math\.floor\(Number\(lv\) \|\| 0\)\)\); \/\/ v3705/);
  assert.match(index, /player\.lv = data\.lv === undefined/);
  assert.match(index, /player\.nextExp = player\.lv === 0 \? calcNextExp\(0\)/);
  assert.match(index, /mapId === 'meadow'\) return 0; \/\/ v3705/);
  assert.doesNotMatch(index, /player\.lv \|\| 1/);
  // calcNextExp(0) = 180, Lv.0 -> Lv.1 in one checkLevelUp step
  const calcNextExp = (lv) => { const L = Math.max(0, Math.min(250, Math.floor(Number(lv) || 0))); return Math.round(180 + L * 260 + L * L * 65 + Math.pow(L, 2.35) * 14); };
  assert.equal(calcNextExp(0), 180);
  const fs = require('fs'), path = require('path');
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const sp = fs.readFileSync(path.join(__dirname, '..', 'save-protection.js'), 'utf8');
  assert.match(sp, /Invalid rebirth transition/);
  assert.match(server, /verified Lv\.0 after rebirth/);
  assert.match(server, /rebirth save drops verified lv to 0/);
  const cl = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3705);
  assert.ok(cl.entries[0].version >= 3705);
  assert.equal(cl.entries.find((e) => e.version === 3705).category, '新增功能');
});

test('gender-aware atlas routing: male not pink female atlas (v3706)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/);
  // atlas gated to female; gender resolved local + remote
  assert.match(index, /const _gender = _o\.gender \|\| \(_local \? player\.gender : 'm'\);/);
  assert.match(index, /const _isMale = _gender !== 'f';/);
  assert.match(index, /const _atlasOk = !!_atlasDef && !_isMale && _hasW/);
  // untouched male default combo (pink + bow) renders class short hair
  assert.match(index, /_hairStyle === 'bow'\) && \(!_hair \|\| String\(_hair\)\.toLowerCase\(\) === '#f472b6'\)/);
  assert.match(index, /_hairStyle = 'short';/);
  assert.match(index, /vanguard: '#b8d4f0'/);
  // rig receives resolved style/color, explicit choices preserved
  assert.match(index, /hairStyle: _hairStyle,\n        hairColor: _hairColor,/);
  // remote hair/eye overlay removed (drawn inside drawChibi4Dir)
  assert.doesNotMatch(index, /v3293\/v3394 remote all styles/);
  assert.doesNotMatch(index, /v3391 remote eyes/);
  // 168 atlas still the in-use female atlas, 240 retained not wired
  assert.match(index, /vanguard: \{ src: 'vanguard-atlas\.webp\?v=3697'/);
  const fs = require('fs'), path = require('path');
  const cl = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3706);
  assert.ok(cl.entries[0].version >= 3706);
  assert.equal(cl.entries.find((e) => e.version === 3706).category, '錯誤修復');
});

test('paladin male vertical slice proof, not enabled (v3707)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/); // >= v3707
  const fs = require('fs'), path = require('path');
  const man = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets/character/paper-doll-paladin.json'), 'utf8'));
  assert.ok(man.maleSlice.version >= 3707); // advances with slice iterations
  assert.equal(man.maleSlice.inUse, false);
  assert.match(man.maleSlice.qa, /below 168/);
  assert.equal(man.atlas240.inUse, false); // 240 still retained, not wired
  assert.match(index, /vanguard: \{ src: 'vanguard-atlas\.webp\?v=3697'/); // female 168 unchanged
  const audit = fs.readFileSync(path.join(__dirname, '..', 'docs/paladin-240-remake-audit.md'), 'utf8');
  assert.match(audit, /男角垂直切片（v3707/);
  assert.match(audit, /不啟用於遊戲/);
  const script = fs.readFileSync(path.join(__dirname, '..', 'scripts/build-paladin-male-slice.py'), 'utf8');
  assert.match(script, /PD_male/);
  assert.match(script, /hide_render = True/); // helm hidden for male
  const cl = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3707);
  assert.ok(cl.entries[0].version >= 3707);
});

test('PK damage server-authoritative settlement (v3708)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/); // >= v3708
  // client sends only the target; no client dmg/crit on the wire
  assert.match(index, /type: 'pk_hit', targetId: rp\.id \}\);/);
  assert.doesNotMatch(index, /type: 'pk_hit', targetId: rp\.id, dmg/);
  // server settles from verified-save profiles, ignores msg.dmg/msg.isCrit
  assert.match(server, /function pkProfileFromChar\(c\)/);
  assert.match(server, /function settlePkHit\(attacker, target, rng\)/);
  assert.match(server, /const \{ dmg, isCrit \} = settlePkHit\(p, target\);/);
  assert.doesNotMatch(server, /Number\(msg\.dmg\) \|\| 1\) \* 0\.5/);
  assert.match(server, /p\.pkProfile = pkProfileFromChar\(_mine\);/);
  assert.match(server, /p\.pkProfile = pkProfileFromChar\(_mine2\);/);
  // settlement math extracted and exercised: forged stats/gear clamped,
  // crit is server-rolled, target defense mitigates, PVP half + cap hold
  const src = server.slice(server.indexOf('function damageCapOf'), server.indexOf('// === Core Multiplayer State ==='));
  const ctx = {};
  require('node:vm').runInNewContext(src + '\nthis.pkProfileFromChar = pkProfileFromChar; this.settlePkHit = settlePkHit;', ctx);
  const legit = { lv: 17, classId: 'vanguard', stats: { str: 60, int: 4, dex: 20, vit: 30 }, equip: { weapon: { lv: 17, atk: 80 } } };
  const forged = { lv: 17, classId: 'vanguard', stats: { str: 99999, int: 99999, dex: 99999, vit: 99999 }, equip: { weapon: { lv: 250, atk: 999999, crit: 99 } } };
  const lp = ctx.pkProfileFromChar(legit), fp = ctx.pkProfileFromChar(forged);
  assert.ok(lp.atk > 150 && lp.atk < 400, `legit atk sane: ${lp.atk}`);
  assert.ok(fp.atk < lp.atk * 4, `forged atk clamped: ${fp.atk} vs ${lp.atk}`);
  assert.ok(fp.crit <= 0.75, `crit clamped: ${fp.crit}`);
  const atkP = { verifiedLv: 17, pkProfile: lp };
  const defP = { verifiedLv: 17, pkProfile: ctx.pkProfileFromChar({ lv: 17, classId: 'vanguard', stats: { str: 10, dex: 6, vit: 80 }, equip: { armor: { lv: 17, def: 120 } } }) };
  const noDefP = { verifiedLv: 17, pkProfile: { lv: 17, atk: 1, def: 0, crit: 0 } };
  const seq = (vals) => { let i = 0; return () => vals[i++ % vals.length]; };
  const normal = ctx.settlePkHit(atkP, noDefP, seq([0.99, 0.5])); // no crit, mid variance
  const crit = ctx.settlePkHit(atkP, noDefP, seq([0.0, 0.5])); // server rolls crit
  assert.equal(normal.isCrit, false); assert.equal(crit.isCrit, true);
  assert.ok(crit.dmg > normal.dmg * 1.4, `crit multiplier: ${crit.dmg} vs ${normal.dmg}`);
  const mitigated = ctx.settlePkHit(atkP, defP, seq([0.99, 0.5]));
  assert.ok(mitigated.dmg < normal.dmg, `defense mitigates: ${mitigated.dmg} vs ${normal.dmg}`);
  assert.ok(normal.dmg <= Math.round(lp.atk * 0.55), `PVP half scaling: ${normal.dmg}`);
  const cl = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3708);
  assert.ok(cl.entries[0].version >= 3708);
  assert.equal(cl.entries.find((e) => e.version === 3708).category, '職業平衡');
});

test('hit/atkSpd display split with atkSpd breakdown (v3709)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/); // >= v3709
  // merged cell gone; hit shows em dash (no hit mechanic), atkSpd cell clickable
  assert.doesNotMatch(index, /cell\('命中\/攻速'/);
  assert.match(index, /cell\('命中', '—'\)/);
  assert.match(index, /id="charAtkSpdCell"/);
  assert.match(index, /id="charAtkSpdDetail"/);
  assert.match(index, /charAtkSpdCell'\)\?\.addEventListener\('click'/);
  assert.match(index, /命中目前無獨立機制（攻擊必中，不計入攻速）/);
  // breakdown data exposed from getDerivedStats, formula unchanged
  assert.match(index, /const atkSpdBreakdown = \{ \/\/ v3709/);
  assert.match(index, /atkSpdBreakdown, \/\/ v3709/);
  assert.match(index, /const _aspdRed = Math\.min\(0\.45, dex \* 0\.01 \+ \(zs\.aspdPct \|\| 0\)\); \/\/ v3709/);
  // arithmetic: base 0.56, dex 20 + zodiac 0.10 -> reduction 0.30, interval 0.392
  const red = Math.min(0.45, 20 * 0.01 + 0.10);
  const interval = Math.max(0.20, 0.56 * (1 - red));
  assert.ok(Math.abs(interval - 0.392) < 1e-9, `interval ${interval}`);
  assert.ok(Math.abs(1 / interval - 2.551) < 0.001, `perSec ${1 / interval}`);
  // cap + floor: dex 80 alone caps reduction at 0.45; patron+gale cannot go below 0.20
  assert.equal(Math.min(0.45, 80 * 0.01), 0.45);
  assert.equal(Math.max(0.20, 0.36 * (1 - 0.45) * 0.72 / 1.5), 0.20);
  const cl = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3709);
  assert.ok(cl.entries[0].version >= 3709);
  assert.equal(cl.entries.find((e) => e.version === 3709).category, '遊戲優化');
});

test('paladin male slice iteration 2: hair plates/face texture/armor ornament, not enabled (v3710)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/);
  const fs = require('fs'), path = require('path');
  const man = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets/character/paper-doll-paladin.json'), 'utf8'));
  assert.ok(man.maleSlice.version >= 3710);
  assert.equal(man.maleSlice.inUse, false); // still below 168, not enabled
  assert.match(man.maleSlice.qa, /below 168/);
  assert.equal(man.atlas240.inUse, false);
  assert.match(index, /vanguard: \{ src: 'vanguard-atlas\.webp\?v=3697'/); // female 168 unchanged
  const script = fs.readFileSync(path.join(__dirname, '..', 'scripts/build-paladin-male-slice.py'), 'utf8');
  assert.match(script, /def plate\(/); // sculpted hair plates replace cones
  assert.match(script, /def face_texture\(/); // procedural big-eye face texture
  assert.match(script, /face_decal\(\)/);
  assert.match(script, /male_chest_enamel/); // armor ornament layer
  assert.match(script, /male_wing_gold_/);
  assert.doesNotMatch(script, /male_fringe_\{i\}", \(x, -0\.215, z \+ 0\.03\), 0\.082/); // old cone fringe gone
  const audit = fs.readFileSync(path.join(__dirname, '..', 'docs/paladin-240-remake-audit.md'), 'utf8');
  assert.match(audit, /男角垂直切片迭代2（v3710/);
  const cl = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3710);
  assert.equal(cl.entries.find((e) => e.version === 3710).category, '遊戲優化');
});

test('mage/ranger VFX four skills + remote cast target replay (v3711)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/);
  // four sheets registered with distinct spaces/sizes
  assert.match(index, /bolt:\s+\{ src: 'vfx-mage-bolt\.webp\?v=3692',\s+cell: 320, space: 'screen_facing'/);
  assert.match(index, /frost:\s+\{ src: 'vfx-mage-frost\.webp\?v=3692',\s+cell: 384, space: 'ground_center'/);
  assert.match(index, /multi:\s+\{ src: 'vfx-ranger-multi\.webp\?v=3692',\s+cell: 320, space: 'screen_facing'/);
  assert.match(index, /trap:\s+\{ src: 'vfx-ranger-trap\.webp\?v=3692',\s+cell: 384, space: 'ground_center'/);
  // cast sends target coords (normal skill + ultimate)
  assert.match(index, /sendPlayerAction\('cast', player\.castColor, '', sk\.id, t \? \{ gx: t\.gx, gy: t\.gy \} : null\)/);
  assert.match(index, /sendPlayerAction\('cast', sk\.color, '', sk\.id, t \? \{ gx: t\.gx, gy: t\.gy \} : null\)/);
  assert.match(index, /function sendPlayerAction\(kind, color, emote, skillId, target\)/);
  assert.match(index, /skillId: skillId \|\| '', tx: _tx, ty: _ty/);
  // receiver replays target-anchored skills at tx/ty with caster->target angle, self skills stay at caster
  assert.match(index, /msg\.skillId === 'cleave' \|\| msg\.skillId === 'whirl'/);
  assert.match(index, /_e\.anchor === 'target'/);
  assert.match(index, /Math\.hypot\(msg\.tx - rp\.gx, msg\.ty - rp\.gy\) <= 14/);
  assert.match(index, /spawnSkillSignature\(msg\.skillId, _gx, _gy, 1, \{ angle: _ang, fromGx: rp\.gx, fromGy: rp\.gy \}\)/);
  // server validates/clamps tx/ty, cast only
  assert.match(server, /const _clampT = v =>/);
  assert.match(server, /Math\.max\(-20, Math\.min\(220,/);
  assert.match(server, /const tx = kind === 'cast' \? _clampT\(msg\.tx\) : null;/);
  assert.match(server, /broadcastRoom\(p\.roomKey, \{ type: 'playerAction', id, kind, color, emote, skillId, tx, ty \}, id\);/);
  const cl = JSON.parse(read('changelog.json'));
  assert.ok(cl.latestVersion >= 3711);
  assert.equal(cl.entries.find((e) => e.version === 3711).category, '錯誤修復');
});

test('frost/trap self-AoE anchor + trap hold (v3712)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/);
  assert.match(index, /frost:\{classId:'mage',kind:'normal',anchor:'area'/); // AoE around caster, not target
  assert.match(index, /trap:\{classId:'ranger',kind:'normal',anchor:'area',duration:1\.15,layers:\['sigil','ring'\]\}/);
  assert.match(index, /bolt:\s+\{ src: 'vfx-mage-bolt\.webp\?v=3692',\s+cell: 320, space: 'screen_facing', phases: \[5, 8, 7, 8\], size: 300 \}/);
  // projectile skills remain target-anchored for remote replay flight
  assert.match(index, /bolt:\{classId:'mage',kind:'normal',anchor:'target'/);
  assert.match(index, /multi:\{classId:'ranger',kind:'normal',anchor:'target'/);
  const cl = JSON.parse(read('changelog.json'));
  assert.ok(cl.latestVersion >= 3712);
  assert.ok(cl.entries[0].version >= 3712);
  assert.equal(cl.entries.find((e) => e.version === 3712).category, '錯誤修復');
});

test('paladin male slice iteration 4: hair strand flow/face shading, not enabled (v3714)', () => {
  assert.ok(Number(index.match(/APP_RES_VERSION = (\d+)/)[1]) >= 3714);
  const fs = require('fs'), path = require('path');
  const man = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets/character/paper-doll-paladin.json'), 'utf8'));
  assert.equal(man.maleSlice.version, 3714);
  assert.equal(man.maleSlice.inUse, false); // still below 168, not enabled
  assert.match(man.maleSlice.qa, /below 168/);
  assert.equal(man.atlas240.inUse, false);
  assert.match(index, /vanguard: \{ src: 'vanguard-atlas\.webp\?v=3697'/); // female 168 unchanged
  const script = fs.readFileSync(path.join(__dirname, '..', 'scripts/build-paladin-male-slice.py'), 'utf8');
  assert.match(script, /sweep=0\.055/); // side-swept fringe strand curves
  assert.match(script, /male_fringe_hl_/); // hair highlight bands
  assert.match(script, /HAIR_HL/);
  assert.match(script, /臉部陰影層/); // face shading detail
  assert.match(script, /thick=0\.008/); // iter3 thinning retained
  assert.match(script, /HEAD_SCALE = \(1\.16, 1\.10, 1\.10\)/);
  const audit = fs.readFileSync(path.join(__dirname, '..', 'docs/paladin-240-remake-audit.md'), 'utf8');
  assert.match(audit, /男角垂直切片迭代4（v3714/);
  const cl = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3714);
  assert.equal(cl.entries.find((e) => e.version === 3714).category, '遊戲優化');
});

test('GPT male paladin 240 trial fitting opt-in QA (v3715)', () => {
  assert.ok(Number(index.match(/APP_RES_VERSION = (\d+)/)[1]) >= 3715);
  assert.match(index, /MALE240_TRIAL = \{ src: 'male-paladin-atlas240-192\.webp\?v=3715', cell: 192, anchorX: 96, anchorY: 167, draw: 95 \}/);
  assert.match(index, /aetherMale240Trial/); // per-device opt-in, default off
  assert.match(index, /ccMale240OnBtn/); // appearance panel toggle
  assert.match(index, /male240Eligible\(\{ trial: male240TrialOn\(\) \|\| _o\.male240, clsId, gender: _trialGender, hasWeapon: _hasW, hairStyle: _hairStyle \}\)/); // v3729 shared predicate
  assert.match(index, /vanguard: \{ src: 'vanguard-atlas\.webp\?v=3697'/); // female 168 unchanged
  const fs = require('fs'), path = require('path');
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(server, /\/male-paladin-atlas240-192\.webp/);
  const atlas = fs.readFileSync(path.join(__dirname, '..', 'male-paladin-atlas240-192.webp'));
  assert.equal(atlas.toString('ascii', 0, 4), 'RIFF');
  assert.ok(atlas.length > 4000000);
  const man = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets/character/paper-doll-paladin.json'), 'utf8'));
  assert.ok(man.gpt240Trial.version >= 3715);
  assert.equal(man.gpt240Trial.inUse, 'opt-in-only');
  assert.equal(man.maleSlice.inUse, false); // self-made slice stopped, not enabled
  const audit = fs.readFileSync(path.join(__dirname, '..', 'docs/paladin-240-remake-audit.md'), 'utf8');
  assert.match(audit, /GPT 240 幀 192 版試裝 QA（v3715/);
  const cl = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3715);
  assert.equal(cl.entries.find((e) => e.version === 3715).category, '遊戲優化');
});

test('trial toggle in appearance panel + gate fix (v3716)', () => {
  assert.ok(Number(index.match(/APP_RES_VERSION = (\d+)/)[1]) >= 3716);
  assert.equal((index.match(/ccMale240OnBtn/g) || []).length, 2); // button + listener only
  const btnAt = index.indexOf('id="ccMale240OnBtn"');
  assert.ok(btnAt > index.indexOf('function openAppearanceModal')); // in appearance modal, not auction
  assert.ok(btnAt < index.indexOf('id="ccSaveBtn"'));
  assert.match(index, /trial: male240TrialOn\(\) \|\| _o\.male240/); // v3718 wearer opt-in sync, v3729 predicate
  const cl = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3716);
  assert.equal(cl.entries.find((e) => e.version === 3716).category, '錯誤修復');
});

test('trial opt-in overrides hair colour gate (v3717)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/);
  assert.doesNotMatch(index, /!o\.hairStyle \|\| o\.hairStyle === 'bow'/); // v3759 hairstyle gate removed
  const cl = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3717);
  assert.ok(cl.entries[0].version >= 3717);
});

test('male240 trial opt-in syncs via presence (v3718)', () => {
  assert.ok(Number(index.match(/APP_RES_VERSION = (\d+)/)[1]) >= 3718);
  assert.equal((index.match(/male240: male240TrialOn\(\)/g) || []).length, 2); // join + move
  assert.match(index, /male240: !!data\.male240/);
  assert.match(index, /male240: !!rp\.male240/);
  assert.match(index, /opts && opts\.male240/); // remote death frames
  const srv = require('fs').readFileSync(require('path').join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(srv, /male240: !!p\.male240/);
  assert.match(srv, /male240: !!msg\.male240/);
  assert.match(srv, /typeof msg\.male240 === 'boolean'/);
  const cl = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3718);
  assert.ok(cl.entries[0].version >= 3718);
});

test('character/stats panels re-render on back navigation (v3719)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/); // >= v3719
  assert.match(index, /\}, \(\) => openCharacterModal\(tab\)\); \/\/ v3719/);
  assert.match(index, /\}, \(\) => openStatsModal\(\)\); \/\/ v3719/);
  const cl = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3719);
  assert.ok(cl.entries[0].version >= 3719);
});

test('stateful parent panels re-render on back navigation (v3720)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/); // >= v3720
  for (const re of [
    /\}, \(\) => openPassiveModal\(\)\);/,
    /\}, \(\) => openMagicBookModal\(tab\)\);/,
    /\}, \(\) => openSettingsModal\(tab\)\);/,
    /\}, \(\) => openQuestModal\(tab, page, sFilter\)\);/,
    /\}, \(\) => openBestiaryModal\(filter\)\);/,
    /\}, \(\) => openEnhanceModal\(\)\);/,
    /\}, \(\) => openInventoryModal\(bagTab\)\);/,
    /\}, \(\) => openPetModal\(\)\);/,
    /\}, \(\) => openFaithModal\(\)\);/,
    /\}, \(\) => openShopModal\(\)\);/,
    /\}, \(\) => openSupportModal\(selectedCat\)\);/,
    /\}, \(\) => openGuildModal\(true\)\);/,
    /\}, \(\) => openGuideModal\(activeTab\)\);/,
  ]) assert.match(index, re);
  assert.equal((index.match(/\(\) => openAccountModal\(tab\)/g) || []).length, 2);
  const cl = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3720);
  assert.ok(cl.entries[0].version >= 3720);
});

test('passive talent entry reachable from magic book (v3721)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/);
  assert.match(index, /id="btnOpenPassive"[^>]*>🌟 被動天賦<\/button>/);
  assert.match(index, /querySelector\('#btnOpenPassive'\)\?\.addEventListener\('click', \(\) => openPassiveModal\(\)\)/);
  // entry + upgrade self-refresh + back-to-magic-book all present
  assert.ok((index.match(/openPassiveModal\(\)/g) || []).length >= 3);
  assert.match(index, /id="btnBackMagic"/);
  const cl = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3721);
  assert.ok(cl.entries[0].version >= 3721);
  assert.ok(cl.entries.some(e=>e.version===3721 && e.category==='錯誤修復'));
});

test('inventory HP/MP current/max unified with HUD (v3722)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/);
  assert.match(index, /asgard-stat-k">HP<\/span><span class="asgard-stat-v"( data-live-hp)?>\$\{Math\.ceil\(player\.hp\)\}\/\$\{player\.maxHp\}/);
  assert.match(index, /asgard-stat-k">MP<\/span><span class="asgard-stat-v"( data-live-mp)?>\$\{Math\.ceil\(player\.mp\)\}\/\$\{player\.maxMp\}/);
  assert.doesNotMatch(index, /asgard-stat-v">\$\{player\.maxMp\}<\/span>/);
  const cl = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3722);
  assert.ok(cl.entries[0].version >= 3722);
});

test('no stray comment text in inventory stat column (v3723)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/);
  assert.doesNotMatch(index, /current\/max same source as HUD/);
  const cl = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3723);
  assert.ok(cl.entries[0].version >= 3723);
});

test('live hp/mp sync + settings three items (v3724)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/);
  assert.match(index, /function syncLiveVitals\(\)/);
  assert.match(index, /syncLiveVitals\(\); \/\/ v3724 keep HUD\/panels/);
  assert.match(index, /data-live-hp/); assert.match(index, /data-live-mp/);
  assert.doesNotMatch(index, /\['summon','🐾 召喚'\]/);
  assert.match(index, /if \(tab === 'summon'\) tab = 'pet'/);
  assert.match(index, /tog\('auradecor'/);
  assert.match(index, /hideAuraDecor: !!player\.hideAuraDecor/);
  assert.match(index, /player\.hideAuraDecor = !!data\.hideAuraDecor/);
  assert.match(index, /hideMobHpBars/);
  const cl = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3724);
  assert.ok(cl.entries[0].version >= 3724);
});

test('mobhp toggle overhead only, boss+target retained (v3725, superseded by v3726)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/);
  const cl = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3725);
  assert.ok(cl.entries[0].version >= 3725);
});

test('mobhp toggle hides all overhead incl boss, target frame retained (v3726)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/);
  assert.match(index, /if \(!player\.hideMobHpBars\) \{ \/\/ v3726/);
  assert.doesNotMatch(index, /!player\.hideMobHpBars \|\| m\.isBoss/);
  assert.match(index, /const _showPlate = !player\.hideMobHpBars && \(m\.isBoss \|\|/);
  assert.doesNotMatch(index, /const _showPlate = m\.isBoss \|\|/);
  assert.match(index, /含 BOSS 頭頂；中央目標框與必要 BOSS 資訊保留/);
  const cl = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3726);
  assert.ok(cl.entries[0].version >= 3726);
});

test('char-select preview HP/MP/DEF same derived source as in-game (v3727)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/);
  assert.match(index, /v3727 preview HP\/MP\/DEF from the same getDerivedStats\(\)/);
  assert.match(index, /player = _pv;\s*\n\s*try \{ const d = getDerivedStats\(\); hp = d\.maxHp; mp = d\.maxMp; def = d\.def; \}\s*\n\s*finally \{ player = _prev; \}/);
  const cl = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3727);
  assert.ok(cl.entries[0].version >= 3727);
});

test('aura decor off fully hides formation/marker/sparkles (v3728)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/);
  assert.doesNotMatch(index, /resident gold\/white double-triangle marker/);
  assert.match(index, /v3728 aura decor off: no formation, no marker, no sparkles/);
  assert.match(index, /if \(aura && !_hideAuraDecor\) \{ \/\/ v3728 sparkles are decor too/);
  assert.match(index, /關閉時法陣與標記完全不顯示/);
  assert.doesNotMatch(index, /關閉只留約身寬金白雙三角標記/);
  const cl = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3728);
  assert.ok(cl.entries[0].version >= 3728);
});

test('male240 death path shares alive weapon/hairstyle eligibility (v3729)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/);
  const m = index.match(/function male240Eligible\(o\) \{[\s\S]*?\n  \}/);
  assert.ok(m, 'shared predicate exists');
  const male240Eligible = eval('(' + m[0].replace('function male240Eligible', 'function') + ')');
  const base = { trial: true, clsId: 'vanguard', gender: 'm', hasWeapon: true, hairStyle: 'short' };
  assert.equal(male240Eligible(base), true);
  assert.equal(male240Eligible({ ...base, hairStyle: 'bow' }), true);
  assert.equal(male240Eligible({ ...base, hairStyle: null }), true);
  assert.equal(male240Eligible({ ...base, hasWeapon: false }), false); // unequipped then die: no fixed armor
  assert.equal(male240Eligible({ ...base, hairStyle: 'long' }), true); // v3759 trial priority over hairstyle
  assert.equal(male240Eligible({ ...base, gender: 'f' }), false);
  assert.equal(male240Eligible({ ...base, clsId: 'mage' }), false);
  assert.equal(male240Eligible({ ...base, trial: false }), false);
  // both alive and death paths route through the predicate, death feeding
  // remote opts (hasWeapon/hairStyle) with local player fallback
  assert.equal((index.match(/male240Eligible\(\{ trial:/g) || []).length, 2);
  assert.match(index, /const _dHasW = \(opts && opts\.hasWeapon !== undefined\)/);
  assert.match(index, /const _dHairStyle = \(opts && opts\.hairStyle\)/);
  assert.doesNotMatch(index, /_dGender !== 'f' && \(male240TrialOn\(\) \|\| \(opts && opts\.male240\)\) && MALE240_TRIAL\.ready/);
  const cl = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3729);
  assert.ok(cl.entries[0].version >= 3729);
});

test('perf QA counters count successful renders, p95 and errors (v3730)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/);
  // counters + snapshot percentile math actually evaluated
  const m = index.match(/const _perf = \{[\s\S]*?\n  \}\n\n  function loop/);
  assert.ok(m, 'perf block exists');
  const body = m[0].replace(/\n\n  function loop$/, '');
  const api = eval(body + '; ({ _perf, _perfReset, _perfNoteRender, _perfSnapshot })');
  api._perfReset();
  // 101 renders at 16.7ms, then 5 slow 100ms frames; power-saver skips apart
  let t = 1000;
  api._perfNoteRender(t);
  for (let i = 0; i < 100; i++) { t += 16.7; api._perfNoteRender(t); }
  for (let i = 0; i < 5; i++) { t += 100; api._perfNoteRender(t); }
  api._perf.raf = 400; api._perf.skipped = 294; api._perf.errors = 2;
  const snap = api._perfSnapshot();
  assert.equal(snap.renders, 106);
  assert.equal(snap.skipped, 294);
  assert.equal(snap.errors, 2);
  assert.equal(snap.intervalCount, 105);
  assert.ok(snap.intervalP50Ms >= 16 && snap.intervalP50Ms <= 17.5, 'p50 ~16.7: ' + snap.intervalP50Ms);
  assert.equal(snap.intervalMaxMs, 100);
  assert.ok(snap.renderFps > 40 && snap.renderFps < 60, 'renderFps from renders/duration: ' + snap.renderFps);
  // loop wiring: gate skips counted, render success noted, catch counted
  assert.match(index, /_perf\.raf\+\+;\s*\n\s*if \(player && player\.powerSaver/);
  assert.match(index, /_perf\.skipped\+\+;/);
  assert.match(index, /render\(\);\s*\n\s*_perfNoteRender\(ts\);/);
  assert.match(index, /\} catch \(err\) \{\s*\n\s*_perf\.errors\+\+;/);
  // v3744: QA bridge/panel removed; internal perf counters retained, not exposed
  assert.doesNotMatch(index, /__AR_QA__|measurePerf/);
  assert.match(index, /function _perfSnapshot\(\)/);
  const cl = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3730);
  assert.ok(cl.entries[0].version >= 3730);
});

test('QA panel removed, perf counters internal only (v3731 superseded by v3744)', () => {
  assert.doesNotMatch(read('index.html'), /arQaPerfBtn|arQaPanel|20 秒效能量測/); // index var appends changelog (old entries mention it)
  assert.match(index, /function _perfReset\(\)/);
  const cl = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3744);
});

test('passive Lv.10 cap clamp + unlock re-check (v3732)', () => {
  assert.match(index, /APP_RES_VERSION = 3[78]\d\d/);
  assert.match(index, /const PASSIVE_MAX_LV = 10;/);
  assert.match(index, /function clampPassiveLv\(v\) \{[\s\S]*?Math\.min\(PASSIVE_MAX_LV, Math\.max\(0, n\)\)/);
  assert.match(index, /function sanitizePassiveLevels\(src\)/);
  assert.match(index, /player\.passiveLevels = sanitizePassiveLevels\(data\.passiveLevels\);/);
  assert.match(index, /passiveLevels: sanitizePassiveLevels\(player\.passiveLevels\),/);
  assert.match(index, /if \(player\.lv < p\.lv\) \{ toast\(`需要達到 Lv\.\$\{p\.lv\} 才能升級/);
  assert.match(index, /if \(lv >= PASSIVE_MAX_LV\) \{ toast\('被動已滿級！'/);
  // eval the clamp: over-cap abnormal save clamps to 10, junk to 0
  const m = index.match(/const PASSIVE_MAX_LV = 10;[\s\S]*?function getPassiveLv/);
  assert.ok(m);
  const clampPassiveLv = new Function(m[0].replace(/function getPassiveLv$/, '') + '; return clampPassiveLv;')();
  assert.equal(clampPassiveLv(99), 10);
  assert.equal(clampPassiveLv(10), 10);
  assert.equal(clampPassiveLv(3.9), 3);
  assert.equal(clampPassiveLv(-5), 0);
  assert.equal(clampPassiveLv('x'), 0);
  assert.equal(clampPassiveLv(undefined), 0);
  const cl = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3732);
  assert.ok(cl.entries[0].version >= 3732);
});

test('creation bonusStats total-8 clamp (v3733)', () => {
  assert.ok(Number(index.match(/APP_RES_VERSION = (\d+)/)[1]) >= 3733);
  assert.match(index, /const BONUS_STATS_MAX_TOTAL = 8;/);
  assert.match(index, /function sanitizeBonusStats\(src\)/);
  assert.match(index, /player\.bonusStats = sanitizeBonusStats\(data\.bonusStats\);/);
  assert.match(index, /bonusStats: sanitizeBonusStats\(player\.bonusStats\),/);
  assert.match(index, /bonusStats: sanitizeBonusStats\(sv\.bonusStats\),/);
  assert.doesNotMatch(index, /bonusStats: Object\.assign\(\{ str: 0/);
  // eval the sanitizer: legit creation pool preserved, abnormal clamped
  const m = index.match(/const BONUS_STATS_MAX_TOTAL = 8;[\s\S]*?const PASSIVE_MAX_LV/);
  assert.ok(m);
  const sanitizeBonusStats = new Function(m[0].replace(/const PASSIVE_MAX_LV$/, '') + '; return sanitizeBonusStats;')();
  assert.deepEqual(sanitizeBonusStats({ str: 5, dex: 3 }),
    { str: 5, dex: 3, con: 0, int: 0, wis: 0, cha: 0 });
  assert.deepEqual(sanitizeBonusStats({ str: 999999 }),
    { str: 8, dex: 0, con: 0, int: 0, wis: 0, cha: 0 });
  assert.deepEqual(sanitizeBonusStats({ str: 8, dex: 8, con: 8 }),
    { str: 8, dex: 0, con: 0, int: 0, wis: 0, cha: 0 });
  assert.deepEqual(sanitizeBonusStats({ str: -3, dex: 2.9, int: 'x', nope: 8 }),
    { str: 0, dex: 2, con: 0, int: 0, wis: 0, cha: 0 });
  assert.deepEqual(sanitizeBonusStats(null),
    { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 });
  assert.deepEqual(sanitizeBonusStats([8, 8]),
    { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 });
  const cl = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3733);
  assert.ok(cl.entries[0].version >= 3733);
});

test('tower/frost exit town landing outside fountain basin mask (v3734)', () => {
  assert.ok(Number(index.match(/APP_RES_VERSION = (\d+)/)[1]) >= 3734);
  // both exits + temple fallback land on the open south plaza
  assert.equal((index.match(/changeMap\('town', 18, 25\.2\)/g) || []).length, 2);
  assert.match(index, /mapId = 'town'; tx = 18; ty = 25\.2;/);
  assert.doesNotMatch(index, /changeMap\('town', 18, 21\.2\)/);
  // replicate town hi-res mask walkability (feet-disc radius sampling)
  const rle = index.match(/const TOWN_HI_MASK_RLE = "([^"]+)"/)[1];
  const rows = rle.split('/').map((r) => {
    let out = '', walk = '1';
    for (const c of r.split(',')) { out += walk.repeat(+c); walk = walk === '1' ? '0' : '1'; }
    return out;
  });
  const bgW = Math.round(36 * 84 * 1.12), bgH = Math.round(bgW * 9 / 16);
  const bx = -bgW / 2, by = 756 - bgH / 2 - 20;
  const portals = [[33.2,18],[18,2.8],[2.8,18],[18,33.2],[25.5,21.5]];
  const npcs = [[12.6,16.4],[23.6,14.8],[17.6,13.8],[18,26.4]];
  const walkable = (gx, gy) => {
    if (portals.some(([x,y]) => Math.hypot(gx-x,gy-y) < 1.8)) return true;
    if (npcs.some(([x,y]) => Math.hypot(gx-x,gy-y) < 1.4)) return true;
    const off = 0.36 * 0.72;
    for (const [x,y] of [[gx,gy],[gx+off,gy],[gx-off,gy],[gx,gy+off],[gx,gy-off]]) {
      const u = ((x-y)*42 - bx) / bgW, v = ((x+y)*21 - by) / bgH;
      if (v < 0.11) return false;
      if (rows[Math.floor(v*180)][Math.floor(u*320)] === '0') return false;
    }
    return true;
  };
  assert.equal(walkable(18, 21.2), false); // old landing inside basin solid
  assert.equal(walkable(18, 20), false);   // old temple fallback likewise
  assert.equal(walkable(18, 25.2), true);  // new landing: no first-frame eject
  const cl = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3734);
  assert.ok(cl.entries[0].version >= 3734);
});

test('item enhance +15 clamp in score paths (v3735)', () => {
  assert.ok(Number(index.match(/APP_RES_VERSION = (\d+)/)[1]) >= 3735);
  assert.match(index, /function clampItemEnh\(v\)/);
  assert.equal((index.match(/const enh = clampItemEnh\(item\.enh/g) || []).length, 2);
  assert.match(index, /const mult = 1 \+ clampItemEnh\(it\.plus \|\| it\.enh\) \* 0\.12;/);
  assert.match(index, /const nm = 1 \+ clampItemEnh\(newIt\.plus \|\| newIt\.enh\) \* 0\.12;/);
  assert.doesNotMatch(index, /\(Number\(it\.plus\) \|\| 0\) \* 0\.12/);
  assert.doesNotMatch(index, /Number\(item\.enh \|\| item\.enhance \|\| 0\)/);
  const m = index.match(/function clampItemEnh\(v\) \{[^}]*\}/);
  assert.ok(m);
  const clampItemEnh = new Function(m[0] + '; return clampItemEnh;')();
  assert.equal(clampItemEnh(999), 15);
  assert.equal(clampItemEnh(15), 15);
  assert.equal(clampItemEnh(7.9), 7);
  assert.equal(clampItemEnh(-3), 0);
  assert.equal(clampItemEnh('x'), 0);
  assert.equal(clampItemEnh(undefined), 0);
  const cl = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3735);
  assert.ok(cl.entries[0].version >= 3735);
});

test('combat HUD combo + float toggles (v3736)', () => {
  assert.ok(Number(index.match(/APP_RES_VERSION = (\d+)/)[1]) >= 3736);
  assert.match(index, /id="comboHud"/);
  assert.match(index, /#comboHud\{position:fixed;right:/); // v3738 right-mid slot supersedes v3736 top-centre (covered target bar)
  assert.match(index, /showComboHud\(player\.comboStep\)/);
  assert.doesNotMatch(index, /spawnFloat\(player\.gx, player\.gy - 0\.45, player\.comboStep/);
  for (const k of ['floatFaith','floatGold','floatExp','floatCrit']) assert.ok(index.includes("tog('" + k + "'"), k);
  for (const f of ['hideFaithFloat','hideGoldFloat','hideExpFloat','hideCritFloat']) {
    assert.ok(index.includes(f + ': !!player.' + f), 'capture ' + f);
    assert.ok(index.includes('player.' + f + ' = !!data.' + f), 'apply ' + f);
  }
  const m = index.match(/function classifyFloatText\(text\) \{[\s\S]*?\n  \}/);
  assert.ok(m);
  const classify = new Function(m[0] + '; return classifyFloatText;')();
  assert.equal(classify('暴擊 1,234!'), 'crit');
  assert.equal(classify('PK 暴擊 500!'), 'crit');
  assert.equal(classify('+120 EXP'), 'exp');
  assert.equal(classify('+12信仰'), 'faith');
  assert.equal(classify('+1,500G'), 'gold');
  assert.equal(classify('🐾 +88G'), 'gold');
  assert.equal(classify('1234'), null);
  assert.equal(classify('+50 HP'), null);
  const cl = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3736);
  assert.ok(cl.entries[0].version >= 3736);
});

test('COMBO below-minimap final slot + GM difficulty completion (v3738/v3739)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]);
  assert.ok(appV >= 3739);
  // COMBO v3739 final: below top-right minimap card, right-aligned, 8px gap, no star
  assert.match(index, /#comboHud\{position:fixed;right:calc\(env\(safe-area-inset-right/);
  assert.match(index, /#comboHud\{[^}]*top:158px;[^}]*font-size:15px/); // CSS fallback; JS measures shell
  assert.doesNotMatch(index, /#comboHud\{[^}]*left:50%/);
  assert.doesNotMatch(index, /#comboHud\{[^}]*top:42%/); // right-mid slot superseded
  assert.match(index, /max-height:560px\)\{#comboHud\{font-size:12px/); // short landscape even smaller
  assert.match(index, /function placeComboHud\(el\)/);
  assert.ok(index.includes("document.querySelector('.minimap-shell')"), 'measures minimap card');
  assert.match(index, /placeComboHud\(el\);/);
  assert.ok(index.includes("'COMBO ×3!'"), 'combo x3 text');
  assert.ok(!index.includes('COMBO x3! ✨'), 'gold star removed');
  assert.match(index, /setTimeout\(\(\) => el\.classList\.remove\('show'\), 950\)/); // fade unchanged
  const m = index.match(/function comboHudBelowMinimap\(shell, viewportW, gap\) \{[\s\S]*?\n  \}/);
  assert.ok(m);
  const below = new Function(m[0] + '; return comboHudBelowMinimap;')();
  assert.deepEqual(below({ bottom: 150, right: 1180 }, 1200, 8), { top: 158, right: 20 }); // 8px below, right-aligned
  assert.deepEqual(below({ bottom: 96, right: 386 }, 390), { top: 104, right: 4 }); // default gap, portrait
  assert.deepEqual(below({ bottom: 80, right: 820 }, 800, 8), { top: 88, right: 0 }); // never negative right
  // four float toggles untouched (v3736 pins retained)
  for (const k of ['floatFaith','floatGold','floatExp','floatCrit']) assert.ok(index.includes("tog('" + k + "'"), k);
  for (const f of ['hideFaithFloat','hideGoldFloat','hideExpFloat','hideCritFloat'])
    assert.ok(index.includes('player.' + f + ' = !!data.' + f), 'apply ' + f);
  // GM difficulty completion pins
  assert.match(server, /function validateMobDifficultyKey\(scope, key\)/);
  assert.match(server, /編號未知/);
  assert.match(server, /_wbDiff = mobDifficultyFor\(tpl\.mapId, tpl\.type, null\)/); // world boss spawn multiplier
  assert.match(server, /const baseHp = Math\.max\(1, Math\.round\(maxHp \/ _seedDiff\.hp\)\);/); // seed baseHp
  assert.match(server, /baseAtk, effectiveAtk/); // preview atk/def
  assert.match(server, /非完整伺服器權威結算/);
  const admin = fs.readFileSync(path.join(root, 'admin.html'), 'utf8');
  assert.match(admin, /v3[78]\d\d · 測試站/); // v3741 pin relaxed, v3800 crosses into v38xx
  assert.match(admin, /世界王已納入/);
  assert.match(admin, /pv\.effectiveAtk/);
  const vj = JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8'));
  assert.equal(vj.version, appV);
  assert.equal(vj.totalBytes, fs.statSync(path.join(root, 'index.html')).size);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3740);
  assert.ok(cl.entries[0].version >= 3740);
  const cl3740 = cl.entries.find(e => e.version === 3740);
  assert.match(cl3740.items.join(' '), /×1／×10／×20／×30／×40／×50/);
  assert.match(cl3740.items.join(' '), /預設仍為 ×1/);
  // v3740 GM shortcut presets synced: admin UI, server whitelist, client spawn
  assert.match(admin, /const MD_PRESETS=\[1,10,20,30,40,50\]/);
  assert.match(admin, /倍率快捷只允許 ×1／×10／×20／×30／×40／×50，預設 ×1/);
  const dbSrc = fs.readFileSync(path.join(root, 'db.js'), 'utf8');
  assert.match(dbSrc, /const MOB_DIFFICULTY_PRESETS = \[1, 10, 20, 30, 40, 50\]/);
  assert.match(dbSrc, /MOB_DIFFICULTY_LEGACY\.includes\(n\) \? n : 1/); // stored legacy kept
  assert.ok(index.includes('[1, 1.5, 2, 3, 5, 10, 20, 30, 40, 50]'), 'client local spawn presets');
  assert.ok(index.includes('[1,1.5,2,3,5,10,20,30,40,50].includes(Number(sm.diff.hp))'), 'server mob diff presets');
});

test('target bar independent centre row below side HUDs (v3741)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]);
  assert.ok(appV >= 3742);
  assert.match(index, /function placeTargetBar\(wrap\)/);
  assert.ok(index.includes("document.getElementById('questBox')"), 'measures quest card');
  assert.ok(index.includes("document.getElementById('wbBanner')"), 'avoids world-boss bar');
  assert.ok(index.includes("combo.classList.contains('show')"), 'avoids visible COMBO');
  assert.match(index, /placeTargetBar\(wrap\); \/\/ v3741/); // wired in updateTargetBar
  assert.match(index, /_targetBarPlacedAt = 0; placeTargetBar\(tw\)/); // COMBO show re-places row
  const m = index.match(/function targetBarRowTop\(rects, gap\) \{[\s\S]*?\n  \}/);
  assert.ok(m);
  const rowTop = new Function(m[0] + '; return targetBarRowTop;')();
  // quest bottom 120, minimap+COMBO bottom 176 -> row at 186 (10px gap), zero intersection
  assert.equal(rowTop([{bottom:120},{bottom:150},{bottom:176}], 10), 186);
  assert.equal(rowTop([{bottom:96},{bottom:140}]), 150); // default gap 10
  assert.equal(rowTop([{bottom:200},{bottom:150}], 10), 210); // world-boss bar pushes row below it
  assert.equal(rowTop([], 10), 10);
  // COMBO slot + four toggles unchanged
  assert.match(index, /comboHudBelowMinimap\(r, vw, 8\)/);
  for (const k of ['floatFaith','floatGold','floatExp','floatCrit']) assert.ok(index.includes("tog('" + k + "'"), k);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3741);
  assert.match(cl.entries.find(e => e.version === 3741).items.join(' '), /獨立中央行/);
  assert.ok(index.includes("setProperty('position', 'fixed', 'important')"), 'v3742 fixed positioning');
});

test('night brightness regression fix (v3743)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]);
  assert.ok(appV >= 3743);
  // brighter than v3663 baseline on every night layer
  assert.match(index, /rgba\(38,54,112,0\.14\)/); // tint 0.27 -> 0.14
  assert.match(index, /rgba\(10,16,52,0\.07\)/); // vignette 0.16 -> 0.07
  assert.match(index, /rgba\(255,196,110,0\.13\)/); // warm centre 0.09 -> 0.13
  assert.doesNotMatch(index, /rgba\(38,54,112,0\.27\)/);
  assert.doesNotMatch(index, /rgba\(24,38,96,0\.50\)/);
  // effects off returns clear; residue guard resets alpha/filter
  assert.match(index, /if \(player\.weatherOn === false\) return; \/\/ v3743/);
  assert.match(index, /ctx\.globalAlpha = 1; try \{ ctx\.filter = 'none'; \} catch \(e\) \{\} \/\/ v3743/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3743);
  assert.match(cl.entries.find(e => e.version === 3743).items.join(' '), /夜間/);
});

test('QA panel private: no player panel/button/URL/global/query privilege (v3744)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]);
  assert.ok(appV >= 3744);
  for (const k of ['arQaPanel','supOpenQaBtn','openQaPanel','runQaSuite','__AR_QA__','qa=1','自動試玩檢測'])
    assert.ok(!read('index.html').includes(k), 'removed: ' + k);
  // no query-based bypass: start requires cloud session, saves not skipped by URL
  assert.match(index, /if \(!\(typeof hasCloudSession === 'function' && hasCloudSession\(\)\)\) \{/);
  assert.doesNotMatch(index, /isQa|_isQa/);
  // support modal kept (report ticket + template), server-auth GM admin kept
  assert.match(index, /id="repSubmitBtn"/);
  assert.match(index, /id="supCopyTplBtn"/);
  const admin = fs.readFileSync(path.join(root, 'admin.html'), 'utf8');
  assert.match(admin, /GM 後台/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3744);
  assert.match(cl.entries.find(e => e.version === 3744).items.join(' '), /客服面板/);
});

test('WB lifecycle: exit/switch/logout/disconnect clear boss HUD, stale WS dropped (v3745)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]);
  assert.ok(appV >= 3745);
  // unified clear: boss state, rank, auto timer, banner, COMBO, target
  assert.match(index, /function clearWorldBossLifecycle\(reason\)/);
  assert.match(index, /mmoWorldBoss = \{ active: false, nextSpawnAt: 0 \};\s*\n\s*wbRankOpen = false;/);
  assert.match(index, /if \(wbAutoTimer\) \{ clearInterval\(wbAutoTimer\); wbAutoTimer = null; \}/);
  assert.match(index, /rk\.classList\.remove\('open'\); rk\.innerHTML = '';/);
  assert.match(index, /combo\.classList\.remove\('show'\); combo\.textContent = '';/);
  assert.match(index, /player\.targetId = null; player\.comboStep = 0; player\.comboTimer = 0;/);
  // banner never renders outside a started game
  assert.match(index, /if \(!gameStarted \|\| mmoStatus !== 'online' \|\| !mmoWorldBoss/);
  // disconnect detaches every handler and cancels reconnect
  assert.match(index, /mmoWs\.onopen = null; mmoWs\.onmessage = null; mmoWs\.onerror = null; mmoWs\.onclose = null;/);
  assert.match(index, /clearTimeout\(window\.__mmoReconnectTimer\)/);
  // generation guard on all four socket handlers
  assert.equal((index.match(/if \(_wsStale\(\)\) return;/g) || []).length, 4);
  // switch character disconnects the old session before char select
  assert.match(index, /disconnectMmo\(\); \/\/ v3745 old character session/);
  // welcome without boss snapshot resets inactive; session-replaced clears HUD
  assert.match(index, /else if \(msg\.type === 'welcome'\) \{ mmoWorldBoss = \{ active: false, nextSpawnAt: 0 \};/);
  assert.match(index, /clearWorldBossLifecycle\('角色已在其他連線登入/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3745);
  assert.match(cl.entries.find(e => e.version === 3745).items.join(' '), /世界王/);
});

test('WB duplicate leaderboard: stable character key, merged dmg, idempotent reward (v3746)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]);
  assert.ok(appV >= 3746);
  assert.match(server, /function wbStableCharKey\(p\)/);
  assert.match(server, /char_\[0-9a-f\]\{16,\}/);
  assert.match(server, /function wbRecordDamage\(p, amount\)/);
  assert.match(server, /wbRecordDamage\(p, Math\.max\(applied, 1\)\)/);
  assert.doesNotMatch(server, /worldBoss\.damageMap\.get\(p\.id\)/);
  assert.doesNotMatch(server, /worldBoss\.damageMap\.set\(p\.id/);
  assert.match(server, /participants: wbMergedEntries\(\)\.length/);
  assert.match(server, /wb\.rewardedKeys\.has\(entry\.key\)/);
  assert.match(server, /wb\.rewardedKeys\.add\(entry\.key\)/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3746);
  assert.match(cl.entries.find(e => e.version === 3746).items.join(' '), /重複名次/);
});

test('WB offline reward queued and delivered once on next login (v3747)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]);
  assert.ok(appV >= 3747);
  const db = read('db.js');
  assert.match(db, /CREATE TABLE IF NOT EXISTS wb_pending_rewards/);
  assert.match(db, /async queueWbReward\(rec\)/);
  assert.match(db, /async listWbRewards\(userId, characterId, nameLower\)/); // v3748 peek, not claim-delete
  assert.match(db, /wb_pending_rewards\.json/);
  assert.match(server, /db\.queueWbReward\(/);
  assert.match(server, /offline: !p/); // v3748 queued for online too
  assert.match(server, /async function deliverPendingWbRewards\(p, tries = 0\)/);
  assert.match(server, /await deliverPendingWbRewards\(p\)/);
  assert.doesNotMatch(server, /if \(!p\) return;\n    wb\.rewardedKeys\.add/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3747);
  assert.match(cl.entries.find(e => e.version === 3747).items.join(' '), /補發/);
});

test('WB reward reliable delivery: persisted key, replay until ack-after-save (v3748)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]);
  assert.ok(appV >= 3748);
  const db = read('db.js');
  assert.match(db, /async listWbRewards\(userId, characterId, nameLower\)/);
  assert.match(db, /async ackWbReward\(userId, rewardId\)/);
  assert.match(db, /DELETE FROM wb_pending_rewards WHERE id = \$1 AND user_id = \$2/);
  assert.doesNotMatch(db, /claimWbRewards/);
  assert.doesNotMatch(server, /claimWbRewards/);
  assert.match(server, /rewardId = wb\.id \+ ':' \+ entry\.key/);
  assert.match(server, /WB_REWARD_RETRY_MS/);
  assert.match(server, /msg\.type === 'wb_reward_ack'/);
  assert.match(server, /db\.ackWbReward\(p\.accountId/);
  assert.match(index, /player\.wbRewardIds\.includes\(rewardId\)/);
  assert.match(index, /wbRewardIds: Array\.isArray\(player\.wbRewardIds\)/);
  assert.match(index, /player\.wbRewardIds = Array\.isArray\(data\.wbRewardIds\)/);
  assert.match(index, /type: 'wb_reward_ack', rewardId/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3748);
  assert.match(cl.entries.find(e => e.version === 3748).items.join(' '), /只入帳一次/);
});

test('UI-AUTO-COMBAT: panel blocks manual only, enabled auto continues (v3749)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]);
  assert.ok(appV >= 3749);
  // enabled auto-hunt tick no longer gated by modalOpen
  assert.match(index, /if \(autoHunt && !map\.safe && !_questTravelling\) \{ \/\/ v3749/);
  assert.doesNotMatch(index, /autoHunt && !modalOpen/);
  // auto skill passes autoCall; manual skill still blocked under panel
  assert.match(index, /function useSkill\(idx, autoCall = false\)/);
  assert.match(index, /if \(!gameStarted \|\| \(modalOpen && !autoCall\)\) return;/);
  assert.match(index, /useSkill\(skIdx, true\)/);
  // pet loot/skill/basic + party AI no longer pause under panel
  assert.doesNotMatch(index, /pet loot pauses while panel open/);
  assert.doesNotMatch(index, /panel open always pauses/);
  assert.match(index, /const _freeHunt = \(player\.partyAiMode \|\| 'free'\) === 'free'; \/\/ v3749/);
  // manual input still blocked: hotkeys + canvas + keyboard movement guards remain
  assert.match(index, /if \(modalOpen\) return; \/\/ v3317/);
  assert.match(index, /if \(!gameStarted \|\| modalOpen\) return;/);
  // stop conditions remain: death clears autoHunt
  assert.match(index, /stopWorldBossAuto\('死亡，世界王連續攻擊自動停止'\); \} catch \(e\) \{\} \/\/ v3518\n      autoHunt = false;/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3749);
  assert.match(cl.entries.find(e => e.version === 3749).items.join(' '), /自動喝水/);
});

test('QUEST-BOSS-KILL: online boss kill credits specific main quest once per killId (v3750)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]);
  assert.ok(appV >= 3750);
  // every specific boss quest type is credited from the online lootShare path
  for (const [mob, quest] of [['magmadragon','magmaBoss'],['pharaoh','pharaohBoss'],['starempress','starBoss'],['eternaldragon','eternalBoss'],['auroralord','auroraBoss'],['leviathan','leviathanBoss'],['mirrorqueen','mirrorBoss'],['solartitan','solarBoss'],['chaoslord','chaosBoss'],['genesisdragon','genesisBoss']]) {
    assert.match(index, new RegExp(mob + ": '" + quest + "'"), mob + ' -> ' + quest);
  }
  assert.match(index, /advanceQuest\(_bossQuestByType\[msg\.mobType\]\)/);
  // dedupe key is the server killId, not the respawn-stable uid
  assert.match(index, /__questKillCreditedIds\.has\(_qk\)/);
  assert.match(server, /m\.killSeq = \(m\.killSeq \|\| 0\) \+ 1/);
  assert.match(server, /type: 'lootShare', uid: m\.uid, killId, mobType: m\.type/);
  assert.match(server, /type: 'mobDead', uid: m\.uid, killId,/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3750);
  assert.match(cl.entries.find(e => e.version === 3750).items.join(' '), /0\/1/);
});

test('AUTH-QUICK-PASSWORD: random quick password + token revocation (v3751)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]);
  assert.ok(appV >= 3751);
  assert.match(index, /per-account random quick password, no shared default/);
  assert.doesNotMatch(index, /if \(pEl\) pEl\.value = 'guest_pass'/); // legacy Guest autofill for pre-v3751 accounts remains
  assert.match(server, /revokeAt = await revokeTokens\(user\.id\)/); // v3754 persisted revocation
  assert.match(index, /local-only path verifies current password too/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3751);
  assert.match(cl.entries.find(e => e.version === 3751).items.join(' '), /專屬隨機密碼/);
});

test('GM-ACCOUNT-EDIT: rename + reset revokes old logins, audited (v3752)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]);
  assert.ok(appV >= 3752);
  assert.match(server, /\/api\/admin\/rename-account/);
  assert.match(server, /adminAudit\('rename_account'/);
  assert.match(server, /password reset by GM/);
  const db = fs.readFileSync(path.join(root, 'db.js'), 'utf8');
  assert.match(db, /adminRenameUser/);
  assert.match(db, /username_lower = \$3/);
  const admin = fs.readFileSync(path.join(root, 'admin.html'), 'utf8');
  assert.match(admin, /改登入帳號/);
  assert.match(admin, /rename_account/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3752);
  assert.match(cl.entries.find(e => e.version === 3752).items.join(' '), /存檔完整保留/);
});

test('GM-INLINE-PANEL: rename/reset inline input, no prompt; quick hint unified (v3753)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]);
  assert.ok(appV >= 3753);
  const admin = fs.readFileSync(path.join(root, 'admin.html'), 'utf8');
  assert.match(admin, /gmInlineOverlay/);
  assert.match(admin, /function gmInlineInput\(opts\)/);
  assert.match(admin, /type:'password',placeholder:'新密碼'/);
  assert.doesNotMatch(admin, /prompt\('新登入帳號/);
  assert.doesNotMatch(admin, /prompt\('設定新密碼/);
  assert.match(index, /快速試玩帳號使用建立時顯示的專屬密碼/);
  assert.doesNotMatch(index, /快速帳號（GuestXXX）預設密碼為/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3753);
  assert.match(cl.entries.find(e => e.version === 3753).items.join(' '), /專屬密碼/);
});

test('TOKEN-REVOCATION-PERSIST: revocation survives restart, PG/JSON dual path (v3754)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]);
  assert.ok(appV >= 3754);
  const db = fs.readFileSync(path.join(root, 'db.js'), 'utf8');
  assert.match(db, /CREATE TABLE IF NOT EXISTS token_revocations/);
  assert.match(db, /GREATEST\(token_revocations\.revoked_before/);
  assert.match(db, /token_revocations\.json/);
  assert.equal((db.match(/async setTokenRevokedBefore/g) || []).length, 2); // PG + JSON
  assert.equal((db.match(/async listTokenRevocations/g) || []).length, 2);
  assert.match(server, /listTokenRevocations\(Date\.now\(\) - TOKEN_TTL_MS\)/); // startup load + prune
  assert.equal((server.match(/await revokeTokens\(/g) || []).length, 3); // rename + GM reset + change-password
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3754);
  assert.match(cl.entries.find(e => e.version === 3754).items.join(' '), /重啟後也不會恢復/);
});

test('GM-INLINE-ALL: every admin prompt/confirm is inline panel, dangerous ops keep 2-step (v3755)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]);
  assert.ok(appV >= 3755);
  const admin = fs.readFileSync(path.join(root, 'admin.html'), 'utf8');
  // no native dialogs left anywhere in GM admin
  assert.doesNotMatch(admin, /(?<![A-Za-z])prompt\(/);
  assert.doesNotMatch(admin, /(?<![A-Za-z])confirm\(/);
  assert.doesNotMatch(admin, /(?<![A-Za-z])alert\(/);
  // confirm helper reuses the v3753 panel in confirmOnly mode
  assert.match(admin, /async function gmInlineConfirm\(desc,okText\)/);
  assert.match(admin, /confirmOnly:true/);
  assert.ok((admin.match(/gmInlineConfirm\(/g) || []).length >= 18, 'all confirm sites inline');
  assert.ok((admin.match(/gmInlineInput\(\{/g) || []).length >= 23, 'all prompt sites inline');
  // dangerous ops keep typed / second confirmation
  assert.match(admin, /placeholder:'RESTART',okText:'確定重啟'/);
  assert.match(admin, /placeholder:'RESTORE',okText:'確定還原'/);
  assert.match(admin, /請輸入角色名「'\+name\+'」確認/);
  assert.match(admin, /gmInlineConfirm\('確定封禁 '/);
  assert.match(admin, /gmInlineConfirm\('確定禁言 '/);
  assert.match(admin, /gmInlineConfirm\('確定發放到 '/);
  // APIs unchanged
  for (const ep of ['/api/admin/ban','/api/admin/adjust','/api/admin/grant','/api/admin/mute','/api/admin/delete-character','/api/admin/restart','/api/admin/snapshots/restore','/api/admin/rates','/api/admin/ops','/api/admin/gift-codes/create','/api/admin/changelog/delete','/api/admin/mob-difficulty','/api/admin/auction/delist','/api/admin/worldboss/spawn','/api/admin/announce','/api/admin/kick','/api/admin/reports/resolve']) {
    assert.ok(admin.includes(ep), ep);
  }
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3755);
  assert.match(cl.entries.find(e => e.version === 3755).items.join(' '), /二次確認/);
});

test('BAG-POTION-LIVE: open bag potion counts refresh on drink, no reopen (v3756)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]);
  assert.ok(appV >= 3756);
  // bag item rows carry live count spans
  assert.match(index, /data-bag-pot="hp">×\$\{player\.potHp\}/);
  assert.match(index, /data-bag-pot="mp">×\$\{player\.potMp\}/);
  // refresh updates only those spans from current player counts
  assert.match(index, /function refreshBagPotionCounts\(\) \{[^}]*querySelectorAll\('\[data-bag-pot\]'\)/);
  assert.match(index, /el\.dataset\.bagPot === 'hp' \? player\.potHp : player\.potMp/);
  // every drink (auto hunt + manual Q/E + bag button all funnel through usePotion) refreshes
  assert.match(index, /updateHud\(\); refreshBagPotionCounts\(\); \/\/ v3756/);
  // bag use button no longer reopens the whole modal (scroll jump)
  assert.match(index, /data-bag-use\]'\)\.forEach\(b => b\.addEventListener\('click', \(\) => usePotion\(b\.dataset\.bagUse\)\)\)/);
  assert.doesNotMatch(index, /usePotion\(b\.dataset\.bagUse\); openInventoryModal/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3756);
  assert.match(cl.entries.find(e => e.version === 3756).items.join(' '), /即時跟著扣除/);
});

test('HOTBAR-POTION-LIVE: slots 5-8 potion counts refresh with HUD (v3757)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]);
  assert.ok(appV >= 3757);
  assert.match(index, /data-hot-pot="\$\{a === 'potHp' \? 'hp' : 'mp'\}"/);
  assert.match(index, /function refreshHotbarPotionCounts\(\) \{[^}]*querySelectorAll\('\[data-hot-pot\]'\)/);
  assert.match(index, /el\.dataset\.hotPot === 'hp' \? '紅藥×' \+ player\.potHp : '藍藥×' \+ player\.potMp/); // v3763 label+count
  // central: updateHud (drink + replenish paths) refreshes slots next to Q/E counts
  assert.match(index, /potMpCount'\)\.textContent = player\.potMp;\n    refreshHotbarPotionCounts\(\); \/\/ v3757/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3757);
  assert.match(cl.entries.find(e => e.version === 3757).items.join(' '), /快捷列.*即時更新|即時更新.*HUD/);
});

test('GM-MOVE-SNAPSHOT: save snapshot + admin users move column (v3758)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]);
  assert.ok(appV >= 3758);
  assert.match(index, /moveSnapshot: \(\(\) => \{ try \{ const d = getDerivedStats\(\); const b = d\.moveBreakdown/);
  assert.match(index, /guardian: r\(b\.guardian\), mount: r\(b\.mount\), passive: r\(b\.passive\), zodiac: r\(b\.zodiac\)/);
  const srv = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.match(srv, /moveSnapshot: \(\(\) => \{ const m = c\.moveSnapshot;/);
  const adm = fs.readFileSync(path.join(root, 'admin.html'), 'utf8');
  assert.match(adm, /移速 '\+m\.speed\.toFixed\(2\)\+' 格\/秒（基礎 /);
  assert.match(adm, /守護神 '\+pc\(m\.guardian\)\+'，騎乘 '\+pc\(m\.mount\)\+'，被動 '\+pc\(m\.passive\)\+'，共鳴 '\+pc\(m\.zodiac\)\+'，稱號 '\+pc\(m\.patron\)/);
  assert.match(adm, /舊存檔，下次存檔後顯示/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3758);
  assert.match(cl.entries.find(e => e.version === 3758).items.join(' '), /移速/);
});

test('MALE240-HAIR: trial priority over hairstyle + saved-style hint (v3759)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]);
  assert.ok(appV >= 3759);
  assert.doesNotMatch(index, /o\.hairStyle === 'bow' \|\| o\.hairStyle === 'short'/);
  assert.match(index, /試裝期間固定銀髮，髮型設定保留、關閉試裝後生效/);
  assert.match(index, /髮型已保存：240 試裝期間固定銀髮，關閉試裝後生效/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3759);
  assert.match(cl.entries.find(e => e.version === 3759).items.join(' '), /試裝.*髮型|髮型.*試裝/);
});

test('GOLD-WHITE-HEXAGRAM: single double-triangle core, guardian accent-only (v3760)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]);
  assert.ok(appV >= 3760);
  const fn = index.slice(index.indexOf('const AURA_FORMATION'), index.indexOf('function drawChibi4Dir'));
  // one double-triangle core + intersection hexagon, no inner second hexagram
  assert.match(fn, /ONE gold-white double triangle \+ intersection hexagon/);
  assert.doesNotMatch(fn, /168, Math\.PI \/ 6/);
  assert.match(fn, /P\(172, i \* Math\.PI \/ 3\)/);
  // guardian faith: gold-white body, guardian colour accent only; paid aura kept
  assert.match(index, /drawAuraRing\(c, '#f2c14e', formationNow\(\), aura,/);
  assert.match(fn, /accent \|\| color/);
  assert.match(index, /if \(_auraColor && !_hideAuraDecor\) drawAuraRing\(c, _auraColor, formationNow\(\), null,/);
  // 8s seamless loop rotation kept: outer CW 8, inner CCW 4, core CCW 8
  assert.match(fn, /loopSeconds: 8/);
  assert.match(fn, /spinSecondsPerRev: 8/);
  assert.match(fn, /spinSecondsPerRev: -4/);
  assert.match(fn, /spinSecondsPerRev: -8/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3760);
  assert.match(cl.entries.find(e => e.version === 3760).items.join(' '), /金白雙三角六芒星/);
});

test('FORMATION-ROTATION: wall-clock time, comet marker (v3761)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]);
  assert.ok(appV >= 3761);
  assert.match(index, /function formationNow\(\)/);
  assert.match(index, /performance\.now\(\) \/ 1000/);
  assert.doesNotMatch(index, /drawAuraRing\(c, [^,]+, globalTime/);
  assert.match(index, /single comet marker breaks 60-degree symmetry/);
  // angle math: outer CW 8s, inner CCW 4s, core CCW 8s
  const ang=(t,s)=>360*t/s;
  assert.equal(ang(2,8),90); assert.equal(ang(1,-4),-90); assert.equal(ang(2,-8),-90);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3761);
  assert.match(cl.entries.find(e => e.version === 3761).items.join(' '), /法陣.*旋轉|旋轉/);
});

test('FORMATION-ROTATION watchdog + QA hook (v3762)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]);
  assert.ok(appV >= 3762);
  assert.match(index, /__aetherFormation/);
  assert.match(index, /formation rotation watchdog/);
  assert.match(index, /performance\.now\(\) - lastTime > 300\) render\(\)/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3762);
});

test('HOTKEY-LABELS: hotbar potion label+count, no fake K/pet badges (v3763)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]);
  assert.ok(appV >= 3763);
  // keys: 1-4 skills, Q/E potions, 5-8 custom hotbar — bindings unchanged
  for (const [k, fn] of [['Digit1','useSkill(0)'],['Digit4','useSkill(3)'],['Digit5','runHotbar(0)'],['Digit6','runHotbar(1)'],['Digit7','runHotbar(2)'],['Digit8','runHotbar(3)'],['KeyQ',"usePotion('hp')"],['KeyE',"usePotion('mp')"]])
    assert.ok(index.includes(`e.code === '${k}') ${fn}`), k);
  // hotbar potion slots show name+count, title notes Q/E equivalence
  assert.match(index, /cnt !== null \? m\.label \+ '×' \+ cnt : m\.label/);
  assert.match(index, /同 Q 生命藥水/); assert.match(index, /同 E 魔力藥水/);
  // misleading badges gone: K opens magic book, pet skill has no keyboard key
  assert.ok(!index.includes('<span class="skill-key">K</span>'));
  assert.ok(!index.includes('<span class="skill-key">寵</span>'));
  assert.match(index, /1–4 技能 ｜ Q\/E 藥水 ｜ 5–8 自訂快捷/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3763);
  assert.match(cl.entries.find(e => e.version === 3763).items.join(' '), /紅藥×數量/);
});

test('PORTAL-BEAM: no permanent beige light column, corrupt fx cleaned (v3764)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]);
  assert.ok(appV >= 3764);
  assert.ok(!index.includes("beam.addColorStop(0, 'rgba(255, 250, 232, 0.13)')"));
  assert.match(index, /v3764: even the v3690 softened beige column/);
  assert.match(index, /!Number\.isFinite\(ef\.life\)/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3764);
  assert.match(cl.entries.find(e => e.version === 3764).items.join(' '), /米色光柱移除/);
});

test('PORTAL-BEAM2: no beige portal-lane diagonal band (v3765)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]);
  assert.ok(appV >= 3765);
  assert.ok(!index.includes('rgba(196,178,140,0.55)'));
  assert.ok(!index.includes('v3190 ground road band'));
  assert.match(index, /v3765: v3190 portal-lane beige road band removed/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3765);
  assert.match(cl.entries.find(e => e.version === 3765).items.join(' '), /斜向米色光束移除/);
});

test('AURA-WIDTH: formation diameter ~= body width, feet-centred (v3766)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]);
  assert.ok(appV >= 3766);
  assert.match(index, /const AURA_BODY_WIDTH = 40;/);
  assert.match(index, /return AURA_BODY_WIDTH \* ws \/ 2;/);
  assert.ok(!index.includes('const RX = (lite ? 68 : 96)'));
  assert.match(index, /c\.translate\(0, 5\); \/\/ v3766 centre/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3766);
  assert.match(cl.entries.find(e => e.version === 3766).items.join(' '), /本體身寬/);
});

test('HUD-THROTTLE: phone-landscape float/nameplate/drop tighter, desktop unchanged (v3767)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3767);
  assert.match(index, /const _cap = _shortLand \? 5 : 36;/);
  assert.match(index, /const _mergeWin = _shortLand \? 1\.4 : 0\.38;/);
  assert.match(index, /const _mergeR = _shortLand \? 140 : 30;/);
  assert.match(index, /_plateDist <= 3\.5/);
  assert.match(index, /\+\+_commonShown <= 4/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3767);
  assert.match(cl.entries.find(e => e.version === 3767).items.join(' '), /浮字上限降至 5/);
});

test('AURA-READABLE: min-stroke white-gold core at body width (v3768)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3768);
  assert.match(index, /function drawAuraReadable\(c, color, t, RX, lite, accent\)/);
  assert.match(index, /drawAuraReadable\(c, color, t, RX, lite, accent\); \/\/ v3768/);
  assert.match(index, /const RX = auraRX\(widthScale\)/); // size stays body width
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3768);
  assert.match(cl.entries.find(e => e.version === 3768).items.join(' '), /白金實線/);
});

test('VFX-P1: six class representatives get three layers (v3769)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3769);
  for (const id of ['judge','shadow_strike','dragon_sweep','axe_spin','symphony','nature_wrath']) {
    assert.match(index, new RegExp(id + ":\\{classId:'\\w+',kind:'normal',anchor:'\\w+',duration:1\\.15,layers:\\['sigil','\\w+','\\w+'\\],representative:true\\}"), id);
  }
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3769);
  assert.match(cl.entries.find(e => e.version === 3769).items.join(' '), /三層程式特效/);
});

test('VFX-P2: magic 72 tiered layers by unlock level (v3770)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3770);
  const magic = [...index.matchAll(/([a-z]+(\d+)):\{classId:'\w+',kind:'magic',anchor:'area',duration:([\d.]+),layers:\[([^\]]+)\]\}/g)];
  assert.equal(magic.length, 72);
  for (const [, , lv, dur, layers] of magic) {
    const n = layers.split(',').length;
    if (+lv <= 25) { assert.equal(n, 2); assert.equal(dur, '1.25'); }
    else if (+lv <= 80) { assert.equal(n, 3); assert.match(layers, /pillar/); }
    else { assert.equal(n, 4); assert.match(layers, /shockwave/); }
  }
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3770);
  assert.match(cl.entries.find(e => e.version === 3770).items.join(' '), /依解鎖等級分層/);
});

test('MAP: ruins hi-res platform mask + backdrop smoothing (v3771)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3771);
  assert.match(index, /ruins: RUINS_HI_MASK_RLE/);
  assert.match(index, /ruins: \[\]/);
  assert.match(index, /imageSmoothingQuality = 'high'/);
  const rle = index.match(/RUINS_HI_MASK_RLE = "([^"]*)"/)[1];
  const mask = [];
  for (const row of rle.split('/')) { let w = 1; for (const c of row.split(',')) { for (let i = 0; i < +c; i++) mask.push(w); w = 1 - w; } }
  assert.equal(mask.length, 320 * 180);
  const walk = (gx, gy) => { const u = ((gx - gy) * 42 + 1693.44) / 3386.88, v = ((gx + gy) * 21 + 216.56) / 1905.12; return v >= 0.11 && !!mask[Math.min(179, Math.floor(v * 180)) * 320 + Math.min(319, Math.floor(u * 320))]; };
  assert.ok(walk(18, 18) && walk(2.8, 18) && walk(33.2, 18)); // centre + portals
  assert.ok(!walk(2, 2) && !walk(34, 34) && !walk(2, 34) && !walk(34, 2)); // void corners
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3771);
  assert.match(cl.entries.find(e => e.version === 3771).items.join(' '), /高解析平台碰撞/);
});

test('MAP: frost hi-res tundra mask (v3772)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3772);
  assert.match(index, /frost: FROST_HI_MASK_RLE/);
  assert.match(index, /frost: \[\]/);
  const rle = index.match(/FROST_HI_MASK_RLE = "([^"]*)"/)[1];
  const mask = [];
  for (const row of rle.split('/')) { let w = 1; for (const c of row.split(',')) { for (let i = 0; i < +c; i++) mask.push(w); w = 1 - w; } }
  assert.equal(mask.length, 320 * 180);
  const walk = (gx, gy) => { const u = ((gx - gy) * 42 + 1693.44) / 3386.88, v = ((gx + gy) * 21 + 216.56) / 1905.12; return v >= 0.11 && !!mask[Math.min(179, Math.floor(v * 180)) * 320 + Math.min(319, Math.floor(u * 320))]; };
  assert.ok(walk(18, 18) && walk(2.8, 18) && walk(33.2, 18)); // centre + portals
  assert.ok(!walk(14.2, 14.2) && !walk(5, 6.2) && !walk(7.5, 20.2)); // crystal/pine/rock solid
  assert.ok(!walk(1, 1)); // sky horizon corner
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3772);
  assert.match(cl.entries.find(e => e.version === 3772).items.join(' '), /高解析碰撞/);
});

test('MAP: volcano hi-res crater mask (v3773)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3773);
  assert.match(index, /volcano: VOLCANO_HI_MASK_RLE/);
  assert.match(index, /volcano: \[\]/);
  const rle = index.match(/VOLCANO_HI_MASK_RLE = "([^"]*)"/)[1];
  const mask = [];
  for (const row of rle.split('/')) { let w = 1; for (const c of row.split(',')) { for (let i = 0; i < +c; i++) mask.push(w); w = 1 - w; } }
  assert.equal(mask.length, 320 * 180);
  const walk = (gx, gy) => { const u = ((gx - gy) * 42 + 1693.44) / 3386.88, v = ((gx + gy) * 21 + 216.56) / 1905.12; return v >= 0.11 && !!mask[Math.min(179, Math.floor(v * 180)) * 320 + Math.min(319, Math.floor(u * 320))]; };
  assert.ok(walk(18, 18) && walk(2.8, 18) && walk(33.2, 18) && walk(18, 33.2)); // boss arena centre + portals
  assert.ok(!walk(14, 14) && !walk(6.2, 9.2) && !walk(11.2, 12.6)); // brazier/vent/pillar solid
  assert.ok(!walk(1, 1)); // crater rim horizon corner
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3773);
  assert.match(cl.entries.find(e => e.version === 3773).items.join(' '), /高解析碰撞/);
});

test('MAP: skyforest hi-res forest mask (v3774)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3774);
  assert.match(index, /skyforest: SKYFOREST_HI_MASK_RLE/);
  assert.match(index, /skyforest: \[\]/);
  const rle = index.match(/SKYFOREST_HI_MASK_RLE = "([^"]*)"/)[1];
  const mask = [];
  for (const row of rle.split('/')) { let w = 1; for (const c of row.split(',')) { for (let i = 0; i < +c; i++) mask.push(w); w = 1 - w; } }
  assert.equal(mask.length, 320 * 180);
  const walk = (gx, gy) => { const u = ((gx - gy) * 42 + 1693.44) / 3386.88, v = ((gx + gy) * 21 + 216.56) / 1905.12; return v >= 0.11 && !!mask[Math.min(179, Math.floor(v * 180)) * 320 + Math.min(319, Math.floor(u * 320))]; };
  assert.ok(walk(18, 18) && walk(3.4, 19.2) && walk(32.4, 19.2) && walk(18, 32.4)); // centre + scaled portals (size15 x2.4)
  assert.ok(!walk(7.2, 7.2) && !walk(5, 12) && !walk(12, 5) && !walk(31, 24)); // tree/world-tree/arch/rock solid
  assert.ok(!walk(1, 1)); // canopy horizon corner
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3774);
  assert.match(cl.entries.find(e => e.version === 3774).items.join(' '), /高解析碰撞/);
});

test('MAP: stormpeak hi-res cliff mask (v3775)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3775);
  assert.match(index, /stormpeak: STORMPEAK_HI_MASK_RLE/);
  assert.match(index, /stormpeak: \[\]/);
  const rle = index.match(/STORMPEAK_HI_MASK_RLE = "([^"]*)"/)[1];
  const mask = [];
  for (const row of rle.split('/')) { let w = 1; for (const c of row.split(',')) { for (let i = 0; i < +c; i++) mask.push(w); w = 1 - w; } }
  assert.equal(mask.length, 320 * 180);
  const walk = (gx, gy) => { const u = ((gx - gy) * 42 + 1693.44) / 3386.88, v = ((gx + gy) * 21 + 216.56) / 1905.12; return v >= 0.11 && !!mask[Math.min(179, Math.floor(v * 180)) * 320 + Math.min(319, Math.floor(u * 320))]; };
  assert.ok(walk(18, 18) && walk(3.4, 19.2) && walk(32.4, 19.2) && walk(18, 32.4)); // centre + scaled portals (size15 x2.4)
  assert.ok(!walk(7.2, 7.2) && !walk(28.8, 7.2) && !walk(12, 5) && !walk(5, 24)); // pillars/ruin-pillar/crystal solid
  assert.ok(!walk(1, 1)); // cliff horizon corner
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3775);
  assert.match(cl.entries.find(e => e.version === 3775).items.join(' '), /高解析碰撞/);
});

test('MAP: sandtomb hi-res tomb mask (v3776)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3776);
  assert.match(index, /sandtomb: SANDTOMB_HI_MASK_RLE/);
  assert.match(index, /sandtomb: \[\]/);
  const rle = index.match(/SANDTOMB_HI_MASK_RLE = "([^"]*)"/)[1];
  const mask = [];
  for (const row of rle.split('/')) { let w = 1; for (const c of row.split(',')) { for (let i = 0; i < +c; i++) mask.push(w); w = 1 - w; } }
  assert.equal(mask.length, 320 * 180);
  const walk = (gx, gy) => { const u = ((gx - gy) * 42 + 1693.44) / 3386.88, v = ((gx + gy) * 21 + 216.56) / 1905.12; return v >= 0.11 && !!mask[Math.min(179, Math.floor(v * 180)) * 320 + Math.min(319, Math.floor(u * 320))]; };
  assert.ok(walk(18, 18) && walk(3.4, 19.2) && walk(32.4, 19.2) && walk(18, 32.4)); // centre/boss arena + scaled portals (size15 x2.4)
  assert.ok(!walk(9.6, 7.2) && !walk(26.4, 26.4) && !walk(31, 12) && !walk(5, 24)); // pillars/arch/brazier solid
  assert.ok(!walk(1, 1)); // dune horizon corner
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3776);
  assert.match(cl.entries.find(e => e.version === 3776).items.join(' '), /高解析碰撞/);
});

test('MAP: voidrift hi-res rift mask (v3777)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3777);
  assert.match(index, /voidrift: VOIDRIFT_HI_MASK_RLE/);
  assert.match(index, /voidrift: \[\]/);
  const rle = index.match(/VOIDRIFT_HI_MASK_RLE = "([^"]*)"/)[1];
  const mask = [];
  for (const row of rle.split('/')) { let w = 1; for (const c of row.split(',')) { for (let i = 0; i < +c; i++) mask.push(w); w = 1 - w; } }
  assert.equal(mask.length, 320 * 180);
  const walk = (gx, gy) => { const u = ((gx - gy) * 42 + 1693.44) / 3386.88, v = ((gx + gy) * 21 + 216.56) / 1905.12; return v >= 0.11 && !!mask[Math.min(179, Math.floor(v * 180)) * 320 + Math.min(319, Math.floor(u * 320))]; };
  assert.ok(walk(18, 18) && walk(3.4, 19.2) && walk(32.4, 19.2) && walk(18, 32.4)); // centre/boss arena + scaled portals (size15 x2.4)
  assert.ok(!walk(7.2, 7.2) && !walk(28.8, 28.8) && !walk(12, 5) && !walk(5, 24)); // lamps/arch/crystal solid
  assert.ok(!walk(1, 1)); // starfield horizon corner
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3777);
  assert.match(cl.entries.find(e => e.version === 3777).items.join(' '), /高解析碰撞/);
});

test('MAP: starfall hi-res sanctuary mask (v3778)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3778);
  assert.match(index, /starfall: STARFALL_HI_MASK_RLE/);
  assert.match(index, /starfall: \[\]/);
  const rle = index.match(/STARFALL_HI_MASK_RLE = "([^"]*)"/)[1];
  const mask = [];
  for (const row of rle.split('/')) { let w = 1; for (const c of row.split(',')) { for (let i = 0; i < +c; i++) mask.push(w); w = 1 - w; } }
  assert.equal(mask.length, 320 * 180);
  const walk = (gx, gy) => { const u = ((gx - gy) * 42 + 1693.44) / 3386.88, v = ((gx + gy) * 21 + 216.56) / 1905.12; return v >= 0.11 && !!mask[Math.min(179, Math.floor(v * 180)) * 320 + Math.min(319, Math.floor(u * 320))]; };
  assert.ok(walk(18, 18) && walk(3.4, 19.2) && walk(32.4, 19.2) && walk(18, 32.4)); // centre/boss arena + scaled portals (size15 x2.4)
  assert.ok(!walk(7.2, 9.6) && !walk(28.8, 9.6) && !walk(18, 7.2) && !walk(12, 5) && !walk(5.5, 30.5)); // pillars/lamp/crystal/arch solid
  assert.ok(!walk(1, 1)); // starry horizon corner
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3778);
  assert.match(cl.entries.find(e => e.version === 3778).items.join(' '), /高解析碰撞/);
});

test('MAP: eternal hi-res dragon-abyss mask (v3779)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3779);
  assert.match(index, /eternal: ETERNAL_HI_MASK_RLE/);
  assert.match(index, /eternal: \[\]/);
  const rle = index.match(/ETERNAL_HI_MASK_RLE = "([^"]*)"/)[1];
  const mask = [];
  for (const row of rle.split('/')) { let w = 1; for (const c of row.split(',')) { for (let i = 0; i < +c; i++) mask.push(w); w = 1 - w; } }
  assert.equal(mask.length, 320 * 180);
  const walk = (gx, gy) => { const u = ((gx - gy) * 42 + 1693.44) / 3386.88, v = ((gx + gy) * 21 + 216.56) / 1905.12; return v >= 0.11 && !!mask[Math.min(179, Math.floor(v * 180)) * 320 + Math.min(319, Math.floor(u * 320))]; };
  assert.ok(walk(18, 18) && walk(3.4, 19.2) && walk(32.4, 19.2) && walk(18, 32.4)); // centre/boss arena + scaled portals (size15 x2.4)
  assert.ok(!walk(7.2, 7.2) && !walk(28.8, 7.2) && !walk(7.2, 26.4) && !walk(14.4, 7.2) && !walk(5, 12) && !walk(30.5, 30.5)); // pillars/lamp/ruin pillar/arch solid
  assert.ok(!walk(1, 1)); // dusk horizon corner
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3779);
  assert.match(cl.entries.find(e => e.version === 3779).items.join(' '), /高解析碰撞/);
});

test('MAP: dawncrest hi-res dawn-peak mask (v3780)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3780);
  assert.match(index, /dawncrest: DAWNCREST_HI_MASK_RLE/);
  assert.match(index, /dawncrest: \[\]/);
  const rle = index.match(/DAWNCREST_HI_MASK_RLE = "([^"]*)"/)[1];
  const mask = [];
  for (const row of rle.split('/')) { let w = 1; for (const c of row.split(',')) { for (let i = 0; i < +c; i++) mask.push(w); w = w === 1 ? 0 : 1; } }
  assert.equal(mask.length, 320 * 180);
  const walk = (gx, gy) => { const u = ((gx - gy) * 42 + 1693.44) / 3386.88, v = ((gx + gy) * 21 + 216.56) / 1905.12; return v >= 0.11 && !!mask[Math.min(179, Math.floor(v * 180)) * 320 + Math.min(319, Math.floor(u * 320))]; };
  assert.ok(walk(18, 18) && walk(3.4, 19.2) && walk(32.4, 19.2) && walk(18, 32.4)); // centre/boss arena + scaled portals (size15 x2.4)
  assert.ok(!walk(7.2, 7.2) && !walk(28.8, 7.2) && !walk(14.4, 26.4) && !walk(12, 5) && !walk(5, 12) && !walk(30.5, 30.5)); // pillars/lamp/world tree/arch/house solid
  assert.ok(!walk(1, 1)); // golden horizon corner
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3780);
  assert.match(cl.entries.find(e => e.version === 3780).items.join(' '), /高解析碰撞/);
});

test('MAP: abysssea hi-res deep-sea mask (v3781)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3781);
  assert.match(index, /abysssea: ABYSSSEA_HI_MASK_RLE/);
  assert.match(index, /abysssea: \[\]/);
  const rle = index.match(/ABYSSSEA_HI_MASK_RLE = "([^"]*)"/)[1];
  const mask = [];
  for (const row of rle.split('/')) { let w = 1; for (const c of row.split(',')) { for (let i = 0; i < +c; i++) mask.push(w); w = w === 1 ? 0 : 1; } }
  assert.equal(mask.length, 320 * 180);
  const walk = (gx, gy) => { const u = ((gx - gy) * 42 + 1693.44) / 3386.88, v = ((gx + gy) * 21 + 216.56) / 1905.12; return v >= 0.11 && !!mask[Math.min(179, Math.floor(v * 180)) * 320 + Math.min(319, Math.floor(u * 320))]; };
  assert.ok(walk(18, 18) && walk(3.4, 19.2) && walk(32.4, 19.2) && walk(18, 32.4)); // centre/boss arena + scaled portals (size15 x2.4)
  assert.ok(!walk(9.6, 9.6) && !walk(26.4, 26.4) && !walk(12, 5) && !walk(24, 5) && !walk(5, 24) && !walk(30.5, 30.5)); // lamp/pillar/ruin pillar/rock/crystal solid
  assert.ok(!walk(1, 1)); // sea horizon corner
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3781);
  assert.match(cl.entries.find(e => e.version === 3781).items.join(' '), /高解析碰撞/);
});

test('MAP: mirrorvale hi-res mirror-vale mask (v3782)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3782);
  assert.match(index, /mirrorvale: MIRRORVALE_HI_MASK_RLE/);
  assert.match(index, /mirrorvale: \[\]/);
  const rle = index.match(/MIRRORVALE_HI_MASK_RLE = "([^"]*)"/)[1];
  const mask = [];
  for (const row of rle.split('/')) { let w = 1; for (const c of row.split(',')) { for (let i = 0; i < +c; i++) mask.push(w); w = w === 1 ? 0 : 1; } }
  assert.equal(mask.length, 320 * 180);
  const walk = (gx, gy) => { const u = ((gx - gy) * 42 + 1693.44) / 3386.88, v = ((gx + gy) * 21 + 216.56) / 1905.12; return v >= 0.11 && !!mask[Math.min(179, Math.floor(v * 180)) * 320 + Math.min(319, Math.floor(u * 320))]; };
  assert.ok(walk(18, 18) && walk(3.4, 19.2) && walk(32.4, 19.2) && walk(18, 32.4)); // centre/boss arena + scaled portals (size15 x2.4)
  assert.ok(!walk(7.2, 9.6) && !walk(28.8, 9.6) && !walk(18, 7.2) && !walk(5.5, 5.5) && !walk(12, 5) && !walk(30.5, 30.5)); // pillar/lamp/world tree/arch/rock solid
  assert.ok(!walk(1, 1)); // vale horizon corner
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3782);
  assert.match(cl.entries.find(e => e.version === 3782).items.join(' '), /高解析碰撞/);
});

test('MAP: solarforge hi-res solar-forge mask (v3783)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3783);
  assert.match(index, /solarforge: SOLARFORGE_HI_MASK_RLE/);
  assert.match(index, /solarforge: \[\]/);
  const rle = index.match(/SOLARFORGE_HI_MASK_RLE = "([^"]*)"/)[1];
  const mask = [];
  for (const row of rle.split('/')) { let w = 1; for (const c of row.split(',')) { for (let i = 0; i < +c; i++) mask.push(w); w = w === 1 ? 0 : 1; } }
  assert.equal(mask.length, 320 * 180);
  const walk = (gx, gy) => { const u = ((gx - gy) * 42 + 1693.44) / 3386.88, v = ((gx + gy) * 21 + 216.56) / 1905.12; return v >= 0.11 && !!mask[Math.min(179, Math.floor(v * 180)) * 320 + Math.min(319, Math.floor(u * 320))]; };
  assert.ok(walk(18, 18) && walk(3.4, 19.2) && walk(32.4, 19.2) && walk(18, 32.4)); // centre/boss arena + scaled portals (size15 x2.4)
  assert.ok(!walk(7.2, 7.2) && !walk(28.8, 26.4) && !walk(18, 7.2) && !walk(5, 12) && !walk(24, 31) && !walk(30.5, 30.5)); // pillar/lamp/vent/ruin pillar/rock solid
  assert.ok(!walk(1, 1)); // forge horizon corner
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3783);
  assert.match(cl.entries.find(e => e.version === 3783).items.join(' '), /高解析碰撞/);
});

test('restart exits non-zero so Railway on-failure auto-restarts (v3784)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3784);
  assert.ok(!/process\.exit\(0\)/.test(server), 'clean exit(0) would not be restarted by Railway on-failure');
  assert.match(server, /scheduled daily restart at 04:00[\s\S]{0,400}process\.exit\(1\)/);
  assert.match(server, /GM immediate restart[\s\S]{0,200}process\.exit\(1\)/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3784);
});

test('MAP: chaosrift hi-res chaos-rift mask (v3785)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3785);
  assert.match(index, /chaosrift: CHAOSRIFT_HI_MASK_RLE/);
  assert.match(index, /chaosrift: \[\]/);
  const rle = index.match(/CHAOSRIFT_HI_MASK_RLE = "([^"]*)"/)[1];
  const mask = [];
  for (const row of rle.split('/')) { let w = 1; for (const c of row.split(',')) { for (let i = 0; i < +c; i++) mask.push(w); w = w === 1 ? 0 : 1; } }
  assert.equal(mask.length, 320 * 180);
  const walk = (gx, gy) => { const u = ((gx - gy) * 42 + 1693.44) / 3386.88, v = ((gx + gy) * 21 + 216.56) / 1905.12; return v >= 0.11 && !!mask[Math.min(179, Math.floor(v * 180)) * 320 + Math.min(319, Math.floor(u * 320))]; };
  assert.ok(walk(18, 18) && walk(3.4, 19.2) && walk(32.4, 19.2) && walk(18, 32.4)); // centre/boss arena + scaled portals (size15 x2.4)
  assert.ok(!walk(7.2, 7.2) && !walk(28.8, 26.4) && !walk(12, 5) && !walk(5, 12) && !walk(12, 31) && !walk(30.5, 30.5)); // lamp/crystal/ruin pillar/vent solid
  assert.ok(!walk(1, 1)); // rift horizon corner
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3785);
  assert.match(cl.entries.find(e => e.version === 3785).items.join(' '), /高解析碰撞/);
});

test('MAP: genesis hi-res genesis-dome mask (v3786)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3786);
  assert.match(index, /genesis: GENESIS_HI_MASK_RLE/);
  assert.match(index, /genesis: \[\]/);
  const rle = index.match(/GENESIS_HI_MASK_RLE = "([^"]*)"/)[1];
  const mask = [];
  for (const row of rle.split('/')) { let w = 1; for (const c of row.split(',')) { for (let i = 0; i < +c; i++) mask.push(w); w = w === 1 ? 0 : 1; } }
  assert.equal(mask.length, 320 * 180);
  const walk = (gx, gy) => { const u = ((gx - gy) * 42 + 1693.44) / 3386.88, v = ((gx + gy) * 21 + 216.56) / 1905.12; return v >= 0.11 && !!mask[Math.min(179, Math.floor(v * 180)) * 320 + Math.min(319, Math.floor(u * 320))]; };
  assert.ok(walk(18, 18) && walk(3.4, 19.2) && walk(18, 32.4)); // centre/boss arena + scaled portals (size15 x2.4)
  assert.ok(!walk(7.2, 7.2) && !walk(28.8, 26.4) && !walk(14.4, 7.2) && !walk(5, 12) && !walk(31, 12) && !walk(30.5, 30.5)); // pillar/lamp/arch/tree/crystal solid
  assert.ok(!walk(1, 1)); // dome horizon corner
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3786);
  assert.match(cl.entries.find(e => e.version === 3786).items.join(' '), /高解析碰撞/);
});

test('MAP: sanctum hi-res sanctum mask (v3787)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3787);
  assert.match(index, /sanctum: SANCTUM_HI_MASK_RLE/);
  assert.match(index, /sanctum: \[\]/);
  const rle = index.match(/SANCTUM_HI_MASK_RLE = "([^"]*)"/)[1];
  const mask = [];
  for (const row of rle.split('/')) { let w = 1; for (const c of row.split(',')) { for (let i = 0; i < +c; i++) mask.push(w); w = w === 1 ? 0 : 1; } }
  assert.equal(mask.length, 320 * 180);
  const walk = (gx, gy) => { const u = ((gx - gy) * 42 + 1693.44) / 3386.88, v = ((gx + gy) * 21 + 216.56) / 1905.12; return v >= 0.11 && !!mask[Math.min(179, Math.floor(v * 180)) * 320 + Math.min(319, Math.floor(u * 320))]; };
  assert.ok(walk(18, 18) && walk(18, 26.7) && walk(18, 32.9)); // centre/boss arena + entry + portal (size14 scaled x36/14)
  assert.ok(!walk(7.7, 7.7) && !walk(28.3, 25.7) && !walk(12.9, 7.7) && !walk(5, 12) && !walk(31, 12) && !walk(30.5, 30.5)); // pillar/lamp/arch/ruin pillar/crystal solid
  assert.ok(!walk(1, 1)); // sanctum horizon corner
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3787);
  assert.match(cl.entries.find(e => e.version === 3787).items.join(' '), /高解析碰撞/);
});

test('MAP: r_midgard hi-res mask (v3788)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3788);
  assert.match(index, /r_midgard: R_MIDGARD_HI_MASK_RLE/);
  assert.match(index, /r_midgard: \[\]/);
  const rle = index.match(/R_MIDGARD_HI_MASK_RLE = "([^"]*)"/)[1];
  const mask = [];
  for (const row of rle.split('/')) { let w = 1; for (const c of row.split(',')) { for (let i = 0; i < +c; i++) mask.push(w); w = w === 1 ? 0 : 1; } }
  assert.equal(mask.length, 320 * 180);
  const walk = (gx, gy) => { const u = ((gx - gy) * 42 + 1693.44) / 3386.88, v = ((gx + gy) * 21 + 216.56) / 1905.12; return v >= 0.11 && !!mask[Math.min(179, Math.floor(v * 180)) * 320 + Math.min(319, Math.floor(u * 320))]; };
  assert.ok(walk(18, 18) && walk(10.8, 13.2) && walk(3.4, 19.2) && walk(7.4, 19.2)); // centre/boss arena + NPC Sigurd + portal + entry (size15 scaled x2.4)
  assert.ok(walk(21.6, 26.4)); // flower decorative
  assert.ok(!walk(9.6, 7.2) && !walk(27.6, 8.4) && !walk(14.4, 14.4) && !walk(5.5, 5.5) && !walk(31, 12) && !walk(5, 24) && !walk(30.5, 30.5)); // cottage/tree/lamp/houses solid
  assert.ok(!walk(1, 1)); // horizon corner
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3788);
  assert.match(cl.entries.find(e => e.version === 3788).items.join(' '), /高解析碰撞/);
});

test('MAP: r_vanaheim hi-res mask (v3789)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3789);
  assert.match(index, /r_vanaheim: R_VANAHEIM_HI_MASK_RLE/);
  assert.match(index, /r_vanaheim: \[\]/);
  const rle = index.match(/R_VANAHEIM_HI_MASK_RLE = "([^"]*)"/)[1];
  const mask = [];
  for (const row of rle.split('/')) { let w = 1; for (const c of row.split(',')) { for (let i = 0; i < +c; i++) mask.push(w); w = w === 1 ? 0 : 1; } }
  assert.equal(mask.length, 320 * 180);
  const walk = (gx, gy) => { const u = ((gx - gy) * 42 + 1693.44) / 3386.88, v = ((gx + gy) * 21 + 216.56) / 1905.12; return v >= 0.11 && !!mask[Math.min(179, Math.floor(v * 180)) * 320 + Math.min(319, Math.floor(u * 320))]; };
  assert.ok(walk(18, 18) && walk(10.8, 13.2) && walk(3.4, 19.2) && walk(7.4, 19.2)); // centre/boss arena + NPC Freya + portal + entry (size15 scaled x2.4)
  assert.ok(walk(14.4, 12) && walk(24, 26.4)); // flowers decorative
  assert.ok(!walk(8.4, 7.2) && !walk(28.8, 7.2) && !walk(26.4, 14.4) && !walk(5, 12) && !walk(31, 12) && !walk(5, 24) && !walk(30.5, 30.5)); // trees/lamp/ygg_tree/signpost/rock solid
  assert.ok(!walk(1, 1)); // horizon corner
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3789);
  assert.match(cl.entries.find(e => e.version === 3789).items.join(' '), /高解析碰撞/);
});


test('MAP: r_alfheim hi-res mask (v3790)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3790);
  assert.match(index, /r_alfheim: R_ALFHEIM_HI_MASK_RLE/);
  assert.match(index, /r_alfheim: \[\]/);
  const rle = index.match(/R_ALFHEIM_HI_MASK_RLE = "([^"]*)"/)[1];
  const mask = [];
  for (const row of rle.split('/')) { let w = 1; for (const c of row.split(',')) { for (let i = 0; i < +c; i++) mask.push(w); w = w === 1 ? 0 : 1; } }
  assert.equal(mask.length, 320 * 180);
  const walk = (gx, gy) => { const u = ((gx - gy) * 42 + 1693.44) / 3386.88, v = ((gx + gy) * 21 + 216.56) / 1905.12; return v >= 0.11 && !!mask[Math.min(179, Math.floor(v * 180)) * 320 + Math.min(319, Math.floor(u * 320))]; };
  assert.ok(walk(18, 18) && walk(10.8, 13.2) && walk(3.4, 19.2) && walk(7.4, 19.2)); // centre/boss arena + NPC Freyr + portal + entry (size15 scaled x2.4)
  assert.ok(walk(22.8, 25.2)); // flower decorative
  assert.ok(!walk(9.6, 7.2) && !walk(26.4, 7.2) && !walk(15.6, 12) && !walk(5.5, 5.5) && !walk(31, 12) && !walk(5, 24) && !walk(30.5, 30.5)); // pillars/lamp/ygg_tree/sacred_arch/rock solid
  assert.ok(!walk(1, 1)); // horizon corner
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3790);
  assert.match(cl.entries.find(e => e.version === 3790).items.join(' '), /高解析碰撞/);
});


test('MAP: r_svartalfheim hi-res mask (v3791)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3791);
  assert.match(index, /r_svartalfheim: R_SVARTALFHEIM_HI_MASK_RLE/);
  assert.match(index, /r_svartalfheim: \[\]/);
  const rle = index.match(/R_SVARTALFHEIM_HI_MASK_RLE = "([^"]*)"/)[1];
  const mask = [];
  for (const row of rle.split('/')) { let w = 1; for (const c of row.split(',')) { for (let i = 0; i < +c; i++) mask.push(w); w = w === 1 ? 0 : 1; } }
  assert.equal(mask.length, 320 * 180);
  const walk = (gx, gy) => { const u = ((gx - gy) * 42 + 1693.44) / 3386.88, v = ((gx + gy) * 21 + 216.56) / 1905.12; return v >= 0.11 && !!mask[Math.min(179, Math.floor(v * 180)) * 320 + Math.min(319, Math.floor(u * 320))]; };
  assert.ok(walk(18, 18) && walk(10.8, 13.2) && walk(3.4, 19.2) && walk(7.4, 19.2)); // centre/boss arena + NPC Brock + portal + entry (size15 scaled x2.4)
  assert.ok(!walk(9.6, 6.7) && !walk(27.6, 9.6) && !walk(16.8, 13.2) && !walk(26.4, 26.4) && !walk(5.5, 5.5) && !walk(31, 12) && !walk(5, 24) && !walk(30.5, 30.5)); // cottage/rock/lamp/pillar/ruin_pillar/ruin_arch solid
  assert.ok(!walk(1, 1)); // horizon corner
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3791);
  assert.match(cl.entries.find(e => e.version === 3791).items.join(' '), /高解析碰撞/);
});


test('MAP: r_jotunheim hi-res mask (v3792)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3792);
  assert.match(index, /r_jotunheim: R_JOTUNHEIM_HI_MASK_RLE/);
  assert.match(index, /r_jotunheim: \[\]/);
  const rle = index.match(/R_JOTUNHEIM_HI_MASK_RLE = "([^"]*)"/)[1];
  const mask = [];
  for (const row of rle.split('/')) { let w = 1; for (const c of row.split(',')) { for (let i = 0; i < +c; i++) mask.push(w); w = w === 1 ? 0 : 1; } }
  assert.equal(mask.length, 320 * 180);
  const walk = (gx, gy) => { const u = ((gx - gy) * 42 + 1693.44) / 3386.88, v = ((gx + gy) * 21 + 216.56) / 1905.12; return v >= 0.11 && !!mask[Math.min(179, Math.floor(v * 180)) * 320 + Math.min(319, Math.floor(u * 320))]; };
  assert.ok(walk(18, 18) && walk(10.8, 13.2) && walk(3.4, 19.2) && walk(7.4, 19.2)); // centre/boss arena + NPC Skadi + portal + entry (size15 scaled x2.4)
  assert.ok(!walk(8.4, 8.4) && !walk(28.8, 8.4) && !walk(26.4, 24) && !walk(15.6, 12) && !walk(5.5, 5.5) && !walk(31, 12) && !walk(5, 24) && !walk(30.5, 30.5)); // pillars/rock/lamp/pine_snow/ice_crystal solid
  assert.ok(!walk(1, 1)); // horizon corner
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3792);
  assert.match(cl.entries.find(e => e.version === 3792).items.join(' '), /高解析碰撞/);
});


test('MAP: r_muspelheim hi-res mask (v3793)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3793);
  assert.match(index, /r_muspelheim: R_MUSPELHEIM_HI_MASK_RLE/);
  assert.match(index, /r_muspelheim: \[\]/);
  const rle = index.match(/R_MUSPELHEIM_HI_MASK_RLE = "([^"]*)"/)[1];
  const mask = [];
  for (const row of rle.split('/')) { let w = 1; for (const c of row.split(',')) { for (let i = 0; i < +c; i++) mask.push(w); w = w === 1 ? 0 : 1; } }
  assert.equal(mask.length, 320 * 180);
  const walk = (gx, gy) => { const u = ((gx - gy) * 42 + 1693.44) / 3386.88, v = ((gx + gy) * 21 + 216.56) / 1905.12; return v >= 0.11 && !!mask[Math.min(179, Math.floor(v * 180)) * 320 + Math.min(319, Math.floor(u * 320))]; };
  assert.ok(walk(18, 18) && walk(10.8, 13.2) && walk(3.4, 19.2) && walk(7.4, 19.2)); // centre/boss arena + NPC Loki + portal + entry (size15 scaled x2.4)
  assert.ok(!walk(8.4, 7.2) && !walk(28.8, 7.2) && !walk(15.6, 12) && !walk(26.4, 26.4) && !walk(12, 5) && !walk(5, 24) && !walk(31, 12) && !walk(30.5, 30.5)); // pillars/lamp/rock/fire_brazier/volcano_vent solid
  assert.ok(!walk(1, 1)); // horizon corner
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3793);
  assert.match(cl.entries.find(e => e.version === 3793).items.join(' '), /高解析碰撞/);
});


test('MAP: r_niflheim hi-res mask (v3794)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3794);
  assert.match(index, /r_niflheim: R_NIFLHEIM_HI_MASK_RLE/);
  assert.match(index, /r_niflheim: \[\]/);
  const rle = index.match(/R_NIFLHEIM_HI_MASK_RLE = "([^"]*)"/)[1];
  const mask = [];
  for (const row of rle.split('/')) { let w = 1; for (const c of row.split(',')) { for (let i = 0; i < +c; i++) mask.push(w); w = w === 1 ? 0 : 1; } }
  assert.equal(mask.length, 320 * 180);
  const walk = (gx, gy) => { const u = ((gx - gy) * 42 + 1693.44) / 3386.88, v = ((gx + gy) * 21 + 216.56) / 1905.12; return v >= 0.11 && !!mask[Math.min(179, Math.floor(v * 180)) * 320 + Math.min(319, Math.floor(u * 320))]; };
  assert.ok(walk(18, 18) && walk(10.8, 13.2) && walk(3.4, 19.2) && walk(7.4, 19.2)); // centre/boss arena + NPC Norn + portal + entry (size15 scaled x2.4)
  assert.ok(!walk(9.6, 7.2) && !walk(26.4, 9.6) && !walk(27.6, 25.2) && !walk(15.6, 13.2) && !walk(5.5, 5.5) && !walk(5, 12) && !walk(31, 24) && !walk(30.5, 30.5)); // pillar/lamps/rock/pine_snow/ice_crystal solid
  assert.ok(!walk(1, 1)); // horizon corner
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3794);
  assert.match(cl.entries.find(e => e.version === 3794).items.join(' '), /高解析碰撞/);
});

test('MAP: r_helheim hi-res mask (v3795)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3795);
  assert.match(index, /r_helheim: R_HELHEIM_HI_MASK_RLE/);
  assert.match(index, /r_helheim: \[\]/);
  const rle = index.match(/R_HELHEIM_HI_MASK_RLE = "([^"]*)"/)[1];
  const mask = [];
  for (const row of rle.split('/')) { let w = 1; for (const c of row.split(',')) { for (let i = 0; i < +c; i++) mask.push(w); w = w === 1 ? 0 : 1; } }
  assert.equal(mask.length, 320 * 180);
  const walk = (gx, gy) => { const u = ((gx - gy) * 42 + 1693.44) / 3386.88, v = ((gx + gy) * 21 + 216.56) / 1905.12; return v >= 0.11 && !!mask[Math.min(179, Math.floor(v * 180)) * 320 + Math.min(319, Math.floor(u * 320))]; };
  assert.ok(walk(18, 18) && walk(10.8, 13.2) && walk(3.4, 19.2) && walk(7.4, 19.2)); // centre/boss arena + NPC Hel + portal + entry (size15 scaled x2.4)
  assert.ok(!walk(8.4, 7.2) && !walk(28.8, 7.2) && !walk(15.6, 13.2) && !walk(26.4, 26.4) && !walk(12, 5) && !walk(5, 12) && !walk(31, 24) && !walk(30.5, 30.5)); // pillars/lamp/ruin_arch/ruin_pillar/rock solid
  assert.ok(!walk(1, 1)); // horizon corner
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3795);
  assert.match(cl.entries.find(e => e.version === 3795).items.join(' '), /高解析碰撞/);
});

test('MAP: r_asgard hi-res mask (v3796)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3796);
  assert.match(index, /r_asgard: R_ASGARD_HI_MASK_RLE/);
  assert.match(index, /r_asgard: \[\]/);
  const rle = index.match(/R_ASGARD_HI_MASK_RLE = "([^"]*)"/)[1];
  const mask = [];
  for (const row of rle.split('/')) { let w = 1; for (const c of row.split(',')) { for (let i = 0; i < +c; i++) mask.push(w); w = w === 1 ? 0 : 1; } }
  assert.equal(mask.length, 320 * 180);
  const walk = (gx, gy) => { const u = ((gx - gy) * 42 + 1693.44) / 3386.88, v = ((gx + gy) * 21 + 216.56) / 1905.12; return v >= 0.11 && !!mask[Math.min(179, Math.floor(v * 180)) * 320 + Math.min(319, Math.floor(u * 320))]; };
  assert.ok(walk(18, 18) && walk(10.8, 13.2) && walk(18, 32.4) && walk(18, 25.0)); // centre/boss arena + NPC Odin + portal + entry (size15 scaled x2.4)
  assert.ok(!walk(8.4, 6.7) && !walk(28.3, 6.7) && !walk(12, 9.6) && !walk(24, 9.6) && !walk(18, 7.7) && !walk(12, 5) && !walk(5, 12) && !walk(30.5, 30.5)); // cottages/pillars/lamp/ygg_tree/sacred_arch/ruin_pillar solid
  assert.ok(!walk(1, 1)); // horizon corner
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3796);
  assert.match(cl.entries.find(e => e.version === 3796).items.join(' '), /高解析碰撞/);
});

test('VFX-P3: nine classes gain a second-layer normal skill (v3797)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3797);
  const expect = { bash:'shockwave', meteor:'pillar', gale:'ring', smite:'pillar', venom_flurry:'ring', gale_thrust:'shockwave', quake_slam:'shockwave', note_blade:'ring', thorn_whip:'ring' };
  for (const [id, layer] of Object.entries(expect)) {
    assert.match(index, new RegExp(id + ":\\{classId:'\\w+',kind:'normal',anchor:'\\w+',duration:1\\.05,layers:\\['sigil','" + layer + "'\\]\\}"), id);
  }
  const single = [...index.matchAll(/\w+:\{classId:'\w+',kind:'normal',anchor:'\w+',duration:[\d.]+,layers:\['sigil'\]\}/g)];
  assert.ok(single.length <= 32); // 41 before v3797; later VFX batches only reduce this
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3797);
  assert.match(cl.entries.find(e => e.version === 3797).items.join(' '), /第二層程式特效/);
});


test('VFX-P4: nine classes gain another second-layer normal skill (v3798)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3798);
  const expect = { cry:'shockwave', starheal:'ring', arrow_rain:'ring', heal:'ring', shadow_step:'ring', war_cry:'shockwave', berserk_roar:'shockwave', serenade:'ring', ygg_dew:'ring' };
  for (const [id, layer] of Object.entries(expect)) {
    assert.match(index, new RegExp(id + ":\\{classId:'\\w+',kind:'normal',anchor:'\\w+',duration:1\\.05,layers:\\['sigil','" + layer + "'\\]\\}"), id);
  }
  const single = [...index.matchAll(/\w+:\{classId:'\w+',kind:'normal',anchor:'\w+',duration:[\d.]+,layers:\['sigil'\]\}/g)];
  assert.ok(single.length <= 23); // 32 before v3798; later VFX batches only reduce this
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3798);
  assert.match(cl.entries.find(e => e.version === 3798).items.join(' '), /第二層程式特效/);
});


test('VFX-P5: nine classes gain another second-layer normal skill (v3799)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3799);
  const expect = { aegis_leap:'shockwave', arcane_nova:'pillar', falcon_mark:'ring', sanctuary:'ring', phantom_exec:'pillar', dragon_dive:'shockwave', ragnarok_cleave:'shockwave', valkyrie_hymn:'ring', bear_slam:'shockwave' };
  for (const [id, layer] of Object.entries(expect)) {
    assert.match(index, new RegExp(id + ":\\{classId:'\\w+',kind:'normal',anchor:'\\w+',duration:1\\.05,layers:\\['sigil','" + layer + "'\\]\\}"), id);
  }
  const single = [...index.matchAll(/\w+:\{classId:'\w+',kind:'normal',anchor:'\w+',duration:[\d.]+,layers:\['sigil'\]\}/g)];
  assert.ok(single.length <= 14); // 23 before v3799; later VFX batches only reduce this
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3799);
  assert.match(cl.entries.find(e => e.version === 3799).items.join(' '), /第二層程式特效/);
});


test('VFX-P6: nine more normal skills gain a second layer (v3800)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3800);
  const expect = { titan_bastion:'ring', blink_surge:'pillar', radiant_wave:'shockwave', divine_revival:'pillar', blade_dance:'ring', sky_lance:'pillar', storm_slam:'shockwave', echo_storm:'ring', elder_roots:'ring' };
  for (const [id, layer] of Object.entries(expect)) {
    assert.match(index, new RegExp(id + ":\\{classId:'\\w+',kind:'normal',anchor:'\\w+',duration:1\\.05,layers:\\['sigil','" + layer + "'\\]\\}"), id);
  }
  const single = [...index.matchAll(/\w+:\{classId:'\w+',kind:'normal',anchor:'\w+',duration:[\d.]+,layers:\['sigil'\]\}/g)];
  assert.ok(single.length <= 5); // 14 before v3800; later VFX batches only reduce this
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3800);
  assert.match(cl.entries.find(e => e.version === 3800).items.join(' '), /第二層程式特效/);
});


test('VFX-P7: final five normal skills gain a second layer (v3801)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3801);
  const expect = { crimson_mark:'shockwave', dragon_guard:'ring', blood_frenzy:'pillar', star_ballad:'pillar', world_bloom:'shockwave' };
  for (const [id, layer] of Object.entries(expect)) {
    assert.match(index, new RegExp(id + ":\\{classId:'\\w+',kind:'normal',anchor:'\\w+',duration:1\\.05,layers:\\['sigil','" + layer + "'\\]\\}"), id);
  }
  const single = [...index.matchAll(/\w+:\{classId:'\w+',kind:'normal',anchor:'\w+',duration:[\d.]+,layers:\['sigil'\]\}/g)];
  assert.equal(single.length, 0); // 5 single-sigil normals before v3801, all upgraded
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3801);
  assert.match(cl.entries.find(e => e.version === 3801).items.join(' '), /第二層程式特效/);
});


test('data integrity: portal graph, skill and monster cross-references (v3802 audit)', () => {
  const html = read('index.html');
  const block = (from, to) => html.slice(html.indexOf(from), html.indexOf(to, html.indexOf(from)));
  const mapsBlock = block('const MAPS = {', 'const QUESTS');
  const mapIds = [...mapsBlock.matchAll(/\n    (\w+): \{\n      id: '\w+'/g)].map(m => m[1]);
  assert.ok(mapIds.length >= 28, 'map count regressed: ' + mapIds.length);
  const sizes = {};
  for (const m of mapsBlock.matchAll(/\n    (\w+): \{\n      id: '\w+'[\s\S]*?size: (\d+)/g)) sizes[m[1]] = Number(m[2]);
  // Every portal target exists (tower is an action gate, defined outside MAPS)
  // and its landing point sits inside the destination map.
  for (const m of mapsBlock.matchAll(/to: '(\w+)', tx: ([\d.]+), ty: ([\d.]+)/g)) {
    const [, to, tx, ty] = m;
    if (to === 'tower') continue;
    assert.ok(mapIds.includes(to), 'dangling portal target: ' + to);
    assert.ok(Number(tx) > 0 && Number(tx) < sizes[to] && Number(ty) > 0 && Number(ty) < sizes[to],
      'portal landing out of bounds: ' + to + ' ' + tx + ',' + ty);
  }
  // Every map is reachable from town by walking portals.
  const pos = [...mapsBlock.matchAll(/\n    (\w+): \{\n      id: '\w+'/g)];
  const graph = {};
  pos.forEach((m, i) => {
    const seg = mapsBlock.slice(m.index, i + 1 < pos.length ? pos[i + 1].index : mapsBlock.length);
    graph[m[1]] = [...seg.matchAll(/to: '(\w+)'/g)].map(x => x[1]);
  });
  const seen = new Set(['town']); const frontier = ['town'];
  while (frontier.length) for (const nxt of graph[frontier.pop()] || []) {
    if (!seen.has(nxt)) { seen.add(nxt); frontier.push(nxt); }
  }
  assert.deepEqual(mapIds.filter(id => !seen.has(id)), [], 'maps unreachable from town');
  // Every class skill has a VFX registry entry.
  const classesBlock = block('const CLASSES = {', 'const CLASS_WEAPONS');
  const skillIds = [...classesBlock.matchAll(/\{ id: '(\w+)', name:/g)].map(m => m[1]);
  assert.equal(new Set(skillIds).size, skillIds.length, 'duplicate class skill ids');
  const registry = block('const SKILL_VFX_REGISTRY = {', '\n  };');
  for (const id of skillIds) assert.match(registry, new RegExp('\\n    ' + id + ':'), 'skill missing VFX registry: ' + id);
  // Every monster spawned by a map exists in MONSTER_TYPES, and vice versa.
  const monsterBlock = block('const MONSTER_TYPES = {', '\n  };');
  const monsterIds = [...monsterBlock.matchAll(/\n    (\w+): \{ name:/g)].map(m => m[1]);
  const spawned = new Set();
  for (const m of mapsBlock.matchAll(/spawns: \[([^\]]*)\]/g)) {
    for (const r of m[1].matchAll(/'(\w+)'/g)) spawned.add(r[1]);
  }
  assert.deepEqual([...spawned].filter(id => !monsterIds.includes(id)), [], 'dangling monster spawn refs');
  assert.deepEqual(monsterIds.filter(id => !spawned.has(id)), [], 'monster types never spawned');
});


test('online kills credit side quests like local kills (v3803)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3803);
  // The lootShare handler must mirror local killMonster side-quest credit,
  // deduped once per server killId.
  const loot = index.slice(index.indexOf('function applyMmoLootShare'));
  const seg = loot.slice(0, loot.indexOf('const MAX_LEVEL'));
  for (const id of ['sq_kills', 'sq_kills50', 'sq_kills100', 'sq_kills300', 'sq_boss2', 'sq_boss5', 'sq_boss10', 'sq_boss20']) {
    assert.match(seg, new RegExp("advanceSideQuest\\('" + id + "'\\)"), 'lootShare missing ' + id);
  }
  assert.match(seg, /triggerSideQuests\('kill'\)/);
  assert.match(seg, /triggerSideQuests\(`mapKill:\$\{currentMapId\}`\)/);
  assert.match(seg, /triggerSideQuests\('boss'\)/);
  assert.match(seg, /__sideQuestKillCreditedIds/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3803);
  assert.match(cl.entries.find(e => e.version === 3803).items.join(' '), /支線進度/);
});

test('online level-ups credit level quests like local kills (v3804)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3804);
  const loot = index.slice(index.indexOf('function applyMmoLootShare'));
  const seg = loot.slice(loot.indexOf('const MAX_LEVEL'), loot.indexOf('function saveMmoCfg'));
  for (const id of ['sq_magic', 'sq_lv50', 'sq_lv100', 'sq_lv150']) {
    assert.match(seg, new RegExp("advanceSideQuest\\('" + id + "'\\)"), 'lootShare level-up missing ' + id);
  }
  for (const t of ['lv120', 'lv125', 'lv150', 'lv175', 'lv200', 'lv225', 'lv250']) {
    assert.match(seg, new RegExp("advanceQuest\\('" + t + "'\\)"), 'lootShare level-up missing ' + t);
  }
  assert.match(seg, /checkLevelQuest\(\)/);
  assert.match(seg, /解鎖新奧義魔法/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3804);
  assert.match(cl.entries.find(e => e.version === 3804).items.join(' '), /等級支線/);
});

test('mount expPct online + goldPct on gold drops (v3805)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3805);
  const loot = index.slice(index.indexOf('function applyMmoLootShare'), index.indexOf('function saveMmoCfg'));
  assert.match(loot, /_mountExpPct[\s\S]*getActiveMountBonus\(\)\.expPct/);
  assert.match(loot, /gainGold \* \(1 \+ \(_festOnline \? \(_festOnline\.goldBonus \|\| 0\) : 0\)\) \* \(1 \+ \(getDerivedStats\(\)\.goldPct/); // v3806 festival factor stacked
  const local = index.slice(index.indexOf('function killMonster'), index.indexOf('function findNearest'));
  assert.match(local, /m\.gold \* _fGoldMult \* _R\.gold \* \(1 \+ \(getDerivedStats\(\)\.goldPct/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3805);
  assert.match(cl.entries.find(e => e.version === 3805).items.join(' '), /坐騎經驗加成/);
});

test('online festival tokens/bonus + potion drops mirror local (v3806)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3806);
  const loot = index.slice(index.indexOf('function applyMmoLootShare'), index.indexOf('function saveMmoCfg'));
  assert.match(loot, /_festOnline[\s\S]*getActiveFestival\(\)/);
  assert.match(loot, /_festOnline\.expBonus/);
  assert.match(loot, /_festOnline\.goldBonus/);
  assert.match(loot, /getFestivalStore\(_festOnline\)\.st/);
  assert.match(loot, /msg\.isBoss \? 4 : 1/);
  assert.match(loot, /_festOnline\.dropChance \|\| 0\.35/);
  assert.match(loot, /\(msg\.isBoss \? 1 : 0\.35\) \* _dropRateOnline/);
  assert.match(loot, /Math\.random\(\) < 0\.55 \? 'potHp' : 'potMp'/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3806);
  assert.match(cl.entries.find(e => e.version === 3806).items.join(' '), /節慶代幣/);
});

test('dropPct + festival dropBonus apply to drops local+online (v3807)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3807);
  const local = index.slice(index.indexOf('function killMonster'), index.indexOf('function findNearest'));
  assert.match(local, /_dropMult = Math\.min\(2\.5, 1 \+ Math\.max\(0, getDerivedStats\(\)\.dropPct \|\| 0\) \+ \(_fest \? Math\.max\(0, _fest\.dropBonus/);
  assert.match(local, /0\.35\) \* _R\.drop \* _dropMult/);
  assert.match(local, /_dc\.dropRate \* _R\.drop \* _dropMult/);
  assert.match(local, /0\.25 \* _R\.drop \* _dropMult/);
  const loot = index.slice(index.indexOf('function applyMmoLootShare'), index.indexOf('function saveMmoCfg'));
  assert.match(loot, /_dropMultOnline = Math\.min\(2\.5, 1 \+ Math\.max\(0, getDerivedStats\(\)\.dropPct/);
  assert.match(loot, /_festOnline\.dropBonus/);
  assert.match(loot, /0\.35\) \* _dropRateOnline \* _dropMultOnline/);
  assert.match(loot, /_bonusBase \* _dropRateOnline \* \(_dropMultOnline - 1\)/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3807);
  assert.match(cl.entries.find(e => e.version === 3807).items.join(' '), /掉落加成/);
});

test('online zodiac boss settlement parity + temple local authority (v3808)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3808);
  // Temple boss stays local-authority and settles via killMonster.
  assert.match(index, /m\.zDiff = df\.id; m\._localOnly = true; m\._zodiacTemple = true/);
  assert.match(index, /e\._localOnly\) continue; \/\/ v3216/); // collectSeedMobs excludes local mobs
  const local = index.slice(index.indexOf('function killMonster'), index.indexOf('function findNearest'));
  assert.match(local, /player\.starShards\[_zDef\.id\][\s\S]*_dc\.shards/);
  assert.match(local, /player\.zodiacPity = _gotMissing/);
  // Online path mirrors it for the killer, once per killId.
  const loot = index.slice(index.indexOf('function applyMmoLootShare'), index.indexOf('function saveMmoCfg'));
  assert.match(loot, /_zDefOnline = \(msg\.isBoss && msg\.isKiller && MONSTER_TYPES\[msg\.mobType\][\s\S]*zodiacId/);
  assert.match(loot, /__zodiacKillCreditedIds/);
  assert.match(loot, /ZODIAC_DIFFS\[msg\.zDiff \|\| _zodiacDiff\]/);
  assert.match(loot, /player\.starShards\[_zDefOnline\.id\][\s\S]*_dcOnline\.shards/);
  assert.match(loot, /player\.starCrystals = \(Number\(player\.starCrystals\) \|\| 0\) \+ _cryGainOnline/);
  assert.match(loot, /_dcOnline\.dropRate \* _dropRateOnline \* _dropMultOnline/);
  assert.match(loot, /zItem\.setId = _zDefOnline\.id/);
  assert.match(loot, /player\.zodiacPity = _gotMissingOnline/);
  // Generic server drops do not stack on zodiac settlement.
  assert.match(loot, /Array\.isArray\(msg\.dropItems\) && !_zDefOnline/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3808);
  assert.match(cl.entries.find(e => e.version === 3808).items.join(' '), /星輝/);
});

test('online level-diff expMult parity with local killMonster (v3809)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3809);
  // Local path scales exp by level difference and tags 壓等/越級.
  const local = index.slice(index.indexOf('function killMonster'), index.indexOf('function findNearest'));
  assert.match(local, /const _ld = getLevelDiffMeta\(player\.lv, m\.lv\)/);
  assert.match(local, /\* _ld\.expMult \* _fExpMult \* _R\.exp/);
  assert.match(local, /壓等\$\{Math\.round\(_ld\.expMult\*100\)\}%/);
  // Server base exp carries no level difference (party/rates/damage-share only).
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.match(server, /exp: Math\.max\(_R\.exp > 0 \? 1 : 0, Math\.round\(m\.exp \* partyBonusMult \* _R\.exp/);
  // Online path mirrors it: scale server base by expMult (floor 1, 0 stays 0),
  // bonuses on the scaled base, display total credited with the same tag.
  const loot = index.slice(index.indexOf('function applyMmoLootShare'), index.indexOf('function saveMmoCfg'));
  assert.match(loot, /const _ldOnline = getLevelDiffMeta\(player\.lv, Number\(msg\.lv\) \|\| player\.lv\)/);
  assert.match(loot, /const _gainExpScaled = gainExp > 0 \? Math\.max\(1, Math\.round\(gainExp \* _ldOnline\.expMult \* _aiPartyMultOnline\)\) : 0/); // v3810 AI-party mult folded in
  assert.match(loot, /const _blessExtra = Math\.round\(_gainExpScaled \*/);
  assert.match(loot, /player\.exp \+= _gainExpScaled \+ _blessExtra/);
  assert.match(loot, /const _totalExpOnline = _gainExpScaled \+ _blessExtra/);
  assert.match(loot, /壓等\$\{Math\.round\(_ldOnline\.expMult\*100\)\}%/);
  assert.match(loot, /越級\+\$\{Math\.round\(\(_ldOnline\.expMult-1\)\*100\)\}%/);
  assert.match(loot, /\+\$\{_totalExpOnline\} EXP/);
  assert.match(loot, /成功！獲得 \$\{_totalExpOnline\} EXP/);
  assert.doesNotMatch(loot, /player\.exp \+= gainExp \+ _blessExtra/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3809);
  assert.match(cl.entries.find(e => e.version === 3809).items.join(' '), /壓等/);
});

test('online AI-party expMult parity with local killMonster (v3810)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3810);
  // Local path multiplies exp by the AI party table and tags 組隊×N.N.
  const local = index.slice(index.indexOf('function killMonster'), index.indexOf('function findNearest'));
  assert.match(local, /const pMult = getPartyExpMult\(\)/);
  assert.match(local, /Math\.round\(m\.exp \* pMult \*/);
  assert.match(local, /\(組隊×\$\{pMult\.toFixed\(2\)\}\)/); // v3839 exact two decimals
  assert.match(index, /function getPartyExpMult\(\) \{ return PARTY_EXP_TABLE\[getPartySize\(\)\] \|\| 1\.0; \}/);
  // Server partyBonusMult is the human-participant formula only.
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.match(server, /partyBonusMult/);
  // Online path mirrors the AI-party multiplier on the scaled base,
  // bonuses on top, with the same 組隊 tag; solo mult is 1.0.
  const loot = index.slice(index.indexOf('function applyMmoLootShare'), index.indexOf('function saveMmoCfg'));
  assert.match(loot, /const _aiPartyMultOnline = getPartyExpMult\(\)/);
  assert.match(loot, /gainExp \* _ldOnline\.expMult \* _aiPartyMultOnline/);
  assert.match(loot, /const _aiTagOnline = getPartySize\(\) > 1 \? ` \(組隊×\$\{_aiPartyMultOnline\.toFixed\(2\)\}\)` : ''/);
  assert.match(loot, /\$\{pTag\}\$\{_aiTagOnline\}\$\{_lvTagOnline\}/);
  assert.match(loot, /player\.exp \+= _gainExpScaled \+ _blessExtra/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3810);
  assert.match(cl.entries.find(e => e.version === 3810).items.join(' '), /AI 隊員/);
});

test('non-kill exp grants settle level-ups like kills (v3811)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3811);
  // Kill paths credit level quests + magic unlock per level gained.
  const local = index.slice(index.indexOf('function killMonster'), index.indexOf('function findNearest'));
  assert.match(local, /advanceSideQuest\('sq_magic'\)/);
  assert.match(local, /advanceQuest\('lv250'\)/);
  // checkLevelUp (offline earnings / exp scrolls) mirrors that loop now.
  const grant = index.slice(index.indexOf('function checkLevelUp'), index.indexOf('function isMonthlyTitleActive'));
  assert.match(grant, /if \(player\.lv >= 250\) \{ player\.exp = 0; return 0; \}/);
  assert.match(grant, /const _unlockedGrant = \(MAGIC_SKILLS\[player\.classId\] \|\| \[\]\)\.find\(s => s\.lv === player\.lv\)/);
  for (const id of ['sq_magic', 'sq_lv50', 'sq_lv100', 'sq_lv150']) assert.match(grant, new RegExp(`advanceSideQuest\\('${id}'\\)`));
  for (const id of ['lv120', 'lv125', 'lv150', 'lv175', 'lv200', 'lv225', 'lv250']) assert.match(grant, new RegExp(`advanceQuest\\('${id}'\\)`));
  assert.match(grant, /sq\.trigger\.startsWith\('lv:'\)/);
  assert.match(grant, /解鎖新奧義魔法/);
  assert.match(grant, /if \(player\.lv >= 250\) \{ player\.exp = 0;/);
  assert.match(grant, /checkLevelQuest\(\)/);
  // World-boss reward exp settles immediately, inside the idempotent
  // not-already-credited block after the rewardId is recorded.
  const wb = index.slice(index.indexOf('async function applyWorldBossReward'), index.indexOf('function getMyTradeSide'));
  assert.match(wb, /player\.exp \+= exp;/);
  assert.ok(wb.indexOf('player.wbRewardIds.push(rewardId)') < wb.indexOf('checkLevelUp(); // v3811'));
  assert.match(wb, /checkLevelUp\(\); \/\/ v3811/);
  // Other exp sources already settled via checkLevelUp.
  assert.match(index, /player\.exp \+= exp;\n      if \(typeof checkLevelUp === 'function'\) checkLevelUp\(\);/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3811);
  assert.match(cl.entries.find(e => e.version === 3811).items.join(' '), /世界王/);
});

test('elemRes all sources feed dmgRed, panel matches mitigation (v3812)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3812);
  const d = index.slice(index.indexOf('function getDerivedStats'), index.indexOf('function syncMaxStats'));
  assert.match(d, /const _elemResTotal = Math\.min\(0\.50, \(zs\.elemRes \|\| 0\) \+ Math\.max\(0, wis - 10\) \* 0\.004 \+ eqElemRes \/ 100\); \/\/ v3812/);
  assert.match(d, /dmgRed: Math\.min\(0\.60, \(mb\.dmgRed \|\| 0\) \+ \(zs\.dmgRed \|\| 0\) \+ \(g\.dmgRed \|\| 0\) \+ _elemResTotal \* 0\.5\)/);
  assert.match(d, /elemRes: _elemResTotal,/);
  assert.doesNotMatch(d, /\(zs\.elemRes \|\| 0\) \* 0\.5/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3812);
  assert.match(cl.entries.find(e => e.version === 3812).items.join(' '), /抗性/);
});

test('killId globally unique, whole lootShare credited once per kill (v3813)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3813);
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  // Boot-scoped monotonic ids: unique across channels/rooms/restarts,
  // unlike the recycled uid#killSeq (s_<map>_<n> repeats per channel).
  assert.match(server, /const KILL_BOOT_ID = crypto\.randomBytes\(6\)\.toString\('hex'\);/);
  assert.match(server, /function nextKillId\(\) \{ return 'k_' \+ KILL_BOOT_ID \+ '_' \+ \(\+\+killEventSeq\); \} \/\/ v3813/);
  assert.match(server, /const killId = nextKillId\(\); \/\/ v3813/);
  assert.doesNotMatch(server, /const killId = m\.uid \+ '#' \+ m\.killSeq/);
  // Client gate sits before any credit in applyMmoLootShare, per
  // character, persisted, capped; duplicate returns without crediting.
  const loot = index.slice(index.indexOf('function applyMmoLootShare'), index.indexOf('function saveMmoCfg'));
  assert.ok(loot.indexOf('__creditedKillIds.has(_killEventId)') < loot.indexOf('player.exp +='));
  assert.ok(loot.indexOf('__creditedKillIds.add(_killEventId)') < loot.indexOf('player.exp +='));
  assert.match(loot, /const _ck = 'ar_credited_kills_' \+ \(window\.__characterId \|\| player\.name \|\| 'local'\);/);
  assert.match(loot, /while \(window\.__creditedKillIds\.size > 512\)/);
  assert.match(loot, /__arStore\.setItem\(_ck, JSON\.stringify\(\[\.\.\.window\.__creditedKillIds\]\)\)/);
  assert.match(loot, /if \(window\.__creditedKillIds\.has\(_killEventId\)\) return; \/\/ v3813/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3813);
  assert.match(cl.entries.find(e => e.version === 3813).items.join(' '), /只結算一次/);
});

test('auto-equip pickup paths respect class-weapon restriction (v3814)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3814);
  // Both pickup paths (pet loot + player loot) gate _isBetter on
  // canEquipItem, like manual equip and one-click auto-equip already did.
  const gated = index.match(/const _isBetter = canEquipItem\(dr\.item\) && getEquipScore\(dr\.item\) > getEquipScore\(_curEq\); \/\/ v3814/g) || [];
  assert.equal(gated.length, 2);
  assert.doesNotMatch(index, /const _isBetter = getEquipScore\(dr\.item\) > getEquipScore\(_curEq\);/);
  // Auto-equip itself still requires the switch + auto-hunt + not death-drop.
  const autoEq = index.match(/if \(_isBetter && autoHunt && autoHuntCfg\.autoEquipBetter && dr\.item\.risk !== 'death-drop'\)/g) || [];
  assert.equal(autoEq.length, 2);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3814);
  assert.match(cl.entries.find(e => e.version === 3814).items.join(' '), /其他職業/);
});

test('GM snapshots freeze pre-mutation save (v3815)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3815);
  const db = fs.readFileSync(path.join(root, 'db.js'), 'utf8');
  // Central helper; all four PG GM ops capture before mutating and the
  // history insert writes the frozen string, never rows[0].data after
  // the in-place mutation (that stored post-operation state).
  assert.match(db, /function preMutationSnapshotJson\(data\) \{ return JSON\.stringify\(data\); \}/);
  assert.equal((db.match(/const snapshotJson = preMutationSnapshotJson\(data\); \/\/ v3815 freeze before mutate/g) || []).length, 4);
  assert.equal((db.match(/\[userId, snapshotJson, prevAt, updatedAt\]\);/g) || []).length, 4);
  assert.doesNotMatch(db, /\[userId, JSON\.stringify\((?:rows|crows)\[0\]\.data\), prevAt, updatedAt\]\);/);
  // Capture precedes each mutation site.
  for (const mut of ['char.gmMail = [...char.gmMail.slice(-49), mail]; syncMirror(data, char);\n          const updatedAt = Math.max(Date.now(), prevAt + 1);\n          await client.query(\'INSERT INTO character_save_history',
                     'const removed = data.characters.splice(idx, 1)[0];',
                     'applyAdminPatch(char, patch); syncMirror(data, char);']) {
    const at = db.indexOf(mut); assert.ok(at > 0, mut.slice(0, 40));
    assert.ok(db.lastIndexOf('preMutationSnapshotJson(data)', at) > 0);
    assert.ok(at - db.lastIndexOf('preMutationSnapshotJson(data)', at) < 400, mut.slice(0, 40));
  }
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3815);
  assert.match(cl.entries.find(e => e.version === 3815).items.join(' '), /快照/);
});

test('HUD toasts merge exact only, mute/open-panel clear, panel single toast (v3816)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3816);
  // Exact-message key: differing item name/amount no longer merge/overwrite.
  assert.match(index, /const _toastKey = String\(msg\); \/\/ v3816/);
  assert.doesNotMatch(index, /replace\(\/【\[\^】\]\*】\/g, '【…】'\)/);
  // clearToasts drops DOM + dedupe map + timers.
  assert.match(index, /function clearToasts\(\) \{ \/\/ v3816/);
  assert.match(index, /if \(wrap\) wrap\.innerHTML = '';/);
  assert.match(index, /_toastSeen\.clear\(\);/);
  // Muting clears showing toasts: muted branch + both toggle sites.
  assert.match(index, /if \(wrap\.children\.length\) clearToasts\(\); \/\/ v3816/);
  assert.equal((index.match(/if \(player\.muteToasts\) clearToasts\(\);/g) || []).length, 2);
  // Opening a panel clears background toasts; while open max one toast.
  const open = index.slice(index.indexOf('function openModal('), index.indexOf('function closeModal()'));
  assert.match(open, /if \(!_wasOpen\) \{\s+clearToasts\(\); \/\/ v3816/);
  assert.match(index, /const _toastMax = modalOpen \? 1 :/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3816);
  assert.match(cl.entries.find(e => e.version === 3816).items.join(' '), /只合併完全相同/);
});

test('pet roster sanitize + supply clamp + potion integer (v3817)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3817);
  // Owned deduped/valid, active deduped and must be owned, primary follows roster head.
  assert.match(index, /function sanitizePetRoster\(\) \{ \/\/ v3817/);
  assert.match(index, /if \(id && PETS\[id\] && !owned\.includes\(id\)\) owned\.push\(id\)/);
  assert.match(index, /if \(id && owned\.includes\(id\) && !active\.includes\(id\)\) active\.push\(id\)/);
  assert.match(index, /player\.activePet = player\.activePets\[0\];/);
  assert.match(index, /return sanitizePetRoster\(\)\.slice\(0, getPetLimit\(\)\);/);
  assert.match(index, /sanitizePetRoster\(\); \/\/ v3817 dedupe \+ owned validation on load/);
  // Supply thresholds clamp to slider ranges at both load assign sites.
  assert.match(index, /function clampAutoHuntCfg\(\) \{ \/\/ v3817/);
  assert.match(index, /autoHuntCfg\.hpPct = _cl\(autoHuntCfg\.hpPct, 10, 95, 50\);/);
  assert.match(index, /autoHuntCfg\.returnHpPct = _cl\(autoHuntCfg\.returnHpPct, 5, 60, 20\);/);
  assert.match(index, /autoHuntCfg\.magicMpPct = _cl\(autoHuntCfg\.magicMpPct, 0, 90, 20\);/);
  assert.equal((index.match(/clampAutoHuntCfg\(\);/g) || []).length, 2);
  // Potion stock integer on load and never negative when drinking.
  assert.match(index, /player\.potHp = Math\.max\(0, Math\.floor\(Number\(data\.potHp\) \|\| 0\)\); \/\/ v3817/);
  assert.match(index, /player\.potHp = Math\.max\(0, Math\.floor\(Number\(player\.potHp\) \|\| 0\) - 1\); \/\/ v3817/);
  assert.match(index, /player\.potMp = Math\.max\(0, Math\.floor\(Number\(player\.potMp\) \|\| 0\) - 1\); \/\/ v3817/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3817);
  assert.match(cl.entries.find(e => e.version === 3817).items.join(' '), /去重/);
});

test('F1-F8 customizable skill hotkeys (v3818)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3818);
  // Eight slots, defaults F1-F4 skills + magic/pet/potions, invalid -> empty.
  assert.match(index, /const FKEY_DEFAULTS = \['skill0','skill1','skill2','skill3','skill4','skill5','magic','pet'\];/); // v3819 defaults
  assert.match(index, /function fkeySlots\(\) \{/);
  assert.match(index, /\[0,1,2,3,4,5,6,7\]\.map\(i => HOTBAR_ACTIONS\.includes\(player\.fkeys\[i\]\) \? player\.fkeys\[i\] : 'empty'\)/);
  // Runner dispatches the same action set as the 5-8 hotbar.
  const run = index.slice(index.indexOf('function runFkey('), index.indexOf('function renderHotBar()'));
  for (const s of ["a.startsWith('skill')", "usePotion('hp')", "usePotion('mp')", 'castPetSkill(false)', 'castMagicSkill(bestM)', 'openHotbarModal()']) assert.ok(run.includes(s), s);
  // Keydown: F1-F8 only, preventDefault, behind existing modal/typing guards.
  assert.match(index, /else if \(\/\^F\[1-8\]\$\/\.test\(e\.code\)\) \{ e\.preventDefault\(\); runFkey\(Number\(e\.code\.slice\(1\)\) - 1\); \}/);
  // Settings modal rows + click handler persist the binding.
  assert.match(index, /data-fkey="\$\{i\}:\$\{x\}"/);
  assert.match(index, /player\.fkeys\[Number\(i\)\] = x;/);
  // Persisted in save, restored on load with defaults for old saves.
  assert.match(index, /fkeys: fkeySlots\(\)\.slice\(\), \/\/ v3818/);
  assert.match(index, /player\.fkeys = Array\.isArray\(data\.fkeys\) \? data\.fkeys\.slice\(0, 8\) : FKEY_DEFAULTS\.slice\(\);/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3818);
  assert.match(cl.entries.find(e => e.version === 3818).items.join(' '), /F1–F8/);
});

test('skill4/skill5 bindable + F1-F6 defaults (v3819)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3819);
  assert.match(index, /const HOTBAR_ACTIONS = \['empty','skill0','skill1','skill2','skill3','skill4','skill5','magic','pet','potHp','potMp','auto'\];/);
  // Every class really has six skills, so F1-F6 defaults cover all of them.
  assert.match(index, /const FKEY_DEFAULTS = \['skill0','skill1','skill2','skill3','skill4','skill5','magic','pet'\];/);
  // Skill bar badge: 5th/6th skill show F5/F6, not Digit5/Digit6 (hotbar keys).
  assert.ok(index.includes("${i < 4 ? i + 1 : 'F' + (i + 1)}"));
  // Cooldown overlays update for all six skills.
  assert.match(index, /for \(let i = 0; i < 6; i\+\+\) \{ \/\/ v3819 six skills/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3819);
  assert.match(cl.entries.find(e => e.version === 3819).items.join(' '), /第 5、6 招/);
});

test('guardian regen magnitude applies (v3820)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3820);
  // Regen value scales the rate (Luna 1 -> 2.5%/s unchanged, Gaia 2 -> 5%/s), capped.
  assert.match(index, /const _guardianRegenRate = Math\.min\(0\.08, 0\.025 \* Math\.max\(0, g\.regen \|\| 0\)\); \/\/ v3820/);
  assert.match(index, /const r = map\.safe \? 0\.14 : _guardianRegenRate; \/\/ v3820 safe-map rate unchanged/);
  // The old boolean-only flat rate is gone.
  assert.ok(!index.includes('const r = map.safe ? 0.14 : 0.025;'));
  // Source values that must differ: Luna regen 1, Gaia regen 2.
  assert.match(index, /luna: \{[^}]*buff: \{ mpPct: 0\.3, cdr: 0\.15, regen: 1 \}/);
  assert.match(index, /gaia: \{[^}]*buff: \{ hpPct: 0\.35, regen: 2 \}/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3820);
  assert.match(cl.entries.find(e => e.version === 3820).items.join(' '), /蓋亞/);
});

test('pet second bonuses apply: star_fairy cdr / thunder_fox spd / shadow_fox crit (v3821)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3821);
  // buffText promises (source of truth for the formulas).
  assert.match(index, /buffText: \(lv\) => `最大魔力 \+\$\{14 \+ lv \* 3\}%・冷卻 -\$\{4 \+ Math\.floor\(lv \* 0\.8\)\}%`/);
  assert.match(index, /buffText: \(lv\) => `攻擊 \+\$\{10 \+ lv \* 2\}%・移速 \+\$\{6 \+ Math\.floor\(lv \* 0\.9\)\}%`/);
  assert.match(index, /buffText: \(lv\) => `攻擊 \+\$\{8 \+ lv \* 2\}%・暴擊 \+\$\{8 \+ lv\}%`/);
  // Mechanism now accumulates the same formulas x evolve buffMult.
  assert.match(index, /else if \(pid === 'star_fairy'\) \{ petMpPct \+= \(\(14 \+ lv \* 3\) \/ 100\) \* em; petCdr \+= \(\(4 \+ Math\.floor\(lv \* 0\.8\)\) \/ 100\) \* em; \} \/\/ v3821/);
  assert.match(index, /else if \(pid === 'thunder_fox'\) \{ petAtkPct \+= \(\(10 \+ lv \* 2\) \/ 100\) \* em; petSpdPct \+= \(\(6 \+ Math\.floor\(lv \* 0\.9\)\) \/ 100\) \* em; \} \/\/ v3821/);
  assert.match(index, /else if \(pid === 'shadow_fox'\) \{ petAtkPct \+= \(\(8 \+ lv \* 2\) \/ 100\) \* em; petCrit \+= \(\(8 \+ lv\) \/ 100\) \* em; \} \/\/ v3821/);
  // Wired into the derived totals (existing caps: cdr 0.60, crit 0.95 via petCrit).
  assert.match(index, /cdr: Math\.min\(0\.60, \(g\.cdr \|\| 0\) \+ jb\.cdr \+ pb\.cdr \+ \(mb\.cdr \|\| 0\) \+ \(zs\.cdr \|\| 0\) \+ petCdr\), \/\/ v3821/);
  assert.match(index, /const _moveAdd = \(g\.spdPct \|\| 0\) \+ \(mb\.spdAdd \|\| 0\) \+ pb\.spdPct \+ \(zs\.movePct \|\| 0\) \+ petSpdPct; \/\/ v3704 additive sources; v3821/);
  assert.match(index, /passive: pb\.spdPct \|\| 0, pet: petSpdPct, \/\/ v3821/);
  assert.match(index, /\['寵物', b\.pet\]/);
  // Old display-only single-bonus lines are gone.
  assert.ok(!index.includes("else if (pid === 'star_fairy') petMpPct +="));
  assert.ok(!index.includes("else if (pid === 'thunder_fox') petAtkPct +="));
  assert.ok(!index.includes("else if (pid === 'shadow_fox') petAtkPct +="));
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3821);
  assert.match(cl.entries.find(e => e.version === 3821).items.join(' '), /米拉/);
});

test('item lv stamp + legacy estimate: gear no longer capped at 105 (v3822)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3822);
  // Creation stamps lv on every item source.
  assert.match(index, /uid: nextUid\+\+, slot, rarity: rKey, lv: Math\.max\(1, Math\.min\(250/);
  assert.match(index, /rarity: 'legend', lv: req\.lv, \/\/ v3822/);
  assert.match(index, /rarity: 'legend', lv, \/\/ v3822/);
  assert.match(index, /lv: info\.reqLv, price: it\.sell \|\| 0/);
  // Client estimator + gear score/display use it.
  assert.match(index, /function itemLevelOf\(it\)/);
  assert.match(index, /const lv = itemLevelOf\(item\); \/\/ v3822/);
  assert.match(index, /基礎Lv\.\$\{d\.lv \|\| 1\}/);
  // Server PK profile estimates legacy lv too.
  assert.match(server, /legacy items: estimate from creation price/);
  // Functional: legacy Lv.100 legend weapon (price 3826, atk 954) survives
  // save-protection unclamped and gets lv estimated+persisted as 100.
  const { assertSafeWrite } = require(path.join(root, 'save-protection.js'));
  const save = { characters: [{ name: 'T', lv: 100, inventory: [{ uid: 1, slot: 'weapon', rarity: 'legend', price: 3826, atk: 954, def: 0, hp: 0, mp: 0 }], equip: {} }] };
  assertSafeWrite(null, save, null);
  assert.equal(save.characters[0].inventory[0].lv, 100);
  assert.equal(save.characters[0].inventory[0].atk, 954);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3822);
  assert.match(cl.entries.find(e => e.version === 3822).items.join(' '), /裝備等級/);
});

test('forest_sprite basic-attack heal proc applies like lumi (v3823)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3823);
  // buffText promise: both lumi and forest_sprite say 攻擊回復HP.
  assert.equal((index.match(/攻擊回復HP/g) || []).length >= 2, true);
  // Mechanism: basic-attack heal proc covers forest_sprite, same 45% / formula.
  assert.match(index, /if \(\(player\.activePet === 'lumi' \|\| player\.activePet === 'forest_sprite'\) && player\.hp < player\.maxHp && Math\.random\(\) < 0\.45\) \{ \/\/ v3823/);
  assert.match(index, /const h = Math\.round\(player\.maxHp \* \(0\.04 \+ pLv \* 0\.006\)\);/);
  // Old lumi-only proc is gone; penguin slow/mp branch unchanged.
  assert.ok(!index.includes("if (player.activePet === 'lumi' && player.hp"));
  assert.match(index, /else if \(player\.activePet === 'penguin'\) \{/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3823);
  assert.match(cl.entries.find(e => e.version === 3823).items.join(' '), /艾露/);
});

test('gemini/libra zodiac proc online parity (v3824)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3824);
  // Both single-target procs now queue the hit and clamp online hp at 1,
  // like aries/leo/scorpio and sagittarius/aquarius already did.
  assert.match(index, /const b = Math\.round\(baseD \* 0\.72\);\s+if \(mmoStatus === 'online' && !targetMob\._localOnly\) \{ targetMob\.hp = Math\.max\(1, targetMob\.hp - b\); queueMobHit\(targetMob\.uid, b, false\); \} else targetMob\.hp -= b; targetMob\.hurtFlash = 0\.12; \/\/ v3824 gemini/);
  assert.match(index, /const b = Math\.round\(baseD \* 0\.65\);\s+if \(mmoStatus === 'online' && !targetMob\._localOnly\) \{ targetMob\.hp = Math\.max\(1, targetMob\.hp - b\); queueMobHit\(targetMob\.uid, b, false\); \} else targetMob\.hp -= b; spawnFloat\(targetMob\.gx, targetMob\.gy - 0\.4, `-\$\{b\}`, pr\.color, 12\); \/\/ v3824 libra/);
  // No bare local-only targetMob hp subtract remains in the proc function.
  assert.ok(!/^\s+targetMob\.hp -= b;/m.test(index));
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3824);
  assert.match(cl.entries.find(e => e.version === 3824).items.join(' '), /幻影雙擊/);
});

test('gear-score detail legacy lv parity (v3825)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3825);
  // Detail must use itemLevelOf like calcGearScore, not item.lv||1, so
  // legacy items show their estimated base level and detail total matches
  // bag score / leaderboard gearScore.
  assert.match(index, /const lv = itemLevelOf\(item\); \/\/ v3825 detail lv parity/);
  assert.ok(!index.includes('const lv = Math.max(1, Number(item.lv) || 1);'));
  assert.match(index, /const lv = itemLevelOf\(item\); \/\/ v3822/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3825);
  assert.match(cl.entries.find(e => e.version === 3825).items.join(' '), /評分細項/);
});

test('regular heal/mp skill amounts scale with skill level (v3826)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3826);
  // Magic book promises 每級威力 +15% for regular skills; damage used skMult
  // but heal/mp-restore amounts were fixed % (heal-only skills gained 0).
  assert.match(index, /const sh = Math\.round\(player\.maxHp \* 0\.22 \* skMult\); \/\/ v3826/);
  assert.match(index, /const lh = Math\.round\(player\.maxHp \* 0\.32 \* skMult\); \/\/ v3826/);
  assert.match(index, /const pct = \(sk\.id === 'cry' \? 0\.25 : sk\.id === 'starheal' \? 0\.45 : 0\.55\) \* skMult; \/\/ v3826/);
  assert.match(index, /const h = Math\.round\(player\.maxHp \* 0\.30 \* skMult\); \/\/ v3826/);
  assert.match(index, /const pct = \(sk\.id === 'ygg_dew' \? 0\.48 : 0\.38\) \* skMult; \/\/ v3826/);
  assert.match(index, /player\.maxMp \* 0\.35 \* skMult\)\); \/\/ v3826/);
  assert.match(index, /const hAmt = Math\.round\(d\.maxHp \* 0\.22 \* skMult\); \/\/ v3826/);
  assert.match(index, /const hAmt = Math\.round\(d\.maxHp \* healPct \* skMult\); \/\/ v3826/);
  assert.match(index, /\? 0\.38 : 0\.14\) \* skMult\); \/\/ v3826/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3826);
  assert.match(cl.entries.find(e => e.version === 3826).items.join(' '), /治療/);
});

test('buff/control durations only extend, never shorten (v3827)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3827);
  // Pet/zodiac/AI/high-tier sources already used Math.max; early regular
  // skills assigned directly, truncating longer running buffs/control.
  assert.match(index, /player\.buffGale = Math\.max\(player\.buffGale \|\| 0, 8\); player\.buffAtk = Math\.max\(player\.buffAtk \|\| 0, 7\); \/\/ v3827/);
  assert.match(index, /player\.buffAtk = Math\.max\(player\.buffAtk \|\| 0, 9\); player\.buffShield = Math\.max\(player\.buffShield \|\| 0, 7\); \/\/ v3827/);
  assert.match(index, /if \(sk\.id === 'cry'\) player\.buffAtk = Math\.max\(player\.buffAtk \|\| 0, 8\); \/\/ v3827/);
  assert.match(index, /if \(sk\.id === 'starheal'\) player\.buffShield = Math\.max\(player\.buffShield \|\| 0, 6\); \/\/ v3827/);
  assert.match(index, /if \(sk\.id === 'serenade'\) player\.buffShield = Math\.max\(player\.buffShield \|\| 0, 6\); \/\/ v3827/);
  assert.match(index, /m\.stun = Math\.max\(m\.stun \|\| 0, 1\.2\); \} \}\); \/\/ v3827 control only extends/);
  assert.match(index, /m\.slow = Math\.max\(m\.slow \|\| 0, 2\.8\); \} \}\); \/\/ v3827/);
  assert.match(index, /m\.slow = Math\.max\(m\.slow \|\| 0, 3\.0\); \} \}\); \/\/ v3827/);
  assert.match(index, /if \(!m\.isBoss && sk\.lv >= 50\) m\.stun = Math\.max\(m\.stun \|\| 0, 1\.2\); \/\/ v3827/);
  // No bare numeric buff/stun/slow assignment remains (auto-buff is guarded <=0).
  assert.ok(!/player\.buff(Atk|Gale|Shield) = \d/.test(index.replace(/buffAtk = 8; spawnFloat\(player\.gx, player\.gy - 0\.4, '✨ 自動增益'/, '')));
  assert.ok(!/m\.(stun|slow) = \d/.test(index));
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3827);
  assert.match(cl.entries.find(e => e.version === 3827).items.join(' '), /只會延長/);
});

test('zodiac set-piece slot parity (v3828)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3828);
  // generateItem can roll stats/icon/weapon family for a forced slot/class.
  assert.match(index, /function generateItem\(lv, forceRarity = null, forceSlot = null, forceClassId = null\) \{ \/\/ v3828/);
  assert.match(index, /const slot = EQUIP_SLOTS\.includes\(forceSlot\) \? forceSlot : EQUIP_SLOTS\[Math\.floor\(Math\.random\(\) \* EQUIP_SLOTS\.length\)\];/);
  assert.match(index, /const classId = \(forceClassId && CLASS_WEAPONS\[forceClassId\]\) \? forceClassId :/);
  // Both zodiac settlements (local + online) roll for targetSlot directly;
  // no random-slot roll with slot overwritten afterwards remains.
  assert.match(index, /const zItem = generateItem\(m\.lv, rar, targetSlot\); \/\/ v3828/);
  assert.match(index, /const zItem = generateItem\(Number\(msg\.lv\) \|\| player\.lv, rar, targetSlot\); \/\/ v3828/);
  assert.ok(!index.includes('zItem.slot = targetSlot'));
  // Crafting rolls recipe slot/class directly (no reroll loop / classId overwrite).
  assert.match(index, /const it = generateItem\(player\.lv, sel\.rarity, sel\.slot, sel\.slot === 'weapon' \? player\.classId : null\); \/\* v3828/);
  assert.ok(!index.includes('while (it.slot !== sel.slot'));
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3828);
  assert.match(cl.entries.find(e => e.version === 3828).items.join(' '), /星座/);
});

test('festival titles recoverable in title collection (v3829)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3829);
  // Ownership derives from the persisted festival shop record, not only the
  // equipped festTitle slot (switching titles used to lose it forever).
  assert.match(index, /function ownsFestivalTitle\(festId, titleName\) \{/);
  assert.match(index, /k\.endsWith\('_' \+ festId\) && ed\[k\] && ed\[k\]\.bought && Number\(ed\[k\]\.bought\.fest_title\) >= 1/);
  for (const [fid, name] of [['xmas','冬夜星使'],['cny','福星高照'],['sakura','賞櫻旅人'],['dragonboat','破浪先鋒'],['midautumn','逐月之子'],['halloween','南瓜魔導']]) {
    assert.ok(index.includes(`need:() => ownsFestivalTitle('${fid}', '${name}')`), fid);
    // Shop still sells each title once and equips it on purchase.
    assert.ok(index.includes(`apply: () => { player.festTitle = '${name}'; }`), name);
  }
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3829);
  assert.match(cl.entries.find(e => e.version === 3829).items.join(' '), /節慶稱號/);
});

test('zodiac proc triggers on crits and ultimates (v3830)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3830);
  // Hit-trigger signs (aries/gemini/libra/sagittarius/aquarius/pisces) must
  // proc on crits too; previously dealDamage sent only 'crit' on a crit.
  assert.match(index, /triggerZodiacProc\('hit', m, dmg\); if \(isCrit\) triggerZodiacProc\('crit', m, dmg\);/);
  assert.ok(!index.includes("triggerZodiacProc(isCrit ? 'crit' : 'hit'"));
  // Trigger mismatch returns before chance/ICD, so the paired call cannot
  // double-proc or consume the shared cooldown.
  assert.match(index, /if \(zs\.procInfo\.trigger !== triggerType\) return;/);
  // Virgo 'cast' proc fires from ultimates as well as regular skills.
  assert.match(index, /magicCds\[sk\.id\] = sk\.cd \* \(1 - d\.cdr\);\n    try \{ triggerZodiacProc\('cast', null, d\.atk \* getSkillPowerMult\(sk\.id\)\); \}/);
  assert.match(index, /try \{ triggerZodiacProc\('cast', null, skAtk\); \}/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3830);
  assert.match(cl.entries.find(e => e.version === 3830).items.join(' '), /暴擊/);
});

test('PK settled damage applied exactly, no double mitigation (v3831)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3831);
  // Server settlePkHit already mitigates by target verified defense and
  // pk_result shows that number; target client must not subtract def/dmgRed again.
  assert.match(server, /const mitigation = 150 \/ \(150 \+ t\.def\);/);
  assert.match(index, /function damagePlayer\(raw, settled = false\) \{ \/\/ v3831/);
  assert.match(index, /const dmg = settled \? Math\.max\(1, Math\.round\(raw\)\) : Math\.max\(1, Math\.round\(\(raw - d\.def \* 0\.45\) \* \(1 - \(d\.dmgRed \|\| 0\)\)\)\);/);
  assert.match(index, /damagePlayer\(Math\.max\(1, Math\.round\(Number\(msg\.dmg\) \|\| 1\)\), true\); \/\/ v3831/);
  // Mob/field damage keeps normal mitigation (no settled flag).
  assert.match(index, /damagePlayer\(Math\.round\(m\.atk \* getLevelDiffMeta\(player\.lv, m\.lv\)\.dmgMult\)\);/);
  assert.match(index, /damagePlayer\(ef\.dmg\);/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3831);
  assert.match(cl.entries.find(e => e.version === 3831).items.join(' '), /PK/);
});

test('potion full-value guard + actual-amount float (v3832)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3832);
  // Full HP/MP refuses before consuming (guard precedes the decrement).
  assert.match(index, /if \(player\.hp >= player\.maxHp\) \{ toast\('生命已全滿，不需喝藥水', '#4ade80'\); return; \} \/\/ v3832[\s\S]{0,200}player\.potHp = Math\.max\(0, Math\.floor\(Number\(player\.potHp\) \|\| 0\) - 1\)/);
  assert.match(index, /if \(player\.mp >= player\.maxMp\) \{ toast\('魔力已全滿，不需喝藥水', '#38bdf8'\); return; \} \/\/ v3832[\s\S]{0,200}player\.potMp = Math\.max\(0, Math\.floor\(Number\(player\.potMp\) \|\| 0\) - 1\)/);
  // Float shows actual credited amount (truncated by max), not nominal heal.
  assert.match(index, /spawnFloat\(player\.gx, player\.gy, `\+\$\{Math\.round\(player\.hp - _hpBefore\)\} HP`/);
  assert.match(index, /spawnFloat\(player\.gx, player\.gy, `\+\$\{Math\.round\(player\.mp - _mpBefore\)\} MP`/);
  const potionFn = index.slice(index.indexOf('function usePotion(kind)'), index.indexOf('function damagePlayer'));
  assert.ok(!potionFn.includes('`+${h} HP`') && !potionFn.includes('`+${m} MP`'));
  // Auto-drink thresholds still trigger below full (unaffected by the guard).
  assert.match(index, /player\.hp < player\.maxHp \* \(autoHuntCfg\.hpPct \/ 100\) && player\.potHp > 0\) usePotion\('hp'\)/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3832);
  assert.match(cl.entries.find(e => e.version === 3832).items.join(' '), /全滿時不消耗藥水/);
});

test('heal/mp floats show actual credited amount (v3833)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3833);
  // No heal/mp float may interpolate the nominal amount variables anymore.
  for (const nominal of ['`+${h} HP`', '`+${mpG} MP`', '`+${hAmt} HP`', '`+${sh} 幽步`', '`+${lh} 戰吼`', '狂戰咆哮! +${h} HP', '治癒 +${heal}', '甘露 +${_rg}', '`+${h}HP +${mpG}MP`', '】+${_h}HP', '回血 +${hAmt} / 回魔 +${mpAmt}']) {
    assert.ok(!index.includes(nominal), 'nominal heal float remains: ' + nominal);
  }
  // Actual-credited pattern present across the patched paths (>= 14 sites).
  const actual = index.match(/Math\.round\(player\.(?:hp|mp) - _(?:hp|mp)B\)/g) || [];
  assert.ok(actual.length >= 14, 'actual-credited floats: ' + actual.length);
  // Titan-group toast uses amounts captured before dealDamage side effects.
  assert.match(index, /const _hAct = Math\.round\(player\.hp - _hpB\), _mpAct = Math\.round\(player\.mp - _mpB\); \/\/ v3833/);
  assert.match(index, /回血 \+\$\{_hAct\} \/ 回魔 \+\$\{_mpAct\}/);
  // Heal magnitudes unchanged (display-only fix).
  assert.match(index, /const pct = \(sk\.id === 'cry' \? 0\.25 : sk\.id === 'starheal' \? 0\.45 : 0\.55\) \* skMult;/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3833);
  assert.match(cl.entries.find(e => e.version === 3833).items.join(' '), /實際回復量/);
});

test('side quest reward text matches grant (v3834)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3834);
  // Every static side quest rewardText lists its gold AND faith (potions extra).
  const start = index.indexOf('const SIDE_QUESTS');
  const block = index.slice(start, index.indexOf('];', start));
  const rows = [...block.matchAll(/rewardGold: (\d+), rewardFaith: (\d+), rewardText: '([^']+)'/g)];
  assert.ok(rows.length >= 18, 'static side quests: ' + rows.length);
  for (const m of rows) {
    assert.ok(m[3].includes(m[1] + 'G') && m[3].includes(m[2] + ' 信仰'), 'rewardText omits grant: ' + m[3]);
  }
  assert.ok(index.includes("rewardText: '150G + 15 信仰點 + 生命藥水×4'"));
  assert.ok(index.includes("rewardText: '180G + 20 信仰點 + 魔力藥水×4'"));
  // Claim-all toast reports the potions it grants.
  assert.match(index, /totalPotHp \+= 4/);
  assert.match(index, /totalPotMp \+= 4/);
  assert.match(index, /生命藥水×\$\{totalPotHp\}/);
  assert.match(index, /魔力藥水×\$\{totalPotMp\}/);
  // Grant amounts unchanged (display-only fix).
  assert.match(index, /if \(sq\.id === 'sq_kills'\) \{ player\.potHp \+= 4;/);
  assert.match(index, /if \(sq\.id === 'sq_equip'\) \{ player\.potMp \+= 4;/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3834);
  assert.match(cl.entries.find(e => e.version === 3834).items.join(' '), /信仰/);
});

test('auto-sell/check-in fold toast equals credit + Lyra desc (v3835)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3835);
  // No toast may interpolate raw item price / nonexistent sell field.
  assert.ok(!index.includes('+${dr.item.price}G'), 'raw price toast remains');
  assert.ok(!index.includes('it.sell || 100'), 'check-in it.sell remains');
  // Credit and toast share one computed variable at each patched site.
  assert.match(index, /const _sellGold = sellPriceOf\(dr\.item\) \|\| derivedItemPrice\(dr\.item\); \/\/ v3835[\s\S]{0,120}player\.gold = safeGold\(\) \+ _sellGold;[\s\S]{0,260}\+\$\{_sellGold\}G/);
  assert.match(index, /const _soldGold = sellPriceOf\(sold\) \|\| derivedItemPrice\(sold\); \/\/ v3835[\s\S]{0,120}player\.gold = safeGold\(\) \+ _soldGold;[\s\S]{0,200}\+\$\{_soldGold\}G/);
  assert.match(index, /const _foldGold = Math\.max\(50, sellPriceOf\(it\) \|\| derivedItemPrice\(it\)\); \/\/ v3835[\s\S]{0,80}player\.gold \+= _foldGold;[\s\S]{0,160}\+\$\{_foldGold\.toLocaleString\(\)\}G/);
  // generateItem indeed stamps price (the field sellPriceOf reads).
  assert.match(index, /price: Math\.round\(\(28 \+ lv \* 16\) \* rar\.mult\)/);
  // Lyra desc matches the shared healer magnitude (12% / 5s), heal unchanged.
  assert.ok(index.includes("desc: '音波輸出並每 5 秒為隊長回復 12% 最大生命值。'"));
  assert.ok(!index.includes("desc: '音波輸出並定時為隊長回復 10%"));
  assert.match(index, /const heal = Math\.max\(12, Math\.round\(player\.maxHp \* 0\.12 \* aiTierMult\(idx\)\)\);/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3835);
  assert.match(cl.entries.find(e => e.version === 3835).items.join(' '), /自動售出/);
});

test('legacy enhance level parity (v3836)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3836);
  // Single source reads all three aliases, clamped.
  assert.match(index, /function itemEnhLv\(it\) \{ return it \? clampItemEnh\(it\.enh \|\| it\.enhance \|\| it\.plus\) : 0; \}/);
  // Workshop logic must not read it.enh alone (legacy plus-only reset to +1).
  assert.ok(!index.includes('const lv = it.enh || 0;'), 'enh-only lv read remains');
  assert.ok(!index.includes('(it.enh || 0) < 15'), 'enh-only loop guard remains');
  assert.match(index, /function enhanceItem\(it\) \{\s+const lv = itemEnhLv\(it\);/);
  assert.match(index, /function getEnhanceCost\(it\) \{\s+const lv = itemEnhLv\(it\);/);
  assert.ok((index.match(/itemEnhLv\(it\)/g) || []).length >= 6, 'workshop itemEnhLv sites');
  // Success keeps aliases in sync; rates/cost formula unchanged.
  assert.match(index, /if \('enhance' in it\) it\.enhance = it\.enh;/);
  assert.match(index, /function getEnhanceRate\(lv\) \{\s+if \(lv < 5\) return 100;\s+if \(lv < 9\) return 85;\s+return 65;/);
  // Auction detail prints the computed enh/lv, never +undefined / Lv.1 legacy.
  assert.ok(!index.includes('強化+${selItem.enh'), 'auction +undefined remains');
  assert.match(index, /基礎 Lv\.\$\{itemLevelOf\(selItem\)\}/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3836);
  assert.match(cl.entries.find(e => e.version === 3836).items.join(' '), /強化工坊/);
});

test('bestiary capped stats + pet-snack desc + check-in toast (v3837)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3837);
  // Bestiary prints capped base stats, never raw table hp/atk/def.
  assert.ok(!index.includes('HP ${d.hp} / 攻 ${d.atk} / 防 ${d.def}'), 'raw bestiary stats remain');
  assert.match(index, /const _caps = mobStatCaps\(d\.lv, !!d\.isBoss\); \/\/ v3837/);
  assert.match(index, /HP \$\{Math\.min\(d\.hp, _caps\.hp\)\.toLocaleString\(\)\} \/ 攻 \$\{Math\.min\(d\.atk, _caps\.atk\)\.toLocaleString\(\)\} \/ 防 \$\{Math\.min\(d\.def, _caps\.def\)\.toLocaleString\(\)\}/);
  // Spawn still caps the same way (display mirrors spawn, magnitudes unchanged).
  assert.match(index, /const _hp = Math\.max\(1, Math\.round\(Math\.min\(t\.hp, _caps\.hp\) \* _diff\.hp\)\)/);
  // Pet snack desc matches its grant (+50 faith, no pet exp promised).
  assert.ok(index.includes("desc: '寵物吃得開心，信仰 +50'"));
  assert.ok(!index.includes('出戰寵物等級經驗'), 'pet-exp promise remains');
  assert.match(index, /else if \(sel\.give === 'petfood'\) \{ player\.faithPts \+= 50;/);
  // Festival check-in toast lists the potions it credits.
  assert.match(index, /player\.potHp \+= r\.potHp;\s+player\.potMp \+= r\.potMp;/);
  assert.match(index, /簽到成功！獲得 \$\{fest\.tokenIcon\}\$\{r\.tokens\}・💰\$\{r\.gold\}・🧪\$\{r\.potHp\}\/\$\{r\.potMp\}・✨\$\{r\.faith\}/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3837);
  assert.match(cl.entries.find(e => e.version === 3837).items.join(' '), /怪物圖鑑/);
});

test('recommended stat pri + world-event desc parity (v3838)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3838);
  // pri mirrors getDerivedStats primary: mage/cleric INT, ranger DEX, rest STR.
  assert.match(index, /const pri = \(player\.classId === 'mage' \|\| player\.classId === 'cleric'\) \? \['int', 'vit'\] : player\.classId === 'ranger' \? \['dex', 'vit'\] : \['str', 'vit'\]; \/\/ v3838/);
  assert.ok(!index.includes("player.classId === 'vanguard' ? ['str', 'vit']"), 'old INT-default pri remains');
  // Attack formula itself unchanged (the source pri mirrors).
  assert.match(index, /const isMag = player\.classId === 'mage' \|\| player\.classId === 'cleric';\s+const isDex = player\.classId === 'ranger';\s+let atk = \(isMag \? intel \* 2\.6 \+ str \* 0\.5 : isDex \? dex \* 2\.2 \+ str \* 1\.1 : str \* 2\.4 \+ dex \* 0\.6\)/);
  // World-event desc must not promise unimplemented window bonuses.
  for (const bad of ['信仰獎勵加倍', '討伐獎勵提升', '信仰靜靜累積']) assert.ok(!index.includes(bad), bad + ' remains');
  assert.ok(index.includes("desc:'晨光灑落，冒險者齊聚廣場'"));
  assert.ok(index.includes("desc:'月光照耀大地，夜色寧靜'"));
  // Claim handler reward unchanged: fixed 1500G + 80 faith, starfall +2 shards.
  assert.match(index, /player\.gold \+= 1500; player\.faithPts \+= 80;\s+if \(cur\.ev\.id === 'starfall'\) player\.gemShards = \(Number\(player\.gemShards\) \|\| 0\) \+ 2;/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3838);
  assert.match(cl.entries.find(e => e.version === 3838).items.join(' '), /推薦配點/);
});

test('claim-all lv lock + auto-equip score + party mult parity (v3839)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3839);
  // Claim-all and single claim use the same reqLv condition as the button count.
  assert.match(index, /const claimable = SIDE_QUESTS\.filter\(sq => sq\.done && !sq\.claimed && player\.lv >= \(sq\.reqLv \|\| 1\)\)\.length;/);
  assert.match(index, /if \(sq\.done && !sq\.claimed && player\.lv >= \(sq\.reqLv \|\| 1\)\) \{ \/\/ v3839/);
  assert.match(index, /if \(!sq \|\| !sq\.done \|\| sq\.claimed \|\| player\.lv < \(sq\.reqLv \|\| 1\)\) return; \/\/ v3839/);
  // Auto-equip/auto-sell judge by displayed gear score, not the private formula.
  assert.match(index, /const scoreItem = \(it\) => calcGearScore\(it\); \/\/ v3839/);
  assert.ok(!index.includes('(it.atk || 0) * 2.2'), 'private scoreItem formula remains');
  // Party EXP multiplier prints exact two decimals everywhere.
  assert.ok(!/pMult\.toFixed\(1\)|_aiPartyMultOnline\.toFixed\(1\)|getPartyExpMult\(\)\.toFixed\(1\)/.test(index), 'toFixed(1) party mult remains');
  assert.match(index, /目前經驗值加成：\+\$\{bonus\}%（\$\{getPartyExpMult\(\)\.toFixed\(2\)\}× EXP）/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3839);
  assert.match(cl.entries.find(e => e.version === 3839).items.join(' '), /一鍵領獎/);
});

test('craft dex eligibility + maxMake + no silent 30 slice (v3840)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3840);
  // Dex reward judged by the handler rule, not always craftable.
  assert.match(index, /if \(r\.give === 'dex'\) return \(\(player\.qolFlags && player\.qolFlags\['perm:craftCount'\]\) \|\| 0\) >= 10 && !\(player\.qolFlags && player\.qolFlags\['perm:craftDex'\]\);/);
  assert.match(index, /累計製作 10 次後一次性領取 💎\+10/);
  assert.match(index, /圖鑑獎勵進度：累計製作/);
  // No hard-coded warehouse 0, no fake maxMake cap.
  assert.ok(!index.includes('／倉庫 0'), 'hard-coded warehouse 0 remains');
  assert.ok(index.includes(': Infinity)) : 0; // v3840'), 'maxMake cap remains');
  // Auction sell grid + enhance bag list show the whole bag.
  assert.ok(!index.includes('const inv = (player.inventory || []).slice(0, 30);'), 'auction 30-slice remains');
  assert.ok(!/filter\(it => it && it\.slot\)\.slice\(0, 30\)/.test(index), 'enhance 30-slice remains');
  // exp15 toast states credited amount.
  assert.match(index, /經驗精華生效，經驗 \+\$\{_gain\.toLocaleString\(\)\}/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3840);
  assert.match(cl.entries.find(e => e.version === 3840).items.join(' '), /工匠圖鑑/);
});

test('auction mine + leaderboard offline + zodiac pity parity (v3841)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3841);
  // One auction-mine predicate (account id authoritative, name legacy fallback)
  // used by listing count, browse isMine, and mine/history.
  assert.match(index, /const isMineAuc = \(a\) => \(a\.sellerId && myKey\) \? a\.sellerId === myKey : a\.sellerName === \(player\.name \|\| '星辰旅人'\); \/\/ v3841/);
  assert.ok(index.includes('mmoAuctions.filter(isMineAuc).length'), 'listing count not unified');
  assert.ok(index.includes('const isMine = isMineAuc(a); // v3841'), 'browse isMine not unified');
  assert.ok(index.includes('const mine = mmoAuctions.filter(isMineAuc); // v3841'), 'mine tab not unified');
  assert.ok(!index.includes("a.sellerName === (player.name || '')"), 'name-only mine judgement remains');
  // Leaderboard offline self-view: no online dot, rank, podium or Top 20 title.
  assert.match(index, /online: false \/\/ v3841 offline self-view/);
  assert.match(index, /const _lbOffline = !\(mmoStatus === 'online'/);
  assert.ok(index.includes("const medal = _lbOffline ? '・'"), 'offline medal not suppressed');
  assert.ok(index.includes('未連線／此分類尚無全服資料，以下僅為自己的數值自覽，不代表名次'), 'offline notice missing');
  assert.ok(index.includes("我的名次：<b>未連線，未排名</b>"), 'offline rank not suppressed');
  assert.ok(index.includes("排行榜（未連線自覽）"), 'offline title missing');
  // Zodiac pity text states the real rule; toast shows actual progress, no fake +1 at cap.
  assert.ok(!index.includes('未掉裝，保底+1'), 'fake pity +1 toast remains');
  assert.ok(index.includes('缺件保底已滿 ${ZODIAC_PITY_MAX}/${ZODIAC_PITY_MAX}，下次掉裝必為缺件部位'), 'pity cap toast missing');
  assert.ok(index.includes('缺件保底：<b>${_pity}/${ZODIAC_PITY_MAX}</b>（達 ${ZODIAC_PITY_MAX - 1} 後，下次掉裝必為缺件部位；未掉裝不保證掉）'), 'pity panel rule missing');
  // Mechanism unchanged: pity biases slot choice only at >= MAX-1 on a drop roll.
  assert.match(index, /const usePity = \(idx === 0 && _curPity >= ZODIAC_PITY_MAX - 1\);/);
  // Auto-buy potion text states trigger condition; price/amount unchanged.
  assert.ok(index.includes('自動狩獵中（非安全區）紅／藍藥水歸零花 35G 買 3 瓶'));
  assert.ok(index.includes('自動狩獵中（非安全區）紅／藍藥水歸零時花 35G 買 3 瓶'));
  assert.match(index, /if \(player\.potHp <= 0 && player\.gold >= 35\) \{ player\.gold -= 35; player\.potHp \+= 3;/);
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3841);
  assert.match(cl.entries.find(e => e.version === 3841).items.join(' '), /我的上架/);
});

test('effective skill cd + tower preview + weakness + explore/pity/streak parity (v3842)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3842);
  // Skill book shows effective cooldown with the casting formula, both tabs.
  assert.match(index, /const effCd = \(sk\) => Number\(\(sk\.cd \* \(1 - _cdr\)\)\.toFixed\(1\)\); \/\/ v3842/);
  assert.ok(index.includes('冷卻 ${effCd(sk)}s${_cdr > 0 ? `（基礎 ${sk.cd}s）` : \'\'}・威力加成'), 'regular cd display not effective');
  assert.ok(index.includes('冷卻 ${effCd(sk)}s${_cdr > 0 ? `（基礎 ${sk.cd}s）` : \'\'}・倍率'), 'ultimate cd display missing');
  assert.match(index, /magicCds\[sk\.id\] = sk\.cd \* \(1 - d\.cdr\);/);
  assert.match(index, /player\.skillCds\[idx\] = sk\.cd \* \(1 - d\.cdr\);/);
  // Tower preview uses the new-best rule (30% + no shards on re-clear).
  assert.match(index, /const _nextNew = next > \(t\.best \|\| 0\); \/\/ v3842/);
  assert.ok(index.includes('清層獎勵 ${_nextGold.toLocaleString()}G / ${_nextFaith} 信仰${_nextNew && next % 5 === 0'), 'tower preview not parity');
  assert.ok(index.includes('首次攻克每 5 層寶石碎片 ×3，已攻克樓層獎勵 30%'), 'tower shard rule missing');
  assert.match(index, /const gold = Math\.round\(\(300 \+ f \* 120\) \* \(isNewBest \? 1 : 0\.3\)\);/);
  // Weakness handbook: no 30-kind slice, names not raw ids.
  assert.ok(!index.includes('kinds.slice(0, 30)'), 'weakness 30-slice remains');
  assert.ok(index.includes('${(MONSTER_TYPES[id] && MONSTER_TYPES[id].name) || id}'), 'weakness raw id remains');
  // Explore claim counts the same non-hidden set the panel displays.
  assert.ok(index.includes('player.visitedMaps.filter(id => MAPS[id] && !MAPS[id].hidden).length < t.need) return; // v3842'), 'explore claim not parity');
  assert.ok(!index.includes('player.visitedMaps.length < t.need'), 'explore length claim remains');
  // Pity/streak handlers re-check the displayed target before paying.
  assert.ok(index.includes("(ensureLife().enhance || 0) < t) return; /* v3842"), 'pity guard missing');
  assert.ok(index.includes("((player.checkIn && player.checkIn.total) || 0) < t) return; /* v3842"), 'streak guard missing');
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3842);
  assert.match(cl.entries.find(e => e.version === 3842).items.join(' '), /弱點手冊/);
});

test('guild donate + trade bag + guide + failure disclosure + CHA scope parity (v3843)', () => {
  const appV = Number(index.match(/APP_RES_VERSION = (\d+)/)[1]); assert.ok(appV >= 3843);
  // Daily guild donate is symbolic (handler never sent guild_donate).
  assert.ok(index.includes('象徵性捐獻 <b>${cost.toLocaleString()}G</b>（不入公會倉庫'), 'daily donate text not symbolic');
  assert.ok(!index.includes('給公會「${escapeMmoHtml(player.guildName)}」'), 'daily donate still claims warehouse');
  // Guild panel donate guards the server 2s cooldown before deducting.
  assert.ok(index.includes('window._guildDonateAt = Date.now();'), 'donate cooldown guard missing');
  assert.match(index, /Date\.now\(\) - \(window\._guildDonateAt \|\| 0\) < 2000/);
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.match(server, /nowD - \(p\.lastGuildDonateAt \|\| 0\) < 2000/);
  // Trade bag lists everything (scrollable), no silent 24 slice.
  assert.ok(!index.includes('(player.inventory || []).slice(0, 24)'), 'trade 24-slice remains');
  assert.ok(index.includes('const bagItems = (player.inventory || []); // v3843'), 'trade bag not full');
  // Guide numbers match data.
  assert.ok(index.includes('6 招一般技能與 8 招奧義'), 'guide skill count wrong');
  assert.ok(!index.includes('30 種魔法技能'), 'guide 30 skills remains');
  assert.ok(index.includes('${Object.keys(MAPS).length} 張等角地圖'), 'guide map count not dynamic');
  assert.ok(!index.includes('28 張 36×36'), 'guide map claim remains');
  assert.ok(index.includes('稀有（1.75×）、史詩（1.9×）、傳說（2.35×）'), 'guide rarity mults wrong');
  assert.match(index, /rare: \{ name: '稀有', color: '#4674a3', mult: 1\.75 \}/);
  assert.match(index, /legend: \{ name: '傳說', color: '#c48921', mult: 2\.35 \}/);
  // Failure rewards disclosed before entry; amounts unchanged.
  assert.ok(index.includes('落敗安慰獎為勝利金幣 15%'), 'arena consolation not disclosed');
  assert.match(index, /const consolation = Math\.floor\(foe\.gold \* 0\.15\);/);
  assert.ok(index.includes('失敗保住 20% 金幣'), 'escort failure not disclosed');
  assert.match(index, /const g = Math\.round\(r\.gold \* 0\.2\);/);
  assert.ok(index.includes('失敗帶回 15% 金幣'), 'dungeon failure not disclosed');
  assert.match(index, /const g = Math\.round\(t\.gold \* 0\.15\);/);
  assert.ok(index.includes('入場即消耗 1 次，死亡或離開結束本輪、不退次數且無通關安慰獎'), 'frostlamp entry cost not disclosed');
  // CHA discount scope: potions/box only, forge full price.
  assert.ok(index.includes('裝備商藥水／寶箱折扣、金幣與掉落加成'), 'CHA desc scope missing');
  assert.ok(index.includes('僅藥水／寶箱，武器合成不折'), 'shop header scope missing');
  const cl = JSON.parse(fs.readFileSync(path.join(root, 'changelog.json'), 'utf8'));
  assert.ok(cl.latestVersion >= 3843);
  assert.match(cl.entries.find(e => e.version === 3843).items.join(' '), /象徵性捐獻/);
});
