-- Étape 58 : deux adresses distinctes. client_adresse = ADRESSE D'INTERVENTION (saisie par le client dans son lien, ou par l'équipe) ;
-- adresse_carte_grise = adresse lue sur la carte grise (information, jamais utilisée pour planifier). La lecture IA ne touche plus client_adresse. Rejouable.
-- Retour arrière : supabase/down/58_adresse_carte_grise.down.sql
alter table public.dossiers add column if not exists adresse_carte_grise text check (adresse_carte_grise is null or length(adresse_carte_grise) <= 300);

create or replace function public.portal_apply_extraction(p_dossier uuid, p_data jsonb) returns text[]
language plpgsql security definer set search_path = public as
$$ declare
  d public.dossiers;
  v_plaque text; v_vin text; v_marque text; v_modele text; v_annee int; v_nom text; v_prenom text; v_adr text; v_ass text; v_contrat text;
  champs text[] := array[]::text[];
  empty constant text := '';
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' then return champs; end if;
  select * into d from public.dossiers where id = p_dossier;
  if not found or public.dossier_closed(p_dossier) then return champs; end if;
  v_plaque := upper(regexp_replace(coalesce(p_data ->> 'plaque', ''), '[^A-Za-z0-9]', '', 'g'));
  v_plaque := case when v_plaque ~ '^[A-Z]{2}[0-9]{3}[A-Z]{2}$' then substr(v_plaque, 1, 2) || '-' || substr(v_plaque, 3, 3) || '-' || substr(v_plaque, 6, 2) else null end;
  v_vin := upper(regexp_replace(coalesce(p_data ->> 'vin', ''), '\s', '', 'g'));
  v_vin := case when v_vin ~ '^[A-HJ-NPR-Z0-9]{17}$' then v_vin else null end;
  v_marque := nullif(left(btrim(coalesce(p_data ->> 'marque', '')), 60), '');
  v_modele := nullif(left(btrim(coalesce(p_data ->> 'modele', '')), 80), '');
  v_annee := case when (p_data ->> 'annee') ~ '^[0-9]{4}$' and (p_data ->> 'annee')::int between 1950 and 2100 then (p_data ->> 'annee')::int else null end;
  v_nom := nullif(left(btrim(coalesce(p_data ->> 'nom', '')), 120), '');
  v_prenom := nullif(left(btrim(coalesce(p_data ->> 'prenom', '')), 120), '');
  v_adr := nullif(left(btrim(coalesce(p_data ->> 'adresse_carte_grise', '')), 300), '');
  v_ass := nullif(left(btrim(coalesce(p_data ->> 'assureur', '')), 120), '');
  v_contrat := nullif(left(btrim(coalesce(p_data ->> 'n_contrat', '')), 60), '');

  if v_plaque is not null and coalesce(btrim(d.plaque), empty) = empty then champs := array_append(champs, 'plaque'); else v_plaque := null; end if;
  if v_vin is not null and coalesce(btrim(d.vin), empty) = empty then champs := array_append(champs, 'vin'); else v_vin := null; end if;
  if v_marque is not null and coalesce(btrim(d.marque), empty) = empty then champs := array_append(champs, 'marque'); else v_marque := null; end if;
  if v_modele is not null and coalesce(btrim(d.modele), empty) = empty then champs := array_append(champs, 'modele'); else v_modele := null; end if;
  if v_annee is not null and d.annee is null then champs := array_append(champs, 'annee'); else v_annee := null; end if;
  if v_nom is not null and coalesce(btrim(d.client_nom), empty) = empty then champs := array_append(champs, 'nom'); else v_nom := null; end if;
  if v_prenom is not null and coalesce(btrim(d.client_prenom), empty) = empty then champs := array_append(champs, 'prenom'); else v_prenom := null; end if;
  if v_adr is not null and coalesce(btrim(d.adresse_carte_grise), empty) = empty then champs := array_append(champs, 'adresse_carte_grise'); else v_adr := null; end if;
  if v_ass is not null and coalesce(btrim(d.assureur), empty) = empty then champs := array_append(champs, 'assureur'); else v_ass := null; end if;
  if v_contrat is not null and coalesce(btrim(d.n_contrat), empty) = empty then champs := array_append(champs, 'n_contrat'); else v_contrat := null; end if;
  if array_length(champs, 1) is null then return champs; end if;

  update public.dossiers set plaque = coalesce(v_plaque, plaque), vin = coalesce(v_vin, vin), marque = coalesce(v_marque, marque), modele = coalesce(v_modele, modele),
         annee = coalesce(v_annee, annee), client_nom = coalesce(v_nom, client_nom), client_prenom = coalesce(v_prenom, client_prenom),
         adresse_carte_grise = coalesce(v_adr, adresse_carte_grise), assureur = coalesce(v_ass, assureur), n_contrat = coalesce(v_contrat, n_contrat)
   where id = p_dossier;
  insert into public.audit_log (dossier_id, user_id, action, details) values (p_dossier, null, 'extraction_auto', jsonb_build_object('champs', to_jsonb(champs)));
  return champs;
end $$;
revoke all on function public.portal_apply_extraction(uuid, jsonb) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.portal_apply_extraction(uuid, jsonb) to service_role; end if; end $$;
