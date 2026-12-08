"""End-to-end browser test with a mocked backend.
Needs: pip install playwright (+ a Chrome/Chromium).   Run:  python3 tests/e2e/e2e.py
Screenshots go to /tmp/shots.
"""
import json, os, re, subprocess, sys, time, urllib.parse
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SHOTS = '/tmp/shots'; os.makedirs(SHOTS, exist_ok=True)
PORT = 8765
BASE = f'http://localhost:{PORT}/index.html'

tpl = {
    "title": "Election test",
    "config": {"positions": [
        {"id": "president", "name": "Président", "type": "candidates", "win": "plurality",
         "candidates": [{"id": "c1", "name": "NGENZA LIONEL"}, {"id": "c2", "name": "NZITA RABBY"}]},
        {"id": "financier", "name": "Financier", "type": "yesno", "win": "plurality",
         "candidates": [{"id": "c1", "name": "Hertone LUZOLO"}]}],
        "rules": {"countBlank": False, "quorum": 1, "quorumFallback": 1, "extendHours": 48}},
    "voters": [{"name": "KONGO LUFAKI Ronny", "phone": "243810000001"}, {"name": "MAYIMBI NDOBO Vraichard", "phone": "243810000002"},
               {"name": "NSIMBA NTOTILA Smith", "phone": "243810000003"}]
}
tpl_path = '/tmp/e2e_template.json'; json.dump(tpl, open(tpl_path, 'w'))

srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '--bind', '127.0.0.1'], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
errors = []
steps = []
def step(msg): steps.append(msg); print('  ok  ' + msg)

try:
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        ctx = browser.new_context(viewport={'width': 390, 'height': 800}, locale='fr-FR')
        ctx.add_init_script(path=os.path.join(ROOT, 'tests/e2e/mock_backend.js'))
        def watch(pg):
            pg.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)))
            pg.on('console', lambda m: errors.append('console.' + m.type + ': ' + m.text) if m.type in ('error',) else None)
        admin = ctx.new_page(); watch(admin)

        # landing
        admin.goto(BASE); admin.wait_for_selector('text=Vote en ligne'); step('landing loads')
        admin.screenshot(path=f'{SHOTS}/01_landing.png')

        # admin login + create
        admin.goto(BASE + '#admin'); admin.fill('input[type=password]', 'WRONG'); admin.click('text=Entrer')
        admin.wait_for_selector('text=Clé d\'installation incorrecte'); step('wrong setup key rejected')
        admin.fill('input[type=password]', 'ELEC-TEST'); admin.click('text=Entrer')
        admin.wait_for_selector('text=Aucune élection'); step('setup key accepted, empty list')
        admin.click('text=Nouvelle élection')
        admin.fill('input[placeholder^="Ex. Élection"]', 'Election test e2e')
        inputs = admin.locator('input[type=text], input:not([type])')
        admin.select_option('select', '3')
        ka = inputs.nth(1).input_value(); kb = inputs.nth(2).input_value(); kc = inputs.nth(3).input_value()
        assert len(ka) >= 8 and len(kb) >= 8 and ka != kb and kc not in (ka, kb)
        admin.set_input_files('input[type=file]', tpl_path)
        admin.screenshot(path=f'{SHOTS}/02_create.png')
        admin.click('button:has-text("Créer")'); admin.wait_for_selector('text=Élection créée'); assert admin.locator('.keybox code').count() == 3; step('election created with 3 admins (3 keys shown)')
        admin.click('text=Continuer'); admin.wait_for_selector('text=Brouillon'); step('admin overview (draft)')
        admin.screenshot(path=f'{SHOTS}/03_overview_draft.png', full_page=True)

        admin.click('button.tab:has-text("Configuration")'); admin.wait_for_selector('text=Poste 2')
        assert admin.locator('textarea').first.input_value().startswith('NGENZA'); step('setup tab shows template positions')
        admin.screenshot(path=f'{SHOTS}/04_setup.png', full_page=True)
        admin.click('button:has-text("Enregistrer")'); admin.wait_for_selector('text=Enregistré'); step('setup saved')

        admin.click('button.tab:has-text("Électeurs")'); admin.wait_for_selector('tbody tr')
        assert admin.locator('tbody tr').count() == 3 and admin.locator('tbody tr input').first.input_value().startswith('KONGO'); step('voters tab lists 3 voters')
        admin.fill('textarea', '4. NEW VOTER Test;+243 81 000 0004'); admin.click('text=Ajouter depuis le texte')
        assert admin.locator('tbody tr').count() == 4
        admin.click('button:has-text("Enregistrer la liste")'); admin.wait_for_selector('text=Enregistré'); step('bulk add + save voters')

        for f in ('/tmp/list.docx', '/tmp/list.pdf'):
            n0 = admin.locator('tbody tr').count()
            admin.set_input_files('input[type=file]', f); admin.click('button:has-text("Ajouter depuis le fichier")')
            admin.wait_for_function('n => document.querySelectorAll("tbody tr").length >= n + 100', arg=n0, timeout=20000)
            added = admin.locator('tbody tr').count() - n0; print('     ', f, '->', added, 'voters'); assert added == 118
            step('import ' + f.split('.')[-1] + ' gives 118 voters')
        admin.click('button.tab:has-text("Aperçu")'); admin.click('button.tab:has-text("Électeurs")'); admin.wait_for_function('document.querySelectorAll("tbody tr").length == 4')
        admin.click('button.tab:has-text("Codes et messages")')
        admin.click('button:has-text("Générer les codes manquants (4)")'); admin.wait_for_selector('text=4 code(s) généré(s)')
        admin.wait_for_selector('a.wa'); step('codes generated, WhatsApp links shown')
        admin.screenshot(path=f'{SHOTS}/05_codes.png', full_page=True)
        links = admin.locator('a.wa')
        def msg(i): return urllib.parse.parse_qs(urllib.parse.urlparse(links.nth(i).get_attribute('href')).query)['text'][0]
        link_msg, pin_msg = msg(0), msg(1)
        voter_url = re.search(r'https?://\S+#v=\w+', link_msg).group(0)
        pin = re.search(r'(\d{4})\s*$|: (\d{4})', pin_msg); pin = pin.group(1) or pin.group(2)
        assert 'Bonjour KONGO LUFAKI Ronny' in link_msg; step(f'message built: link + separate PIN ({len(pin)} digits)')

        admin.click('button.tab:has-text("Aperçu")'); admin.click('button:has-text("Ouvrir le vote")')
        admin.click('.modal button:has-text("OK")'); admin.wait_for_selector('text=Vote en cours'); step('voting opened')
        admin.screenshot(path=f'{SHOTS}/06_overview_open.png', full_page=True)

        # voter
        v = ctx.new_page(); watch(v)
        v.goto(voter_url); v.wait_for_selector('text=Bienvenue')
        v.screenshot(path=f'{SHOTS}/07_voter_pin.png')
        v.fill('input.pin', '0000' if pin != '0000' else '1111'); v.click('text=Continuer'); v.wait_for_selector('text=PIN incorrect'); step('wrong PIN rejected with attempts left')
        v.fill('input.pin', pin); v.click('text=Continuer'); v.wait_for_selector('text=Bonjour KONGO')
        assert v.locator('button:has-text("Vérifier mon vote")').is_disabled(); step('review button disabled until every position answered')
        v.click('label.opt:has-text("NGENZA LIONEL")'); v.click('label.opt:has-text("Oui")')
        v.screenshot(path=f'{SHOTS}/08_voter_ballot.png', full_page=True)
        v.click('text=Vérifier mon vote'); v.wait_for_selector('text=Vérifiez votre vote')
        v.screenshot(path=f'{SHOTS}/09_voter_review.png')
        v.click('text=Confirmer mon vote'); v.wait_for_selector('text=Vote enregistré')
        receipt = v.locator('.receipt').inner_text(); assert re.fullmatch(r'[0-9A-F]{4}-[0-9A-F]{4}', receipt); step(f'vote cast, receipt {receipt}')
        v.screenshot(path=f'{SHOTS}/10_voter_done.png')
        v.goto(voter_url); v.reload(); v.fill('input.pin', pin); v.click('text=Continuer'); v.wait_for_selector('text=Vote enregistré'); step('reopening the link shows the vote is recorded (no second vote)')

        # a second voter votes blank on president, No on financier
        admin.bring_to_front()
        admin.click('button.tab:has-text("Codes et messages")')
        links = admin.locator('a.wa')
        url2 = re.search(r'https?://\S+#v=\w+', urllib.parse.parse_qs(urllib.parse.urlparse(links.nth(4).get_attribute('href')).query)['text'][0]).group(0)
        pin2 = re.search(r': (\d{4})', urllib.parse.parse_qs(urllib.parse.urlparse(links.nth(5).get_attribute('href')).query)['text'][0]).group(1)
        v2 = ctx.new_page(); watch(v2); v2.goto(url2); v2.fill('input.pin', pin2); v2.click('text=Continuer')
        v2.click('label.opt:has-text("NGENZA LIONEL")'); v2.click('label.opt:has-text("Non")'); v2.click('text=Vérifier mon vote'); v2.click('text=Confirmer mon vote'); v2.wait_for_selector('text=Vote enregistré'); step('second voter voted')

        # admin: sensitive action needs the second admin
        admin.click('button.tab:has-text("Aperçu")')
        admin.click('button:has-text("Clore maintenant")')
        admin.fill('.modal input[type=password]', ka); admin.click('.modal button:has-text("Clore maintenant")')
        admin.wait_for_selector('text=Les deux clés doivent appartenir'); step('same admin key twice is refused')
        admin.click('button:has-text("Clore maintenant")')
        admin.fill('.modal input[type=password]', kc); admin.click('.modal button:has-text("Clore maintenant")')
        admin.wait_for_selector('text=Vote clos'); step('voting closed by admins A + C')
        admin.click('button.tab:has-text("Résultats")'); admin.click('button:has-text("Afficher les résultats")')
        admin.fill('.modal input[type=password]', kc); admin.click('.modal button:has-text("Afficher les résultats")')
        admin.wait_for_selector('text=Élu(e) : NGENZA LIONEL'); step('results: NGENZA LIONEL elected')
        txt = admin.inner_text('#app'); assert 'Quorum atteint' in txt, txt[:400]; step('quorum reached shown')
        admin.screenshot(path=f'{SHOTS}/11_results.png', full_page=True)
        admin.click('button:has-text("Publier les résultats")'); admin.fill('.modal input[type=password]', kb); admin.click('.modal button:has-text("Publier les résultats")')
        admin.wait_for_selector('text=Lien public des résultats'); step('results released')
        pub = admin.locator('code.block').first.inner_text(); assert '#r=' in pub

        pubp = ctx.new_page(); watch(pubp); pubp.goto(pub); pubp.reload(); pubp.wait_for_selector('text=Vérifier votre reçu')
        pubp.fill('input[placeholder="XXXX-XXXX"]', receipt); pubp.wait_for_selector('text=Reçu trouvé'); step('public results: receipt check works')
        pubp.fill('input[placeholder="XXXX-XXXX"]', 'ZZZZ-ZZZZ'); pubp.wait_for_selector('text=Reçu introuvable'); step('unknown receipt not found')
        pubp.screenshot(path=f'{SHOTS}/12_public_results.png', full_page=True)

        # english toggle
        pubp.click('#lang'); pubp.wait_for_selector('text=Check your receipt'); step('language toggle to English works')
        admin.goto(BASE + '#admin'); admin.wait_for_selector('#app h1, #app h2'); step('admin screen renders in English')
        # forgotten keys: reset with the setup key, then log in with the new key, then delete the (closed) election
        admin.goto(BASE + '#admin'); admin.reload(); admin.fill('input[type=password]', 'ELEC-TEST'); admin.click('button:has-text("Enter")')
        admin.wait_for_selector('.li'); admin.click('.li a.btn')
        admin.click('text=Forgot your keys?'); admin.wait_for_selector('.modal')
        mi = admin.locator('.modal input'); mi.nth(0).fill('ELEC-TEST'); mi.nth(1).fill('3')
        admin.click('.modal button.primary'); admin.wait_for_selector('text=Keys replaced'); mt = admin.inner_text('.modal'); newa = re.search(r'A = (\S+)', mt).group(1); assert 'C = ' in mt and 'D = ' not in mt; admin.click('.modal button.primary'); step('keys reset with the setup key')
        admin.fill('input[type=password]', newa); admin.click('button:has-text("Enter")'); admin.wait_for_selector('text=Overview'); step('login with the new key works')
        admin.goto(BASE + '#admin'); admin.wait_for_selector('.li button.danger'); admin.click('.li button.danger')
        admin.click('.modal button.danger'); admin.wait_for_selector('text=No elections yet'); step('election deleted from the list')
        browser.close()
finally:
    srv.terminate()

real = [e for e in errors if 'favicon' not in e]
print('\n%d steps passed; %d console/page errors' % (len(steps), len(real)))
for e in real: print('  !! ' + e)
sys.exit(1 if real else 0)
