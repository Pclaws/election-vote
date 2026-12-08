/* Router: #v=TOKEN (voter) | #r=ELECTION_ID (public results) | #admin | #admin=ELECTION_ID | (landing) */
(function () {
  'use strict';

  function chrome() {
    document.documentElement.lang = getLang();
    var lb = document.getElementById('lang');
    lb.textContent = getLang() === 'fr' ? 'EN' : 'FR';
    lb.setAttribute('aria-label', getLang() === 'fr' ? 'Switch to English' : 'Passer en français');
    document.getElementById('brand').textContent = t('brand');
    document.title = t('brand');
  }

  function landing() {
    mount(card(h('h1', null, t('landing_title')), h('p', null, t('landing_text')),
      h('p', { class: 'muted' }, t('landing_admin_hint')), h('a', { class: 'btn', href: '#admin' }, t('admin_title'))));
  }

  async function resultsPage(id) {
    mount(card(h('p', { class: 'muted' }, t('loading'))));
    var r = await safe(function () { return rpc('public_results', { p_id: id }); });
    if (!r) { mount(card(h('p', { class: 'error' }, t('err_network')))); return; }
    if (r.error === 'not_released') { mount(card(h('h1', null, r.title || ''), h('p', null, t('results_not_yet')))); return; }
    if (r.error) { mount(card(h('p', { class: 'error' }, errText(r.error)))); return; }
    mount(renderResults(r, computeResults(r)));
  }

  function route() {
    var hash = location.hash.replace(/^#/, '');
    chrome();
    if (hash.indexOf('v=') === 0) return voterApp(hash.slice(2));
    if (hash.indexOf('r=') === 0) return resultsPage(hash.slice(2));
    if (hash === 'admin') return adminHome();
    if (hash.indexOf('admin=') === 0) return adminElection(hash.slice(6));
    landing();
  }

  document.getElementById('lang').addEventListener('click', function () {
    setLang(getLang() === 'fr' ? 'en' : 'fr');
    route();
  });
  window.addEventListener('hashchange', route);
  route();
})();
