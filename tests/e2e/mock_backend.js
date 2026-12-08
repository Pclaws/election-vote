/* Test-only: replaces fetch() for the Supabase RPC calls with a small in-memory (localStorage) mock,
   so the screens can be tested in a browser without a network. The real rules live in supabase/schema.sql
   (tested separately with SQL). Keys/PINs are compared in clear text here, which is fine for a mock. */
(function () {
  var KEY = 'mockdb';
  function load() { return JSON.parse(localStorage.getItem(KEY) || '{"e":{},"v":[],"b":[],"log":[]}'); }
  function save(db) { localStorage.setItem(KEY, JSON.stringify(db)); }
  function uid() { return 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, function () { return (Math.random() * 16 | 0).toString(16); }); }
  function eff(e) {
    if (e.status === 'draft') return 'draft'; if (e.status === 'closed') return 'closed';
    if (e.closes_at && Date.now() >= Date.parse(e.closes_at)) return 'closed';
    if (e.opens_at && Date.now() < Date.parse(e.opens_at)) return 'scheduled';
    return 'open';
  }
  function slot(e, k) { if (k === e.ka) return 'A'; if (k === e.kb) return 'B'; var i = (e.extra || []).indexOf(k); return i >= 0 ? 'CDE'[i] : null; }
  function a1(db, a) { var e = db.e[a.p_id]; if (!e) return 'not_found'; return slot(e, a.p_key) || 'bad_key'; }
  function a2(db, a) { var e = db.e[a.p_id]; if (!e) return 'not_found'; var s1 = slot(e, a.k1), s2 = slot(e, a.k2); if (!s1 || !s2) return 'bad_key'; return s1 === s2 ? 'same_admin' : 'ok'; }
  function log(db, id, actor, action, detail) { db.log.push({ id: id, at: new Date().toISOString(), actor: actor, action: action, detail: detail || null }); }
  function tally(db, id) {
    var m = {}, b = db.b.filter(function (x) { return x.eid === id; });
    b.forEach(function (x) { Object.keys(x.choices).forEach(function (p) { var k = p + '|' + x.choices[p]; m[k] = (m[k] || 0) + 1; }); });
    return {
      counts: Object.keys(m).sort().map(function (k) { var s = k.split('|'); return { pos: s[0], val: s[1], n: m[k] }; }),
      ballots: b.length, receipts: b.map(function (x) { return x.receipt; }).sort(),
      active: db.v.filter(function (v) { return v.eid === id && v.active; }).length,
      voted: db.v.filter(function (v) { return v.eid === id && v.voted; }).length
    };
  }
  function vs(db, id) { return db.v.filter(function (v) { return v.eid === id; }); }

  var F = {
    admin_list: function (db, a) {
      if (a.p_setup !== 'ELEC-TEST') return { error: 'bad_setup_key' };
      return { ok: true, elections: Object.keys(db.e).map(function (id) { var e = db.e[id]; return { id: id, title: e.title, status: eff(e), created_at: e.created, voters: vs(db, id).filter(function (v) { return v.active; }).length }; }) };
    },
    admin_create: function (db, a) {
      if (a.p_setup !== 'ELEC-TEST') return { error: 'bad_setup_key' };
      if (!a.p_title) return { error: 'title' };
      if ((a.p_key_a || '').length < 8 || (a.p_key_b || '').length < 8 || a.p_key_a === a.p_key_b) return { error: 'bad_keys' };
      var id = uid(); db.e[id] = { title: a.p_title, config: a.p_config, status: 'draft', ka: a.p_key_a, kb: a.p_key_b, extra: a.p_extra || [], extended: false, released: false, created: new Date().toISOString() };
      (a.p_voters || []).forEach(function (x, i) { db.v.push({ id: uid(), eid: id, num: i + 1, name: x.name, phone: x.phone || '', active: true, voted: false, locked: false, sent: false }); });
      log(db, id, 'setup', 'create'); return { ok: true, id: id };
    },
    admin_get: function (db, a) {
      var s = a1(db, a); if ('ABCDE'.indexOf(s) < 0 || s.length > 1) return { error: s };
      var e = db.e[a.p_id];
      return {
        ok: true, slot: s,
        election: { id: a.p_id, title: e.title, config: e.config, status: eff(e), db_status: e.status, opens_at: e.opens_at || null, closes_at: e.closes_at || null, extended: e.extended, released: e.released },
        voters: vs(db, a.p_id).map(function (v) { return { id: v.id, num: v.num, name: v.name, phone: v.phone, active: v.active, has_code: !!v.token, sent: v.sent, voted: v.voted, locked: v.locked }; }),
        audit: db.log.filter(function (l) { return l.id === a.p_id; }).reverse()
      };
    },
    admin_save_config: function (db, a) { var s = a1(db, a); if ('ABCDE'.indexOf(s) < 0 || s.length > 1) return { error: s }; var e = db.e[a.p_id]; if (e.status !== 'draft') return { error: 'not_draft' }; e.title = a.p_title; e.config = a.p_config; return { ok: true }; },
    admin_set_voters: function (db, a) {
      var s = a1(db, a); if ('ABCDE'.indexOf(s) < 0 || s.length > 1) return { error: s };
      db.v = db.v.filter(function (v) { return v.eid !== a.p_id; });
      a.p_voters.forEach(function (x, i) { db.v.push({ id: uid(), eid: a.p_id, num: i + 1, name: x.name, phone: x.phone || '', active: true, voted: false, locked: false, sent: false }); });
      return { ok: true, count: a.p_voters.length };
    },
    admin_update_phone: function (db, a) { var s = a1(db, a); if ('ABCDE'.indexOf(s) < 0 || s.length > 1) return { error: s }; vs(db, a.p_id).forEach(function (v) { if (v.id === a.p_voter_id) v.phone = a.p_phone; }); return { ok: true }; },
    admin_set_codes: function (db, a) {
      var s = a1(db, a); if ('ABCDE'.indexOf(s) < 0 || s.length > 1) return { error: s }; var n = 0, e = db.e[a.p_id];
      a.p_codes.forEach(function (c) { vs(db, a.p_id).forEach(function (v) { if (v.id === c.id && v.active && !v.voted && (e.status === 'draft' || !v.token)) { v.token = c.token; v.pin = c.pin; v.fails = 0; v.locked = false; v.sent = false; n++; } }); });
      return { ok: true, count: n };
    },
    admin_mark_sent: function (db, a) { var s = a1(db, a); if ('ABCDE'.indexOf(s) < 0 || s.length > 1) return { error: s }; vs(db, a.p_id).forEach(function (v) { if (a.p_ids.indexOf(v.id) >= 0) v.sent = a.p_sent; }); return { ok: true }; },
    admin_open: function (db, a) {
      var s = a1(db, a); if ('ABCDE'.indexOf(s) < 0 || s.length > 1) return { error: s }; var e = db.e[a.p_id];
      if (e.status !== 'draft') return { error: 'not_draft' };
      if (vs(db, a.p_id).some(function (v) { return v.active && !v.token; })) return { error: 'missing_codes' };
      if (!a.p_closes || Date.parse(a.p_closes) <= Date.now()) return { error: 'bad_dates' };
      e.status = 'open'; e.opens_at = a.p_opens || new Date().toISOString(); e.closes_at = a.p_closes; log(db, a.p_id, s, 'open'); return { ok: true };
    },
    admin_reissue: function (db, a) {
      var r = a2(db, a); if (r !== 'ok') return { error: r };
      var v = vs(db, a.p_id).filter(function (x) { return x.id === a.p_voter_id; })[0]; if (!v) return { error: 'no_voter' }; if (v.voted) return { error: 'already_voted' };
      v.token = a.p_token; v.pin = a.p_pin; v.fails = 0; v.locked = false; v.sent = false; log(db, a.p_id, 'A+B', 'reissue'); return { ok: true };
    },
    admin_voter_change: function (db, a) {
      var r = a2(db, a); if (r !== 'ok') return { error: r };
      if (a.p_action === 'add') { var n = vs(db, a.p_id).length + 1; db.v.push({ id: uid(), eid: a.p_id, num: n, name: a.p_voter.name, phone: a.p_voter.phone || '', active: true, voted: false, locked: false, sent: false }); return { ok: true }; }
      var v = vs(db, a.p_id).filter(function (x) { return x.id === a.p_voter.id; })[0]; if (v.voted) return { error: 'already_voted' }; v.active = false; v.token = null; return { ok: true };
    },
    admin_extend: function (db, a) { var r = a2(db, a); if (r !== 'ok') return { error: r }; var e = db.e[a.p_id]; if (e.status === 'closed') return { error: 'manually_closed' }; e.closes_at = a.p_closes; e.extended = true; return { ok: true }; },
    admin_close: function (db, a) { var r = a2(db, a); if (r !== 'ok') return { error: r }; var e = db.e[a.p_id]; if (e.status !== 'open') return { error: 'not_open' }; e.status = 'closed'; log(db, a.p_id, 'A+B', 'close'); return { ok: true }; },
    admin_results: function (db, a) {
      var r = a2(db, a); if (r !== 'ok') return { error: r }; var e = db.e[a.p_id]; if (eff(e) !== 'closed') return { error: 'not_closed' };
      return Object.assign({ ok: true, title: e.title, config: e.config, extended: e.extended, released: e.released }, tally(db, a.p_id));
    },
    admin_release: function (db, a) { var r = a2(db, a); if (r !== 'ok') return { error: r }; db.e[a.p_id].released = true; return { ok: true }; },
    admin_clone: function (db, a) {
      var r = a2(db, a); if (r !== 'ok') return { error: r }; var e = db.e[a.p_id], id = uid();
      db.e[id] = { title: a.p_title, config: a.p_config, status: 'draft', ka: e.ka, kb: e.kb, extended: false, released: false, created: new Date().toISOString() };
      vs(db, a.p_id).filter(function (v) { return v.active; }).forEach(function (v, i) { db.v.push({ id: uid(), eid: id, num: i + 1, name: v.name, phone: v.phone, active: true, voted: false, locked: false, sent: false }); });
      return { ok: true, id: id };
    },
    admin_delete: function (db, a) {
      if (a.p_setup !== 'ELEC-TEST') return { error: 'bad_setup_key' }; var e = db.e[a.p_id]; if (!e) return { error: 'not_found' };
      if (eff(e) === 'open') return { error: 'delete_open' };
      delete db.e[a.p_id]; db.v = db.v.filter(function (v) { return v.eid !== a.p_id; }); db.b = db.b.filter(function (b) { return b.eid !== a.p_id; }); return { ok: true };
    },
    admin_reset_keys: function (db, a) {
      if (a.p_setup !== 'ELEC-TEST') return { error: 'bad_setup_key' }; var e = db.e[a.p_id]; if (!e) return { error: 'not_found' };
      if ((a.p_key_a || '').length < 8 || (a.p_key_b || '').length < 8 || a.p_key_a === a.p_key_b) return { error: 'bad_keys' };
      e.ka = a.p_key_a; e.kb = a.p_key_b; e.extra = a.p_extra || []; return { ok: true };
    },
    admin_change_setup_key: function () { return { ok: true }; },
    public_results: function (db, a) {
      var e = db.e[a.p_id]; if (!e) return { error: 'not_found' };
      if (!e.released || eff(e) !== 'closed') return { error: 'not_released', title: e.title };
      return Object.assign({ ok: true, title: e.title, config: e.config, extended: e.extended }, tally(db, a.p_id));
    },
    voter_open: function (db, a) {
      var v = db.v.filter(function (x) { return x.token === a.p_token && x.active; })[0]; if (!v) return { error: 'invalid' };
      if (v.locked) return { error: 'locked' };
      if (v.pin !== a.p_pin) { v.fails = (v.fails || 0) + 1; if (v.fails >= 5) v.locked = true; return { error: 'bad_pin', left: Math.max(0, 5 - v.fails) }; }
      var e = db.e[v.eid], st = eff(e);
      if (st !== 'open') return { error: st === 'closed' ? 'closed' : 'not_open', election_id: v.eid, released: e.released };
      return { ok: true, name: v.name, voted: v.voted, title: e.title, closes_at: e.closes_at, positions: e.config.positions };
    },
    voter_cast: function (db, a) {
      var v = db.v.filter(function (x) { return x.token === a.p_token && x.active; })[0]; if (!v) return { error: 'invalid' };
      if (v.pin !== a.p_pin) return { error: 'bad_pin', left: 0 }; if (v.voted) return { error: 'already_voted' };
      var e = db.e[v.eid]; if (eff(e) !== 'open') return { error: 'closed' };
      var norm = {};
      for (var i = 0; i < e.config.positions.length; i++) { var p = e.config.positions[i], val = a.p_choices[p.id]; if (!val) return { error: 'incomplete' }; norm[p.id] = val; }
      v.voted = true; var r = Math.random().toString(16).slice(2, 10).toUpperCase().padEnd(8, '0'); r = r.slice(0, 4) + '-' + r.slice(4, 8);
      db.b.push({ eid: v.eid, choices: norm, receipt: r }); return { ok: true, receipt: r };
    }
  };

  var orig = window.fetch.bind(window);
  window.fetch = async function (url, opts) {
    var u = String(url);
    if (u.indexOf('/rest/v1/rpc/') < 0) return orig(url, opts);
    var fn = u.split('/rpc/')[1], args = JSON.parse((opts && opts.body) || '{}'), db = load();
    if (!F[fn]) return new Response(JSON.stringify({ message: 'no such function ' + fn }), { status: 404 });
    var out = F[fn](db, args); save(db);
    return new Response(JSON.stringify(out), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
})();
