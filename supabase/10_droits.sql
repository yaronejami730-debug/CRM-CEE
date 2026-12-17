-- Étape 10 : resserrage des droits après revue. Rejouable. À lancer après 09_calibreur.sql.

-- 1) La facture est un acte de l'administrateur (numérotation continue, pièce comptable)
create or replace function public.issue_invoice(p_dossier uuid) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare d public.dossier_documents; yr text; n int; num text; did uuid;
begin
  if not public.is_admin() then raise exception 'Facturation réservée à l''administrateur'; end if;
  select * into d from public.dossier_documents where dossier_id = p_dossier and kind = 'facture';
  if found then
    return jsonb_build_object('id', d.id, 'numero', d.numero, 'path', d.path, 'finalized', d.sha256 is not null);
  end if;
  yr := to_char(now(), 'YYYY');
  insert into public.doc_counters (name, last) values ('facture-' || yr, 1)
    on conflict (name) do update set last = public.doc_counters.last + 1 returning last into n;
  num := 'F-' || yr || '-' || lpad(n::text, 4, '0');
  did := gen_random_uuid();
  insert into public.dossier_documents (id, dossier_id, kind, label, path, numero)
    values (did, p_dossier, 'facture', 'Facture ' || num, p_dossier::text || '/' || did::text || '/facture.pdf', num);
  return jsonb_build_object('id', did, 'numero', num, 'path', p_dossier::text || '/' || did::text || '/facture.pdf', 'finalized', false);
end $$;

create or replace function public.finalize_invoice(p_id uuid, p_sha text, p_size bigint) returns void
language plpgsql security definer set search_path = public as
$$ begin
  if not public.is_admin() then raise exception 'Facturation réservée à l''administrateur'; end if;
  update public.dossier_documents set sha256 = p_sha, size = p_size where id = p_id and kind = 'facture' and sha256 is null;
end $$;

-- 2) Une facture émise ne se supprime pas (sinon trou dans la numérotation) : correction par avoir
drop policy if exists ddocs_admin_delete on public.dossier_documents;
create policy ddocs_admin_delete on public.dossier_documents for delete to authenticated
  using (public.is_admin() and kind <> 'facture');

-- 3) Le calibreur ne voit jamais les photos de documents personnels (carte grise, attestation d'assurance)
drop policy if exists photos_select on public.photos;
create policy photos_select on public.photos for select to authenticated
  using (public.can_access_dossier(dossier_id) or (public.can_calibrate(dossier_id) and step_key not like 'doc\_%'));

drop policy if exists photos_files_select on storage.objects;
create policy photos_files_select on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (
    public.can_access_dossier(((storage.foldername(name))[1])::uuid)
    or (public.can_calibrate(((storage.foldername(name))[1])::uuid)
        and exists (select 1 from public.photos p
                     where p.dossier_id = ((storage.foldername(name))[1])::uuid
                       and (p.path_original = name or p.path_stamped = name) and p.step_key not like 'doc\_%'))));
