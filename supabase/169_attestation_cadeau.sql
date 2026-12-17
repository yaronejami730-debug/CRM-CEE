-- 169 (16/12/2026, propriétaire) : attestation de remise d'un avantage commercial au client (CRM, onglet Marge, administrateur seulement).
-- Rejouable. Ordre de mise en ligne : coller ce fichier, PUIS déployer la fonction cadeau-iban, PUIS le site.
--
-- 1. cadeau_avantages : une ligne par dossier. La saisie du bloc (type chèque / objet / virement, valeur TTC, détails, date de remise,
--    civilité, adresse, facture) est rangée dans « saisie » (jsonb), lue par src/cadeaux/attestation.ts (lireSaisie).
--    Le numéro du dossier et le nom du client y sont recopiés : la pièce comptable survit à la suppression ou à la purge du dossier
--    (dossier_id passe à null, rien n'est effacé).
-- 2. cadeau_pieces : versions de l'attestation (PDF) et preuves de remise (signature du client à l'écran, capture d'un message du client,
--    facture d'achat du cadeau, avis de virement, message qui donne l'IBAN, facture du dossier pour le pack comptable).
--    Fichiers dans le bucket privé « cadeaux ». Une attestation n'est jamais modifiée ni supprimée : toute modification = nouvelle version.
-- 3. Conservation 10 ans (pièces comptables) : ni ces tables ni le bucket « cadeaux » ne sont touchés par la purge à 12 mois
--    (purge_dossier_rgpd ne vise que dossier_documents et les tables du dossier ; retention-cleanup ne vide que photos, dossier-docs,
--    client-docs et exports). Rien n'efface ces pièces aujourd'hui.
-- 4. IBAN : jamais dans « dossiers » (lu par select * et gardé hors ligne). Chiffré (AES-256-GCM, clés DOC_ENCRYPTION_KEYS) par la fonction
--    cadeau-iban, rangé dans cadeau_iban (clé de service seulement), puis, une fois le virement fait, retiré de la base active et archivé
--    10 ans dans cadeau_iban_archive (clé de service seulement). Le CRM ne voit que les 4 derniers caractères (iban_fin).
-- 5. Historique du dossier : audit_log (onglet Historique du CRM). Pas de dossier_evenement : ces actions n'ont rien à faire dans la cloche
--    de l'app de saisie.
-- 6. « Joindre au dossier assurance » : une copie de l'attestation entre dans dossier_documents avec le nouveau type attestation_avantage.
--    Sans ce clic, l'attestation ne fait partie d'aucun envoi à l'assurance.
-- 7. (17/12/2026) Un dossier dont l'IBAN du virement est encore dans la base active (cadeau_iban) ne se supprime pas : il faut d'abord
--    « Virement fait : retirer l'IBAN » (onglet Marge), qui l'archive. Sinon l'IBAN restait chiffré en base active, sans moyen de le retirer.

-- ===== 1. Avantage du dossier =====
create table if not exists public.cadeau_avantages (
  id uuid primary key default gen_random_uuid(),
  dossier_id uuid references public.dossiers(id) on delete set null,
  dossier_numero text,
  client_nom text,
  saisie jsonb not null default '{}'::jsonb,
  iban_fin text,
  iban_retire_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
create unique index if not exists cadeau_avantages_dossier_uq on public.cadeau_avantages (dossier_id);
alter table public.cadeau_avantages drop constraint if exists cadeau_avantages_chk;
alter table public.cadeau_avantages add constraint cadeau_avantages_chk check (
  (iban_fin is null or iban_fin ~ '^[A-Z0-9]{4}$')
  and length(coalesce(dossier_numero, '')) <= 40 and length(coalesce(client_nom, '')) <= 200
  and jsonb_typeof(saisie) = 'object' and octet_length(saisie::text) <= 8000);

-- ===== 2. Versions de l'attestation et preuves =====
create table if not exists public.cadeau_pieces (
  id uuid primary key default gen_random_uuid(),
  avantage_id uuid not null references public.cadeau_avantages(id) on delete restrict,
  dossier_id uuid references public.dossiers(id) on delete set null,
  kind text not null,
  version int,
  label text not null,
  path text not null,
  sha256 text not null,
  mime text not null,
  size bigint not null,
  empreinte text,
  instantane jsonb,
  joint_document_id uuid,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create unique index if not exists cadeau_pieces_path_uq on public.cadeau_pieces (path);
create unique index if not exists cadeau_pieces_version_uq on public.cadeau_pieces (avantage_id, version) where kind = 'attestation';
create index if not exists cadeau_pieces_avantage_idx on public.cadeau_pieces (avantage_id, created_at desc);
alter table public.cadeau_pieces drop constraint if exists cadeau_pieces_chk;
alter table public.cadeau_pieces add constraint cadeau_pieces_chk check (
  kind in ('attestation', 'signature', 'capture', 'facture_achat', 'avis_virement', 'message_iban', 'facture_dossier')
  and ((kind = 'attestation') = (version is not null and version >= 1))
  and length(label) between 1 and 200
  and path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(pdf|jpg|png|webp|heic)$'
  and sha256 ~ '^[0-9a-f]{64}$'
  and mime in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic')
  and size > 0 and size <= 20971520
  and (instantane is null or octet_length(instantane::text) <= 8000)
  and length(coalesce(empreinte, '')) <= 4000);

-- Une attestation ne change jamais : seule la copie jointe au dossier assurance (joint_document_id) peut être posée ou retirée.
create or replace function public.cadeau_pieces_garde() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    -- seul changement permis en plus : dossier supprimé (on delete set null), et alors RIEN d'autre ne change
    -- (16/12/2026 : avant, vider dossier_id dans la même requête laissait réécrire toute la pièce, sha256 compris)
    if (new.avantage_id, new.kind, new.version, new.label, new.path, new.sha256, new.mime, new.size, new.empreinte, new.instantane, new.created_by, new.created_at)
       is distinct from (old.avantage_id, old.kind, old.version, old.label, old.path, old.sha256, old.mime, old.size, old.empreinte, old.instantane, old.created_by, old.created_at)
       or (new.dossier_id is distinct from old.dossier_id and new.dossier_id is not null) then
      raise exception 'Pièce comptable : seule la copie jointe au dossier assurance peut changer.';
    end if;
    return new;
  end if;
  if old.kind = 'attestation' then raise exception 'Une attestation n’est jamais supprimée : générez une nouvelle version.'; end if;
  return old;
end $$;
drop trigger if exists cadeau_pieces_garde on public.cadeau_pieces;
create trigger cadeau_pieces_garde before update or delete on public.cadeau_pieces for each row execute function public.cadeau_pieces_garde();

-- ===== 3. Droits : administrateur seulement =====
alter table public.cadeau_avantages enable row level security;
alter table public.cadeau_pieces enable row level security;
drop policy if exists cadeau_avantages_admin on public.cadeau_avantages;
create policy cadeau_avantages_admin on public.cadeau_avantages for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists cadeau_pieces_select on public.cadeau_pieces;
drop policy if exists cadeau_pieces_insert on public.cadeau_pieces;
drop policy if exists cadeau_pieces_update on public.cadeau_pieces;
drop policy if exists cadeau_pieces_delete on public.cadeau_pieces;
create policy cadeau_pieces_select on public.cadeau_pieces for select to authenticated using (public.is_admin());
create policy cadeau_pieces_insert on public.cadeau_pieces for insert to authenticated with check (public.is_admin() and created_by = auth.uid());
create policy cadeau_pieces_update on public.cadeau_pieces for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy cadeau_pieces_delete on public.cadeau_pieces for delete to authenticated using (public.is_admin() and kind <> 'attestation');
revoke all on public.cadeau_avantages from anon;
revoke all on public.cadeau_pieces from anon;
grant select, insert, update, delete on public.cadeau_avantages to authenticated;
grant select, insert, update, delete on public.cadeau_pieces to authenticated;

-- updated_at / updated_by tenus par la base
create or replace function public.cadeau_avantages_maj() returns trigger
language plpgsql set search_path = public as $$
begin new.updated_at := now(); new.updated_by := coalesce(auth.uid(), new.updated_by); return new; end $$;
drop trigger if exists cadeau_avantages_maj on public.cadeau_avantages;
create trigger cadeau_avantages_maj before update on public.cadeau_avantages for each row execute function public.cadeau_avantages_maj();

-- ===== 4. IBAN chiffré : clé de service seulement =====
create table if not exists public.cadeau_iban (
  avantage_id uuid primary key references public.cadeau_avantages(id) on delete restrict,
  chiffre text not null check (length(chiffre) between 20 and 400),
  titulaire text check (length(coalesce(titulaire, '')) <= 140),
  created_at timestamptz not null default now()
);
create table if not exists public.cadeau_iban_archive (
  id uuid primary key default gen_random_uuid(),
  avantage_id uuid not null references public.cadeau_avantages(id) on delete restrict,
  chiffre text not null check (length(chiffre) between 20 and 400),
  titulaire text check (length(coalesce(titulaire, '')) <= 140),
  archive_le timestamptz not null default now(),
  conserver_jusqu_au date not null default ((now() + interval '10 years')::date)
);
alter table public.cadeau_iban enable row level security;
alter table public.cadeau_iban_archive enable row level security;
revoke all on public.cadeau_iban from anon, authenticated;
revoke all on public.cadeau_iban_archive from anon, authenticated;

-- ===== 5. Fichiers : bucket privé « cadeaux », administrateur seulement, sans modification =====
insert into storage.buckets (id, name, public) values ('cadeaux', 'cadeaux', false) on conflict (id) do nothing;
update storage.buckets set file_size_limit = 20971520, allowed_mime_types = array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic'] where id = 'cadeaux';
drop policy if exists cadeaux_select on storage.objects;
drop policy if exists cadeaux_insert on storage.objects;
drop policy if exists cadeaux_delete on storage.objects;
create policy cadeaux_select on storage.objects for select to authenticated using (bucket_id = 'cadeaux' and public.is_admin());
create policy cadeaux_insert on storage.objects for insert to authenticated with check (bucket_id = 'cadeaux' and public.is_admin());
-- un fichier se supprime seulement si sa pièce n'existe plus (preuve retirée) ou n'a jamais été enregistrée (envoi interrompu)
create policy cadeaux_delete on storage.objects for delete to authenticated using (bucket_id = 'cadeaux' and public.is_admin()
  and not exists (select 1 from public.cadeau_pieces p where p.path = storage.objects.name));

-- ===== 6. Historique du dossier (onglet Historique du CRM) =====
create or replace function public.cadeau_pieces_journal() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.dossier_id is null then return new; end if;
  if tg_op = 'INSERT' then
    insert into public.audit_log (dossier_id, user_id, action, details)
    values (new.dossier_id, auth.uid(), case when new.kind = 'attestation' then 'cadeau_attestation' else 'cadeau_preuve' end,
            jsonb_build_object('kind', new.kind, 'version', new.version, 'label', new.label));
  elsif new.joint_document_id is distinct from old.joint_document_id then
    insert into public.audit_log (dossier_id, user_id, action, details)
    values (new.dossier_id, auth.uid(), case when new.joint_document_id is null then 'cadeau_retire_assurance' else 'cadeau_joint_assurance' end,
            jsonb_build_object('version', new.version));
  end if;
  return new;
end $$;
drop trigger if exists cadeau_pieces_journal on public.cadeau_pieces;
create trigger cadeau_pieces_journal after insert or update on public.cadeau_pieces for each row execute function public.cadeau_pieces_journal();
revoke all on function public.cadeau_pieces_journal() from public, anon, authenticated;
revoke all on function public.cadeau_pieces_garde() from public, anon, authenticated;
revoke all on function public.cadeau_avantages_maj() from public, anon, authenticated;

-- ===== 7. Copie jointe au dossier assurance : nouveau type de document =====
alter table public.dossier_documents drop constraint if exists dossier_documents_kind_check;
alter table public.dossier_documents add constraint dossier_documents_kind_check check (kind in (
  'cession', 'ordre', 'devis', 'facture', 'attestation_garantie', 'accord', 'preuve_notif', 'rapport_calibrage', 'echange', 'autre',
  'ordre_reparation', 'signe_electroniquement', 'pv_livraison', 'attestation_client', 'carte_grise_client',
  'devis_reseauglace', 'facture_fournisseur', 'attestation_avantage'));

-- La copie jointe ne déclenche AUCUNE notification (ni cloche du CRM, ni cloche de l'app de saisie) : evt_document (SQL 91) l'ignore.
create or replace function public.evt_document() returns trigger language plpgsql security definer set search_path = public as
$$ begin
  if new.kind = 'attestation_avantage' then return new; end if;   -- 16/12/2026 (169)
  perform public.dossier_evenement(new.dossier_id, 'document', null, new.kind::text, false); return new;
end $$;
revoke all on function public.evt_document() from public, anon, authenticated;

-- ===== 8. Réglages (lus et écrits par l'administrateur seulement : politique settings_admin) =====
insert into public.app_settings (key, value) values ('cadeaux', '{"signataireNom":"","signataireQualite":"Président","conditionsVersion":"","conditionsDate":"","conditionsUrl":"","mentionDevis":false,"seuilAlerte":3000,"debutExercice":1}'::jsonb)
on conflict (key) do nothing;

-- ===== 9. Dossier supprimé avec un IBAN en base active (17/12/2026) =====
-- Une fois le dossier supprimé, l'avantage perd son dossier (dossier_id vide) et la fonction cadeau-iban, qui le cherche par dossier,
-- ne le retrouve plus : l'IBAN chiffré serait resté indéfiniment dans la base active, contre la règle « retiré après le virement ».
-- La suppression (supprimer_dossier, page RGPD) est donc refusée tant qu'une ligne cadeau_iban existe pour un avantage du dossier ;
-- toute la transaction est annulée (le journal « dossier_supprime » n'est pas écrit). L'IBAN déjà retiré (archivé) ne bloque rien.
create or replace function public.cadeau_dossier_suppression() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.cadeau_iban i join public.cadeau_avantages a on a.id = i.avantage_id where a.dossier_id = old.id) then
    raise exception 'Retirez d’abord l’IBAN du virement (onglet Marge) avant de supprimer ce dossier.';
  end if;
  return old;
end $$;
drop trigger if exists cadeau_dossier_suppression on public.dossiers;
create trigger cadeau_dossier_suppression before delete on public.dossiers for each row execute function public.cadeau_dossier_suppression();
revoke all on function public.cadeau_dossier_suppression() from public, anon, authenticated;

-- Vérification
select (select count(*) from public.cadeau_avantages) as avantages, (select count(*) from public.cadeau_pieces) as pieces,
  (select public from storage.buckets where id = 'cadeaux') as bucket_public;
