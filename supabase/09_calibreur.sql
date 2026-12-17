-- Étape 8 ter : rôle « calibreur » (sous-traitant avec compte, accès limité). Rejouable. À lancer après 08_envoi.sql.
-- Le calibreur voit UNIQUEMENT les dossiers qui lui sont envoyés (dossiers.calibreur_id = son contact lié,
-- et envoi fait). Il ne lit jamais la table dossiers (montants, assurance) : il passe par calibreur_dossiers().

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('admin', 'technicien', 'calibreur'));

create or replace function public.can_calibrate(did uuid) returns boolean
language sql stable security definer set search_path = public as
$$ select exists (
     select 1 from public.dossiers d join public.profiles p on p.id = auth.uid()
      where d.id = did and p.role = 'calibreur' and p.active
        and p.contact_id is not null and d.calibreur_id = p.contact_id and d.sent_to_calibreur_at is not null) $$;

-- Liste limitée : véhicule, équipements, pare-brise, intervention, contact sur place. Rien de financier ni d'assurance.
create or replace function public.calibreur_dossiers() returns jsonb
language sql stable security definer set search_path = public as
$$ select coalesce(jsonb_agg(jsonb_build_object(
     'id', d.id, 'numero', d.numero, 'plaque', d.plaque, 'vin', d.vin, 'marque', d.marque, 'modele', d.modele, 'annee', d.annee,
     'finition', d.finition, 'equipements', d.equipements, 'ref_pare_brise', d.ref_pare_brise,
     'date_intervention', d.date_intervention, 'creneau', d.creneau,
     'client_nom', d.client_nom, 'client_telephone', d.client_telephone, 'client_adresse', d.client_adresse,
     'sent_to_calibreur_at', d.sent_to_calibreur_at, 'tech_done_at', d.tech_done_at,
     'rapport_recu', exists (select 1 from public.dossier_documents x where x.dossier_id = d.id and x.kind = 'rapport_calibrage')
   ) order by d.sent_to_calibreur_at desc), '[]'::jsonb)
   from public.dossiers d where public.can_calibrate(d.id) $$;

-- Photos : lecture pour le calibreur du dossier
drop policy if exists photos_select on public.photos;
create policy photos_select on public.photos for select to authenticated
  using (public.can_access_dossier(dossier_id) or public.can_calibrate(dossier_id));
drop policy if exists photos_files_select on storage.objects;
create policy photos_files_select on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (public.can_access_dossier(((storage.foldername(name))[1])::uuid) or public.can_calibrate(((storage.foldername(name))[1])::uuid)));

-- Rapport de calibrage : dépôt et lecture de SES rapports seulement
drop policy if exists ddocs_calibreur_insert on public.dossier_documents;
drop policy if exists ddocs_calibreur_select on public.dossier_documents;
create policy ddocs_calibreur_insert on public.dossier_documents for insert to authenticated
  with check (created_by = auth.uid() and kind = 'rapport_calibrage' and public.can_calibrate(dossier_id));
create policy ddocs_calibreur_select on public.dossier_documents for select to authenticated
  using (kind = 'rapport_calibrage' and public.can_calibrate(dossier_id));
drop policy if exists ddocs_files_select on storage.objects;
drop policy if exists ddocs_files_insert on storage.objects;
-- Lecture stockage : le calibreur ne voit QUE les fichiers de rapports de calibrage (pas la cession, la facture, etc.)
create policy ddocs_files_select on storage.objects for select to authenticated
  using (bucket_id = 'dossier-docs' and (
    public.can_access_dossier(((storage.foldername(name))[1])::uuid)
    or (public.can_calibrate(((storage.foldername(name))[1])::uuid)
        and exists (select 1 from public.dossier_documents x where x.path = name and x.kind = 'rapport_calibrage'))));
create policy ddocs_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'dossier-docs' and (public.can_access_dossier(((storage.foldername(name))[1])::uuid) or public.can_calibrate(((storage.foldername(name))[1])::uuid)));
-- Dépôt : le fichier est envoyé avant sa ligne ; il reste illisible pour le calibreur tant que la ligne « rapport_calibrage » n'existe pas.

-- Le calibreur ne voit que son propre profil (pas les noms ni les rôles de l'équipe)
create or replace function public.is_calibreur() returns boolean
language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.profiles where id = auth.uid() and role = 'calibreur') $$;
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated using (not public.is_calibreur() or id = auth.uid());

revoke execute on function public.is_calibreur() from public, anon;
grant execute on function public.is_calibreur() to authenticated;
revoke execute on function public.can_calibrate(uuid), public.calibreur_dossiers() from public, anon;
grant execute on function public.can_calibrate(uuid), public.calibreur_dossiers() to authenticated;
