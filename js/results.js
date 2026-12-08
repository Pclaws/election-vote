/* Results display, shared by the admin (after closing) and the public results page. */
(function () {
  'use strict';

  // data: {config, counts, ballots, voted, active, extended, receipts}
  window.computeResults = function (data) {
    var rules = Logic.normRules(data.config && data.config.rules);
    var positions = (data.config && data.config.positions) || [];
    return {
      rules: rules,
      quorum: Logic.quorumInfo(Number(data.voted) || 0, data.extended, rules),
      decisions: positions.map(function (p) { return { pos: p, d: Logic.decidePos(p, data.counts, rules) }; })
    };
  };

  function rowLabel(pos, row) {
    if (row.id === 'YES') return t('yes');
    if (row.id === 'NO') return t('no');
    return row.name;
  }

  window.renderResults = function (data, comp, actions) {
    actions = actions || {};
    var ballots = Number(data.ballots) || 0, active = Number(data.active) || 0;
    var q = comp.quorum;
    var turnoutPct = active ? Math.round(ballots * 100 / active) : 0;
    var root = h('div', { class: 'results' });

    root.append(card(
      h('h2', null, data.title),
      h('div', { class: 'stats' },
        h('div', null, h('b', null, ballots), h('small', null, t('res_ballots'))),
        h('div', null, h('b', null, active), h('small', null, t('res_registered'))),
        h('div', null, h('b', null, turnoutPct + '%'), h('small', null, t('res_turnout')))),
      q.min > 0 ? h('p', { class: q.met ? 'ok' : 'warn' }, q.met
        ? t('res_quorum_met', { n: q.voted, min: q.min })
        : t('res_quorum_not_met', { n: q.voted, min: q.min })) : null,
      !q.met && q.min > 0 ? h('div', { class: 'note' },
        q.extended ? t('res_quorum_after_ext') : t('res_quorum_extend_hint', { h: comp.rules.extendHours, min2: comp.rules.quorumFallback }),
        actions.quorum ? actions.quorum(comp) : null) : null
    ));

    comp.decisions.forEach(function (x) {
      var pos = x.pos, d = x.d;
      var maxN = Math.max.apply(null, d.rows.map(function (r) { return r.n; }).concat([1]));
      var status;
      if (d.status === 'elected') status = h('p', { class: 'ok big' }, d.type === 'yesno'
        ? t('res_yesno_elected', { name: pos.candidates[0].name })
        : t('res_elected', { name: d.winner.name }));
      else if (d.status === 'rejected') status = h('p', { class: 'warn big' }, t('res_rejected', { name: pos.candidates[0].name }));
      else status = h('p', { class: 'warn big' }, t('res_' + d.status));
      var body = h('div', null,
        h('h3', null, pos.name),
        d.rows.map(function (r) {
          return h('div', { class: 'rrow' },
            h('span', { class: 'rname' }, rowLabel(pos, r)),
            bar(r.n, maxN), h('b', null, r.n));
        }),
        h('div', { class: 'rrow muted' }, h('span', { class: 'rname' }, t('blank')), bar(d.blank, maxN), h('b', null, d.blank)),
        status,
        actions.position ? actions.position(pos, d) : null);
      root.append(card(body));
    });

    if (data.receipts && data.receipts.length) {
      var list = h('div', { class: 'receipts' }, data.receipts.map(function (r) { return h('code', null, r); }));
      var chk = h('input', { placeholder: 'XXXX-XXXX', maxlength: '9', autocomplete: 'off' });
      var out = h('p', { class: 'muted' });
      chk.addEventListener('input', function () {
        var v = chk.value.trim().toUpperCase();
        if (v.length < 9) { out.textContent = ''; return; }
        var found = data.receipts.indexOf(v) >= 0;
        out.className = found ? 'ok' : 'warn';
        out.textContent = found ? t('receipt_found') : t('receipt_missing');
      });
      root.append(card(h('h3', null, t('receipts_title')), h('p', { class: 'muted' }, t('receipts_intro')),
        field(t('receipt_check'), chk), out, h('details', null, h('summary', null, t('receipts_list', { n: data.receipts.length })), list)));
    }
    return root;
  };
})();
