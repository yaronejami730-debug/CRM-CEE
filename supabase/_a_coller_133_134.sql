-- 133 · 01/12/2026 : pose suspendue (avec la raison) et pose terminée par le bureau ; correctif de la date affichée.
-- 1. Le bureau peut suspendre la pose (client qui refuse, client absent, pièce en rupture, météo, autre) : le rendez-vous est libéré,
--    le technicien est prévenu, et la fiche garde la raison et l'ancien rendez-vous. Une nouvelle date lève la suspension.
-- 2. Une pose suspendue ne passe plus d'elle-même en « Intervention terminée » le lendemain (etapes_auto).
-- 3. Correctif : quand le bureau changeait la date, l'ancien créneau « validé » du technicien restait affiché (ex. jeudi 11 h 30
--    au lieu de 15 h). Rattrapage : les créneaux validés qui ne correspondent plus au rendez-vous du dossier sont écartés.

alter table public.dossiers add column if not exists pose_suspendue_at timestamptz;
alter table public.dossiers add column if not exists pose_suspendue_raison text;
alter table public.dossiers add column if not exists pose_suspendue_note text;
alter table public.dossiers add column if not exists pose_suspendue_rdv text;
alter table public.dossiers drop constraint if exists dossiers_pose_suspendue_raison_check;
alter table public.dossiers add constraint dossiers_pose_suspendue_raison_check
  check (pose_suspendue_raison is null or pose_suspendue_raison in ('client_refuse', 'client_absent', 'rupture_piece', 'meteo', 'autre'));
alter table public.dossiers drop constraint if exists dossiers_pose_suspendue_note_check;
alter table public.dossiers add constraint dossiers_pose_suspendue_note_check check (pose_suspendue_note is null or length(pose_suspendue_note) <= 300);

-- Jour de l'intervention, fin, lendemain : une pose suspendue reste où elle est
create or replace function public.etapes_auto() returns int
language plpgsql security definer set search_path = public as
$$ declare auj date := (now() at time zone 'Europe/Paris')::date; n int := 0; k int;
begin
  update public.dossiers set etape_bureau = 'intervention_en_cours'
   where purged_at is null and statut not in ('Annulé', 'Clos') and date_intervention::date = auj and pose_suspendue_at is null
     and etape_bureau not in ('intervention_en_cours', 'intervention_terminee', 'attente_facturation');
  get diagnostics k = row_count; n := n + k;
  update public.dossiers set etape_bureau = 'intervention_terminee'
   where purged_at is null and etape_bureau = 'intervention_en_cours' and pose_suspendue_at is null
     and (tech_done_at is not null or statut in ('Posé', 'Clos') or date_intervention::date < auj);
  get diagnostics k = row_count; n := n + k;
  update public.dossiers set etape_bureau = 'attente_facturation'
   where purged_at is null and etape_bureau = 'intervention_terminee' and date_intervention::date < auj and pose_suspendue_at is null;
  get diagnostics k = row_count; n := n + k;
  return n;
end $$;
revoke all on function public.etapes_auto() from public, anon, authenticated;

-- Rattrapage : créneau validé qui ne correspond plus au rendez-vous du dossier (date changée ensuite par le bureau)
update public.tech_creneaux c set annule_at = now()
  from public.dossiers d
 where c.dossier_id = d.id and c.annule_at is null and c.choisi_at is not null
   and (d.date_intervention is null or d.heure_intervention is null
        or (c.debut at time zone 'Europe/Paris')::date <> d.date_intervention
        or to_char(c.debut at time zone 'Europe/Paris', 'HH24:MI') <> to_char(d.heure_intervention, 'HH24:MI'));

-- Types d'événement (notifications du bureau) : pose suspendue / reprise / terminée, cadeau choisi
alter table public.dossier_changements drop constraint if exists dossier_changements_quoi_check;
alter table public.dossier_changements add constraint dossier_changements_quoi_check check (quoi in
  ('etape', 'statut', 'creation', 'rdv', 'technicien', 'declaration', 'photo', 'document', 'message', 'appel', 'lien_envoye', 'lien_ouvert', 'whatsapp', 'rappel',
   'creneaux', 'photo_tech', 'tech_envoye', 'calibrage', 'pose', 'cadeau'));

-- 134 · 01/12/2026 : cadeau du client + client acquis (« Pose terminée ») + coût d'acquisition.
-- 1. Cadeau choisi par la saisie (ou le bureau) : chèque cadeau 25 à 250 € ou cadeau physique de la pub. Au choix, e-mail + SMS au client
--    (confirmation écrite : le cadeau, la date de l'intervention, quand il le recevra). cadeau_annonce_at = dernier envoi.
-- 2. « Pose terminée » = client ACQUIS (acquis_at) : c'est ce qui compte comme conversion. Remerciement e-mail + SMS + lien avis Google (merci_envoye_at).
-- 3. Dépenses pub saisies à la main (pub_saisies) : plateforme, période du… au…, montant, impressions, clics, conversions (relevés dans
--    Google Ads / Meta). Réparties jour par jour sur la période ; un jour déjà relevé automatiquement par l'API (pub_depenses) n'est pas compté deux fois.
-- 4. stats_acquisition(du, au) : leads reçus, clients acquis, taux, dépense, coût par lead et par client acquis, par plateforme. Montants : administrateur.

alter table public.dossiers add column if not exists cadeau_id text;
alter table public.dossiers add column if not exists cadeau_nom text;
alter table public.dossiers add column if not exists cadeau_type text;
alter table public.dossiers add column if not exists cadeau_valeur numeric(10, 2);
alter table public.dossiers add column if not exists cadeau_choisi_at timestamptz;
alter table public.dossiers add column if not exists cadeau_choisi_par text;
alter table public.dossiers add column if not exists cadeau_annonce_at timestamptz;
alter table public.dossiers add column if not exists cadeau_remis_at timestamptz;
alter table public.dossiers add column if not exists acquis_at timestamptz;
alter table public.dossiers add column if not exists merci_envoye_at timestamptz;
alter table public.dossiers drop constraint if exists dossiers_cadeau_type_check;
alter table public.dossiers add constraint dossiers_cadeau_type_check check (cadeau_type is null or cadeau_type in ('cheque', 'objet'));
create index if not exists dossiers_acquis_at on public.dossiers (acquis_at) where acquis_at is not null;

-- Rattrapage : les dossiers déjà posés comptent comme acquis (date = fin d'intervention, sinon jour de l'intervention)
update public.dossiers set acquis_at = coalesce(tech_done_at, (date_intervention::timestamp + coalesce(heure_intervention, '12:00'::time)) at time zone 'Europe/Paris', statut_change_at, updated_at)
 where acquis_at is null and purged_at is null and statut in ('Posé', 'Facturé', 'Payé');

-- Fin de pose repérée TOUTE SEULE (photos du technicien complètes ou statut Posé) : le client compte comme acquis,
-- MAIS rien n'est envoyé au client. Le bureau / la saisie est prévenu (notification) qu'il faut cliquer « Envoyer le remerciement ».
alter table public.dossiers add column if not exists merci_a_envoyer boolean not null default false;
create or replace function public.pose_detectee() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if new.acquis_at is null and new.merci_envoye_at is null and new.purged_at is null and new.statut is distinct from 'Annulé'
     and (new.tech_done_at is not null or new.statut in ('Posé', 'Facturé', 'Payé')) then
    new.acquis_at := now();
    new.merci_a_envoyer := true;
    begin
      perform public.dossier_evenement(new.id, 'pose', null, 'Pose terminée : pensez à envoyer le remerciement au client (bouton « Envoyer le remerciement »)', false);
    exception when others then null; end;
  end if;
  return new;
end $$;
revoke all on function public.pose_detectee() from public, anon, authenticated;
drop trigger if exists pose_detectee on public.dossiers;
create trigger pose_detectee before update of tech_done_at, statut on public.dossiers for each row execute function public.pose_detectee();

create table if not exists public.pub_saisies (
  id uuid primary key default gen_random_uuid(),
  plateforme text not null check (plateforme in ('google', 'meta', 'autre')),
  du date not null, au date not null check (au >= du and au - du <= 366),
  depense numeric(12, 2) not null default 0 check (depense >= 0),
  impressions bigint check (impressions is null or impressions >= 0),
  clics bigint check (clics is null or clics >= 0),
  conversions numeric(12, 2) check (conversions is null or conversions >= 0),
  note text check (note is null or length(note) <= 300),
  created_at timestamptz not null default now(), created_by uuid default auth.uid()
);
alter table public.pub_saisies enable row level security;
drop policy if exists pub_saisies_admin on public.pub_saisies;
create policy pub_saisies_admin on public.pub_saisies for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.pub_saisies from anon;

-- Dépense par jour et par plateforme : l'API (pub_depenses) quand elle a le jour, sinon la saisie manuelle répartie également sur sa période
create or replace function public.pub_jour(p_du date, p_au date)
returns table (jour date, plateforme text, depense numeric, impressions numeric, clics numeric, conversions numeric)
language plpgsql stable security definer set search_path = public as
$$ declare api boolean := to_regclass('public.pub_depenses') is not null;
begin
  if api then
    return query execute $q$
      with a as (select d.jour, d.plateforme, sum(d.depense) dep, sum(d.impressions)::numeric imp, sum(d.clics)::numeric cl, sum(d.conversions)::numeric cv
                   from public.pub_depenses d where d.jour between $1 and $2 group by 1, 2),
           m as (select g::date as jour, s.plateforme, s.depense / (s.au - s.du + 1) dep, s.impressions::numeric / (s.au - s.du + 1) imp,
                        s.clics::numeric / (s.au - s.du + 1) cl, s.conversions / (s.au - s.du + 1) cv
                   from public.pub_saisies s cross join generate_series(greatest(s.du, $1), least(s.au, $2), interval '1 day') g
                  where s.au >= $1 and s.du <= $2)
      select a.jour, a.plateforme, a.dep, a.imp, a.cl, a.cv from a
      union all
      select m.jour, m.plateforme, m.dep, m.imp, m.cl, m.cv from m where not exists (select 1 from a where a.jour = m.jour and a.plateforme = m.plateforme)
    $q$ using p_du, p_au;
  else
    return query select g::date, s.plateforme, s.depense / (s.au - s.du + 1), s.impressions::numeric / (s.au - s.du + 1), s.clics::numeric / (s.au - s.du + 1), s.conversions / (s.au - s.du + 1)
      from public.pub_saisies s cross join generate_series(greatest(s.du, p_du), least(s.au, p_au), interval '1 day') g
     where s.au >= p_du and s.du <= p_au;
  end if;
end $$;
revoke all on function public.pub_jour(date, date) from public, anon, authenticated;

drop function if exists public.stats_acquisition(int);
create or replace function public.stats_acquisition(p_du date, p_au date) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare
  du date := least(p_du, p_au); au date := greatest(p_du, p_au);
  d0 timestamptz := du::timestamp at time zone 'Europe/Paris';
  d1 timestamptz := (au + 1)::timestamp at time zone 'Europe/Paris';
  argent boolean := coalesce(auth.role(), '') = 'service_role' or session_user = 'postgres' or public.is_admin();
  n_leads int; n_dossiers int; n_acquis int; dep numeric; imp numeric; cl numeric; cv numeric; plat jsonb; src jsonb;
begin
  if not (argent or public.is_active()) then raise exception 'Accès refusé'; end if;
  if au - du > 400 then raise exception 'Période trop longue'; end if;
  select count(*) into n_leads from leads l where l.kind = 'client' and coalesce(l.demande_at, l.created_at) >= d0 and coalesce(l.demande_at, l.created_at) < d1;
  select count(*) into n_dossiers from dossiers d where d.purged_at is null and d.created_at >= d0 and d.created_at < d1;
  select count(*) into n_acquis from dossiers d where d.purged_at is null and d.acquis_at >= d0 and d.acquis_at < d1;
  select sum(p.depense), sum(p.impressions), sum(p.clics), sum(p.conversions) into dep, imp, cl, cv from public.pub_jour(du, au) p;
  -- par plateforme : dépense, clics, conversions comptées par la pub, leads reçus et clients acquis venus de cette plateforme
  with pj as (select p.plateforme, sum(p.depense) dep, sum(p.impressions) imp, sum(p.clics) cl, sum(p.conversions) cv from public.pub_jour(du, au) p group by 1),
       ll as (select case when l.source ilike 'google%' then 'google' when l.source ilike any (array['meta%', 'facebook%', 'instagram%']) then 'meta' else 'autre' end as plateforme,
                     count(*) leads, count(*) filter (where dd.acquis_at is not null) acquis
                from leads l left join dossiers dd on dd.id = l.dossier_id and dd.purged_at is null
               where l.kind = 'client' and coalesce(l.demande_at, l.created_at) >= d0 and coalesce(l.demande_at, l.created_at) < d1 group by 1)
  select coalesce(jsonb_agg(jsonb_build_object('plateforme', x.plateforme,
           'depense', case when argent then round(coalesce(pj.dep, 0), 2) end, 'impressions', round(coalesce(pj.imp, 0)), 'clics', round(coalesce(pj.cl, 0)),
           'conversions', round(coalesce(pj.cv, 0), 1), 'leads', coalesce(ll.leads, 0), 'acquis', coalesce(ll.acquis, 0),
           'cout_lead', case when argent and coalesce(ll.leads, 0) > 0 then round(coalesce(pj.dep, 0) / ll.leads, 2) end,
           'cout_acquisition', case when argent and coalesce(ll.acquis, 0) > 0 then round(coalesce(pj.dep, 0) / ll.acquis, 2) end) order by x.plateforme), '[]'::jsonb) into plat
    from (select plateforme from pj union select plateforme from ll) x left join pj using (plateforme) left join ll using (plateforme);
  select coalesce(jsonb_agg(jsonb_build_object('source', s.source, 'leads', s.leads, 'acquis', s.acquis) order by s.leads desc), '[]'::jsonb) into src from (
    select coalesce(nullif(l.source, ''), 'Autre') as source, count(*) as leads, count(*) filter (where d.acquis_at is not null) as acquis
      from leads l left join dossiers d on d.id = l.dossier_id and d.purged_at is null
     where l.kind = 'client' and coalesce(l.demande_at, l.created_at) >= d0 and coalesce(l.demande_at, l.created_at) < d1 group by 1) s;
  return jsonb_build_object('du', du, 'au', au, 'leads', n_leads, 'dossiers', n_dossiers, 'acquis', n_acquis,
    'taux', case when n_leads > 0 then round(100.0 * n_acquis / n_leads, 1) end,
    'impressions', round(coalesce(imp, 0)), 'clics', round(coalesce(cl, 0)), 'conversions_pub', round(coalesce(cv, 0), 1),
    'depense', case when argent then round(coalesce(dep, 0), 2) end,
    'cout_clic', case when argent and coalesce(cl, 0) > 0 then round(dep / cl, 2) end,
    'cout_lead', case when argent and n_leads > 0 then round(coalesce(dep, 0) / n_leads, 2) end,
    'cout_acquisition', case when argent and n_acquis > 0 then round(coalesce(dep, 0) / n_acquis, 2) end,
    'par_plateforme', plat, 'par_source', src);
end $$;
revoke all on function public.stats_acquisition(date, date) from public, anon;
grant execute on function public.stats_acquisition(date, date) to authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.stats_acquisition(date, date) to service_role;
  grant execute on function public.pub_jour(date, date) to service_role;
end if; end $$;

-- ===== HE170WF =====
-- ===== 01/12/2026 : HE170WF (D-26-0062, BMW) mise en suspendu à la main : pièce pas encore identifiée =====
update public.tech_creneaux set annule_at = now()
 where annule_at is null and dossier_id = (select id from public.dossiers where numero = 'D-26-0062');
update public.dossiers set
  pose_suspendue_at = now(), pose_suspendue_raison = 'rupture_piece',
  pose_suspendue_note = 'Pièce pas encore identifiée : en attente du retour des fournisseurs.',
  pose_suspendue_rdv = 'jeudi 3 décembre à 15 h 00',
  date_intervention = null, heure_intervention = null, tech_rdv_notifie = null, tech_demande = null,
  etape_bureau = case when etape_bureau in ('intervention_planifiee', 'intervention_en_cours', 'intervention_terminee') then 'intervention' else etape_bureau end
 where numero = 'D-26-0062' and replace(upper(plaque), '-', '') = 'HE170WF';
insert into public.audit_log (dossier_id, action, details)
select id, 'pose_suspendue', jsonb_build_object('raison', 'rupture_piece', 'note', 'Pièce pas encore identifiée : en attente du retour des fournisseurs.', 'rdv', 'jeudi 3 décembre à 15 h 00')
  from public.dossiers where numero = 'D-26-0062';
select numero, plaque, pose_suspendue_raison, pose_suspendue_note, date_intervention, etape_bureau from public.dossiers where numero = 'D-26-0062';
