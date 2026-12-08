/* Small helpers shared by every screen: DOM builder, API call, dialogs, copy/download. */
(function () {
  'use strict';
  var C = window.APP_CONFIG;

  // h('div', {class:'x', onclick:fn}, child, ...)  - text is always escaped (textContent)
  window.h = function (tag, attrs) {
    var e = document.createElement(tag), val;
    var kids = Array.prototype.slice.call(arguments, 2);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k === 'class') e.className = v;
      else if (k === 'value') val = v;
      else if (k === 'checked') e.checked = !!v;
      else if (k === 'disabled') e.disabled = !!v;
      else if (k.slice(0, 2) === 'on' && typeof v === 'function') e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    });
    (function add(list) {
      list.forEach(function (c) {
        if (c == null || c === false) return;
        if (Array.isArray(c)) return add(c);
        e.append(c.nodeType ? c : document.createTextNode(String(c)));
      });
    })(kids);
    if (val !== undefined) e.value = val;
    return e;
  };

  window.mount = function () {
    var nodes = Array.prototype.slice.call(arguments).flat(Infinity).filter(Boolean);
    document.getElementById('app').replaceChildren.apply(document.getElementById('app'), nodes);
    window.scrollTo(0, 0);
  };

  window.card = function () {
    var kids = Array.prototype.slice.call(arguments);
    return window.h.apply(null, ['section', { class: 'card' }].concat(kids));
  };

  window.field = function (label, input, hint) {
    return h('label', { class: 'field' }, h('span', null, label), input, hint ? h('small', null, hint) : null);
  };

  // RPC call to the database functions. Throws Error('network') when unreachable.
  window.rpc = async function (fn, args) {
    var ctl = new AbortController();
    var to = setTimeout(function () { ctl.abort(); }, 25000);
    var r;
    try {
      r = await fetch(C.SUPABASE_URL + '/rest/v1/rpc/' + fn, {
        method: 'POST', signal: ctl.signal,
        headers: { apikey: C.SUPABASE_KEY, Authorization: 'Bearer ' + C.SUPABASE_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify(args || {})
      });
    } catch (e) { throw new Error('network'); } finally { clearTimeout(to); }
    var j = null;
    try { j = await r.json(); } catch (e) { /* empty body */ }
    if (!r.ok) throw new Error((j && (j.message || j.hint)) || ('http_' + r.status));
    return j;
  };

  // run an async action; show the error inside errEl instead of throwing
  window.safe = async function (fn, errEl) {
    try { return await fn(); } catch (e) {
      var msg = e && e.message === 'network' ? t('err_network') : (t('err_unknown') + ' (' + (e && e.message) + ')');
      if (errEl) errEl.textContent = msg; else toast(msg, 'err');
      return null;
    }
  };

  window.errText = function (code, res) {
    if (code === 'config') return t('err_config') + ' ' + t('cfg_' + ((res && res.detail) || 'no_positions'));
    var k = 'err_' + code;
    return I18N_HAS(k) ? t(k, { n: res && res.left }) : (t('err_unknown') + ' (' + code + ')');
  };

  window.toast = function (msg, kind) {
    var box = document.getElementById('toasts');
    var el = h('div', { class: 'toast ' + (kind || '') }, msg);
    box.append(el);
    setTimeout(function () { el.remove(); }, kind === 'err' ? 6000 : 3500);
  };

  // dialog with optional fields; resolves to {name:value} or null (cancel)
  window.askModal = function (o) {
    return new Promise(function (resolve) {
      var inputs = {};
      var fl = (o.fields || []).map(function (f) {
        var inp = f.type === 'textarea' ? h('textarea', { rows: 3 })
          : h('input', { type: f.type || 'text', autocomplete: 'off', placeholder: f.placeholder || '', value: f.value || '' });
        inputs[f.name] = inp;
        return field(f.label, inp, f.hint);
      });
      function close(v) { ov.remove(); resolve(v); }
      var ok = h('button', {
        class: 'btn ' + (o.danger ? 'danger' : 'primary'), onclick: function () {
          var out = {};
          Object.keys(inputs).forEach(function (k) { out[k] = inputs[k].value; });
          close(out);
        }
      }, o.ok || t('ok'));
      var ov = h('div', { class: 'overlay', role: 'dialog', 'aria-modal': 'true' },
        h('div', { class: 'modal' }, h('h3', null, o.title), o.intro ? h('p', null, o.intro) : null, fl,
          h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: function () { close(null); } }, t('cancel')), ok)));
      document.body.append(ov);
      var first = ov.querySelector('input,textarea'); if (first) first.focus();
    });
  };

  window.confirmModal = async function (title, text, danger) {
    return (await askModal({ title: title, intro: text, danger: danger })) !== null;
  };

  window.copyText = async function (text) {
    try { await navigator.clipboard.writeText(text); toast(t('copied')); return true; } catch (e) { /* fallback */ }
    var ta = h('textarea', { style: 'position:fixed;left:-9999px' }, text);
    document.body.append(ta); ta.select();
    var ok = false; try { ok = document.execCommand('copy'); } catch (e) { /* ignore */ }
    ta.remove();
    if (ok) toast(t('copied')); else toast(t('copy_failed'), 'err');
    return ok;
  };

  window.downloadFile = function (name, content, mime) {
    var blob = content instanceof Blob ? content : new Blob([content], { type: mime || 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = h('a', { href: url, download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  };

  window.readFileText = function (file) {
    return new Promise(function (res, rej) {
      var fr = new FileReader();
      fr.onload = function () { res(String(fr.result)); };
      fr.onerror = function () { rej(new Error('read')); };
      fr.readAsText(file);
    });
  };


  // Reads a voter/template file: .json .txt .csv (text), .docx (Word) or .pdf. Heavy parsers load only when needed.
  function loadScript(src) {
    return new Promise(function (res, rej) {
      var el = document.createElement('script'); el.src = src; el.onload = res; el.onerror = function () { rej(new Error('load')); };
      document.head.append(el);
    });
  }
  function readBuffer(file) {
    return new Promise(function (res, rej) {
      var fr = new FileReader(); fr.onload = function () { res(fr.result); }; fr.onerror = function () { rej(new Error('read')); };
      fr.readAsArrayBuffer(file);
    });
  }
  window.readAnyFile = async function (file) {
    var name = (file.name || '').toLowerCase();
    if (/\.docx$/.test(name)) {
      if (!window.mammoth) await loadScript('js/vendor/mammoth.browser.min.js');
      var r = await window.mammoth.extractRawText({ arrayBuffer: await readBuffer(file) });
      return r.value;
    }
    if (/\.pdf$/.test(name)) {
      if (!window.pdfjsLib) await loadScript('js/vendor/pdf.min.js');
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'js/vendor/pdf.worker.min.js';
      var pdf = await window.pdfjsLib.getDocument({ data: new Uint8Array(await readBuffer(file)) }).promise, out = [];
      for (var i = 1; i <= pdf.numPages; i++) {
        var items = (await (await pdf.getPage(i)).getTextContent()).items, rows = [];
        items.forEach(function (it) {
          if (!it.str || !it.str.trim()) return;
          var y = Math.round(it.transform[5]), row = rows.filter(function (r) { return Math.abs(r.y - y) <= 3; })[0];
          if (!row) { row = { y: y, parts: [] }; rows.push(row); }
          row.parts.push({ x: it.transform[4], s: it.str });
        });
        rows.sort(function (a, b) { return b.y - a.y; }).forEach(function (r) {
          out.push(r.parts.sort(function (a, b) { return a.x - b.x; }).map(function (q) { return q.s.trim(); }).join(' '));
        });
      }
      return out.join('\n');
    }
    if (/\.doc$/.test(name)) throw new Error('doc');
    return window.readFileText(file);
  };

  window.fmtDate = function (iso) {
    if (!iso) return '-';
    try { return new Date(iso).toLocaleString(getLang() === 'fr' ? 'fr-FR' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }); }
    catch (e) { return String(iso); }
  };

  // value for <input type="datetime-local"> in the viewer's local time
  window.toLocalInput = function (d) {
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes());
  };

  var ALNUM = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  window.randToken = function (n) {
    n = n || 24;
    var buf = new Uint32Array(n), out = '';
    crypto.getRandomValues(buf);
    for (var i = 0; i < n; i++) out += ALNUM[buf[i] % ALNUM.length];
    return out;
  };
  window.randPin = function () {
    var b = new Uint32Array(1); crypto.getRandomValues(b);
    return String(b[0] % 10000).padStart(4, '0');
  };
  window.randKey = function () { return window.randToken(12); };

  // QR code drawn on a canvas (library: js/qrcode.js)
  window.qrCanvas = function (text, px) {
    px = px || 6;
    var qr = qrcode(0, 'M'); qr.addData(text); qr.make();
    var n = qr.getModuleCount(), m = 3;
    var c = document.createElement('canvas'); c.width = c.height = (n + 2 * m) * px;
    var g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#000';
    for (var r = 0; r < n; r++) for (var k = 0; k < n; k++) if (qr.isDark(r, k)) g.fillRect((k + m) * px, (r + m) * px, px, px);
    return c;
  };

  window.badge = function (status) {
    return h('span', { class: 'badge st-' + status }, t('status_' + status));
  };

  window.bar = function (value, max, marker) {
    var pct = max > 0 ? Math.min(100, Math.round(value * 100 / max)) : 0;
    return h('div', { class: 'bar' }, h('div', { class: 'fill', style: 'width:' + pct + '%' }),
      marker != null && max > 0 ? h('div', { class: 'marker', style: 'left:' + Math.min(100, Math.round(marker * 100 / max)) + '%' }) : null);
  };
})();
