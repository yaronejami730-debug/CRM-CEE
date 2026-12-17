-- 179 · Photos de l'équipement du client (17/12/2026, Eco Habitat) : le bureau peut demander, depuis le CRM, une photo des radiateurs
-- (cl_bris_1), du chauffage actuel (cl_bris_2) et du ballon d'eau chaude (cl_bris_3). Le portail les montre seulement quand elles sont
-- demandées (statut « à refaire »). Facultatives : elles ne comptent pas dans les 3 pièces obligatoires.
create or replace function public.portal_completude(p_dossier uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare
  slots text[] := array['cl_carte_grise', 'cl_memo_assurance', 'cl_identite', 'cl_bris_1', 'cl_bris_2', 'cl_bris_3', 'cl_bris_4', 'cl_bris_5', 'cl_bris_6'];
  s text; n integer; lastp timestamptz; r public.client_photo_reviews; st text; msg text;
  out jsonb := '[]'::jsonb; recus integer := 0; d public.dossiers; formok boolean;
begin
  foreach s in array slots loop
    select count(*), max(p.server_time) into n, lastp from public.photos p where p.dossier_id = p_dossier and p.step_key = s and p.origine = 'client';
    if public.cee_slot_kind(s) is not null then
      select n + count(*), greatest(lastp, max(dd.created_at)) into n, lastp from public.dossier_documents dd
       where dd.dossier_id = p_dossier and dd.kind = public.cee_slot_kind(s);
    end if;
    select * into r from public.client_photo_reviews x where x.dossier_id = p_dossier and x.slot = s order by x.created_at desc limit 1;
    st := case when n = 0 then 'manquante' else 'recue' end; msg := null;
    if found and (lastp is null or r.created_at >= lastp) then
      if r.decision = 'a_refaire' then st := 'a_refaire'; msg := r.message; elsif n > 0 then st := 'validee'; end if;
    end if;
    if public.cee_slot_kind(s) is not null and n > 0 and st <> 'a_refaire' then recus := recus + 1; end if;   -- 3 pièces obligatoires
    out := out || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('slot', s, 'photos', n, 'statut', st, 'message', msg)));
  end loop;
  select * into d from public.dossiers where id = p_dossier;
  formok := coalesce(btrim(d.client_nom), '') <> '' and coalesce(btrim(d.client_prenom), '') <> '' and coalesce(btrim(d.client_email), '') <> ''
        and coalesce(btrim(d.client_telephone), '') <> '' and coalesce(btrim(d.client_adresse), '') <> '';
  return jsonb_build_object('recus', recus, 'attendus', 3, 'form_ok', formok, 'date_ok', true, 'slots', out);
end $$;
