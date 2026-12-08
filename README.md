# Vote en ligne / Online voting

Petite application de vote à distance (FR/EN) : page statique + Supabase. / Small remote-voting app: static page + Supabase.

## Installation (une seule fois)
1. Supabase : créer un projet, exécuter `supabase/schema.sql` (SQL Editor).
2. Définir la clé d'installation : `update app_private.setup_state set key_hash = extensions.crypt('VOTRE-CLE', extensions.gen_salt('bf')) where id = 1;`
3. Mettre l'URL et la clé **anon** du projet dans `js/config.js`.
4. Netlify : *Add new site → Import from GitHub* → ce dépôt. Build command : vide. Publish directory : `.` (racine). Deploy.

## Utiliser
- `/#admin` : clé d'installation → créer une élection (importer un JSON, Word (.docx), PDF ou TXT : voir `examples/election.example.json`), deux clés admin (A et B).
- Onglets : Configuration → Électeurs → Codes et messages (WhatsApp / QR) → Aperçu (ouvrir le vote) → Résultats.
- Actions sensibles (nouveau code, prolonger, clore, résultats, publier) : les clés A **et** B.
- Égalité → second tour (« Réutiliser ») ; Oui/Non à égalité → à refaire.
- Réutilisation : exporter le JSON de l'élection, l'importer pour la suivante.

## Sécurité
- Ne jamais committer la liste réelle des électeurs (noms, téléphones) dans ce dépôt.
- Les tables sont fermées ; tout passe par des fonctions RPC. Le bulletin n'a ni identité ni horodatage.
- Les clés admin ne sont pas récupérables.

## Tests
`node tests/run.js` (règles, i18n) · `python3 tests/e2e/e2e.py` (navigateur, backend simulé).
