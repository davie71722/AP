/**
 * 竹縣大傷後送小幫手：Google Apps Script 後端（免費版，不需 Google 地圖金鑰）
 *
 * 提供：
 *  - 網頁：doGet 回傳 index.html（整個 App 放在 GAS 上時）
 *  - 地圖服務：api(req) ／ doPost
 *      { search: "竹北全聯" }               → { places: [{ name, address, lat, lng }] }
 *      { address: "竹北市光明五街295號" }    → { lat, lng, label }
 *      { resolve: "https://maps.app.goo.gl/…" } → { url }
 *      { origins: [{lat,lng}], destinations: [{lat,lng}] } → [{ originIndex, destinationIndex, duration: "123s", condition }]
 *  - 稽核軌跡：{ audit: [{ at, name, ip, device, action, detail }] } → 寫入 Google 試算表永久保存
 *      第一次使用請在編輯器執行 setupAudit() 授權並建立試算表（ID 存在指令碼屬性 AUDIT_SHEET_ID）
 *  - 交接／多人同步：{ sync: 'create' | 'get' | 'put', room, key, rev, state }
 *      資料存在 CacheService（每次讀寫自動延長，6 小時無人使用才失效），以版本號避免互相覆蓋，
 *      合併（單一病人／車輛欄位以較新者為準）在 App 端完成。
 *
 * 使用 GAS 內建 Maps 服務與 UrlFetchApp，有每日額度：
 *  - 結果暫存在 CacheService（車程、地點各 6 小時，多支手機共用），重複查詢不再耗用額度
 *  - 額度用完時回傳錯誤，App 會自動改用離線估算
 *
 * 選用：在「專案設定 → 指令碼屬性」新增 TOKEN，App 端 VITE_MAP_TOKEN 設相同值，
 * 未帶正確 TOKEN 的請求一律拒絕（降低網址外流被濫用的機會）。
 */

var ROUTE_CACHE_SEC = 21600; // 車程暫存 6 小時（CacheService 上限）；同一地點不重複耗用每日額度
var ROUTE_NULL_SEC = 600; // 查無路線只暫存 10 分鐘
var PLACE_CACHE_SEC = 21600; // 地點暫存 6 小時（CacheService 上限）
var MAX_ELEMENTS = 60; // 單次車程查詢上限（現場→24 家醫院約 24 筆）
// 搜尋範圍：新竹縣市及周邊（桃園南部、苗栗北部）
var BOUNDS = { south: 24.45, west: 120.6, north: 25.1, east: 121.45 };

function doGet() {
  try {
    return HtmlService.createHtmlOutputFromFile('index')
      .setTitle('竹縣大傷後送小幫手')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
  } catch (err) {
    // 只當地圖服務使用（App 放在其他網站）時沒有 index.html
    return ContentService.createTextOutput(JSON.stringify({ ok: true, service: 'zhuxian-mci-map' })).setMimeType(
      ContentService.MimeType.JSON,
    );
  }
}

function doPost(e) {
  var body = e && e.postData ? e.postData.contents : '';
  return ContentService.createTextOutput(api(body)).setMimeType(ContentService.MimeType.JSON);
}

/** App 呼叫入口（google.script.run.api 或 doPost），一律回傳 JSON 字串 */
function api(reqText) {
  var req;
  try {
    req = typeof reqText === 'string' ? JSON.parse(reqText) : reqText;
  } catch (err) {
    return JSON.stringify({ error: 'bad_json' });
  }
  var token = PropertiesService.getScriptProperties().getProperty('TOKEN');
  if (token && req.token !== token) return JSON.stringify({ error: 'unauthorized' });
  try {
    // 健康檢查：稽核與同步備份是否已授權可用（只回傳是否可用，不回傳網址）
    if (req.health) return JSON.stringify(health_());
    if (req.ping) return JSON.stringify({ ok: true });
    if (typeof req.roster === 'string') return JSON.stringify(roster_(req.roster));
    if (typeof req.search === 'string') return JSON.stringify({ places: search_(req.search) });
    if (typeof req.address === 'string') {
      var p = search_(req.address)[0];
      return JSON.stringify(p ? { lat: p.lat, lng: p.lng, label: p.address } : { error: 'NOT_FOUND' });
    }
    if (typeof req.resolve === 'string') return JSON.stringify({ url: resolve_(req.resolve) });
    if (req.origins && req.destinations) return JSON.stringify(matrix_(req.origins, req.destinations, !!req.fresh));
    if (typeof req.sync === 'string') return JSON.stringify(sync_(req));
    if (Array.isArray(req.audit)) return JSON.stringify(audit_(req.audit));
    return JSON.stringify({ error: 'unknown_request' });
  } catch (err) {
    return JSON.stringify({ error: String((err && err.message) || err) });
  }
}

// ---------- 稽核軌跡（Audit Log） ----------
var AUDIT_HEADERS = ['操作時間', '伺服器收到時間', '操作者姓名', '連線 IP', '裝置識別碼', '動作', '內容'];

/** 開啟（或第一次建立）稽核試算表 */
function auditSheet_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('AUDIT_SHEET_ID');
  var ss = id ? SpreadsheetApp.openById(id) : null;
  if (!ss) {
    ss = SpreadsheetApp.create('竹縣大傷後送小幫手｜稽核紀錄');
    props.setProperty('AUDIT_SHEET_ID', ss.getId());
    var first = ss.getSheets()[0];
    first.setName('稽核紀錄');
    first.appendRow(AUDIT_HEADERS);
    first.setFrozenRows(1);
  }
  return ss.getSheets()[0];
}

/** 避免內容被試算表當成公式 */
function cell_(v, max) {
  var t = String(v == null ? '' : v).slice(0, max);
  return /^[=+\-@]/.test(t) ? "'" + t : t;
}

function audit_(rows) {
  if (!rows.length) return { ok: true };
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sh = auditSheet_();
    var now = new Date();
    var values = rows.slice(0, 200).map(function (r) {
      return [
        new Date(Number(r.at) || now.getTime()),
        now,
        cell_(r.name, 40),
        cell_(r.ip, 60),
        cell_(r.device, 40),
        cell_(r.action, 40),
        cell_(r.detail, 500),
      ];
    });
    sh.getRange(sh.getLastRow() + 1, 1, values.length, AUDIT_HEADERS.length).setValues(values);
  } finally {
    lock.releaseLock();
  }
  return { ok: true };
}

/** 第一次使用：在編輯器選這個函式按「執行」，授權後建立稽核試算表，網址顯示在執行記錄 */
function setupAudit() {
  var sh = auditSheet_();
  Logger.log('稽核紀錄試算表：' + sh.getParent().getUrl());
}

/** 地址、店家、地標 → 最多 5 個候選地點 */
function search_(q) {
  q = String(q).slice(0, 200).trim();
  if (!q) return [];
  var cache = CacheService.getScriptCache();
  var key = 'g:' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, q, Utilities.Charset.UTF_8));
  var hit = cache.get(key);
  if (hit) return JSON.parse(hit);
  var r = Maps.newGeocoder()
    .setRegion('tw')
    .setLanguage('zh-TW')
    .setBounds(BOUNDS.south, BOUNDS.west, BOUNDS.north, BOUNDS.east)
    .geocode(q);
  var results = (r && r.results) || [];
  var places = results.slice(0, 5).map(function (x) {
    var types = x.types || [];
    var poi = types.indexOf('point_of_interest') >= 0 || types.indexOf('establishment') >= 0;
    // 只對到鄉鎮、村里等行政區或概略位置（沒有真的找到該地標）
    var area =
      types.indexOf('political') >= 0 ||
      types.indexOf('locality') >= 0 ||
      types.indexOf('administrative_area_level_3') >= 0 ||
      types.indexOf('administrative_area_level_4') >= 0;
    var approximate = area || (x.geometry && x.geometry.location_type === 'APPROXIMATE');
    var name = poi && x.address_components && x.address_components[0] ? x.address_components[0].long_name : q;
    return {
      name: name,
      address: x.formatted_address || '',
      lat: x.geometry.location.lat,
      lng: x.geometry.location.lng,
      approximate: !!approximate,
    };
  });
  cache.put(key, JSON.stringify(places), PLACE_CACHE_SEC);
  return places;
}

/** Google 地圖短網址 → 完整網址（只接受 Google 地圖網域） */
function resolve_(url) {
  if (!/^https:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps)\//.test(url)) throw new Error('unsupported_url');
  for (var i = 0; i < 5; i++) {
    var res = UrlFetchApp.fetch(url, { followRedirects: false, muteHttpExceptions: true });
    var h = res.getAllHeaders();
    var loc = h.Location || h.location;
    if (!loc) break;
    url = /^https?:\/\//.test(loc) ? loc : url.replace(/^(https?:\/\/[^/]+).*$/, '$1') + loc;
  }
  return url;
}

/** fresh：使用者要求重查，略過暫存。
 *  車程矩陣：逐一查行車路線（含即時路況時用 duration_in_traffic） */
function matrix_(origins, destinations, fresh) {
  if (origins.length * destinations.length > MAX_ELEMENTS) throw new Error('too_many_elements');
  var cache = CacheService.getScriptCache();
  var out = [];
  for (var i = 0; i < origins.length; i++) {
    for (var j = 0; j < destinations.length; j++) {
      var o = origins[i];
      var d = destinations[j];
      var key = 'r3:' + o.lat.toFixed(3) + ',' + o.lng.toFixed(3) + '>' + d.lat.toFixed(3) + ',' + d.lng.toFixed(3);
      var c = fresh ? null : cache.get(key);
      var r;
      if (c !== null) {
        r = c === '' ? null : JSON.parse(c);
      } else {
        r = route_(o, d);
        if (r) r.at = Date.now(); // 查詢時間：讓手機顯示實際查詢時間，不把暫存當成剛查到
        cache.put(key, r === null ? '' : JSON.stringify(r), r === null ? ROUTE_NULL_SEC : ROUTE_CACHE_SEC);
      }
      if (r === null) {
        out.push({ originIndex: i, destinationIndex: j, condition: 'ROUTE_NOT_FOUND' });
      } else {
        var el = { originIndex: i, destinationIndex: j, duration: r.sec + 's', distanceMeters: r.meters, at: r.at, condition: 'ROUTE_EXISTS' };
        if (r.staticSec !== null) el.staticDuration = r.staticSec + 's';
        out.push(el);
      }
    }
  }
  return out;
}

function route_(o, d) {
  var r = Maps.newDirectionFinder()
    .setOrigin(o.lat, o.lng)
    .setDestination(d.lat, d.lng)
    .setMode(Maps.DirectionFinder.Mode.DRIVING)
    .setDepart(new Date())
    .setLanguage('zh-TW')
    .setRegion('tw')
    .getDirections();
  var leg = r && r.routes && r.routes[0] && r.routes[0].legs && r.routes[0].legs[0];
  if (!leg || !leg.duration) return null;
  var traffic = leg.duration_in_traffic ? leg.duration_in_traffic.value : null;
  return {
    sec: traffic !== null ? traffic : leg.duration.value, // 含路況（有的話）
    staticSec: traffic !== null ? leg.duration.value : null, // 不含路況（有路況資料時才回傳）
    meters: leg.distance ? leg.distance.value : null,
  };
}

/** 部署前在編輯器執行一次：授權並確認地圖服務可用 */
function test() {
  Logger.log(api(JSON.stringify({ search: '東元綜合醫院 竹北' })));
  Logger.log(api(JSON.stringify({ origins: [{ lat: 24.839, lng: 121.004 }], destinations: [{ lat: 24.8275, lng: 121.0128 }] })));
}

// ---------------- 交接／多人同步 ----------------
var ROOM_SEC = 21600; // CacheService 上限 6 小時；有人在用就會一直延長
var CHUNK = 25000; // 每段字元數（中文 UTF-8 約 3 bytes，單筆上限 100KB）

function rid_(n) {
  var a = 'abcdefghijkmnpqrstuvwxyz23456789';
  var s = '';
  for (var i = 0; i < n; i++) s += a.charAt(Math.floor(Math.random() * a.length));
  return s;
}

// ---- 永久保存（D16）：CacheService 不保證資料存在，另存一份到稽核試算表的「同步備份」工作表 ----
// 用同一份試算表（不增加新的 Google 權限）；未授權時忽略，同步照常使用快取。
var BACKUP_SHEET = '同步備份';
var BACKUP_EVERY_MS = 30000; // 每個房間最多 30 秒寫一次
var CELL_CHUNK = 40000; // 試算表單格上限 50,000 字元

function backupSheet_() {
  var ss = auditSheet_().getParent();
  var sh = ss.getSheetByName(BACKUP_SHEET);
  if (!sh) {
    sh = ss.insertSheet(BACKUP_SHEET);
    sh.appendRow(['房號', '版本資訊', '更新時間', '資料…']);
    sh.setFrozenRows(1);
  }
  return sh;
}

/** 房間存入試算表（每格前加 ~，避免被當成公式） */
function roomBackup_(room, meta, text) {
  try {
    var sh = backupSheet_();
    var props = PropertiesService.getScriptProperties();
    var key = 'roomrow:' + room;
    var row = Number(props.getProperty(key)) || 0;
    if (!row) {
      row = sh.getLastRow() + 1;
      props.setProperty(key, String(row));
    }
    var n = Math.max(1, Math.ceil(text.length / CELL_CHUNK));
    var values = [room, JSON.stringify({ editKey: meta.editKey, viewKey: meta.viewKey, rev: meta.rev, n: n }), new Date()];
    for (var i = 0; i < n; i++) values.push('~' + text.slice(i * CELL_CHUNK, (i + 1) * CELL_CHUNK));
    if (sh.getMaxColumns() < values.length) sh.insertColumnsAfter(sh.getMaxColumns(), values.length - sh.getMaxColumns());
    sh.getRange(row, 1, 1, sh.getMaxColumns()).clearContent();
    sh.getRange(row, 1, 1, values.length).setValues([values]);
    return true;
  } catch (e) {
    return false;
  }
}

/** 快取失效時從試算表還原 */
function roomRestore_(cache, room) {
  try {
    var row = Number(PropertiesService.getScriptProperties().getProperty('roomrow:' + room)) || 0;
    if (!row) return null;
    var sh = backupSheet_();
    var v = sh.getRange(row, 1, 1, sh.getMaxColumns()).getValues()[0];
    if (String(v[0]) !== room) return null;
    var meta = JSON.parse(v[1]);
    var text = '';
    for (var i = 0; i < meta.n; i++) text += String(v[3 + i] || '').replace(/^~/, '');
    meta.persisted = Date.now();
    roomSave_(cache, room, meta, text, true);
    meta.state = text;
    return meta;
  } catch (e) {
    return null;
  }
}

function roomLoad_(cache, room) {
  var m = cache.get('room:' + room);
  if (!m) return roomRestore_(cache, room);
  var meta = JSON.parse(m);
  var keys = [];
  for (var i = 0; i < meta.n; i++) keys.push('room:' + room + ':' + i);
  var parts = cache.getAll(keys);
  var text = '';
  for (var j = 0; j < keys.length; j++) {
    if (parts[keys[j]] === undefined || parts[keys[j]] === null) return roomRestore_(cache, room);
    text += parts[keys[j]];
  }
  meta.state = text;
  return meta;
}

/** 存入快取；每 30 秒（或 force）另存一份到試算表 */
function roomSave_(cache, room, meta, text, skipBackup) {
  var put = {};
  var n = Math.max(1, Math.ceil(text.length / CHUNK));
  var persisted = meta.persisted || 0;
  if (!skipBackup && Date.now() - persisted > BACKUP_EVERY_MS && roomBackup_(room, meta, text)) persisted = Date.now();
  for (var i = 0; i < n; i++) put['room:' + room + ':' + i] = text.slice(i * CHUNK, (i + 1) * CHUNK);
  put['room:' + room] = JSON.stringify({ editKey: meta.editKey, viewKey: meta.viewKey, rev: meta.rev, n: n, saved: Date.now(), persisted: persisted, h: digest_(text) });
  cache.putAll(put, ROOM_SEC);
}

function health_() {
  var out = { audit: false, backup: false, backupRows: 0 };
  // 擁有者是否已授權全部權限；未授權時附上 Google 授權網址（擁有者打開按「允許」即可）
  try {
    var info = ScriptApp.getAuthorizationInfo(ScriptApp.AuthMode.FULL);
    out.authRequired = info.getAuthorizationStatus() === ScriptApp.AuthorizationStatus.REQUIRED;
    if (out.authRequired) out.authUrl = info.getAuthorizationUrl();
  } catch (e) {}
  try {
    auditSheet_();
    out.audit = true;
  } catch (e) {
    // 只回傳錯誤類型的前段文字，方便判斷是否尚未授權
    out.reason = String((e && e.message) || e).slice(0, 120);
  }
  try {
    var sh = auditSheet_().getParent().getSheetByName(BACKUP_SHEET);
    if (sh) {
      out.backup = true;
      out.backupRows = Math.max(0, sh.getLastRow() - 1);
    }
  } catch (e) {}
  return out;
}

/** 第一次使用永久保存：在編輯器執行一次（與 setupAudit 同一份試算表） */
function setupSync() {
  Logger.log('同步備份工作表：' + backupSheet_().getParent().getUrl());
}

/**
 * 唯讀觀看者：回傳前遮蔽病人的傷勢、處置、註解、標籤、病人紀錄與個案備註（只保留回報需要的資料）。
 * 欄位與 src/sync/redact.ts 一致。
 */
var VIEW_HIDDEN_ = ['note', 'wounds', 'trauma', 'history', 'injury', 'personal', 'tags', 'triageTagNo', 'reassessedAt', 'readyAt'];
function viewRedact_(state) {
  var ps = (state && state.patients) || {};
  for (var id in ps) {
    var v = ps[id] && ps[id].v;
    if (!v) continue;
    for (var i = 0; i < VIEW_HIDDEN_.length; i++) delete v[VIEW_HIDDEN_[i]];
    v.tags = [];
    v.history = [];
  }
  // 唯讀者不需要知道操作人員名單
  if (state && state.incident) {
    delete state.incident.operators;
    delete state.incident.settingsSaved;
  }
  return state;
}

/** 內容雜湊：不加鎖讀取時確認各段來自同一版本 */
function digest_(text) {
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, text, Utilities.Charset.UTF_8));
}

/**
 * 查詢（get）不加鎖：多數查詢版本未變，只讀一筆版本資訊即可回覆；有新版本時讀各段並驗證雜湊。
 * 讀不到、雜湊不符或需要延長保存時回傳 null，改走加鎖流程。避免觀看者的查詢和送出排隊。
 */
function syncGetFast_(cache, req, url) {
  var m = cache.get('room:' + req.room);
  if (!m) return null;
  var meta = JSON.parse(m);
  if (!meta.h || Date.now() - (meta.saved || 0) > 1800000) return null;
  var role = req.key === meta.editKey ? 'edit' : req.key === meta.viewKey ? 'view' : '';
  if (!role) return { error: 'bad_key' };
  var keys = role === 'edit' ? { editKey: meta.editKey, viewKey: meta.viewKey } : {};
  if (req.rev === meta.rev) return { rev: meta.rev, role: role, url: url, keys: keys };
  var ks = [];
  for (var i = 0; i < meta.n; i++) ks.push('room:' + req.room + ':' + i);
  var parts = cache.getAll(ks);
  var text = '';
  for (var j = 0; j < ks.length; j++) {
    if (parts[ks[j]] === undefined || parts[ks[j]] === null) return null;
    text += parts[ks[j]];
  }
  if (digest_(text) !== meta.h) return null;
  var st = JSON.parse(text);
  return { rev: meta.rev, role: role, url: url, keys: keys, state: role === 'view' ? viewRedact_(st) : st };
}

function sync_(req) {
  var cache = CacheService.getScriptCache();
  var url = '';
  try {
    url = ScriptApp.getService().getUrl();
  } catch (e) {}
  if (req.sync === 'create') {
    var room = rid_(8);
    var meta = { editKey: rid_(10), viewKey: rid_(10), rev: 1 };
    roomSave_(cache, room, meta, JSON.stringify(req.state || {}));
    return { room: room, editKey: meta.editKey, viewKey: meta.viewKey, rev: 1, role: 'edit', url: url };
  }
  var room = String(req.room || '');
  if (req.sync === 'get') {
    var fast = syncGetFast_(cache, { room: room, key: req.key, rev: req.rev }, url);
    if (fast) return fast;
  }
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var cur = roomLoad_(cache, room);
    if (!cur) return { error: 'room_not_found' };
    var role = req.key === cur.editKey ? 'edit' : req.key === cur.viewKey ? 'view' : '';
    if (!role) return { error: 'bad_key' };
    var keys = role === 'edit' ? { editKey: cur.editKey, viewKey: cur.viewKey } : {};
    if (req.sync === 'get') {
      // 有人在看就延長保存
      if (Date.now() - (cur.saved || 0) > 1800000) roomSave_(cache, room, cur, cur.state);
      if (req.rev === cur.rev) return { rev: cur.rev, role: role, url: url, keys: keys };
      var st = JSON.parse(cur.state);
      return { rev: cur.rev, role: role, url: url, keys: keys, state: role === 'view' ? viewRedact_(st) : st };
    }
    if (req.sync === 'put') {
      if (role !== 'edit') return { error: 'read_only' };
      // 版本不符：回傳最新狀態，由 App 合併後重送
      if (req.rev !== cur.rev) return { conflict: true, rev: cur.rev, role: role, state: JSON.parse(cur.state) };
      cur.rev += 1;
      roomSave_(cache, room, cur, JSON.stringify(req.state || {}));
      return { rev: cur.rev, role: role };
    }
    return { error: 'unknown_sync' };
  } finally {
    lock.releaseLock();
  }
}

// ---------------- 指導醫師名冊 ----------------
// 名冊放在擁有者的 Google 試算表（「名冊」分頁），密碼在「設定」分頁 B1；
// 電話等個資不放在程式碼（程式碼公開）。指令碼屬性 ROSTER_SHEET_ID 可改用其他試算表。
var ROSTER_SHEET_ID = '1A0Gf6P_htNo4hPH0Hn1u65r-LHnkKH76caqXu9ULzP4';
var ROSTER_FAIL_MAX = 20; // 10 分鐘內密碼錯誤超過此次數即暫停查詢（防猜測）

function roster_(code) {
  var cache = CacheService.getScriptCache();
  var fails = Number(cache.get('roster:fail') || 0);
  if (fails >= ROSTER_FAIL_MAX) return { error: 'locked' };
  var id = PropertiesService.getScriptProperties().getProperty('ROSTER_SHEET_ID') || ROSTER_SHEET_ID;
  var ss;
  try {
    ss = SpreadsheetApp.openById(id);
  } catch (e) {
    return { error: 'roster_unavailable' };
  }
  var cfg = ss.getSheetByName('設定');
  var want = cfg ? String(cfg.getRange('B1').getValue()).trim().toLowerCase() : '';
  if (!want || String(code || '').trim().toLowerCase() !== want) {
    cache.put('roster:fail', String(fails + 1), 600);
    return { error: 'bad_code' };
  }
  var sh = ss.getSheetByName('名冊');
  if (!sh || sh.getLastRow() < 2) return { items: [], at: Date.now() };
  var rows = sh.getRange(2, 1, sh.getLastRow() - 1, 8).getDisplayValues();
  var items = [];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (!String(r[1]).trim() || String(r[7]).trim() === '否') continue;
    items.push({ cat: r[0], name: r[1], title: r[2], org: r[3], area: r[4], phone: r[5], note: r[6] });
  }
  return { items: items, at: Date.now() };
}
