// Run with:  node tests/run.js
// Checks the counting rules, the voter-list parser and that every text key exists in French and English.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const root = path.join(__dirname, '..');
let passed = 0;
function test(name, fn) { try { fn(); passed++; console.log('  ok  ' + name); } catch (e) { console.error('FAIL  ' + name + '\n      ' + e.message); process.exitCode = 1; } }

const Logic = require(path.join(root, 'js/logic.js'));

const pres = { id: 'pres', name: 'President', type: 'candidates', win: 'plurality', candidates: [{ id: 'c1', name: 'A' }, { id: 'c2', name: 'B' }] };
const fin = { id: 'fin', name: 'Financier', type: 'yesno', win: 'plurality', candidates: [{ id: 'c1', name: 'C' }] };
const cnt = (pos, val, n) => ({ pos, val, n });

console.log('Counting rules');
test('plurality: most votes wins', () => {
  const d = Logic.decidePos(pres, [cnt('pres', 'c1', 60), cnt('pres', 'c2', 40), cnt('pres', 'BLANK', 3)], {});
  assert.strictEqual(d.status, 'elected'); assert.strictEqual(d.winner.name, 'A'); assert.strictEqual(d.blank, 3);
});
test('tie is detected and both candidates go to the runoff', () => {
  const d = Logic.decidePos(pres, [cnt('pres', 'c1', 50), cnt('pres', 'c2', 50)], {});
  assert.strictEqual(d.status, 'tie'); assert.deepStrictEqual(d.runoff.sort(), ['c1', 'c2']); assert.strictEqual(d.winner, null);
});
test('no votes', () => assert.strictEqual(Logic.decidePos(pres, [], {}).status, 'no_votes'));
test('majority rule: 45 of 100 valid is not enough', () => {
  const p = Object.assign({}, pres, { win: 'majority' });
  const d = Logic.decidePos(p, [cnt('pres', 'c1', 45), cnt('pres', 'c2', 40), cnt('pres', 'BLANK', 15)], { countBlank: true });
  assert.strictEqual(d.status, 'no_majority'); assert.strictEqual(d.runoff.length, 2);
});
test('majority rule: blanks not counted -> 45 of 85 wins', () => {
  const p = Object.assign({}, pres, { win: 'majority' });
  assert.strictEqual(Logic.decidePos(p, [cnt('pres', 'c1', 45), cnt('pres', 'c2', 40), cnt('pres', 'BLANK', 15)], { countBlank: false }).status, 'elected');
});
test('yes/no: yes > no elected', () => {
  const d = Logic.decidePos(fin, [cnt('fin', 'YES', 70), cnt('fin', 'NO', 20), cnt('fin', 'BLANK', 5)], {});
  assert.strictEqual(d.status, 'elected'); assert.strictEqual(d.winner.name, 'C');
});
test('yes/no: no > yes rejected', () => assert.strictEqual(Logic.decidePos(fin, [cnt('fin', 'YES', 10), cnt('fin', 'NO', 20)], {}).status, 'rejected'));
test('yes/no: tie -> redo', () => {
  const d = Logic.decidePos(fin, [cnt('fin', 'YES', 20), cnt('fin', 'NO', 20)], {});
  assert.strictEqual(d.status, 'tie'); assert.strictEqual(d.redo, true);
});
test('counts of another position are ignored', () => assert.strictEqual(Logic.decidePos(fin, [cnt('pres', 'YES', 99)], {}).status, 'no_votes'));
test('numbers arriving as strings are handled', () => assert.strictEqual(Logic.decidePos(pres, [cnt('pres', 'c1', '7'), cnt('pres', 'c2', '3')], {}).winner.name, 'A'));

console.log('Quorum');
test('quorum before and after extension', () => {
  const r = { quorum: 60, quorumFallback: 40 };
  assert.strictEqual(Logic.quorumInfo(59, false, r).met, false);
  assert.strictEqual(Logic.quorumInfo(60, false, r).met, true);
  assert.strictEqual(Logic.quorumInfo(45, true, r).met, true);
  assert.strictEqual(Logic.quorumInfo(45, true, r).min, 40);
});
test('50%+1 and one third of 118', () => { assert.strictEqual(Math.floor(118 / 2) + 1, 60); assert.strictEqual(Math.ceil(118 / 3), 40); });

console.log('Setup');
test('buildPositions gives stable unique ids and trims', () => {
  const p = Logic.buildPositions([
    { name: ' Président ', type: 'candidates', win: 'plurality', lines: ['NGENZA LIONEL', ' NZITA RABBY ', ''] },
    { name: 'Financier', type: 'yesno', win: 'plurality', lines: ['Hertone LUZOLO', 'extra'] },
    { name: '', type: 'candidates', lines: ['x'] }]);
  assert.strictEqual(p.length, 2); assert.strictEqual(p[0].id, 'president'); assert.strictEqual(p[0].candidates.length, 2);
  assert.strictEqual(p[1].candidates.length, 1); assert.strictEqual(Logic.configError({ positions: p }), null);
});
test('configError catches mistakes', () => {
  assert.strictEqual(Logic.configError({ positions: [] }), 'no_positions');
  assert.strictEqual(Logic.configError({ positions: [{ id: 'a', name: 'A', type: 'yesno', candidates: [{ id: 'c1', name: 'x' }, { id: 'c2', name: 'y' }] }] }), 'yesno_one_candidate');
  assert.strictEqual(Logic.configError({ positions: [{ id: 'a', name: 'A', type: 'candidates', candidates: [{ id: 'YES', name: 'x' }] }] }), 'bad_candidate');
});

console.log('Voter list parsing');
test('numbered lines, phones, JSON', () => {
  const v = Logic.parseVoters('1. KONGO LUFAKI Ronny\n2. MAYIMBI NDOBO Vraichard;+243 81 234 5678\n\n3) NSIMBA NTOTILA Smith,243812345678');
  assert.deepStrictEqual(v.map(x => x.name), ['KONGO LUFAKI Ronny', 'MAYIMBI NDOBO Vraichard', 'NSIMBA NTOTILA Smith']);
  assert.strictEqual(v[1].phone, '+243812345678'); assert.strictEqual(v[2].phone, '243812345678');
  assert.strictEqual(Logic.parseVoters('["A B","C D"]').length, 2);
  assert.strictEqual(Logic.parseVoters('{"voters":[{"name":"X","phone":"1"}]}')[0].phone, '1');
});
const list = '/tmp/v.txt';
if (fs.existsSync(list)) test('the real list of 118 voters parses to 118 distinct names', () => {
  const txt = fs.readFileSync(list, 'utf8').split('\n').filter(Boolean).map(l => l.replace(/^(\d+)\|/, '$1. ')).join('\n');
  const v = Logic.parseVoters(txt);
  assert.strictEqual(v.length, 118); assert.strictEqual(new Set(v.map(x => x.name.toUpperCase())).size, 118);
});

console.log('Texts');
const sandbox = { window: {}, localStorage: { getItem() { return null; }, setItem() {} }, module: { exports: {} } };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(root, 'js/i18n.js'), 'utf8'), sandbox);
const D = sandbox.window.I18N_DICT;
test('French and English have exactly the same keys', () => {
  const fr = Object.keys(D.fr).sort(), en = Object.keys(D.en).sort();
  assert.deepStrictEqual(fr.filter(k => !(k in D.en)), [], 'missing in EN'); assert.deepStrictEqual(en.filter(k => !(k in D.fr)), [], 'missing in FR');
});
test('every t("key") used in the code exists', () => {
  const missing = new Set();
  for (const f of fs.readdirSync(path.join(root, 'js')).filter(f => f.endsWith('.js') && !['qrcode.js', 'i18n.js'].includes(f))) {
    const src = fs.readFileSync(path.join(root, 'js', f), 'utf8');
    for (const m of src.matchAll(/\bt\('([a-z0-9_]+)'/g)) if (!m[1].endsWith('_') && !(m[1] in D.fr)) missing.add(f + ': ' + m[1]);
  }
  assert.deepStrictEqual([...missing], []);
});
test('dynamic key families are complete', () => {
  const need = [
    ...['draft', 'scheduled', 'open', 'closed'].flatMap(s => ['status_' + s, 'status_line_' + s]),
    ...['overview', 'setup', 'voters', 'codes', 'results', 'journal'].map(s => 'tab_' + s),
    ...['candidates', 'yesno'].map(s => 'type_' + s),
    ...['invalid', 'locked', 'closed', 'not_open'].flatMap(s => ['msg_' + s + '_title', 'msg_' + s + '_text']),
    ...['tie', 'no_majority', 'no_votes', 'rejected', 'elected', 'yesno_elected'].map(s => 'res_' + s),
    ...['link', 'pin'].map(s => 'tpl_' + s + '_default'),
    ...['no_positions', 'bad_position', 'dup_position', 'bad_type', 'no_candidates', 'yesno_one_candidate', 'bad_candidate', 'dup_candidate'].map(s => 'cfg_' + s)
  ];
  // every error code the database can return
  const sql = fs.readFileSync(path.join(root, 'supabase/schema.sql'), 'utf8');
  for (const m of sql.matchAll(/'error',\s*'([a-z_]+)'/g)) need.push('err_' + m[1]);
  for (const c of ['bad_key', 'locked', 'not_found', 'same_admin', 'network']) need.push('err_' + c);
  assert.deepStrictEqual([...new Set(need)].filter(k => !(k in D.fr)), []);
});

console.log('\n' + passed + ' checks passed' + (process.exitCode ? ' - WITH FAILURES' : ''));
