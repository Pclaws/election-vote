/* Admin screens: setup key -> elections list -> one election (overview, setup, voters, codes, results, journal). */
(function () {
  'use strict';
  var S = { setupKey: null, id: null, key: null, data: null, codes: {}, tab: 'overview', results: null, timer: null };
  var TABS = ['overview', 'setup', 'voters', 'codes', 'results', 'journal'];

  window.adminHome = adminHome;
  window.adminElection = adminElection;

  function stopTimer() { if (S.timer) { clearInterval(S.timer); S.timer = null; } }
  function siteBase() { return location.href.split('#')[0].split('?')[0]; }
  function linkFor(tok) { return siteBase() + '#v=' + tok; }
  function activeVoters() { return S.data.voters.filter(function (v) { return v.active; }); }

  // ------------------------------------------------------------ setup key ---
  function adminHome() {
    stopTimer(); S.id = null; S.key = null; S.data = null; S.codes = {}; S.results = null;
    var inp = h('input', { type: 'password', autocomplete: 'off', placeholder: 'ELEC-XXXX-XXXX-XXXX', value: S.setupKey || '' });
    var err = h('p', { class: 'error', role: 'alert' });
    var btn = h('button', { class: 'btn primary', onclick: go }, t('enter'));
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') go(); });
    mount(card(h('h1', null, t('admin_title')), h('p', null, t('admin_home_intro')), field(t('setup_key'), inp), err, btn));
    if (S.setupKey) go();

    async function go() {
      err.textContent = '';
      var k = inp.value.trim(); if (!k) return;
      btn.disabled = true;
      var r = await safe(function () { return rpc('admin_list', { p_setup: k }); }, err);
      btn.disabled = false;
      if (!r) return;
      if (r.error) { S.setupKey = null; err.textContent = errText(r.error, r); return; }
      S.setupKey = k; listScreen(r.elections);
    }
  }

  function listScreen(list) {
    mount(card(
      h('div', { class: 'row between' }, h('h1', null, t('elections_title')), h('button', { class: 'btn primary', onclick: createScreen }, t('new_election'))),
      list.length ? list.map(function (e) {
        return h('div', { class: 'li' },
          h('div', null, h('b', null, e.title), h('small', null, e.voters + ' ' + t('voters_word') + ' · ' + fmtDate(e.created_at))),
          badge(e.status), h('a', { class: 'btn', href: '#admin=' + e.id }, t('open')),
          h('button', { class: 'btn small danger', 'aria-label': t('delete'), onclick: function () { deleteElection(e, list); } }, t('delete')));
      }) : h('p', { class: 'muted' }, t('no_elections')),
      h('hr'), h('button', { class: 'btn', onclick: changeSetupKey }, t('change_setup_key'))));
  }

  async function deleteElection(e, list) {
    if (!(await confirmModal(t('delete_title'), t('delete_body', { title: e.title }), true))) return;
    var r = await safe(function () { return rpc('admin_delete', { p_setup: S.setupKey, p_id: e.id }); });
    if (!r) return;
    if (r.error) return toast(errText(r.error, r), 'err');
    toast(t('deleted'));
    listScreen(list.filter(function (x) { return x.id !== e.id; }));
  }

  // Forgotten admin keys: the setup key can set two new ones for this election.
  async function resetKeys() {
    var v = await askModal({
      title: t('reset_keys_title'), intro: t('reset_keys_intro'), fields: [
        { name: 's', label: t('setup_key'), type: 'password' },
        { name: 'n', label: t('admins_count'), type: 'number', value: '2', hint: t('admins_count_hint') }]
    });
    if (!v) return;
    var n = Math.min(5, Math.max(2, parseInt(v.n, 10) || 2));
    var keys = []; for (var i = 0; i < n; i++) keys.push(randKey());
    var r = await safe(function () { return rpc('admin_reset_keys', { p_setup: v.s.trim(), p_id: S.id, p_key_a: keys[0], p_key_b: keys[1], p_extra: keys.slice(2) }); });
    if (!r) return;
    if (r.error) return toast(errText(r.error, r), 'err');
    await askModal({ title: t('keys_reset_done'), intro: t('keys_reset_note') + '  ' + keys.map(function (k, i) { return 'ABCDE'[i] + ' = ' + k; }).join(' · '), fields: [], ok: 'OK' });
  }

  async function changeSetupKey() {
    var v = await askModal({
      title: t('change_setup_key'), fields: [
        { name: 'o', label: t('setup_key_old'), type: 'password' },
        { name: 'n', label: t('setup_key_new'), type: 'text', hint: t('setup_key_new_hint') }]
    });
    if (!v) return;
    var r = await safe(function () { return rpc('admin_change_setup_key', { p_old: v.o.trim(), p_new: v.n.trim() }); });
    if (!r) return;
    if (r.error) return toast(errText(r.error), 'err');
    S.setupKey = v.n.trim(); toast(t('saved'));
  }

  function createScreen() {
    var title = h('input', { placeholder: t('election_title_ph') });
    var keyIn = [0, 1, 2, 3, 4].map(function () { return h('input', { value: randKey(), autocomplete: 'off' }); });
    var keyFields = keyIn.map(function (inp, i) { return field(t('key_n', { l: 'ABCDE'[i] }), inp); });
    var nSel = h('select', { onchange: function () { showKeys(+nSel.value); } },
      [2, 3, 4, 5].map(function (n) { return h('option', { value: n }, String(n)); }));
    function showKeys(n) { keyFields.forEach(function (f, i) { f.style.display = i < n ? '' : 'none'; }); }
    showKeys(2);
    var file = h('input', { type: 'file', accept: '.json,.txt,.csv,.docx,.pdf' });
    var err = h('p', { class: 'error', role: 'alert' });
    var btn = h('button', { class: 'btn primary', onclick: go }, t('create'));
    mount(card(h('h1', null, t('new_election')), field(t('election_title'), title),
      h('h3', null, t('admin_keys')), h('p', { class: 'muted' }, t('admin_keys_intro')),
      field(t('admins_count'), nSel, t('admins_count_hint')), keyFields,
      field(t('template_file'), file, t('template_hint')), err,
      h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: adminHome }, t('back')), btn)));

    async function go() {
      err.textContent = '';
      var cfg = Logic.defaultConfig(), voters = [], tt = title.value.trim();
      if (file.files[0]) {
        try {
          var txt = await readAnyFile(file.files[0]), j = null;
          try { j = JSON.parse(txt); } catch (e) { /* plain list */ }
          if (j && !Array.isArray(j) && typeof j === 'object') {
            if (j.config) cfg = j.config;
            if (!tt && j.title) tt = String(j.title);
            voters = Logic.parseVoters(JSON.stringify(j.voters || []));
          } else voters = Logic.parseVoters(txt);
        } catch (e) { err.textContent = t('err_file'); return; }
      }
      if (!tt) { err.textContent = errText('title'); return; }
      btn.disabled = true;
      var keys = keyIn.slice(0, +nSel.value).map(function (x) { return x.value.trim(); });
      var a = keys[0];
      var r = await safe(function () {
        return rpc('admin_create', { p_setup: S.setupKey, p_title: tt, p_config: cfg, p_voters: voters, p_key_a: keys[0], p_key_b: keys[1], p_extra: keys.slice(2) });
      }, err);
      btn.disabled = false;
      if (!r) return;
      if (r.error) { err.textContent = errText(r.error, r); return; }
      S.id = r.id; S.key = a; S.codes = {}; S.results = null; S.tab = 'overview';
      createdScreen(r.id, keys, tt);
    }
  }

  function createdScreen(id, keys, title) {
    var adminLink = siteBase() + '#admin=' + id;
    mount(card(h('h1', null, t('created_title')), h('p', null, title),
      h('p', { class: 'warn' }, t('created_warn')),
      h('div', { class: 'keybox' }, keys.map(function (k, i) { return h('div', null, h('small', null, t('key_n', { l: 'ABCDE'[i] })), h('code', null, k)); })),
      h('p', { class: 'muted' }, t('created_link')), h('code', { class: 'block' }, adminLink),
      h('div', { class: 'row end' },
        h('button', { class: 'btn', onclick: function () { copyText(keys.map(function (k, i) { return t('key_n', { l: 'ABCDE'[i] }) + ': ' + k; }).join('\n') + '\n' + adminLink); } }, t('copy_all')),
        h('button', { class: 'btn primary', onclick: function () { location.hash = '#admin=' + id; } }, t('continue')))));
  }

  // ------------------------------------------------------------- election ---
  function adminElection(id) {
    stopTimer();
    if (S.id !== id) { S.id = id; S.key = null; S.data = null; S.codes = {}; S.results = null; S.tab = 'overview'; }
    if (S.key) return load(true);
    loginScreen();
  }

  function loginScreen(msg) {
    var inp = h('input', { type: 'password', autocomplete: 'off', placeholder: t('admin_key') });
    var err = h('p', { class: 'error', role: 'alert' }, msg || '');
    var btn = h('button', { class: 'btn primary', onclick: go }, t('enter'));
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') go(); });
    mount(card(h('a', { href: '#admin', class: 'link' }, '← ' + t('all_elections')), h('h1', null, t('admin_login_title')),
      h('p', null, t('admin_login_intro')), field(t('admin_key'), inp), err, btn,
      h('hr'), h('button', { class: 'btn small', onclick: resetKeys }, t('forgot_keys'))));
    setTimeout(function () { inp.focus(); }, 50);
    async function go() {
      var k = inp.value.trim(); if (!k) return;
      S.key = k; btn.disabled = true; err.textContent = '';
      var ok = await load(true);
      if (!ok) btn.disabled = false;
    }
  }

  async function load(first) {
    var r = await safe(function () { return rpc('admin_get', { p_id: S.id, p_key: S.key }); });
    if (!r) { if (first) loginScreen(t('err_network')); return false; }
    if (r.error) { S.key = null; loginScreen(errText(r.error, r)); return false; }
    S.data = r;
    if (first) { render(); startTimer(); }
    return true;
  }

  async function reload() { if (await load(false)) render(); }

  function startTimer() {
    stopTimer();
    S.timer = setInterval(async function () {
      if (!S.data || S.data.election.status === 'draft') return;
      if (S.tab !== 'overview' && S.tab !== 'voters') return;
      var a = document.activeElement;
      if ((a && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) || document.querySelector('.overlay')) return;
      if (await load(false)) render();
    }, 20000);
  }

  function render() {
    var d = S.data, e = d.election, y = window.scrollY;
    var tabs = h('nav', { class: 'tabs' }, TABS.map(function (k) {
      return h('button', { class: 'tab' + (S.tab === k ? ' on' : ''), onclick: function () { S.tab = k; render(); } }, t('tab_' + k));
    }));
    var body = ({ overview: overviewTab, setup: setupTab, voters: votersTab, codes: codesTab, results: resultsTab, journal: journalTab })[S.tab]();
    mount(h('div', { class: 'row between' }, h('a', { href: '#admin', class: 'link' }, '← ' + t('all_elections')),
      h('small', { class: 'muted' }, t('logged_as', { slot: d.slot }))),
      h('div', { class: 'row between' }, h('h1', null, e.title), badge(e.status)), tabs, body);
    window.scrollTo(0, y);
  }

  // two-admin action: asks for the second admin's key inside the dialog
  async function doTwo(fn, o, mkArgs) {
    o.fields = (o.fields || []).concat([{ name: 'k2', label: t('second_key'), type: 'password', hint: t('second_key_intro') }]);
    var v = await askModal(o);
    if (!v) return null;
    var k2 = (v.k2 || '').trim();
    if (!k2) { toast(errText('bad_key'), 'err'); return null; }
    var args = Object.assign({ p_id: S.id, k1: S.key, k2: k2 }, mkArgs ? mkArgs(v) : {});
    var r = await safe(function () { return rpc(fn, args); });
    if (!r) return null;
    if (r.error) { toast(errText(r.error, r), 'err'); return null; }
    return r;
  }

  // -------------------------------------------------------------- overview --
  function overviewTab() {
    var d = S.data, e = d.election, vs = activeVoters(), total = vs.length;
    var voted = vs.filter(function (v) { return v.voted; }).length;
    var rules = Logic.normRules(e.config && e.config.rules), q = Logic.quorumInfo(voted, e.extended, rules);
    var out = [];

    out.push(card(h('h3', null, t('status')), h('p', null, t('status_line_' + e.status, { date: fmtDate(e.closes_at), open: fmtDate(e.opens_at) })),
      e.status !== 'draft' ? [
        h('p', null, t('turnout_line', { n: voted, total: total })), bar(voted, total, q.min || null),
        q.min > 0 ? h('small', { class: q.met ? 'ok' : 'warn' }, t('quorum_line', { min: q.min, n: voted })) : null,
        e.extended ? h('small', { class: 'muted' }, ' · ' + t('extended_flag')) : null] : null));

    if (e.status === 'draft') {
      var cfgOk = Logic.configError(e.config) === null;
      var codesOk = total > 0 && vs.every(function (v) { return v.has_code; });
      var closes = h('input', { type: 'datetime-local', value: toLocalInput(new Date(Date.now() + rules.extendHours * 3600e3)) });
      var opens = h('input', { type: 'datetime-local' });
      var err = h('p', { class: 'error', role: 'alert' });
      var openBtn = h('button', { class: 'btn primary', disabled: !(cfgOk && codesOk), onclick: openVote }, t('open_voting'));
      out.push(card(h('h3', null, t('checklist')),
        check(cfgOk, t('chk_positions')), check(total > 0, t('chk_voters', { n: total })), check(codesOk, t('chk_codes')),
        field(t('closes_at'), closes, t('tz_hint')), field(t('opens_at_opt'), opens), err, openBtn));
      async function openVote() {
        err.textContent = '';
        if (!closes.value) { err.textContent = errText('bad_dates'); return; }
        if (!(await confirmModal(t('open_voting'), t('open_confirm')))) return;
        var r = await safe(function () {
          return rpc('admin_open', { p_id: S.id, p_key: S.key, p_opens: opens.value ? new Date(opens.value).toISOString() : null, p_closes: new Date(closes.value).toISOString() });
        }, err);
        if (!r) return;
        if (r.error) { err.textContent = errText(r.error, r); return; }
        toast(t('voting_opened')); S.tab = 'overview'; reload();
      }
    } else if (e.status === 'open' || e.status === 'scheduled') {
      out.push(card(h('h3', null, t('actions')), h('p', { class: 'muted' }, t('results_hidden_note')),
        h('div', { class: 'row' }, h('button', { class: 'btn', onclick: extendFlow }, t('extend')),
          h('button', { class: 'btn danger', onclick: closeFlow }, t('close_now')))));
    } else {
      out.push(card(h('h3', null, t('voting_closed')), h('button', { class: 'btn primary', onclick: function () { S.tab = 'results'; render(); } }, t('go_results'))));
    }
    if (e.released) out.push(publicLinkCard());
    return out;
  }

  function check(ok, text) { return h('div', { class: 'chk ' + (ok ? 'ok' : 'warn') }, h('b', null, ok ? '✓' : '✗'), ' ' + text); }

  function publicLinkCard() {
    var url = siteBase() + '#r=' + S.id;
    return card(h('h3', null, t('public_results_link')), h('code', { class: 'block' }, url),
      h('button', { class: 'btn', onclick: function () { copyText(url); } }, t('copy')));
  }

  async function extendFlow() {
    var rules = Logic.normRules(S.data.election.config && S.data.election.config.rules);
    var r = await doTwo('admin_extend', {
      title: t('extend'), intro: t('extend_intro'), ok: t('extend'),
      fields: [{ name: 'd', label: t('new_close'), type: 'datetime-local', value: toLocalInput(new Date(Date.now() + rules.extendHours * 3600e3)) }]
    }, function (v) { return { p_closes: new Date(v.d).toISOString() }; });
    if (r) { S.results = null; toast(t('saved')); reload(); }
  }

  async function closeFlow() {
    var r = await doTwo('admin_close', { title: t('close_now'), intro: t('close_confirm'), danger: true, ok: t('close_now') });
    if (r) { S.results = null; S.tab = 'results'; toast(t('voting_closed')); reload(); }
  }

  // ----------------------------------------------------------------- setup --
  function setupTab() {
    var d = S.data, e = d.election, cfg = e.config || Logic.defaultConfig(), rules = Logic.normRules(cfg.rules);
    var draft = e.status === 'draft', total = activeVoters().length;

    var exportBtn = h('button', { class: 'btn', onclick: function () {
      var tpl = { title: e.title, config: cfg, voters: d.voters.filter(function (v) { return v.active; }).map(function (v) { return { name: v.name, phone: v.phone }; }) };
      downloadFile((Logic.slug(e.title) || 'election') + '.election.json', JSON.stringify(tpl, null, 2));
    } }, t('export_json'));

    if (!draft) {
      return card(h('h3', null, t('tab_setup')), h('p', { class: 'muted' }, t('setup_locked')),
        (cfg.positions || []).map(function (p) {
          return h('div', { class: 'li' }, h('div', null, h('b', null, p.name), h('small', null, t('type_' + p.type) + ' · ' + p.candidates.map(function (c) { return c.name; }).join(', '))));
        }),
        h('p', null, t('rules_line', { q: rules.quorum, f: rules.quorumFallback, h: rules.extendHours, b: rules.countBlank ? t('yes') : t('no') })), exportBtn);
    }

    var forms = (cfg.positions || []).map(function (p) {
      return { name: p.name, type: p.type, win: p.win || 'plurality', lines: p.candidates.map(function (c) { return c.name; }) };
    });
    var titleIn = h('input', { value: e.title });
    var posBox = h('div');
    function drawPositions() {
      posBox.replaceChildren.apply(posBox, forms.map(function (f, i) {
        var ta = h('textarea', { rows: 4, placeholder: f.type === 'yesno' ? t('cand_one_ph') : t('cand_lines_ph') }, f.lines.join('\n'));
        ta.addEventListener('input', function () { f.lines = ta.value.split('\n'); });
        var nameIn = h('input', { value: f.name, placeholder: t('position_name_ph') });
        nameIn.addEventListener('input', function () { f.name = nameIn.value; });
        var type = h('select', { onchange: function () { f.type = type.value; drawPositions(); } },
          h('option', { value: 'candidates' }, t('type_candidates')), h('option', { value: 'yesno' }, t('type_yesno')));
        type.value = f.type;
        var win = h('select', { onchange: function () { f.win = win.value; } },
          h('option', { value: 'plurality' }, t('win_plurality')), h('option', { value: 'majority' }, t('win_majority')));
        win.value = f.win;
        return h('div', { class: 'posform' }, h('div', { class: 'row between' }, h('b', null, t('position_n', { n: i + 1 })),
          h('button', { class: 'btn small danger', onclick: function () { forms.splice(i, 1); drawPositions(); } }, t('remove'))),
          field(t('position_name'), nameIn), h('div', { class: 'grid2' }, field(t('ballot_type'), type), field(t('win_rule'), win)),
          field(f.type === 'yesno' ? t('candidate_one') : t('candidates_lines'), ta));
      }));
    }
    drawPositions();

    var blank = h('input', { type: 'checkbox', checked: rules.countBlank });
    var qIn = h('input', { type: 'number', min: '0', value: rules.quorum });
    var fIn = h('input', { type: 'number', min: '0', value: rules.quorumFallback });
    var hIn = h('input', { type: 'number', min: '1', value: rules.extendHours });
    var err = h('p', { class: 'error', role: 'alert' });
    var fileIn = h('input', { type: 'file', accept: '.json,application/json' });

    async function save() {
      err.textContent = '';
      var cfgNew = { positions: Logic.buildPositions(forms), rules: Logic.normRules({ countBlank: blank.checked, quorum: qIn.value, quorumFallback: fIn.value, extendHours: hIn.value }) };
      var ce = Logic.configError(cfgNew);
      if (ce) { err.textContent = t('err_config') + ' ' + t('cfg_' + ce); return; }
      var r = await safe(function () { return rpc('admin_save_config', { p_id: S.id, p_key: S.key, p_title: titleIn.value, p_config: cfgNew }); }, err);
      if (!r) return;
      if (r.error) { err.textContent = errText(r.error, r); return; }
      toast(t('saved')); reload();
    }
    async function importJson() {
      var f = fileIn.files[0]; if (!f) return;
      try {
        var j = JSON.parse(await readFileText(f));
        if (!(await confirmModal(t('import_json'), t('import_confirm')))) return;
        if (j.config) {
          var r1 = await rpc('admin_save_config', { p_id: S.id, p_key: S.key, p_title: j.title || e.title, p_config: j.config });
          if (r1.error) return toast(errText(r1.error, r1), 'err');
        }
        if (j.voters) {
          var r2 = await rpc('admin_set_voters', { p_id: S.id, p_key: S.key, p_voters: Logic.parseVoters(JSON.stringify(j.voters)) });
          if (r2.error) return toast(errText(r2.error, r2), 'err');
        }
        toast(t('saved')); reload();
      } catch (e2) { toast(t('err_file'), 'err'); }
    }

    return [
      card(h('h3', null, t('tab_setup')), field(t('election_title'), titleIn)),
      card(h('h3', null, t('positions')), posBox,
        h('button', { class: 'btn', onclick: function () { forms.push({ name: '', type: 'candidates', win: 'plurality', lines: [] }); drawPositions(); } }, '+ ' + t('add_position'))),
      card(h('h3', null, t('rules')),
        h('label', { class: 'check' }, blank, h('span', null, t('rule_blank'))),
        h('div', { class: 'grid2' }, field(t('quorum'), qIn, t('quorum_hint', { n: total })), field(t('quorum_fallback'), fIn)),
        h('div', { class: 'row' }, h('button', { class: 'btn small', onclick: function () { qIn.value = Math.floor(total / 2) + 1; fIn.value = Math.ceil(total / 3); } }, t('quorum_preset')),
          h('small', { class: 'muted' }, t('quorum_preset_hint'))),
        field(t('extend_hours'), hIn)),
      h('div', { class: 'sticky' }, err, h('button', { class: 'btn primary big', onclick: save }, t('save'))),
      card(h('h3', null, t('json_title')), h('p', { class: 'muted' }, t('json_intro')),
        h('div', { class: 'row' }, exportBtn), field(t('import_json'), fileIn), h('button', { class: 'btn', onclick: importJson }, t('import_json')))
    ];
  }

  // ---------------------------------------------------------------- voters --
  function votersTab() {
    var d = S.data, e = d.election;
    return e.status === 'draft' ? votersDraft() : votersLive();
  }

  function votersDraft() {
    var d = S.data;
    var rows = d.voters.map(function (v) { return { name: v.name, phone: v.phone }; });
    var hadCodes = d.voters.some(function (v) { return v.has_code; });
    var tbody = h('tbody');
    var count = h('b', null, '');
    function draw() {
      count.textContent = rows.filter(function (r) { return r.name.trim(); }).length;
      tbody.replaceChildren.apply(tbody, rows.map(function (r, i) {
        var n = h('input', { value: r.name }); n.addEventListener('input', function () { r.name = n.value; count.textContent = rows.filter(function (x) { return x.name.trim(); }).length; });
        var p = h('input', { value: r.phone, inputmode: 'tel', placeholder: '243…' }); p.addEventListener('input', function () { r.phone = p.value; });
        return h('tr', null, h('td', null, i + 1), h('td', null, n), h('td', null, p),
          h('td', null, h('button', { class: 'btn small', 'aria-label': t('remove'), onclick: function () { rows.splice(i, 1); draw(); } }, '✕')));
      }));
    }
    draw();
    var paste = h('textarea', { rows: 5, placeholder: t('paste_ph') });
    var file = h('input', { type: 'file', accept: '.json,.txt,.csv,.docx,.pdf' });
    var err = h('p', { class: 'error', role: 'alert' });
    async function save() {
      err.textContent = '';
      if (hadCodes && !(await confirmModal(t('save_voters'), t('voters_reset_codes'), true))) return;
      var r = await safe(function () {
        return rpc('admin_set_voters', { p_id: S.id, p_key: S.key, p_voters: rows.filter(function (x) { return x.name.trim(); }) });
      }, err);
      if (!r) return;
      if (r.error) { err.textContent = errText(r.error, r); return; }
      S.codes = {}; toast(t('saved')); reload();
    }
    return [
      card(h('h3', null, t('tab_voters') + ' (', count, ')'), h('p', { class: 'muted' }, t('voters_draft_intro')),
        h('div', { class: 'tablewrap' }, h('table', null, h('thead', null, h('tr', null, h('th', null, '#'), h('th', null, t('name')), h('th', null, t('phone')), h('th', null, ''))), tbody)),
        h('button', { class: 'btn', onclick: function () { rows.push({ name: '', phone: '' }); draw(); } }, '+ ' + t('add_voter'))),
      card(h('h3', null, t('bulk_add')), h('p', { class: 'muted' }, t('bulk_hint')), paste,
        h('div', { class: 'row' }, h('button', { class: 'btn', onclick: function () {
          var add = Logic.parseVoters(paste.value); rows.push.apply(rows, add); paste.value = ''; draw(); toast(t('added_n', { n: add.length }));
        } }, t('add_from_text'))),
        field(t('or_file'), file),
        h('button', { class: 'btn', onclick: async function () {
          if (!file.files[0]) return;
          try { var add = Logic.parseVoters(await readAnyFile(file.files[0])); rows.push.apply(rows, add); draw(); toast(t('added_n', { n: add.length })); } catch (e2) { toast(t('err_file'), 'err'); }
        } }, t('add_from_file'))),
      h('div', { class: 'sticky' }, err, h('button', { class: 'btn primary big', onclick: save }, t('save_voters')))
    ];
  }

  function votersLive() {
    var d = S.data, vs = d.voters;
    var act = vs.filter(function (v) { return v.active; });
    var voted = act.filter(function (v) { return v.voted; }).length;
    var tbody = h('tbody', null, vs.map(function (v) {
      var ph = h('input', { value: v.phone, inputmode: 'tel', placeholder: '243…' });
      ph.addEventListener('change', async function () {
        var r = await safe(function () { return rpc('admin_update_phone', { p_id: S.id, p_key: S.key, p_voter_id: v.id, p_phone: ph.value }); });
        if (r && r.ok) { v.phone = ph.value.trim(); toast(t('saved')); }
      });
      var acts = [];
      if (v.active && !v.voted) {
        acts.push(h('button', { class: 'btn small', onclick: function () { reissue(v); } }, t('new_code')));
        acts.push(h('button', { class: 'btn small danger', onclick: function () { deactivate(v); } }, t('remove')));
      }
      return h('tr', { class: v.active ? '' : 'off' }, h('td', null, v.num), h('td', null, v.name), h('td', null, ph),
        h('td', null, v.voted ? h('b', { class: 'ok' }, '✓') : '—'), h('td', null, v.locked ? '🔒' : ''), h('td', { class: 'acts' }, acts));
    }));
    return [
      card(h('div', { class: 'row between' }, h('h3', null, t('tab_voters')), h('button', { class: 'btn', onclick: addVoter }, '+ ' + t('add_voter'))),
        h('p', null, t('turnout_line', { n: voted, total: act.length })), bar(voted, act.length),
        h('div', { class: 'tablewrap' }, h('table', null, h('thead', null, h('tr', null, h('th', null, '#'), h('th', null, t('name')), h('th', null, t('phone')), h('th', null, t('voted')), h('th', null, ''), h('th', null, ''))), tbody)),
        h('small', { class: 'muted' }, t('voters_live_hint')))
    ];
  }

  async function reissue(v) {
    var tok = randToken(24), pin = randPin();
    var r = await doTwo('admin_reissue', { title: t('new_code'), intro: t('reissue_intro', { name: v.name }), ok: t('new_code') },
      function () { return { p_voter_id: v.id, p_token: tok, p_pin: pin }; });
    if (r) { S.codes[v.id] = { token: tok, pin: pin }; S.tab = 'codes'; toast(t('reissued')); reload(); }
  }

  async function deactivate(v) {
    var r = await doTwo('admin_voter_change', { title: t('remove'), intro: t('deactivate_intro', { name: v.name }), danger: true, ok: t('remove') },
      function () { return { p_action: 'deactivate', p_voter: { id: v.id } }; });
    if (r) { toast(t('saved')); reload(); }
  }

  async function addVoter() {
    var r = await doTwo('admin_voter_change', {
      title: t('add_voter'), intro: t('add_live_intro'), ok: t('add_voter'),
      fields: [{ name: 'n', label: t('name') }, { name: 'p', label: t('phone'), type: 'tel' }]
    }, function (v) { return { p_action: 'add', p_voter: { name: v.n, phone: v.p } }; });
    if (r) { toast(t('saved')); reload(); }
  }

  // ----------------------------------------------------------------- codes --
  function tpl(kind) {
    var saved = null;
    try { saved = localStorage.getItem('tpl:' + kind + ':' + getLang()); } catch (e) { /* optional */ }
    return saved || t('tpl_' + kind + '_default');
  }
  function fillTpl(text, v, code) {
    var e = S.data.election;
    return text.replace(/\{name\}/g, v.name).replace(/\{title\}/g, e.title).replace(/\{link\}/g, linkFor(code.token))
      .replace(/\{pin\}/g, code.pin).replace(/\{closes\}/g, fmtDate(e.closes_at));
  }
  function waLink(phone, text) {
    var digits = String(phone || '').replace(/\D/g, '');
    return digits ? 'https://wa.me/' + digits + '?text=' + encodeURIComponent(text) : null;
  }

  async function generateCodes(ids) {
    var arr = ids.map(function (id) { return { id: id, token: randToken(24), pin: randPin() }; });
    var r = await safe(function () { return rpc('admin_set_codes', { p_id: S.id, p_key: S.key, p_codes: arr }); });
    if (!r) return;
    if (r.error) return toast(errText(r.error, r), 'err');
    arr.forEach(function (c) { S.codes[c.id] = { token: c.token, pin: c.pin }; });
    toast(t('codes_generated', { n: r.count })); reload();
  }

  function codesTab() {
    var d = S.data, e = d.election, draft = e.status === 'draft', vs = activeVoters();
    var missing = vs.filter(function (v) { return !v.has_code; });
    var linkTa = h('textarea', { rows: 6 }, tpl('link')), pinTa = h('textarea', { rows: 3 }, tpl('pin'));
    function saveTpl() {
      try { localStorage.setItem('tpl:link:' + getLang(), linkTa.value); localStorage.setItem('tpl:pin:' + getLang(), pinTa.value); toast(t('saved')); } catch (e2) { /* optional */ }
    }
    function resetTpl() {
      try { localStorage.removeItem('tpl:link:' + getLang()); localStorage.removeItem('tpl:pin:' + getLang()); } catch (e2) { /* optional */ }
      linkTa.value = t('tpl_link_default'); pinTa.value = t('tpl_pin_default');
    }

    var withCodes = vs.filter(function (v) { return S.codes[v.id]; });
    var tbody = h('tbody', null, vs.map(function (v) {
      var c = S.codes[v.id], cells = [];
      if (c) {
        var lm = function () { return fillTpl(linkTa.value, v, c); }, pm = function () { return fillTpl(pinTa.value, v, c); };
        var wl = waLink(v.phone, lm()), wp = waLink(v.phone, pm());
        cells.push(h('button', { class: 'btn small', onclick: function () { copyText(lm()); } }, t('copy_link')));
        cells.push(h('button', { class: 'btn small', onclick: function () { copyText(pm()); } }, t('copy_pin')));
        // href is rebuilt on click so edits to the message template are always used
        cells.push(wl ? h('a', { class: 'btn small wa', href: wl, target: '_blank', rel: 'noopener',
          onclick: function (ev) { ev.currentTarget.href = waLink(v.phone, lm()) || wl; } }, 'WhatsApp ' + t('wa_link')) : h('small', { class: 'muted' }, t('no_phone')));
        cells.push(wp ? h('a', { class: 'btn small wa', href: wp, target: '_blank', rel: 'noopener',
          onclick: function (ev) { ev.currentTarget.href = waLink(v.phone, pm()) || wp; } }, 'WhatsApp ' + t('wa_pin')) : null);
        cells.push(h('button', { class: 'btn small', onclick: function () {
          qrCanvas(linkFor(c.token), 8).toBlob(function (b) { downloadFile((Logic.slug(v.name) || 'qr') + '.png', b); });
        } }, 'QR'));
      } else if (!v.has_code || draft) {
        cells.push(h('button', { class: 'btn small', onclick: function () { generateCodes([v.id]); } }, v.has_code ? t('new_code') : t('generate')));
      } else {
        cells.push(h('small', { class: 'muted' }, t('code_hidden')));
        cells.push(h('button', { class: 'btn small', onclick: function () { reissue(v); } }, t('new_code')));
      }
      var sent = h('input', { type: 'checkbox', checked: v.sent, 'aria-label': t('sent') });
      sent.addEventListener('change', async function () {
        var r = await safe(function () { return rpc('admin_mark_sent', { p_id: S.id, p_key: S.key, p_ids: [v.id], p_sent: sent.checked }); });
        if (r && r.ok) v.sent = sent.checked;
      });
      return h('tr', null, h('td', null, v.num), h('td', null, v.name), h('td', null, v.phone || '—'), h('td', { class: 'acts' }, cells), h('td', null, sent));
    }));

    return [
      card(h('h3', null, t('tab_codes')), h('p', { class: 'muted' }, t('codes_intro')),
        h('p', { class: 'warn' }, t('codes_warn')),
        h('div', { class: 'row' },
          h('button', { class: 'btn primary', disabled: !missing.length, onclick: function () { generateCodes(missing.map(function (v) { return v.id; })); } }, t('generate_missing', { n: missing.length })),
          draft ? h('button', { class: 'btn', onclick: async function () {
            if (await confirmModal(t('regen_all'), t('regen_all_confirm'), true)) generateCodes(vs.map(function (v) { return v.id; }));
          } }, t('regen_all')) : null),
        h('div', { class: 'row' },
          h('button', { class: 'btn', disabled: !withCodes.length, onclick: function () { downloadAll(linkTa, pinTa, withCodes); } }, t('download_all')),
          h('button', { class: 'btn', disabled: !withCodes.length, onclick: function () { printCards(withCodes); } }, t('print_cards')))),
      card(h('h3', null, t('messages')), h('p', { class: 'muted' }, t('tpl_hint')),
        field(t('msg_link'), linkTa), field(t('msg_pin'), pinTa),
        h('div', { class: 'row' }, h('button', { class: 'btn', onclick: saveTpl }, t('save_templates')), h('button', { class: 'btn', onclick: resetTpl }, t('reset')))),
      card(h('h3', null, t('tab_voters')), h('div', { class: 'tablewrap' },
        h('table', null, h('thead', null, h('tr', null, h('th', null, '#'), h('th', null, t('name')), h('th', null, t('phone')), h('th', null, t('send')), h('th', null, t('sent')))), tbody)))
    ];
  }

  function downloadAll(linkTa, pinTa, list) {
    var out = list.map(function (v) {
      var c = S.codes[v.id];
      return { num: v.num, name: v.name, phone: v.phone, link: linkFor(c.token), pin: c.pin, message_link: fillTpl(linkTa.value, v, c), message_pin: fillTpl(pinTa.value, v, c) };
    });
    downloadFile((Logic.slug(S.data.election.title) || 'election') + '.messages.json', JSON.stringify({ secret: true, voters: out }, null, 2));
  }

  function printCards(list) {
    var area = h('div', { id: 'print-area' }, list.map(function (v) {
      var c = S.codes[v.id];
      var img = h('img', { src: qrCanvas(linkFor(c.token), 5).toDataURL('image/png'), alt: 'QR' });
      return h('div', { class: 'pcard' }, h('b', null, v.num + '. ' + v.name), h('div', { class: 'small' }, S.data.election.title), img, h('small', null, t('print_scan')));
    }));
    document.body.append(area); document.body.classList.add('printing');
    setTimeout(function () {
      window.print();
      setTimeout(function () { area.remove(); document.body.classList.remove('printing'); }, 800);
    }, 150);
  }

  // --------------------------------------------------------------- results --
  function resultsTab() {
    var e = S.data.election;
    if (e.status !== 'closed') return card(h('h3', null, t('tab_results')), h('p', null, t('results_not_closed')));
    if (!S.results) {
      return card(h('h3', null, t('tab_results')), h('p', null, t('results_locked')),
        h('button', { class: 'btn primary', onclick: fetchResults }, t('show_results')));
    }
    var data = S.results, comp = computeResults(data);
    var node = renderResults(data, comp, {
      quorum: function (c) {
        return c.quorum.extended ? null : h('div', { class: 'row' }, h('button', { class: 'btn', onclick: extendFlow }, t('extend')));
      },
      position: function (pos, d) {
        if (d.type === 'candidates' && d.runoff.length >= 2) return h('button', { class: 'btn', onclick: function () { runoff(pos, d); } }, t('create_runoff'));
        if (d.type === 'yesno' && d.redo) return h('button', { class: 'btn', onclick: function () { runoff(pos, d); } }, t('redo_vote'));
        return null;
      }
    });
    var exp = h('button', { class: 'btn', onclick: function () {
      downloadFile((Logic.slug(e.title) || 'election') + '.results.json', JSON.stringify({
        title: e.title, ballots: data.ballots, registered: data.active, voted: data.voted, extended: data.extended,
        counts: data.counts, decisions: comp.decisions.map(function (x) { return { position: x.pos.name, status: x.d.status, winner: x.d.winner ? x.d.winner.name : null }; }), receipts: data.receipts
      }, null, 2));
    } }, t('export_results'));
    var rel = e.released ? publicLinkCard() : card(h('h3', null, t('release_title')), h('p', { class: 'muted' }, t('release_intro')),
      h('button', { class: 'btn primary', onclick: release }, t('release')));
    return [node, rel, card(h('h3', null, t('reuse_title')), h('p', { class: 'muted' }, t('reuse_intro')),
      h('div', { class: 'row' }, exp, h('button', { class: 'btn', onclick: reuse }, t('reuse'))))];
  }

  async function fetchResults() {
    var r = await doTwo('admin_results', { title: t('show_results'), intro: t('results_two_keys'), ok: t('show_results') });
    if (r) { S.results = r; render(); }
  }

  async function release() {
    var r = await doTwo('admin_release', { title: t('release'), intro: t('release_confirm'), ok: t('release') });
    if (r) { toast(t('released')); reload(); }
  }

  async function cloneTo(title, cfg, okLabel) {
    var r = await doTwo('admin_clone', { title: okLabel, intro: t('clone_intro'), ok: okLabel,
      fields: [{ name: 't', label: t('election_title'), value: title }] },
      function (v) { return { p_title: v.t, p_config: cfg }; });
    if (!r) return;
    S.id = r.id; S.codes = {}; S.results = null; S.data = null; S.tab = 'voters';
    toast(t('cloned')); location.hash = '#admin=' + r.id;
  }

  function runoff(pos, d) {
    var e = S.data.election, cfg = e.config;
    var cands = pos.type === 'yesno' ? pos.candidates : pos.candidates.filter(function (c) { return d.runoff.indexOf(c.id) >= 0; });
    var cfgNew = { positions: [{ id: pos.id, name: pos.name, type: pos.type, win: 'plurality', candidates: cands }], rules: cfg.rules };
    cloneTo(e.title + ' - ' + t('runoff_word') + ' ' + pos.name, cfgNew, d.type === 'yesno' ? t('redo_vote') : t('create_runoff'));
  }

  function reuse() {
    var e = S.data.election;
    cloneTo(e.title + ' (2)', e.config, t('reuse'));
  }

  // --------------------------------------------------------------- journal --
  function journalTab() {
    var a = S.data.audit;
    return card(h('h3', null, t('tab_journal')), h('p', { class: 'muted' }, t('journal_intro')),
      h('div', { class: 'tablewrap' }, h('table', null, h('thead', null, h('tr', null, h('th', null, t('when')), h('th', null, t('who')), h('th', null, t('what')))),
        h('tbody', null, a.map(function (x) {
          return h('tr', null, h('td', null, fmtDate(x.at)), h('td', null, x.actor || ''), h('td', null, x.action + (x.detail ? ' ' + JSON.stringify(x.detail) : '')));
        })))));
  }
})();
