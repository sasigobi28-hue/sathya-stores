/**
 * Sathya Stores — Staff Orders backend (Google Apps Script)
 * Paste this whole file into: Google Sheet → Extensions → Apps Script → Code.gs
 * Then: Deploy → New deployment → Web app → Execute as: Me, Who has access: Anyone → Deploy.
 * Copy the Web app URL into Admin → Staff → Setup.
 *
 * Sheets created automatically: Staff, Orders.
 * Staff passwords are stored only as salted SHA-256 hashes.
 * A staff login is valid only for the day it was made (Asia/Kolkata) — next day they log in again.
 */
var TZ = 'Asia/Kolkata';
var STAFF_HDR = ['id', 'name', 'phone', 'salt', 'hash', 'active', 'created', 'updated'];
var ORDER_HDR = ['id', 'clientId', 'staffId', 'staffName', 'createdAt', 'orderDate', 'deliveryDate', 'assignedTo',
  'shop', 'shopPhone', 'area', 'address', 'items', 'itemCount', 'total', 'note', 'status', 'payMode', 'paid', 'deliveredAt', 'deliveredBy', 'deliveryNote', 'lat', 'lng'];

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Sathya Staff')
    .addItem('Set / change admin key', 'menuSetAdminKey')
    .addToUi();
}
function menuSetAdminKey() {
  var ui = SpreadsheetApp.getUi();
  var r = ui.prompt('Admin key', 'Type a new admin key (at least 6 characters). You will type the same key in Admin → Staff.', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  var k = String(r.getResponseText() || '').trim();
  if (k.length < 6) { ui.alert('Too short — use at least 6 characters.'); return; }
  props_().setProperty('ADMIN_KEY', k);
  ui.alert('Admin key saved.');
}

function doGet() { return out_({ ok: true, app: 'sathya-staff', today: today_() }); }

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    var b = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var res = route_(b);
    res.ok = true; res.today = today_();
    return out_(res);
  } catch (err) {
    return out_({ ok: false, error: String((err && err.message) || err) });
  } finally {
    try { lock.releaseLock(); } catch (x) {}
  }
}

function route_(b) {
  var a = String(b.action || '');
  // ---------- staff ----------
  if (a === 'login') return login_(b);
  if (a === 'myDay') return myDay_(auth_(b));
  if (a === 'saveOrder') return saveOrder_(auth_(b), b.order || {});
  if (a === 'deliver') return deliver_(auth_(b), b);
  // ---------- admin ----------
  if (a === 'adminCheck') { admin_(b); return { admin: true }; }
  if (a === 'staffList') { admin_(b); return { staff: staffRows_().map(publicStaff_) }; }
  if (a === 'staffAdd') { admin_(b); return staffAdd_(b); }
  if (a === 'staffReset') { admin_(b); return staffReset_(b); }
  if (a === 'staffActive') { admin_(b); return staffActive_(b); }
  if (a === 'staffDelete') { admin_(b); return staffDelete_(b); }
  if (a === 'orders') { admin_(b); return { orders: ordersBetween_(b.from, b.to) }; }
  if (a === 'assign') { admin_(b); return assign_(b); }
  if (a === 'orderStatus') { admin_(b); return orderStatus_(b); }
  throw new Error('Unknown action');
}

// ---------------- helpers ----------------
function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function props_() { return PropertiesService.getScriptProperties(); }
function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }
function sheet_(name, hdr) {
  var s = ss_().getSheetByName(name);
  if (!s) { s = ss_().insertSheet(name); s.appendRow(hdr); s.setFrozenRows(1); }
  return s;
}
function today_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'); }
function nowIso_() { return Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd'T'HH:mm:ss"); }
function b64_(bytes) { return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/, ''); }
function sha_(s) { return b64_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8)); }
function secret_() {
  var p = props_(), s = p.getProperty('TOKEN_SECRET');
  if (!s) { s = Utilities.getUuid() + Utilities.getUuid(); p.setProperty('TOKEN_SECRET', s); }
  return s;
}
function sign_(id, day) { return b64_(Utilities.computeHmacSha256Signature(id + '|' + day, secret_())).slice(0, 32); }
function cleanId_(id) { return String(id || '').trim().toLowerCase(); }

function rows_(s, hdr) {
  var v = s.getDataRange().getValues(), out = [];
  for (var i = 1; i < v.length; i++) {
    if (v[i].join('') === '') continue;
    var o = { _row: i + 1 };
    for (var j = 0; j < hdr.length; j++) o[hdr[j]] = v[i][j] instanceof Date ? Utilities.formatDate(v[i][j], TZ, 'yyyy-MM-dd') : v[i][j];
    out.push(o);
  }
  return out;
}
function writeRow_(s, hdr, o, row) {
  var line = hdr.map(function (h) { return o[h] === undefined || o[h] === null ? '' : o[h]; });
  if (row) s.getRange(row, 1, 1, hdr.length).setValues([line]);
  else s.appendRow(line);
}
function staffSheet_() { var s = sheet_('Staff', STAFF_HDR); s.getRange('A:Z').setNumberFormat('@'); return s; }
function orderSheet_() { var s = sheet_('Orders', ORDER_HDR); s.getRange('A:L').setNumberFormat('@'); s.getRange('P:X').setNumberFormat('@'); return s; }
function staffRows_() { return rows_(staffSheet_(), STAFF_HDR); }
function orderRows_() { return rows_(orderSheet_(), ORDER_HDR); }
function publicStaff_(r) { return { id: r.id, name: r.name, phone: r.phone, active: String(r.active) !== 'no', created: r.created, updated: r.updated }; }
function publicOrder_(r) {
  var o = {};
  ORDER_HDR.forEach(function (h) { o[h] = r[h]; });
  try { o.items = JSON.parse(r.items || '[]'); } catch (e) { o.items = []; }
  o.total = Number(r.total) || 0; o.paid = r.paid === '' ? '' : Number(r.paid);
  return o;
}

// ---------------- admin ----------------
function admin_(b) {
  var k = props_().getProperty('ADMIN_KEY'), given = String(b.key || '');
  if (!k) {
    // first use: the first admin key sent becomes the admin key
    if (given.length < 6) throw new Error('Admin key must be at least 6 characters');
    props_().setProperty('ADMIN_KEY', given);
    return;
  }
  if (given !== k) throw new Error('Wrong admin key');
}
function staffAdd_(b) {
  var id = cleanId_(b.id), pass = String(b.pass || '');
  if (!/^[a-z0-9._-]{3,30}$/.test(id)) throw new Error('User ID: 3–30 letters/numbers, no spaces');
  if (pass.length < 4) throw new Error('Password must be at least 4 characters');
  var s = staffSheet_(), all = rows_(s, STAFF_HDR);
  if (all.some(function (r) { return cleanId_(r.id) === id; })) throw new Error('This user ID already exists');
  var salt = Utilities.getUuid();
  writeRow_(s, STAFF_HDR, { id: id, name: String(b.name || id), phone: String(b.phone || ''), salt: salt, hash: sha_(salt + '|' + pass), active: 'yes', created: nowIso_(), updated: nowIso_() });
  return { staff: rows_(s, STAFF_HDR).map(publicStaff_) };
}
function findStaff_(id) {
  id = cleanId_(id);
  var s = staffSheet_(), r = rows_(s, STAFF_HDR).filter(function (x) { return cleanId_(x.id) === id; })[0];
  if (!r) throw new Error('Staff not found');
  return { s: s, r: r };
}
function staffReset_(b) {
  var pass = String(b.pass || ''); if (pass.length < 4) throw new Error('Password must be at least 4 characters');
  var f = findStaff_(b.id); f.r.salt = Utilities.getUuid(); f.r.hash = sha_(f.r.salt + '|' + pass); f.r.updated = nowIso_();
  if (b.name !== undefined) f.r.name = String(b.name); if (b.phone !== undefined) f.r.phone = String(b.phone);
  writeRow_(f.s, STAFF_HDR, f.r, f.r._row);
  return { staff: rows_(f.s, STAFF_HDR).map(publicStaff_) };
}
function staffActive_(b) {
  var f = findStaff_(b.id); f.r.active = b.active ? 'yes' : 'no'; f.r.updated = nowIso_();
  writeRow_(f.s, STAFF_HDR, f.r, f.r._row);
  return { staff: rows_(f.s, STAFF_HDR).map(publicStaff_) };
}
function staffDelete_(b) {
  var f = findStaff_(b.id); f.s.deleteRow(f.r._row);
  return { staff: staffRows_().map(publicStaff_) };
}
function ordersBetween_(from, to) {
  from = String(from || today_()); to = String(to || from);
  return orderRows_().filter(function (r) {
    var d1 = String(r.orderDate), d2 = String(r.deliveryDate);
    return (d1 >= from && d1 <= to) || (d2 >= from && d2 <= to);
  }).map(publicOrder_);
}
function findOrder_(id) {
  var s = orderSheet_(), r = rows_(s, ORDER_HDR).filter(function (x) { return String(x.id) === String(id); })[0];
  if (!r) throw new Error('Order not found');
  return { s: s, r: r };
}
function assign_(b) {
  var f = findOrder_(b.id);
  if (b.staffId !== undefined) f.r.assignedTo = cleanId_(b.staffId);
  if (b.deliveryDate) f.r.deliveryDate = String(b.deliveryDate);
  writeRow_(f.s, ORDER_HDR, f.r, f.r._row);
  return { order: publicOrder_(f.r) };
}
function orderStatus_(b) {
  var f = findOrder_(b.id);
  if (['pending', 'delivered', 'cancelled'].indexOf(b.status) < 0) throw new Error('Bad status');
  f.r.status = b.status;
  writeRow_(f.s, ORDER_HDR, f.r, f.r._row);
  return { order: publicOrder_(f.r) };
}

// ---------------- staff ----------------
function login_(b) {
  var id = cleanId_(b.id), pass = String(b.pass || '');
  var r = staffRows_().filter(function (x) { return cleanId_(x.id) === id; })[0];
  if (!r || sha_(r.salt + '|' + pass) !== r.hash) throw new Error('Wrong user ID or password');
  if (String(r.active) === 'no') throw new Error('This account is turned off — contact admin');
  var day = today_();
  return { token: id + '.' + day + '.' + sign_(id, day), id: id, name: r.name };
}
function auth_(b) {
  var p = String(b.token || '').split('.'), day = today_();
  if (p.length !== 3 || p[1] !== day || p[2] !== sign_(p[0], day)) throw new Error('LOGIN_EXPIRED');
  var r = staffRows_().filter(function (x) { return cleanId_(x.id) === p[0]; })[0];
  if (!r || String(r.active) === 'no') throw new Error('LOGIN_EXPIRED');
  return { id: p[0], name: r.name };
}
function myDay_(me) {
  var d = today_(), taken = [], deliveries = [], shops = {};
  orderRows_().forEach(function (r) {
    var mine = cleanId_(r.staffId) === me.id, carrier = cleanId_(r.assignedTo || r.staffId);
    if (mine) { var k = String(r.shop).toLowerCase() + '|' + r.shopPhone; shops[k] = { shop: r.shop, shopPhone: r.shopPhone, area: r.area, address: r.address, lat: r.lat, lng: r.lng }; }
    if (mine && String(r.orderDate) === d && r.status !== 'cancelled') taken.push(publicOrder_(r));
    if (carrier === me.id && String(r.deliveryDate) === d && r.status !== 'cancelled') deliveries.push(publicOrder_(r));
  });
  return { me: me, taken: taken, deliveries: deliveries, shops: Object.keys(shops).map(function (k) { return shops[k]; }) };
}
function saveOrder_(me, o) {
  var s = orderSheet_(), all = rows_(s, ORDER_HDR), cid = String(o.clientId || '');
  if (cid) { var ex = all.filter(function (x) { return String(x.clientId) === cid; })[0]; if (ex) return { order: publicOrder_(ex), duplicate: true }; }
  var items = (o.items || []).map(function (it) {
    return { code: String(it.code || ''), pid: String(it.pid || ''), name: String(it.name || ''), unit: String(it.unit || ''), grams: Number(it.grams) || 0, qty: Number(it.qty) || 0, rate: Number(it.rate) || 0, amount: Number(it.amount) || 0 };
  }).filter(function (it) { return it.qty > 0; });
  if (!items.length) throw new Error('No items in this order');
  if (!String(o.shop || '').trim()) throw new Error('Shop name is needed');
  var total = items.reduce(function (t, it) { return t + it.amount; }, 0);
  var d = today_(), seq = all.filter(function (x) { return String(x.orderDate) === d; }).length + 1;
  var tm = new Date(new Date().getTime() + 86400000);
  var rec = {
    id: 'SO-' + d.replace(/-/g, '').slice(2) + '-' + ('00' + seq).slice(-3), clientId: cid, staffId: me.id, staffName: me.name,
    createdAt: nowIso_(), orderDate: d, deliveryDate: String(o.deliveryDate || Utilities.formatDate(tm, TZ, 'yyyy-MM-dd')), assignedTo: '',
    shop: String(o.shop).trim(), shopPhone: String(o.shopPhone || '').trim(), area: String(o.area || '').trim(), address: String(o.address || '').trim(),
    items: JSON.stringify(items), itemCount: items.length, total: Math.round(total * 100) / 100, note: String(o.note || ''),
    status: 'pending', payMode: '', paid: '', deliveredAt: '', deliveredBy: '', deliveryNote: '',
    lat: o.lat ? String(Number(o.lat).toFixed(6)) : '', lng: o.lng ? String(Number(o.lng).toFixed(6)) : ''
  };
  writeRow_(s, ORDER_HDR, rec);
  return { order: publicOrder_(rec) };
}
function deliver_(me, b) {
  var f = findOrder_(b.id), carrier = cleanId_(f.r.assignedTo || f.r.staffId);
  if (carrier !== me.id) throw new Error('This delivery is not assigned to you');
  if (String(f.r.deliveryDate) !== today_()) throw new Error('This order is not for today');
  f.r.status = b.undo ? 'pending' : 'delivered';
  f.r.payMode = b.undo ? '' : String(b.payMode || '');
  f.r.paid = b.undo ? '' : (b.paid === '' || b.paid === undefined ? '' : Number(b.paid));
  f.r.deliveredAt = b.undo ? '' : nowIso_();
  f.r.deliveredBy = b.undo ? '' : me.id;
  f.r.deliveryNote = String(b.note || '');
  writeRow_(f.s, ORDER_HDR, f.r, f.r._row);
  return { order: publicOrder_(f.r) };
}
