-- 28/11/2026 : leads LeadGold quasi en direct : récupérés toutes les 10 secondes (au lieu de chaque minute) par la fonction leadgold.
-- Même secret que la tâche des rappels. Quand LeadGold aura branché son webhook (envoi à la seconde), cette tâche reste en filet.
do $$ declare u text; cmd text; begin
  select replace(url, '/functions/v1/rappels', '/functions/v1/leadgold') into u from public.rappels_reglage where id;
  if u is null then raise exception 'Adresse des fonctions inconnue (rappels_reglage.url)'; end if;
  cmd := format('select net.http_post(url := %L, headers := jsonb_build_object(''Content-Type'', ''application/json'', ''x-rappels-secret'', (select secret from public.rappels_reglage where id)), body := ''{"action":"tirer"}''::jsonb, timeout_milliseconds := 20000)', u);
  if exists (select 1 from cron.job where jobname = 'leadgold-tirer') then perform cron.unschedule('leadgold-tirer'); end if;
  perform cron.schedule('leadgold-tirer', '10 seconds', cmd);
end $$;
