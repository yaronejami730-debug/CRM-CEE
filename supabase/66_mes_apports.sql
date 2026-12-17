-- Étape 66 : « Mes apports d'affaires ». Rejouable. Après 65.
-- Un technicien (ou tout compte rattaché à une fiche contact) voit la liste des dossiers qu'il a apportés par son lien d'apporteur d'affaires
-- (dossiers.apporteur_contact_id = sa fiche contact), même quand le dossier n'est pas affecté à lui comme technicien.
-- Lecture seule, colonnes limitées (pas de données d'assurance), SECURITY DEFINER : ne dépend pas des politiques de la table dossiers.
-- Retour arrière : supabase/down/66_mes_apports.down.sql
create or replace function public.mes_apports()
returns table (id uuid, numero text, client_prenom text, client_nom text, client_telephone text, client_adresse text, statut text,
               created_at timestamptz, date_intervention date, heure_intervention time, technicien_id uuid, cloture boolean)
language sql stable security definer set search_path = public as
$$ select d.id, d.numero, d.client_prenom, d.client_nom, d.client_telephone, d.client_adresse, d.statut, d.created_at, d.date_intervention, d.heure_intervention, d.technicien_id,
          public.dossier_closed(d.id)
     from public.dossiers d
    where public.is_active()
      and d.apporteur_contact_id is not null
      and d.apporteur_contact_id = (select p.contact_id from public.profiles p where p.id = auth.uid())
    order by d.created_at desc
    limit 500 $$;
revoke all on function public.mes_apports() from public, anon;
grant execute on function public.mes_apports() to authenticated;
