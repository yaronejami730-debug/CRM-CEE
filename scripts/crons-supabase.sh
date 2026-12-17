#!/usr/bin/env bash
# Installe (ou réinstalle) les trois tâches planifiées de production sur Supabase (pg_cron) :
#   relance-leads  (*/5 min)  → fonction Edge lead-followup     (en-tête x-followup-secret  = LEAD_FOLLOWUP_SECRET)
#   meteo-recheck  (chaque h) → fonction Edge meteo-recheck     (en-tête x-meteo-secret     = METEO_RECHECK_SECRET)
#   purge-rgpd     (03:15)    → fonction Edge retention-cleanup (en-tête x-retention-secret = RETENTION_SECRET)
# Les secrets sont (re)générés ici, posés sur les fonctions Edge ET dans les commandes cron : les deux côtés restent cohérents.
# Pré-requis : un jeton d'accès Supabase (Account → Access Tokens) dans SUPABASE_ACCESS_TOKEN — aucun trousseau macOS n'est sollicité.
#   SUPABASE_ACCESS_TOKEN=sbp_xxx bash scripts/crons-supabase.sh            # installe
#   SUPABASE_ACCESS_TOKEN=sbp_xxx bash scripts/crons-supabase.sh --status   # affiche seulement l'état
set -euo pipefail
REF="${SUPABASE_PROJECT_REF:-gbzzhhdoxynjwwpxzvff}"
BASE="https://${REF}.supabase.co/functions/v1"
CLI=(npx -y supabase@latest)
if [[ -z "${SUPABASE_ACCESS_TOKEN:-}" ]]; then
  read -r -s -p "Jeton d'accès Supabase (sbp_…) : " SUPABASE_ACCESS_TOKEN; echo
  export SUPABASE_ACCESS_TOKEN
fi
q() { "${CLI[@]}" db query --linked --project-ref "$REF" --output-format json "$1"; }

echo "== Tâches planifiées actuelles"
q "select jobname, schedule, active from cron.job order by jobname" || echo "(cron.job illisible : pg_cron absent ?)"
[[ "${1:-}" == "--status" ]] && exit 0

echo "== Nouveaux secrets"
LEAD=$(openssl rand -hex 24); METEO=$(openssl rand -hex 24); RET=$(openssl rand -hex 24)
ENVF=$(mktemp); chmod 600 "$ENVF"
printf 'LEAD_FOLLOWUP_SECRET=%s\nMETEO_RECHECK_SECRET=%s\nRETENTION_SECRET=%s\n' "$LEAD" "$METEO" "$RET" > "$ENVF"
"${CLI[@]}" secrets set --project-ref "$REF" --env-file "$ENVF"
rm -f "$ENVF"

echo "== Planification (pg_cron + pg_net)"
SQL=$(mktemp); chmod 600 "$SQL"
cat > "$SQL" <<EOF
create extension if not exists pg_cron;
create extension if not exists pg_net;
select public.schedule_lead_followup('${BASE}/lead-followup', '${LEAD}');
select public.schedule_meteo_recheck('${BASE}/meteo-recheck', '${METEO}');
do \$\$ begin perform cron.unschedule('purge-rgpd'); exception when others then null; end \$\$;
select cron.schedule('purge-rgpd', '15 3 * * *', format(
  'select net.http_post(url := %L, headers := %L::jsonb, body := ''{}''::jsonb, timeout_milliseconds := 55000)',
  '${BASE}/retention-cleanup',
  jsonb_build_object('Content-Type', 'application/json', 'x-retention-secret', '${RET}')::text));
select jobname, schedule, active from cron.job order by jobname;
EOF
"${CLI[@]}" db query --linked --project-ref "$REF" --output-format json --file "$SQL"
rm -f "$SQL"
echo "== Terminé : relance-leads, meteo-recheck et purge-rgpd sont planifiés."
