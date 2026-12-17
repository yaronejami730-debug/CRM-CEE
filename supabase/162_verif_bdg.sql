-- 162 (16/12/2026, propriétaire) : « Vérif BDG » (vérification bris de glace par Réseau Glace / l'assurance), 3 boutons au CRM :
--   ok       🟢 Vérif BDG OK : les travaux peuvent commencer (on le dit au téléprospecteur)
--   attente  🟠 Vérif BDG en attente : ne pas commencer les travaux
--   refuse   🔴 BDG refusé : le client n'est pas assuré bris de glace
-- Chaque changement part dans la cloche (CRM et saisie) et l'Historique.
alter table public.dossiers add column if not exists verif_bdg text check (verif_bdg in ('ok', 'attente', 'refuse'));
alter table public.dossiers add column if not exists verif_bdg_at timestamptz;

alter table public.dossier_changements drop constraint if exists dossier_changements_quoi_check;
alter table public.dossier_changements add constraint dossier_changements_quoi_check check (quoi in
  ('etape','statut','creation','rdv','technicien','declaration','photo','document','message','appel','lien_envoye','lien_ouvert',
   'whatsapp','rappel','creneaux','photo_tech','tech_envoye','calibrage','pose','cadeau','cession','verif_bdg'));

create or replace function public.verif_bdg_noter() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if new.verif_bdg is distinct from old.verif_bdg then
    new.verif_bdg_at := now();
    perform public.dossier_evenement(new.id, 'verif_bdg', old.verif_bdg,
      case new.verif_bdg when 'ok' then '🟢 Vérif BDG OK : les travaux peuvent commencer'
                         when 'attente' then '🟠 Vérif BDG en attente : ne pas commencer les travaux'
                         when 'refuse' then '🔴 Bris de glace refusé : le client n’est pas assuré'
                         else 'Vérif BDG effacée' end);
  end if;
  return new;
end $$;
revoke all on function public.verif_bdg_noter() from public, anon, authenticated;
drop trigger if exists verif_bdg_noter on public.dossiers;
create trigger verif_bdg_noter before update of verif_bdg on public.dossiers for each row execute function public.verif_bdg_noter();
