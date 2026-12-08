/* Pure logic (no DOM, no network): counting rules, ties, quorum, voter-list parsing.
   Works in the browser (window.Logic) and in Node (module.exports) for tests. */
(function (root) {
  'use strict';

  function slug(s) {
    return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24);
  }

  function defaultRules() {
    return { countBlank: false, quorum: 0, quorumFallback: 0, extendHours: 48 };
  }

  function normRules(r) {
    r = r || {};
    return {
      countBlank: !!r.countBlank,
      quorum: Math.max(0, parseInt(r.quorum, 10) || 0),
      quorumFallback: Math.max(0, parseInt(r.quorumFallback, 10) || 0),
      extendHours: Math.max(1, parseInt(r.extendHours, 10) || 48)
    };
  }

  function defaultConfig() { return { positions: [], rules: defaultRules() }; }

  // Accepts: JSON (array of names/objects, or {voters:[...]}), or plain lines:
  //   "1. NAME Surname", "NAME;+243...", "NAME,+243...", tab separated.
  function parseVoters(txt) {
    txt = String(txt || '').trim();
    if (!txt) return [];
    try {
      const j = JSON.parse(txt);
      const arr = Array.isArray(j) ? j : (j && Array.isArray(j.voters) ? j.voters : null);
      if (arr) {
        return arr.map(function (x) {
          return typeof x === 'string'
            ? { name: x.trim(), phone: '' }
            : { name: String((x && x.name) || '').trim(), phone: String((x && x.phone) || '').trim() };
        }).filter(function (x) { return x.name; });
      }
    } catch (e) { /* not JSON: fall through to lines */ }
    return txt.split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean).map(function (l) {
      l = l.replace(/^\s*\d+\s*[.)\-:]?\s+(?=\D)/, '');
      var phone = '';
      var m = l.match(/^(.*?)[;\t,]\s*(\+?[\d\s().-]{8,})$/);
      if (m) { l = m[1].trim(); phone = m[2].replace(/[^\d+]/g, ''); }
      return { name: l.trim(), phone: phone };
    }).filter(function (x) { return x.name; });
  }

  // form positions [{name,type,win,lines[]}] -> config positions with stable ids
  function buildPositions(formPositions) {
    var used = {};
    return formPositions.filter(function (p) { return String(p.name || '').trim(); }).map(function (p, i) {
      var id = slug(p.name) || ('p' + (i + 1));
      while (used[id]) id += '-' + (i + 1);
      used[id] = true;
      var names = (p.lines || []).map(function (s) { return String(s).trim(); }).filter(Boolean);
      if (p.type === 'yesno') names = names.slice(0, 1);
      return {
        id: id, name: p.name.trim(), type: p.type === 'yesno' ? 'yesno' : 'candidates',
        win: p.win === 'majority' ? 'majority' : 'plurality',
        candidates: names.map(function (n, j) { return { id: 'c' + (j + 1), name: n }; })
      };
    });
  }

  // mirror of the server-side check (app_private.cfg_error)
  function configError(cfg) {
    if (!cfg || !Array.isArray(cfg.positions) || !cfg.positions.length) return 'no_positions';
    var ids = {};
    for (var i = 0; i < cfg.positions.length; i++) {
      var p = cfg.positions[i];
      if (!p.id || !p.name) return 'bad_position';
      if (ids[p.id]) return 'dup_position';
      ids[p.id] = 1;
      if (p.type !== 'candidates' && p.type !== 'yesno') return 'bad_type';
      if (!Array.isArray(p.candidates) || !p.candidates.length) return 'no_candidates';
      if (p.type === 'yesno' && p.candidates.length !== 1) return 'yesno_one_candidate';
      var cs = {};
      for (var j = 0; j < p.candidates.length; j++) {
        var c = p.candidates[j];
        if (!c.id || !c.name || c.id === 'YES' || c.id === 'NO' || c.id === 'BLANK') return 'bad_candidate';
        if (cs[c.id]) return 'dup_candidate';
        cs[c.id] = 1;
      }
    }
    return null;
  }

  // counts: [{pos,val,n}]  ->  decision for one position
  // status: elected | tie | no_majority | rejected | no_votes
  function decidePos(pos, counts, rules) {
    rules = normRules(rules);
    var m = {};
    (counts || []).forEach(function (c) { if (c.pos === pos.id) m[c.val] = Number(c.n); });
    var blank = m.BLANK || 0;
    if (pos.type === 'yesno') {
      var yes = m.YES || 0, no = m.NO || 0;
      var valid = yes + no + (rules.countBlank ? blank : 0);
      var status;
      if (yes === 0 && no === 0) status = 'no_votes';
      else if (yes === no) status = 'tie';
      else if (yes > no) status = (pos.win === 'majority' && !(yes * 2 > valid)) ? 'no_majority' : 'elected';
      else status = 'rejected';
      return {
        type: 'yesno', status: status, blank: blank, winner: status === 'elected' ? pos.candidates[0] : null,
        rows: [{ id: 'YES', n: yes }, { id: 'NO', n: no }], runoff: [], redo: status === 'tie' || status === 'no_majority'
      };
    }
    var rows = pos.candidates.map(function (c) { return { id: c.id, name: c.name, n: m[c.id] || 0 }; })
      .sort(function (a, b) { return b.n - a.n; });
    var validC = rows.reduce(function (s, r) { return s + r.n; }, 0) + (rules.countBlank ? blank : 0);
    var top = rows[0];
    var tied = rows.filter(function (r) { return r.n === top.n; });
    var res = { type: 'candidates', blank: blank, rows: rows, winner: null, runoff: [], redo: false };
    if (top.n === 0) res.status = 'no_votes';
    else if (tied.length > 1) { res.status = 'tie'; res.runoff = tied.map(function (r) { return r.id; }); }
    else if (pos.win === 'majority' && !(top.n * 2 > validC)) {
      res.status = 'no_majority';
      res.runoff = rows.slice(0, 2).map(function (r) { return r.id; });
    } else { res.status = 'elected'; res.winner = top; }
    return res;
  }

  function quorumInfo(voted, extended, rules) {
    rules = normRules(rules);
    var min = extended ? rules.quorumFallback : rules.quorum;
    return { min: min, voted: voted, extended: !!extended, met: voted >= min };
  }

  root.Logic = {
    slug: slug, defaultRules: defaultRules, normRules: normRules, defaultConfig: defaultConfig,
    parseVoters: parseVoters, buildPositions: buildPositions, configError: configError,
    decidePos: decidePos, quorumInfo: quorumInfo
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.Logic;
})(typeof window !== 'undefined' ? window : globalThis);
