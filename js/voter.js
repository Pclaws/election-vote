/* Voter screens: PIN -> ballot -> review -> confirm -> receipt. */
(function () {
  'use strict';

  window.voterApp = function (token) {
    var st = { token: token, pin: '', info: null, sel: {} };
    pinScreen();

    function shell() {
      var kids = Array.prototype.slice.call(arguments);
      mount(kids);
    }

    function messageScreen(kind, res) {
      var extra = null;
      if (kind === 'closed' && res && res.released && res.election_id) {
        extra = h('a', { class: 'btn primary', href: '#r=' + res.election_id }, t('see_results'));
      }
      var text = t('msg_' + kind + '_text', { date: res && res.opens_at ? fmtDate(res.opens_at) : '' });
      shell(card(h('h1', null, t('msg_' + kind + '_title')), h('p', null, text), extra));
    }

    function pinScreen(msg) {
      var pin = h('input', {
        class: 'pin', type: 'password', inputmode: 'numeric', maxlength: '4', autocomplete: 'one-time-code',
        placeholder: '••••', 'aria-label': t('pin_label')
      });
      var err = h('p', { class: 'error', role: 'alert' }, msg || '');
      var btn = h('button', { class: 'btn primary big', onclick: go }, t('continue'));
      pin.addEventListener('keydown', function (e) { if (e.key === 'Enter') go(); });
      shell(card(h('h1', null, t('voter_welcome')), h('p', null, t('voter_pin_intro')), field(t('pin_label'), pin), err, btn));
      setTimeout(function () { pin.focus(); }, 50);

      async function go() {
        var v = pin.value.trim();
        if (!/^\d{4}$/.test(v)) { err.textContent = t('pin_format'); return; }
        btn.disabled = true; err.textContent = '';
        var res = await safe(function () { return rpc('voter_open', { p_token: st.token, p_pin: v }); }, err);
        btn.disabled = false;
        if (!res) return;
        if (res.error === 'bad_pin') { err.textContent = t('err_bad_pin', { n: res.left }); pin.value = ''; return; }
        if (res.error) return messageScreen(res.error, res);
        st.pin = v; st.info = res;
        if (res.voted) return doneScreen(null, true);
        ballotScreen();
      }
    }

    function label(pos, val) {
      if (val === 'BLANK') return t('blank');
      if (val === 'YES') return t('yes');
      if (val === 'NO') return t('no');
      var c = pos.candidates.filter(function (x) { return x.id === val; })[0];
      return c ? c.name : val;
    }

    function ballotScreen() {
      var info = st.info, positions = info.positions || [];
      var next = h('button', { class: 'btn primary big', onclick: review }, t('review_vote'));
      function refresh() { next.disabled = !positions.every(function (p) { return st.sel[p.id]; }); }
      function opt(pos, val, text, extra) {
        var inp = h('input', {
          type: 'radio', name: pos.id, value: val, checked: st.sel[pos.id] === val,
          onchange: function () { st.sel[pos.id] = val; refresh(); }
        });
        return h('label', { class: 'opt' + (val === 'BLANK' ? ' blank' : '') }, inp, h('span', { class: 'opt-t' }, text), extra || null);
      }
      var cards = positions.map(function (pos) {
        var opts;
        if (pos.type === 'yesno') {
          opts = [opt(pos, 'YES', t('yes')), opt(pos, 'NO', t('no')), opt(pos, 'BLANK', t('blank'))];
          return card(h('h2', null, pos.name), h('p', { class: 'cand-name' }, pos.candidates[0].name),
            h('p', { class: 'muted' }, t('yesno_question')), opts);
        }
        opts = pos.candidates.map(function (c) { return opt(pos, c.id, c.name); });
        opts.push(opt(pos, 'BLANK', t('blank')));
        return card(h('h2', null, pos.name), h('p', { class: 'muted' }, t('pick_one')), opts);
      });
      shell(card(h('h1', null, info.title), h('p', null, t('hello', { name: info.name })),
        info.closes_at ? h('p', { class: 'muted' }, t('closes_on', { date: fmtDate(info.closes_at) })) : null),
        cards, h('div', { class: 'sticky' }, next));
      refresh();
    }

    function review() {
      var positions = st.info.positions;
      var err = h('p', { class: 'error', role: 'alert' });
      var confirmBtn = h('button', { class: 'btn primary big', onclick: cast }, t('confirm_vote'));
      shell(card(h('h1', null, t('review_title')), h('p', null, t('review_intro')),
        positions.map(function (p) {
          return h('div', { class: 'rev' }, h('span', null, p.name), h('b', null, label(p, st.sel[p.id])));
        })),
        err,
        h('div', { class: 'stack' }, confirmBtn, h('button', { class: 'btn', onclick: ballotScreen }, t('change_vote'))));

      async function cast() {
        confirmBtn.disabled = true; err.textContent = '';
        var res = await safe(function () { return rpc('voter_cast', { p_token: st.token, p_pin: st.pin, p_choices: st.sel }); }, err);
        if (!res) { err.textContent = t('err_network_cast'); confirmBtn.disabled = false; return; }
        if (res.ok) {
          try { localStorage.setItem('receipt:' + st.token.slice(0, 10), res.receipt); } catch (e) { /* optional */ }
          return doneScreen(res.receipt, false);
        }
        if (res.error === 'already_voted') return doneScreen(null, true);
        if (res.error === 'closed' || res.error === 'not_open') return messageScreen(res.error, res);
        err.textContent = errText(res.error, res);
        confirmBtn.disabled = false;
      }
    }

    function doneScreen(receipt, already) {
      var saved = null;
      try { saved = localStorage.getItem('receipt:' + st.token.slice(0, 10)); } catch (e) { /* optional */ }
      receipt = receipt || saved;
      shell(card(h('div', { class: 'tick' }, '✓'),
        h('h1', null, already && !receipt ? t('already_voted_title') : t('done_title')),
        h('p', null, already && !receipt ? t('already_voted_text') : t('done_text')),
        receipt ? h('div', null, h('p', { class: 'muted' }, t('receipt_label')), h('div', { class: 'receipt' }, receipt),
          h('p', { class: 'muted' }, t('receipt_hint'))) : null));
    }
  };
})();
