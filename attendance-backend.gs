/**
 * Sathya Field — Staff attendance & salary (its own Google Sheet and Web app)
 *
 * ONE-TIME SETUP:
 *  1. Open https://sheets.new  → name the sheet  Sathya Field Attendance
 *  2. Extensions → Apps Script → delete everything there → paste this whole file → Save.
 *  3. Check the FIELD_URL line just below: it must be your Sathya Field Web app link (the one in
 *     Admin → Sathya Field → Setup). It is already filled in. Staff logins are checked with it.
 *  4. Deploy → New deployment → ⚙ Web app → Execute as: Me → Who has access: Anyone → Deploy → allow access.
 *  5. Copy the Web app URL → Admin → Sathya Field → Attendance & Salary → paste → Save & test.
 *     Then publish live.json in Update Manager so staff phones get the link.
 * The admin key is the same key you use for Sathya Field (the first key sent here becomes the key).
 *
 * Sheets made automatically: "Attendance" (one row per punch in/out) and "Salary" (one row per staff).
 * All times are India time (Asia/Kolkata) and come from Google's clock, not the phone's.
 * Pay = minutes worked ÷ 60 × hourly rate, rounded to the nearest rupee for each punch in/out.
 * Hourly rate = monthly salary ÷ (days in that month from the calendar, 28 to 31 × hours per day),
 *   or daily wage ÷ hours per day, or the hourly rate itself. Every day the staff member punches counts.
 * If a staff member forgets to punch out, at the end of the day the entry is marked "Punch-out missed" with ₹0
 * until the admin types the out time in Admin → Sathya Field → Attendance & Salary.
 */
var FIELD_URL = 'https://script.google.com/macros/s/AKfycbzkDV8-qyspyntAesrhf9P4OHLAM4SPep-zYFCobURHlz9wHDRcN7v057nAllVNTBJ9/exec';

var ATT_TZ = 'Asia/Kolkata';
var ATT_HDR = ['id', 'date', 'staffId', 'staffName', 'inAt', 'outAt', 'minutes', 'rate', 'pay', 'inLat', 'inLng', 'outLat', 'outLng', 'status', 'note', 'updated'];
var SAL_HDR = ['staffId', 'name', 'type', 'amount', 'hoursPerDay', 'daysPerMonth', 'hourly', 'updated'];

function doGet() { return attOut_json_({ ok: true, app: 'sathya-attendance', today: attToday_() }); }
function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    var b = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var res = attRoute_(String(b.action || ''), b);
    res.ok = true; res.today = attToday_();
    return attOut_json_(res);
  } catch (err) {
    return attOut_json_({ ok: false, error: String((err && err.message) || err) });
  } finally {
    try { lock.releaseLock(); } catch (x) {}
  }
}
function attOut_json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function attRoute_(a, b) {
  // ---------- staff (logged in to Sathya Field; the login is checked with the Sathya Field Web app) ----------
  if (a === 'attMe') return attMe_(attAuth_(b));
  if (a === 'attIn') return attIn_(attAuth_(b), b);
  if (a === 'attOut') return attOut_(attAuth_(b), b);
  // ---------- admin (admin key) ----------
  if (a === 'attCheck') { attAdmin_(b); return { admin: true }; }
  if (a === 'attList') { attAdmin_(b); return attList_(b); }
  if (a === 'attSalarySave') { attAdmin_(b); return attSalarySave_(b); }
  if (a === 'attFix') { attAdmin_(b); return attFix_(b); }
  if (a === 'attAdd') { attAdmin_(b); return attAdd_(b); }
  if (a === 'attDelete') { attAdmin_(b); return attDelete_(b); }
  throw new Error('Unknown action');
}

// ---------------- who is calling ----------------
function attAdmin_(b) {
  var p = PropertiesService.getScriptProperties(), k = p.getProperty('ADMIN_KEY'), given = String(b.key || '');
  if (!k) { if (given.length < 6) throw new Error('Admin key must be at least 6 characters'); p.setProperty('ADMIN_KEY', given); return; }
  if (given !== k) throw new Error('Wrong admin key');
}
// staff token comes from the Sathya Field login; ask the Sathya Field Web app whether it is valid (kept for 6 hours)
function attAuth_(b) {
  var tok = String(b.token || ''), parts = tok.split('.');
  if (parts.length !== 3 || parts[1] !== attToday_()) throw new Error('LOGIN_EXPIRED');
  var cache = CacheService.getScriptCache();
  var ck = 'tk' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, tok, Utilities.Charset.UTF_8)).slice(0, 40);
  var hit = cache.get(ck); if (hit) return JSON.parse(hit);
  var r = UrlFetchApp.fetch(FIELD_URL, { method: 'post', contentType: 'text/plain;charset=utf-8', payload: JSON.stringify({ action: 'myDay', token: tok }), muteHttpExceptions: true, followRedirects: true });
  var j; try { j = JSON.parse(r.getContentText()); } catch (e) { throw new Error('Could not check the staff login — check FIELD_URL in the Attendance script'); }
  if (!j.ok) throw new Error(j.error === 'LOGIN_EXPIRED' ? 'LOGIN_EXPIRED' : 'Staff check failed: ' + j.error);
  var me = { id: attId_(j.me && j.me.id), name: String((j.me && j.me.name) || '') };
  if (!me.id || me.id !== attId_(parts[0])) throw new Error('LOGIN_EXPIRED');
  cache.put(ck, JSON.stringify(me), 21600);
  return me;
}

// ---------------- helpers (own copies, so this file works with any version of Code.gs) ----------------
function attFmt_(d, f) { return Utilities.formatDate(d, ATT_TZ, f); }
function attToday_() { return attFmt_(new Date(), 'yyyy-MM-dd'); }
function attNow_() { return attFmt_(new Date(), 'yyyy-MM-dd HH:mm:ss'); }
function attAddDays_(ymd, n) { var d = attParse_(ymd + ' 12:00:00'); return attFmt_(new Date(d.getTime() + n * 86400000), 'yyyy-MM-dd'); }
function attParse_(s) {
  // 'yyyy-MM-dd HH:mm[:ss]' in India time → Date
  var m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)) - 330 * 60000);
}
function attNormTime_(s) {
  var d = attParse_(s); if (!d) throw new Error('Time must look like 2026-12-19 09:30');
  return attFmt_(d, 'yyyy-MM-dd HH:mm:ss');
}
function attId_(s) { return String(s || '').trim().toLowerCase(); }
function attSheet_(name, hdr, numeric) {
  var ss = SpreadsheetApp.getActiveSpreadsheet(), s = ss.getSheetByName(name);
  if (!s) {
    s = ss.insertSheet(name); s.appendRow(hdr); s.setFrozenRows(1);
    s.getRange(1, 1, 1, hdr.length).setFontWeight('bold');
    // keep dates / times as plain text so Sheets does not turn them into its own dates
    for (var j = 0; j < hdr.length; j++) if (numeric.indexOf(hdr[j]) < 0) s.getRange(1, j + 1, s.getMaxRows(), 1).setNumberFormat('@');
  }
  return s;
}
function attAttSheet_() { return attSheet_('Attendance', ATT_HDR, ['minutes', 'rate', 'pay']); }
function attSalSheet_() { return attSheet_('Salary', SAL_HDR, ['amount', 'hoursPerDay', 'daysPerMonth', 'hourly']); }
function attRows_(s, hdr) {
  var v = s.getDataRange().getValues(), out = [];
  for (var i = 1; i < v.length; i++) {
    if (v[i].join('') === '') continue;
    var o = { _row: i + 1 };
    for (var j = 0; j < hdr.length; j++) {
      var x = v[i][j];
      o[hdr[j]] = x instanceof Date ? attFmt_(x, hdr[j] === 'date' ? 'yyyy-MM-dd' : 'yyyy-MM-dd HH:mm:ss') : x;
    }
    out.push(o);
  }
  return out;
}
function attWrite_(s, hdr, o, row) {
  var line = hdr.map(function (h) { return o[h] === undefined || o[h] === null ? '' : o[h]; });
  if (row) s.getRange(row, 1, 1, hdr.length).setValues([line]);
  else s.appendRow(line);
}
function attStaffNames_() {
  var m = {};
  try { attRows_(attSalSheet_(), SAL_HDR).forEach(function (r) { var id = attId_(r.staffId); m[id] = { id: id, name: String(r.name || id), active: true }; }); } catch (e) {}
  try { attRows_(attAttSheet_(), ATT_HDR).forEach(function (r) { var id = attId_(r.staffId); if (!m[id]) m[id] = { id: id, name: String(r.staffName || id), active: true }; }); } catch (e) {}
  return m;
}

// ---------------- salary ----------------
function attMonthDays_(ymd) { var p = String(ymd || attToday_()).split('-'); return new Date(Date.UTC(+p[0], +p[1], 0)).getUTCDate(); } // 28, 29, 30 or 31
// rate per hour for a day (ymd): a monthly salary is shared over all calendar days of that month
function attHourlyOf_(r, ymd) {
  if (!r) return 0;
  var amt = Number(r.amount) || 0, h = Number(r.hoursPerDay) || 0;
  if (r.type === 'hour') return amt;
  if (r.type === 'day') return h > 0 ? amt / h : 0;
  return h > 0 ? amt / (attMonthDays_(ymd) * h) : 0; // month
}
function attSalaries_() {
  var m = {};
  attRows_(attSalSheet_(), SAL_HDR).forEach(function (r) { m[attId_(r.staffId)] = r; });
  return m;
}
function attPublicSal_(r) {
  return { staffId: attId_(r.staffId), name: r.name, type: r.type || 'month', amount: Number(r.amount) || 0, hoursPerDay: Number(r.hoursPerDay) || 0, daysPerMonth: Number(r.daysPerMonth) || 0, hourly: Math.round((Number(r.hourly) || 0) * 100) / 100, updated: r.updated };
}

// ---------------- pay for one punch in/out ----------------
function attPrice_(r, rate) {
  var a = attParse_(r.inAt), b = attParse_(r.outAt);
  var min = a && b ? Math.max(0, Math.round((b.getTime() - a.getTime()) / 60000)) : 0;
  r.minutes = min;
  r.rate = Math.round((Number(rate) || 0) * 100) / 100;
  r.pay = Math.round(min / 60 * (Number(rate) || 0));
}
// entries still open from an earlier day: mark "missed" (₹0 until the admin types the out time)
function attSweep_(s, rows) {
  var t = attToday_(), now = attNow_();
  rows.forEach(function (r) {
    if (r.status === 'in' && String(r.date) < t) {
      r.status = 'missed'; r.outAt = ''; r.minutes = 0; r.pay = 0; r.note = r.note || 'Punch-out missed'; r.updated = now;
      attWrite_(s, ATT_HDR, r, r._row);
    }
  });
  return rows;
}
function attPublic_(r) {
  return { id: String(r.id), date: String(r.date), staffId: attId_(r.staffId), staffName: r.staffName, inAt: r.inAt, outAt: r.outAt,
    minutes: Number(r.minutes) || 0, rate: Number(r.rate) || 0, pay: Number(r.pay) || 0, inLat: r.inLat, inLng: r.inLng, outLat: r.outLat, outLng: r.outLng,
    status: r.status, note: r.note, updated: r.updated };
}
function attGps_(v) { return v === '' || v === undefined || v === null || isNaN(Number(v)) ? '' : String(Number(v).toFixed(6)); }

// ---------------- staff ----------------
function attMe_(me) {
  var s = attAttSheet_(), t = attToday_(), all = attSweep_(s, attRows_(s, ATT_HDR));
  var mine = all.filter(function (r) { return attId_(r.staffId) === me.id; }).map(attPublic_);
  var today = mine.filter(function (r) { return r.date === t; }).sort(function (a, b) { return String(a.inAt).localeCompare(String(b.inAt)); });
  var open = today.filter(function (r) { return r.status === 'in'; })[0] || null;
  var from = attAddDays_(t, -45), byDay = {}, byMon = {}, byYear = {};
  mine.forEach(function (r) {
    if (r.date >= t) return; // today's pay shows tomorrow
    [[byMon, r.date.slice(0, 7)], [byYear, r.date.slice(0, 4)]].forEach(function (g) {
      var x = g[0][g[1]] || (g[0][g[1]] = { key: g[1], minutes: 0, pay: 0, missed: 0, dates: {} });
      x.minutes += r.minutes; x.pay += r.pay; if (r.status === 'missed') x.missed++; if (r.minutes > 0) x.dates[r.date] = 1;
    });
    if (r.date < from) return;
    var d = byDay[r.date] || (byDay[r.date] = { date: r.date, minutes: 0, pay: 0, missed: 0, sessions: [] });
    d.minutes += r.minutes; d.pay += r.pay; if (r.status === 'missed') d.missed++;
    d.sessions.push({ inAt: r.inAt, outAt: r.outAt, minutes: r.minutes, pay: r.pay, status: r.status });
  });
  var days = Object.keys(byDay).sort().reverse().map(function (k) { var d = byDay[k]; d.sessions.sort(function (a, b) { return String(a.inAt).localeCompare(String(b.inAt)); }); return d; });
  var sum = function (m) { return Object.keys(m).sort().reverse().map(function (k) { var x = m[k]; return { key: k, minutes: x.minutes, pay: x.pay, missed: x.missed, days: Object.keys(x.dates).length }; }); };
  var sal = attSalaries_()[me.id];
  return {
    att: {
      date: t, now: attNow_(), yesterday: attAddDays_(t, -1), open: open, today: today,
      todayMinutes: today.reduce(function (x, r) { return x + r.minutes; }, 0),
      days: days, months: sum(byMon), years: sum(byYear),
      hourly: Math.round(attHourlyOf_(sal, t) * 100) / 100, salarySet: !!sal && attHourlyOf_(sal, t) > 0,
      salaryType: sal ? sal.type : '', monthDays: attMonthDays_(t)
    }
  };
}
function attIn_(me, b) {
  var s = attAttSheet_(), t = attToday_(), all = attSweep_(s, attRows_(s, ATT_HDR));
  var open = all.filter(function (r) { return attId_(r.staffId) === me.id && r.status === 'in' && String(r.date) === t; })[0];
  if (!open) {
    var now = attNow_();
    attWrite_(s, ATT_HDR, { id: 'AT-' + now.replace(/\D/g, '').slice(2) + '-' + me.id, date: t, staffId: me.id, staffName: me.name, inAt: now, outAt: '',
      minutes: '', rate: '', pay: '', inLat: attGps_(b.lat), inLng: attGps_(b.lng), outLat: '', outLng: '', status: 'in', note: '', updated: now });
  }
  return attMe_(me);
}
function attOut_(me, b) {
  var s = attAttSheet_(), t = attToday_(), all = attSweep_(s, attRows_(s, ATT_HDR));
  var open = all.filter(function (r) { return attId_(r.staffId) === me.id && r.status === 'in' && String(r.date) === t; })[0];
  if (!open) throw new Error('NOT_PUNCHED_IN');
  var now = attNow_();
  open.outAt = now; open.outLat = attGps_(b.lat); open.outLng = attGps_(b.lng); open.status = 'out'; open.updated = now;
  attPrice_(open, attHourlyOf_(attSalaries_()[me.id], open.date));
  attWrite_(s, ATT_HDR, open, open._row);
  return attMe_(me);
}

// ---------------- admin ----------------
function attList_(b) {
  var t = attToday_(), from = String(b.from || t.slice(0, 8) + '01'), to = String(b.to || t);
  var s = attAttSheet_(), rows = attSweep_(s, attRows_(s, ATT_HDR)).filter(function (r) { return String(r.date) >= from && String(r.date) <= to; });
  var sal = attSalaries_(), names = attStaffNames_();
  return {
    from: from, to: to,
    rows: rows.map(attPublic_).sort(function (a, b) { return String(b.inAt).localeCompare(String(a.inAt)); }),
    salary: Object.keys(sal).map(function (k) { return attPublicSal_(sal[k]); }),
    staff: Object.keys(names).map(function (k) { return names[k]; })
  };
}
function attSalarySave_(b) {
  var id = attId_(b.staffId); if (!id) throw new Error('Choose a staff member');
  var type = ['month', 'day', 'hour'].indexOf(b.type) >= 0 ? b.type : 'month';
  var amount = Number(b.amount), h = Number(b.hoursPerDay) || 0, d = 0; // days come from the calendar
  if (!(amount >= 0)) throw new Error('Salary must be a number');
  if (type !== 'hour' && !(h > 0 && h <= 24)) throw new Error('Working hours per day: 1 to 24');
  var s = attSalSheet_(), all = attRows_(s, SAL_HDR), r = all.filter(function (x) { return attId_(x.staffId) === id; })[0];
  var names = attStaffNames_();
  var rec = { staffId: id, name: String(b.name || (names[id] && names[id].name) || (r && r.name) || id), type: type, amount: amount, hoursPerDay: h, daysPerMonth: d, hourly: 0, updated: attNow_() };
  rec.hourly = Math.round(attHourlyOf_(rec, attToday_()) * 10000) / 10000; // this month's rate, for information
  attWrite_(s, SAL_HDR, rec, r ? r._row : 0);
  // days already worked that had no salary yet get priced now; earlier priced days keep their old rate
  var as = attAttSheet_(), fixed = 0;
  attRows_(as, ATT_HDR).forEach(function (x) {
    if (attId_(x.staffId) !== id || !(x.status === 'out' || x.status === 'fixed') || Number(x.rate) > 0) return;
    attPrice_(x, attHourlyOf_(rec, String(x.date))); x.updated = attNow_(); attWrite_(as, ATT_HDR, x, x._row); fixed++;
  });
  var out = attList_(b); out.priced = fixed; return out;
}
function attFindRow_(id) {
  var s = attAttSheet_(), r = attRows_(s, ATT_HDR).filter(function (x) { return String(x.id) === String(id); })[0];
  if (!r) throw new Error('Entry not found');
  return { s: s, r: r };
}
function attFix_(b) {
  var f = attFindRow_(b.id), r = f.r;
  var inAt = attNormTime_(b.inAt || r.inAt), outAt = b.outAt ? attNormTime_(b.outAt) : '';
  if (!outAt) throw new Error('Type the out time');
  if (attParse_(outAt).getTime() <= attParse_(inAt).getTime()) throw new Error('Out time must be after in time');
  r.inAt = inAt; r.outAt = outAt; r.date = inAt.slice(0, 10); r.status = 'fixed';
  if (b.note !== undefined) r.note = String(b.note);
  var rate = Number(r.rate) > 0 ? Number(r.rate) : attHourlyOf_(attSalaries_()[attId_(r.staffId)], r.date);
  attPrice_(r, rate); r.updated = attNow_();
  attWrite_(f.s, ATT_HDR, r, r._row);
  return attList_(b);
}
function attAdd_(b) {
  var id = attId_(b.staffId); if (!id) throw new Error('Choose a staff member');
  var inAt = attNormTime_(b.inAt), outAt = attNormTime_(b.outAt);
  if (attParse_(outAt).getTime() <= attParse_(inAt).getTime()) throw new Error('Out time must be after in time');
  var names = attStaffNames_(), now = attNow_();
  var r = { id: 'AT-' + now.replace(/\D/g, '').slice(2) + '-' + id + '-m', date: inAt.slice(0, 10), staffId: id, staffName: String(b.name || (names[id] && names[id].name) || id),
    inAt: inAt, outAt: outAt, inLat: '', inLng: '', outLat: '', outLng: '', status: 'fixed', note: String(b.note || 'Added by admin'), updated: now };
  attPrice_(r, attHourlyOf_(attSalaries_()[id], r.date));
  attWrite_(attAttSheet_(), ATT_HDR, r);
  return attList_(b);
}
function attDelete_(b) {
  var f = attFindRow_(b.id); f.s.deleteRow(f.r._row);
  return attList_(b);
}
