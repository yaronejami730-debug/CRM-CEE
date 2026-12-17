-- Étape 85 (24/11/2026) : juste après la date du sinistre, le portail demande « Avez-vous déjà déclaré le sinistre à votre assurance ? ».
--   Oui → le client donne la date ; Non → date du jour (on est censé déclarer le jour même). Même question dans /saisie et le CRM.
-- portal_save_form accepte date_declaration (ISO, pas dans le futur à Paris, jamais avant le sinistre) ; portal_state la renvoie.
-- Rejouable. Après 74_suivi_lien.sql. Droits inchangés (clé de service seulement).

create or replace function public.portal_save_form(p_dossier uuid, p_form jsonb) returns void
language plpgsql security definer set search_path = public as
$$ declare
  v_nom text; v_prenom text; v_email text; v_tel text; v_adr text; v_plaque text; v_vin text; v_ass text; v_contrat text; v_date_txt text; v_date date; v_decl_txt text; v_decl date; v_sin date;
  champs text[] := array[]::text[];
  g constant text := 'Valeur invalide : ';
  today date := timezone('Europe/Paris', now())::date;
begin
  if p_form is null or jsonb_typeof(p_form) <> 'object' then raise exception 'Formulaire invalide'; end if;
  if not exists (select 1 from public.dossiers where id = p_dossier) then raise exception 'dossier introuvable'; end if;
  if public.dossier_closed(p_dossier) then raise exception 'Dossier clôturé'; end if;
  v_nom := nullif(btrim(p_form ->> 'nom'), ''); v_prenom := nullif(btrim(p_form ->> 'prenom'), '');
  v_email := lower(nullif(btrim(p_form ->> 'email'), '')); v_tel := nullif(btrim(p_form ->> 'telephone'), '');
  v_adr := nullif(btrim(p_form ->> 'adresse'), ''); v_plaque := upper(nullif(btrim(p_form ->> 'immatriculation'), ''));
  v_vin := upper(nullif(btrim(p_form ->> 'vin'), '')); v_ass := nullif(btrim(p_form ->> 'assureur'), '');
  v_contrat := nullif(btrim(p_form ->> 'n_contrat'), ''); v_date_txt := nullif(btrim(p_form ->> 'date_sinistre'), '');
  v_decl_txt := nullif(btrim(p_form ->> 'date_declaration'), '');
  if v_nom is not null and length(v_nom) > 120 then raise exception '%nom', g; end if;
  if v_prenom is not null and length(v_prenom) > 120 then raise exception '%prénom', g; end if;
  if v_email is not null and (length(v_email) > 254 or v_email !~ '^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$') then raise exception '%e-mail', g; end if;
  if v_tel is not null and (length(v_tel) > 30 or v_tel !~ '^[0-9+ .()-]{6,30}$') then raise exception '%téléphone', g; end if;
  if v_adr is not null and length(v_adr) > 300 then raise exception '%adresse', g; end if;
  if v_plaque is not null and v_plaque !~ '^[A-Z]{2}-[0-9]{3}-[A-Z]{2}$' then raise exception '%immatriculation (format AA-123-AA)', g; end if;
  if v_vin is not null and v_vin !~ '^[A-HJ-NPR-Z0-9]{17}$' then raise exception '%VIN (17 caractères, sans I, O ni Q)', g; end if;
  if v_ass is not null and length(v_ass) > 120 then raise exception '%assureur', g; end if;
  if v_contrat is not null and length(v_contrat) > 60 then raise exception '%numéro de contrat', g; end if;
  if v_date_txt is not null then
    if v_date_txt !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Entrez une date valide.'; end if;
    begin v_date := v_date_txt::date; exception when others then raise exception 'Entrez une date valide.'; end;
    if v_date > today then raise exception 'La date ne peut pas être dans le futur.'; end if;
    if v_date < today - interval '2 years' then raise exception 'Vérifiez la date.'; end if;
  end if;
  -- Étape 85 : « Avez-vous déjà déclaré le sinistre à votre assurance ? » ; oui → date donnée ; non → le jour même (envoyé par le portail)
  if v_decl_txt is not null then
    if v_decl_txt !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Entrez une date de déclaration valide.'; end if;
    begin v_decl := v_decl_txt::date; exception when others then raise exception 'Entrez une date de déclaration valide.'; end;
    if v_decl > today then raise exception 'La date de déclaration ne peut pas être dans le futur.'; end if;
    select coalesce(v_date, d.date_sinistre) into v_sin from public.dossiers d where d.id = p_dossier;
    if v_sin is not null and v_decl < v_sin then raise exception 'La déclaration ne peut pas précéder le sinistre.'; end if;
    if v_decl < today - interval '2 years' then raise exception 'Vérifiez la date de déclaration.'; end if;
  end if;

  if v_nom is not null then champs := array_append(champs, 'nom'); end if;
  if v_prenom is not null then champs := array_append(champs, 'prenom'); end if;
  if v_email is not null then champs := array_append(champs, 'email'); end if;
  if v_tel is not null then champs := array_append(champs, 'telephone'); end if;
  if v_adr is not null then champs := array_append(champs, 'adresse'); end if;
  if v_plaque is not null then champs := array_append(champs, 'immatriculation'); end if;
  if v_vin is not null then champs := array_append(champs, 'vin'); end if;
  if v_ass is not null then champs := array_append(champs, 'assureur'); end if;
  if v_contrat is not null then champs := array_append(champs, 'n_contrat'); end if;
  if v_date is not null then champs := array_append(champs, 'date_sinistre'); end if;
  if v_decl is not null then champs := array_append(champs, 'date_declaration'); end if;
  if array_length(champs, 1) is null then return; end if;

  update public.dossiers set client_nom = coalesce(v_nom, client_nom), client_prenom = coalesce(v_prenom, client_prenom),
         client_email = coalesce(v_email, client_email), client_telephone = coalesce(v_tel, client_telephone),
         client_adresse = coalesce(v_adr, client_adresse), plaque = coalesce(v_plaque, plaque), vin = coalesce(v_vin, vin),
         assureur = coalesce(v_ass, assureur), n_contrat = coalesce(v_contrat, n_contrat), date_sinistre = coalesce(v_date, date_sinistre),
         date_declaration = coalesce(v_decl, date_declaration)
   where id = p_dossier;
  insert into public.audit_log (dossier_id, user_id, action, details) values (p_dossier, null, 'saisie_client', jsonb_build_object('champs', to_jsonb(champs)));
end $$;

create or replace function public.portal_state(p_dossier uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare d public.dossiers;
begin
  select * into d from public.dossiers where id = p_dossier;
  if not found then return null; end if;
  return jsonb_build_object(
    'form', jsonb_build_object('assureur', d.assureur, 'date_sinistre', d.date_sinistre, 'date_declaration', d.date_declaration, 'vitrage', d.vitrage),
    'renseigne', jsonb_build_object('nom', coalesce(btrim(d.client_nom), '') <> '', 'adresse', coalesce(btrim(d.client_adresse), '') <> '',
      'immatriculation', coalesce(d.plaque, '') <> '', 'n_contrat', coalesce(btrim(d.n_contrat), '') <> ''),
    'numero', d.numero,
    'declared_at', d.client_declared_at,
    'completude', public.portal_completude(p_dossier));
end $$;

revoke all on function public.portal_save_form(uuid, jsonb), public.portal_state(uuid) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.portal_save_form(uuid, jsonb), public.portal_state(uuid) to service_role; end if; end $$;
