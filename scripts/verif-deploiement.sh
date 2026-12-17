#!/usr/bin/env bash
# Vérifications d'un déploiement (voir docs/DEPLOIEMENT.md). CE SCRIPT NE DÉPLOIE RIEN, N'ÉCRIT RIEN EN BASE, NE COMMITE RIEN.
# Il lit le dépôt, compile en local (dossier dist/), interroge la base en lecture seule et appelle les pages publiques.
#
#   bash scripts/verif-deploiement.sh avant [REF]   # git, types, tests, compilation, RPC, fonctions à redéployer depuis REF
#   bash scripts/verif-deploiement.sh base  [N]     # base (lecture seule) : objets des N derniers SQL, tâches planifiées, secrets
#   bash scripts/verif-deploiement.sh apres [URL]   # tests de fumée sur le site en ligne et les fonctions
#   bash scripts/verif-deploiement.sh fonctions [REF]  # seulement la liste des fonctions à redéployer
#
# REF : le commit de la dernière mise en ligne (par défaut origin/main, sinon HEAD~1). N : 6 par défaut. URL : https://www.expressparebrise.io
set -uo pipefail

RACINE="$(cd "$(dirname "$0")/.." && pwd)"
cd "$RACINE" || exit 2
REF_SUPA="gbzzhhdoxynjwwpxzvff"
FN_URL="https://${REF_SUPA}.supabase.co/functions/v1"
ECHECS=0; ALERTES=0
ok()    { printf '  \033[32mOK\033[0m      %s\n' "$*"; }
ko()    { printf '  \033[31mÉCHEC\033[0m   %s\n' "$*"; ECHECS=$((ECHECS+1)); }
alerte(){ printf '  \033[33mÀ VOIR\033[0m  %s\n' "$*"; ALERTES=$((ALERTES+1)); }
titre() { printf '\n== %s\n' "$*"; }
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
lecture() { supabase db query --remote="$REF_SUPA" --read-only --output-format json "$1" 2>&1; }
# lignes() : lit la sortie JSON de « lecture » et affiche une ligne par résultat (« clé=valeur ... ») ; code 3 si illisible
lignes() { node -e '
  let t = require("fs").readFileSync(0, "utf8"); const a = t.indexOf("{"), b = t.lastIndexOf("}")
  let j; try { j = JSON.parse(t.slice(a, b + 1)) } catch { console.log("ILLISIBLE: " + t.split("\n").slice(0, 3).join(" ")); process.exit(3) }
  for (const r of j.rows || []) console.log(Object.entries(r).map(([k, v]) => k + "=" + v).join("  "))'; }

# ---------------------------------------------------------------------------------------------------------------------------
# deps_fonctions : une ligne par fonction Edge « nom<TAB>fichier fichier ... » (index.ts + tous les fichiers importés, _shared compris)
deps_fonctions() {
  node - <<'NODE'
const fs = require('fs'), path = require('path')
const base = 'supabase/functions'
for (const nom of fs.readdirSync(base).sort()) {
  if (nom.startsWith('_') || !fs.existsSync(path.join(base, nom, 'index.ts'))) continue
  const vus = new Set(), file = [path.join(base, nom, 'index.ts')]
  while (file.length) {
    const f = file.pop(); if (vus.has(f) || !fs.existsSync(f)) continue
    vus.add(f)
    const src = fs.readFileSync(f, 'utf8')
    for (const m of src.matchAll(/(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g)) file.push(path.normalize(path.join(path.dirname(f), m[1])))
  }
  console.log(nom + '\t' + [...vus].sort().join(' '))
}
NODE
}

# Fonctions en verify_jwt=false EN PRODUCTION mais absentes de supabase/config.toml (constaté le 11/12/2026 par « base », section 5).
# Les redéployer sans --no-verify-jwt les passerait en verify_jwt=true → 401 (webhook Leadgold, pub, outils CRM).
# Solution durable : les ajouter à config.toml (décision du propriétaire) ; en attendant, la commande affichée ajoute --no-verify-jwt.
SANS_JWT_HORS_CONFIG="crm-outils leadgold leads-pub"

# verify_jwt = false déclaré dans supabase/config.toml (une fonction par ligne)
sans_jwt_config() { awk '/^\[functions\./{f=$0; gsub(/^\[functions\.|\]$/,"",f)} /^verify_jwt *= *false/{print f}' supabase/config.toml | sort -u; }

fonctions_a_redeployer() {
  local ref="$1"
  { git diff --name-only "$ref" -- 2>/dev/null; git diff --name-only HEAD -- 2>/dev/null; git ls-files --others --exclude-standard; } \
    | sort -u > "$TMP/modifies.txt"
  deps_fonctions > "$TMP/deps.txt"
  local trouve=0 nom fichiers f touches cmds=""
  sans_jwt_config > "$TMP/sansjwt.txt"
  while IFS=$'\t' read -r nom fichiers; do
    touches=""
    for f in $fichiers; do grep -qxF "$f" "$TMP/modifies.txt" && touches="$touches ${f#supabase/functions/}"; done
    if [[ -n "$touches" ]]; then
      echo "$nom  (${touches# })"; trouve=1
      [[ "$nom" == technicien ]] && echo "    ATTENTION : technicien = app technicien ET calibreur ; la saisie et rappels en dépendent. Tester un RDV saisie + l'app tech après."
      if grep -qx "$nom" "$TMP/sansjwt.txt" || [[ " $SANS_JWT_HORS_CONFIG " == *" $nom "* ]]; then
        cmds="$cmds"$'\n'"    supabase functions deploy $nom --remote=$REF_SUPA --use-api --no-verify-jwt"
      else cmds="$cmds"$'\n'"    supabase functions deploy $nom --remote=$REF_SUPA --use-api"; fi
    fi
  done < "$TMP/deps.txt"
  if [[ $trouve == 0 ]]; then echo "(aucune)"; else echo "  Commandes (une à la fois, depuis la racine du dépôt, lancées par le propriétaire) :$cmds"; fi
  return 0
}

# ---------------------------------------------------------------------------------------------------------------------------
avant() {
  local ref="${1:-}" ref_defaut=0
  if [[ -z "$ref" ]]; then ref_defaut=1; git rev-parse -q --verify origin/main >/dev/null && ref=origin/main || ref=HEAD~1; fi

  titre "1. Git"
  if [[ -z "$(git status --porcelain)" ]]; then ok "aucune modification en attente"; else ko "modifications non commitées :"; git status --short | sed 's/^/            /'; fi
  git fetch -q origin 2>/dev/null || alerte "git fetch impossible (réseau ?)"
  local enavance; enavance="$(git rev-list --count origin/main..HEAD 2>/dev/null || echo '?')"
  [[ "$enavance" == "0" ]] && ok "tout est poussé sur origin/main" || alerte "$enavance commit(s) local(aux) non poussé(s)"
  local enretard; enretard="$(git rev-list --count HEAD..origin/main 2>/dev/null || echo '?')"
  [[ "$enretard" == "0" ]] && ok "rien de nouveau sur origin/main" || ko "origin/main a $enretard commit(s) absent(s) d'ici : git pull d'abord"

  titre "2. Règles absolues du code"
  if grep -nE '\block\s*:' src/supabase.ts src/saisie/webApp.ts >/dev/null 2>&1; then ko "option « lock » de supabase-js présente (verrou Safari) :"; grep -nE '\block\s*:' src/supabase.ts src/saisie/webApp.ts; else ok "pas d'option « lock » dans supabase-js"; fi
  grep -qE "registerType:\s*'prompt'" vite.config.ts && ok "service worker en mode « prompt »" || ko "vite.config.ts : registerType n'est plus 'prompt'"
  if grep -vE '^\s*//' vite.config.ts | grep -qE '\b(skipWaiting|clientsClaim)\s*:\s*true'; then ko "vite.config.ts : skipWaiting/clientsClaim réactivés"; else ok "ni skipWaiting ni clientsClaim"; fi
  grep -q "navigateFallback: '/app'" vite.config.ts && ok "navigateFallback = '/app' (jamais /app.html)" || ko "navigateFallback n'est plus '/app'"
  for h in saisie tech; do grep -q 'rel="manifest" href="manifest.webmanifest"' "$h.html" && ok "manifeste relatif de /$h écrit dans $h.html" || ko "$h.html sans <link rel=\"manifest\" href=\"manifest.webmanifest\"> (icône iPhone)"; done

  titre "3. Types (npx tsc --noEmit)"
  if npx tsc --noEmit > "$TMP/tsc.txt" 2>&1; then ok "aucune erreur de type"; else ko "erreurs de type :"; head -30 "$TMP/tsc.txt" | sed 's/^/            /'; fi
  if command -v deno >/dev/null; then
    local d; d="$(ls -d supabase/functions/*/index.ts)"
    if deno check --quiet $d > "$TMP/deno.txt" 2>&1; then ok "fonctions Edge : deno check sans erreur"; else
      local nb; nb="$(grep -c 'ERROR' "$TMP/deno.txt")"
      alerte "deno check : $nb erreur(s) de type dans les fonctions Edge (souvent sans effet à l'exécution ; comparer avec la mise en ligne précédente) :"
      sed 's/\x1b\[[0-9;]*m//g' "$TMP/deno.txt" | grep -oE 'functions/[^:]+:[0-9]+' | sort | uniq -c | head -15 | sed 's/^/            /'
    fi
  fi

  titre "4. Tests (npx vitest run)"
  if npx vitest run > "$TMP/vitest.txt" 2>&1; then ok "$(grep -E 'Tests ' "$TMP/vitest.txt" | tail -1 | sed 's/^ *//')"; else ko "tests en échec :"; grep -E 'FAIL|Tests ' "$TMP/vitest.txt" | head -20 | sed 's/^/            /'; fi

  titre "5. Compilation (npx vite build)"
  if npx vite build > "$TMP/build.txt" 2>&1; then
    ok "compilation réussie"
    for h in app saisie tech; do grep -qE '/assets/main-[A-Za-z0-9_-]+\.js' "dist/$h.html" && ok "dist/$h.html charge le bundle" || ko "dist/$h.html sans bundle"; done
    grep -q 'href="/manifest.webmanifest"' dist/app.html && ok "dist/app.html : manifeste du CRM" || ko "dist/app.html sans manifeste"
    for h in saisie tech; do grep -q 'href="/manifest.webmanifest"' "dist/$h.html" && ko "dist/$h.html contient encore le manifeste du CRM" || ok "dist/$h.html : pas le manifeste du CRM"; done
    grep -q "push-sw.js" dist/sw.js && ok "dist/sw.js importe push-sw.js" || ko "dist/sw.js sans push-sw.js (notifications)"
    grep -q "clientsClaim()" dist/sw.js && ko "dist/sw.js appelle clientsClaim()" || ok "dist/sw.js sans clientsClaim()"
    local poids; poids="$(ls -l dist/assets/main-*.js | awk '{print int($5/1024)}' | head -1)"
    [[ "${poids:-0}" -lt 2900 ]] && ok "bundle principal : ${poids} Ko (limite précache 2 900 Ko)" || ko "bundle principal ${poids} Ko : au-delà de maximumFileSizeToCacheInBytes, il ne serait plus précaché"
    # cohérence vercel.json / dist / manifestes (icônes de l'écran d'accueil) : un fichier absent = 404 ou page de repli à la place
    node - > "$TMP/coherence.txt" <<'NODE'
const fs = require('fs'), ex = (p) => fs.existsSync('dist/' + p.replace(/^\//, ''))
const v = JSON.parse(fs.readFileSync('vercel.json', 'utf8'))
for (const r of v.rewrites || []) {
  const d = r.destination; if (/^https?:/.test(d)) continue
  if (!(ex(d) || ex(d + '.html') || ex(d + '/index.html'))) console.log('KO\tvercel.json renvoie ' + r.source + ' vers ' + d + ', absent de dist/')
}
// couleur de la barre / écran de lancement : manifeste et <meta name="theme-color"> de la page qui le charge doivent être identiques
const meta = (h) => ((fs.existsSync('dist/' + h) ? fs.readFileSync('dist/' + h, 'utf8') : '').match(/name="theme-color" content="([^"]+)"/) || [])[1]
for (const [m, h] of [['manifest.webmanifest', 'app.html'], ['saisie.webmanifest', 'saisie.html'], ['tech.webmanifest', 'tech.html'], ['calibreur.webmanifest', 'tech.html']]) {
  if (!ex(m)) { console.log('KO\tdist/' + m + ' absent (icône écran d\'accueil)'); continue }
  let j; try { j = JSON.parse(fs.readFileSync('dist/' + m, 'utf8')) } catch { console.log('KO\tdist/' + m + ' : JSON invalide'); continue }
  for (const i of j.icons || []) if (!ex(i.src)) console.log('KO\t' + m + ' : icône ' + i.src + ' absente de dist/')
  const t = meta(h)
  if (t && j.theme_color && t.toLowerCase() !== j.theme_color.toLowerCase()) console.log('VOIR\t' + m + ' theme_color ' + j.theme_color + ' ≠ ' + h + ' theme-color ' + t + ' (barre et écran de lancement de l\'app installée de couleurs différentes)')
  console.log('OK\t' + m + ' : « ' + (j.short_name || j.name) + ' », start_url ' + j.start_url + ', ' + (j.icons || []).length + ' icône(s)')
}
NODE
    while IFS=$'\t' read -r etat msg; do case "$etat" in OK) ok "$msg" ;; KO) ko "$msg" ;; *) alerte "$msg" ;; esac; done < "$TMP/coherence.txt"
  else ko "compilation en échec :"; tail -20 "$TMP/build.txt" | sed 's/^/            /'; fi

  titre "6. Incohérences code / base (RPC, fonctions Edge, tables)"
  grep -rhoE "\.rpc\(\s*['\"][a-z_0-9]+['\"]" src supabase/functions | grep -oE "['\"][a-z_0-9]+['\"]" | tr -d "'\"" | sort -u > "$TMP/rpc.txt"
  local manque=0
  while read -r f; do grep -qiE "function +(public\.)?\"?$f\"? *\(" supabase/*.sql || { ko "rpc('$f') n'est créée dans aucun supabase/*.sql"; manque=1; }; done < "$TMP/rpc.txt"
  [[ $manque == 0 ]] && ok "$(wc -l < "$TMP/rpc.txt" | tr -d ' ') fonctions RPC, toutes définies dans un fichier SQL"

  # fonctions Edge appelées (front, autres fonctions) mais absentes de supabase/functions → 404 à l'appel
  grep -rhoE "functions\.invoke\(\s*['\"\`][a-z0-9-]+['\"\`]|functions/v1/[a-z0-9-]+" src supabase/functions | grep -oE "[a-z0-9-]+['\"\`]?$" | tr -d "'\"\`" | sort -u > "$TMP/fnappel.txt"
  manque=0
  while read -r f; do [[ -f "supabase/functions/$f/index.ts" ]] || { ko "fonction Edge « $f » appelée mais absente de supabase/functions"; manque=1; }; done < "$TMP/fnappel.txt"
  [[ $manque == 0 ]] && ok "$(wc -l < "$TMP/fnappel.txt" | tr -d ' ') fonctions Edge appelées, toutes présentes dans supabase/functions"
  # tables / vues lues ou écrites (.from('x'), hors stockage) mais créées dans aucun SQL
  grep -rhoE "[A-Za-z_.]*\.from\(\s*['\"][a-z_0-9]+['\"]" src supabase/functions | grep -v storage | grep -oE "['\"][a-z_0-9]+['\"]" | tr -d "'\"" | sort -u > "$TMP/tables.txt"
  manque=0
  while read -r t; do grep -qiE "create +(table|(or +replace +)?(materialized +)?view) +(if +not +exists +)?(public\.)?\"?$t\"?([^a-z_0-9.]|$)" supabase/*.sql || { alerte "table/vue « $t » utilisée par le code mais créée dans aucun supabase/*.sql"; manque=1; }; done < "$TMP/tables.txt"
  [[ $manque == 0 ]] && ok "$(wc -l < "$TMP/tables.txt" | tr -d ' ') tables/vues utilisées, toutes créées dans un fichier SQL"

  titre "7. Fonctions Edge à redéployer (fichiers modifiés depuis $ref + non commités)"
  [[ $ref_defaut == 1 ]] && alerte "référence par défaut = $ref : seul le travail non poussé est compté. Une fonction poussée mais jamais déployée n'apparaît pas ici : donner le commit de la dernière mise en ligne, et lire la section 5 de « base »"
  fonctions_a_redeployer "$ref" | sed 's/^/  /'
  git diff --name-only "$ref" -- 'supabase/[0-9]*.sql' 'supabase/_a_coller_*.sql' 2>/dev/null | sed 's/^/  SQL modifié : /'
  git diff --name-only "$ref" -- supabase/config.toml 2>/dev/null | sed 's/^/  À VOIR : /;s/$/ modifié (verify_jwt) : redéployer les fonctions concernées/'
}

# ---------------------------------------------------------------------------------------------------------------------------
base() {
  local n="${1:-6}"
  titre "1. Objets des $n derniers fichiers SQL présents en production (lecture seule)"
  local fichiers; fichiers="$(ls supabase/[0-9]*_*.sql | sort -t/ -k2 -n | tail -"$n")"
  echo "$fichiers" | sed 's/^/  fichier : /'
  node - $fichiers > "$TMP/verif.sql" <<'NODE'
const fs = require('fs'); const lignes = []
const q = (s) => `'${s.replace(/'/g, "''")}'`
for (const f of process.argv.slice(2)) {
  const src = fs.readFileSync(f, 'utf8').replace(/--[^\n]*/g, ''); const nom = f.split('/').pop()
  for (const m of src.matchAll(/create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?"?([a-z_0-9]+)"?\s*\(/gi)) lignes.push(`(${q(nom)},'fonction',${q(m[1].toLowerCase())},null)`)
  for (const m of src.matchAll(/create\s+(?:table|(?:or\s+replace\s+)?view)\s+(?:if\s+not\s+exists\s+)?(?:public\.)?"?([a-z_0-9]+)"?(?![.\w])/gi)) lignes.push(`(${q(nom)},'table',${q(m[1].toLowerCase())},null)`)
  for (const m of src.matchAll(/alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(?:public\.)?"?([a-z_0-9]+)"?(?![.\w])([^;]*)/gi))
    for (const c of m[2].matchAll(/add\s+column\s+(?:if\s+not\s+exists\s+)?"?([a-z_0-9]+)/gi)) lignes.push(`(${q(nom)},'colonne',${q(m[1].toLowerCase())},${q(c[1].toLowerCase())})`)
}
if (!lignes.length) { console.log("select 'rien' as fichier, '' as type, '' as objet where false"); process.exit(0) }
console.log(`select fichier, type, objet || coalesce('.' || col, '') as objet from (values ${[...new Set(lignes)].join(',')}) v(fichier, type, objet, col)
where not case type
  when 'fonction' then exists (select 1 from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = objet)
  when 'table' then to_regclass('public.' || objet) is not null
  else exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = objet and column_name = col) end
order by 1, 2, 3`)
NODE
  local r; r="$(lecture "$(cat "$TMP/verif.sql")" | lignes)"; local rc=$?
  if [[ $rc != 0 ]]; then alerte "lecture de la base impossible : $r"
  elif [[ -n "$r" ]]; then ko "objets ABSENTS en production (SQL non appliqué, ou objet supprimé ensuite : à vérifier) :"; echo "$r" | sed 's/^/            /'
  else ok "tous les objets créés par ces fichiers existent en production"; fi

  titre "2. Tâches planifiées (pg_cron)"
  local crons; crons="$(lecture "select j.jobname, j.schedule, j.active,
    (array_agg(d.status order by d.start_time desc))[1] as dernier_statut,
    to_char(max(d.start_time) at time zone 'Europe/Paris', 'DD/MM HH24:MI') as dernier_passage,
    count(*) filter (where d.status = 'failed' and d.start_time > now() - interval '1 hour') as echecs_1h
    from cron.job j left join cron.job_run_details d on d.jobid = j.jobid and d.start_time > now() - interval '2 days'
    group by 1, 2, 3 order by 1" | lignes)" || { alerte "lecture de cron.job impossible : $crons"; crons=""; }
  echo "$crons" | sed 's/^/  /'
  # indispensables : rappels-clients appelle aussi la fonction technicien chaque minute (relances, rappels de RDV)
  # liste tirée du dépôt (appels cron.schedule des fichiers supabase/*.sql et scripts/crons-supabase.sh), pour ne pas oublier une tâche ajoutée plus tard
  local attendus; attendus="$(grep -hoE "cron\.schedule\(\s*'[a-z0-9_-]+'" supabase/*.sql scripts/crons-supabase.sh 2>/dev/null | grep -oE "'[^']+'" | tr -d "'" | sort -u)"
  local enbase; enbase="$(echo "$crons" | grep -oE 'jobname=[^ ]+' | cut -d= -f2)"
  for j in $enbase; do echo "$attendus" | grep -qx "$j" || alerte "tâche $j présente en base mais créée par aucun fichier du dépôt (ancienne ? à documenter)"; done
  for j in $attendus; do
    local l; l="$(echo "$crons" | grep -E "jobname=$j( |$)")"
    if [[ -z "$l" ]]; then alerte "tâche $j absente de cron.job"
    elif ! echo "$l" | grep -q 'active=true'; then ko "tâche $j désactivée"
    elif echo "$l" | grep -q 'dernier_statut=failed'; then ko "tâche $j : dernier passage en échec"
    elif echo "$l" | grep -qE 'echecs_1h=[1-9]'; then alerte "tâche $j : échecs dans la dernière heure"
    else ok "tâche $j active, dernier passage réussi"; fi
  done

  titre "3. Réponses HTTP des appels faits par pg_net (1 dernière heure)"
  lecture "select status_code, count(*) as nombre from net._http_response where created > now() - interval '1 hour' group by 1 order by 1" | lignes | sed 's/^/  /'
  echo "  Attendu : 200 (ou 204). Des 401 = secret de tâche planifiée différent de celui de la fonction ; des 404 = fonction non déployée."

  titre "4. Secrets des fonctions (noms seulement)"
  # seuls les NOMS sont gardés (la commande renvoie aussi une empreinte des valeurs : ne jamais l'afficher ni la copier)
  if supabase secrets list --remote="$REF_SUPA" --output-format json 2>&1 | grep -oE '"name": ?"[^"]+"' | cut -d'"' -f4 > "$TMP/secrets.txt" && [[ -s "$TMP/secrets.txt" ]]; then
    grep -rhoE "(env|Deno\.env\.get)\(\s*['\"][A-Z][A-Z_0-9]+['\"]" supabase/functions | grep -oE "[A-Z][A-Z_0-9]+" | sort -u > "$TMP/requis.txt"
    local optionnels=" SUPABASE_URL SUPABASE_ANON_KEY SUPABASE_SERVICE_ROLE_KEY RETENTION_MONTHS OPENAI_MODEL META_GRAPH_VERSION GOOGLE_ADS_API_VERSION SUIVI_OTP_REQUIRED DOC_ENCRYPTION_KEYS META_DEFAULT_KIND META_FORM_KINDS EXPO_ACCESS_TOKEN "
    while read -r s; do
      grep -qx "$s" "$TMP/secrets.txt" && continue
      [[ "$optionnels" == *" $s "* ]] && continue
      alerte "secret $s lu par le code mais absent de Supabase"
    done < "$TMP/requis.txt"
    ok "comparaison des secrets terminée ($(wc -l < "$TMP/requis.txt" | tr -d ' ') noms lus dans le code)"
  else alerte "supabase secrets list impossible (connexion CLI ?)"; fi

  titre "5. Fonctions Edge en production (supabase functions list, lecture seule)"
  # incohérences détectées : fonction jamais déployée, verify_jwt différent de config.toml, code commité après le dernier déploiement
  if supabase functions list --remote="$REF_SUPA" --output-format json > "$TMP/fl.json" 2>&1 && node -e '
    const t = require("fs").readFileSync(process.argv[1], "utf8"); const j = JSON.parse(t.slice(t.indexOf("["), t.lastIndexOf("]") + 1))
    for (const f of j) console.log([f.slug, f.verify_jwt, Math.floor(f.updated_at / 1000), f.version].join("\t"))' "$TMP/fl.json" > "$TMP/prod.txt" 2>/dev/null; then
    sans_jwt_config > "$TMP/sansjwt.txt"
    deps_fonctions > "$TMP/deps.txt"
    local nom fichiers jwt maj ver dernier date_commit
    while IFS=$'\t' read -r nom fichiers; do
      IFS=$'\t' read -r _ jwt maj ver <<< "$(grep -E "^$nom"$'\t' "$TMP/prod.txt")"
      if [[ -z "${jwt:-}" ]]; then ko "$nom : jamais déployée en production"; continue; fi
      if [[ "$jwt" == false ]] && ! grep -qx "$nom" "$TMP/sansjwt.txt"; then
        alerte "$nom : verify_jwt=false en production mais absent de config.toml → redéployer avec --no-verify-jwt, sinon 401"
      elif [[ "$jwt" == true ]] && grep -qx "$nom" "$TMP/sansjwt.txt"; then
        ko "$nom : verify_jwt=true en production alors que config.toml dit false (appels publics/cron en 401)"
      fi
      # shellcheck disable=SC2086
      dernier="$(git log -1 --format=%ct -- $fichiers 2>/dev/null)"
      if [[ -n "$dernier" && "$dernier" -gt "$maj" ]]; then
        date_commit="$(git log -1 --format='%h %cd' --date=format:'%d/%m %H:%M' -- $fichiers)"
        alerte "$nom : code commité ($date_commit) après le dernier déploiement (v$ver, $(date -r "$maj" '+%d/%m %H:%M')) → à redéployer ?"
      fi
      jwt=""
    done < "$TMP/deps.txt"
    ok "$(wc -l < "$TMP/prod.txt" | tr -d ' ') fonctions en production comparées au dépôt"
  else alerte "supabase functions list impossible (connexion CLI ?)"; fi
}

# ---------------------------------------------------------------------------------------------------------------------------
apres() {
  local B="${1:-https://www.expressparebrise.io}"; B="${B%/}"
  titre "1. Pages du site ($B)"
  local bundle=""
  # chemin|manifeste attendu : crm = /manifest.webmanifest, lien = manifest.webmanifest relatif (propre à l'app installée)
  for l in "/|crm" "/crm|crm" "/crm/dossiers|crm" "/saisie/verif-deploiement/|lien" "/tech/verif-deploiement/|lien" "/calibreur/verif-deploiement/|lien" "/c/verif-deploiement|crm" "/suivi/verif-deploiement|crm" "/apporteur/verif-deploiement|crm" "/disponibilite-calibrage|crm" "/reset-password|crm"; do
    local p="${l%%|*}" m="${l##*|}"
    local code; code="$(curl -s -o "$TMP/page" -w '%{http_code} %{content_type}' "$B$p")"
    local js; js="$(grep -oE '/assets/main-[A-Za-z0-9_-]+\.js' "$TMP/page" | head -1)"
    if [[ "$code" != 200\ text/html* ]]; then ko "$p → $code"; continue; fi
    [[ -z "$js" ]] && { ko "$p → 200 mais aucun bundle /assets/main-*.js (page blanche)"; continue; }
    [[ -n "$bundle" && "$js" != "$bundle" ]] && alerte "$p sert $js, les autres pages $bundle (déploiement à moitié propagé ?)"
    bundle="$js"
    if [[ $m == crm ]]; then grep -q 'rel="manifest" href="/manifest.webmanifest"' "$TMP/page" && ok "$p → 200, $js, manifeste CRM" || ko "$p → manifeste du CRM absent"
    else grep -q 'rel="manifest" href="manifest.webmanifest"' "$TMP/page" && ! grep -q 'href="/manifest.webmanifest"' "$TMP/page" && ok "$p → 200, $js, manifeste propre au lien" || ko "$p → manifeste incorrect (icône iPhone fausse)"; fi
  done
  if [[ -n "$bundle" ]]; then
    local c; c="$(curl -s -o /dev/null -w '%{http_code} %{content_type}' "$B$bundle")"
    [[ "$c" == 200\ *javascript* ]] && ok "bundle $bundle → $c" || ko "bundle $bundle → $c"
    if [[ -f dist/app.html ]]; then
      local local_js; local_js="$(grep -oE '/assets/main-[A-Za-z0-9_-]+\.js' dist/app.html | head -1)"
      [[ "$local_js" == "$bundle" ]] && ok "le site sert la version compilée ici (dist/)" || alerte "le site sert $bundle, dist/ contient $local_js (pas encore déployé, ou dist/ recompilé depuis)"
    fi
  fi
  # pages statiques (sans bundle) et guide PDF du technicien
  for p in /mentions-legales /politique-de-confidentialite; do
    local cs; cs="$(curl -s -o /dev/null -w '%{http_code} %{content_type}' "$B$p")"
    [[ "$cs" == 200\ text/html* ]] && ok "$p → 200" || ko "$p → $cs"
  done
  local cg; cg="$(curl -s -o /dev/null -w '%{http_code} %{content_type}' "$B/guide")"
  [[ "$cg" == 200\ application/pdf* ]] && ok "/guide → PDF du technicien" || ko "/guide → $cg (PDF attendu)"
  # /app = page de repli du service worker (navigateFallback) : elle doit répondre 200 SANS redirection, sinon Safari affiche une erreur hors ligne
  local capp; capp="$(curl -s -o "$TMP/app" -w '%{http_code} %{content_type}' "$B/app")"
  [[ "$capp" == 200\ text/html* ]] && grep -qE '/assets/main-[A-Za-z0-9_-]+\.js' "$TMP/app" && ok "/app → 200 sans redirection (page de repli du service worker)" || ko "/app → $capp : la page de repli du service worker doit répondre 200 directement"
  local c404; c404="$(curl -s -o /dev/null -w '%{http_code}' "$B/assets/nexiste-pas-$$.js")"
  [[ "$c404" == 404 ]] && ok "un morceau de code absent renvoie bien 404 (pas la page HTML)" || ko "/assets/inexistant.js → $c404 (doit être 404, sinon « Unexpected token < »)"

  titre "2. Manifestes et service worker"
  for p in /manifest.webmanifest /saisie/verif-deploiement/manifest.webmanifest /tech/verif-deploiement/manifest.webmanifest /calibreur/verif-deploiement/manifest.webmanifest; do
    local code; code="$(curl -s -o "$TMP/man" -w '%{http_code} %{content_type}' "$B$p")"
    if [[ "$code" == 200\ application/manifest+json* ]] && node -e 'const m=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); if(!m.start_url||!m.icons?.length) process.exit(1); console.log(m.name+" | start_url "+m.start_url)' "$TMP/man" > "$TMP/man.txt" 2>/dev/null
    then ok "$p → $(cat "$TMP/man.txt")"; else ko "$p → $code (JSON de manifeste attendu)"; fi
  done
  curl -s -D "$TMP/swh" -o "$TMP/sw" "$B/sw.js" >/dev/null
  grep -qi 'cache-control: .*max-age=0' "$TMP/swh" && ok "/sw.js jamais mis en cache (max-age=0)" || ko "/sw.js mis en cache par le navigateur"
  grep -q 'push-sw.js' "$TMP/sw" && ok "/sw.js importe push-sw.js" || ko "/sw.js sans push-sw.js"
  grep -q 'clientsClaim()' "$TMP/sw" && ko "/sw.js appelle clientsClaim() (mode prompt cassé)" || ok "/sw.js sans clientsClaim()"
  [[ "$(curl -s -o /dev/null -w '%{http_code}' "$B/push-sw.js")" == 200 ]] && ok "/push-sw.js → 200" || ko "/push-sw.js absent (notifications)"

  titre "3. Fonctions Edge (OPTIONS)"
  # appelées par le navigateur → 204 attendu ; appelées seulement par pg_cron / webhook → 405 normal
  local serveur=" lead-followup leadgold leads-pub meteo-recheck relance-lien retention-cleanup meta-leads "
  for f in $(ls supabase/functions | grep -v '^_'); do
    [[ -f "supabase/functions/$f/index.ts" ]] || continue
    local code; code="$(curl -s -o "$TMP/fn" -w '%{http_code}' -X OPTIONS -H "Origin: $B" -H 'Access-Control-Request-Method: POST' "$FN_URL/$f")"
    if [[ "$code" == 204 || "$code" == 200 ]]; then ok "$f → $code"
    elif [[ "$code" == 405 && "$serveur" == *" $f "* ]]; then ok "$f → 405 (appelée par tâche planifiée / webhook, normal)"
    elif [[ "$code" == 503 ]] && grep -q 'not configured' "$TMP/fn"; then alerte "$f → 503 « not configured » : secrets manquants"
    else ko "$f → $code $(head -c 120 "$TMP/fn")"; fi
  done
}

case "${1:-}" in
  avant) avant "${2:-}" ;;
  base) base "${2:-}" ;;
  apres) apres "${2:-}" ;;
  fonctions) r="${2:-}"; [[ -z "$r" ]] && { git rev-parse -q --verify origin/main >/dev/null && r=origin/main || r=HEAD~1; }; fonctions_a_redeployer "$r" ;;
  *) sed -n '2,10p' "$0"; exit 2 ;;
esac
printf '\n== Bilan : %d échec(s), %d point(s) à voir\n' "$ECHECS" "$ALERTES"
[[ $ECHECS -eq 0 ]]
