-- Étape 3 : checklist pilotée par configuration. Rejouable.
create table if not exists public.checklist_templates (
  id bigint generated always as identity primary key,
  name text not null default 'Modèle',
  config jsonb not null,
  active boolean not null default false,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create unique index if not exists checklist_one_active on public.checklist_templates (active) where active;
alter table public.checklist_templates enable row level security;
drop policy if exists tpl_select on public.checklist_templates;
drop policy if exists tpl_admin on public.checklist_templates;
create policy tpl_select on public.checklist_templates for select to authenticated using (true);
create policy tpl_admin on public.checklist_templates for all to authenticated using (public.is_admin()) with check (public.is_admin());

create table if not exists public.checklist_items (
  id bigint generated always as identity primary key,
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  step_key text not null,
  step_label text not null,
  done boolean not null default false,
  value jsonb,
  note text,
  done_by uuid default auth.uid() references auth.users(id),
  done_at timestamptz not null default now(),
  lat double precision, lng double precision, accuracy real,
  unique (dossier_id, step_key)
);
alter table public.checklist_items enable row level security;
drop policy if exists items_select on public.checklist_items;
drop policy if exists items_insert on public.checklist_items;
drop policy if exists items_update on public.checklist_items;
create policy items_select on public.checklist_items for select to authenticated using (public.can_access_dossier(dossier_id));
create policy items_insert on public.checklist_items for insert to authenticated with check (done_by = auth.uid() and public.can_access_dossier(dossier_id));
create policy items_update on public.checklist_items for update to authenticated using (public.can_access_dossier(dossier_id)) with check (done_by = auth.uid() and public.can_access_dossier(dossier_id));
-- pas de DELETE (sauf cascade)

create or replace function public.items_audit() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
  values (new.dossier_id, new.done_by, case when new.done then 'etape_validee' else 'etape_annulee' end,
          jsonb_build_object('etape', new.step_label), new.lat, new.lng, new.accuracy);
  return new;
end $$;
drop trigger if exists items_audit on public.checklist_items;
create trigger items_audit after insert or update on public.checklist_items for each row execute function public.items_audit();

-- Modèle par défaut (généré depuis src/checklist/default.json)
insert into public.checklist_templates (name, config, active)
select 'Modèle par défaut', $cfg${"phases": [{"key": "p1", "title": "1 · Avant le rendez-vous", "steps": [{"key": "p1_garantie", "label": "Garantie bris de glace vérifiée (attestation jointe)", "type": "file", "required": true}, {"key": "p1_franchise", "label": "Franchise renseignée", "type": "input", "autoField": "franchise", "required": true}, {"key": "p1_declare", "label": "Sinistre déclaré à l'assureur", "type": "check", "autoField": "date_declaration", "required": true, "alert": "declaration_tardive"}, {"key": "p1_ref", "label": "Référence du pare-brise identifiée par le VIN", "type": "input", "autoField": "ref_pare_brise"}, {"key": "p1_commande", "label": "Pare-brise commandé", "type": "check"}, {"key": "p1_controle", "label": "Pare-brise contrôlé à réception (référence, aucun éclat, sérigraphie conforme)", "type": "check"}, {"key": "p1_calibrage_resa", "label": "Calibrage réservé chez le sous-traitant", "type": "check", "when": "camera"}, {"key": "p1_accord", "label": "Accord de prise en charge obtenu (fichier ou note)", "type": "file", "noteOk": true, "required": true}]}, {"key": "p2", "title": "2 · Arrivée chez le client", "steps": [{"key": "p2_cession", "label": "Cession de créance signée", "type": "sign", "required": true}, {"key": "p2_ordre", "label": "Ordre de réparation signé", "type": "sign", "required": true}, {"key": "p2_devis", "label": "Devis ventilé signé", "type": "sign", "required": true}, {"key": "p2_docs", "label": "Carte grise et attestation photographiées", "type": "photo", "photoKeys": ["doc_carte_grise", "doc_attestation"]}, {"key": "p2_photos_avant", "label": "Photos AVANT", "type": "photo", "photoGroup": "Avant", "required": true}, {"key": "p2_conditions", "label": "Conditions de pose vérifiées (température, pluie, abri)", "type": "check"}, {"key": "p2_housses", "label": "Housses de protection posées", "type": "check"}]}, {"key": "p3", "title": "3 · Pendant l'intervention", "steps": [{"key": "p3_accessoires", "label": "Accessoires déposés", "type": "check"}, {"key": "p3_depose", "label": "Ancien pare-brise découpé et déposé", "type": "check"}, {"key": "p3_feuillure", "label": "Photo feuillure à nu", "type": "photo", "photoKeys": ["pe_feuillure"], "required": true}, {"key": "p3_arasage", "label": "Ancien cordon arasé, rayures traitées au primaire", "type": "check"}, {"key": "p3_nettoyage", "label": "Nouveau pare-brise nettoyé, activé et primairisé", "type": "check"}, {"key": "p3_etiquette", "label": "Photo étiquette du nouveau pare-brise", "type": "photo", "photoKeys": ["pe_etiquette"], "required": true}, {"key": "p3_cordon", "label": "Photo cordon de colle", "type": "photo", "photoKeys": ["pe_cordon"], "required": true}, {"key": "p3_pose", "label": "Pare-brise posé et centré, accessoires remontés, ruban de maintien", "type": "check"}]}, {"key": "p4", "title": "4 · Après l'intervention", "steps": [{"key": "p4_photos_apres", "label": "Photos APRÈS", "type": "photo", "photoGroup": "Après", "required": true}, {"key": "p4_tests", "label": "Tests fonctionnels : essuie-glaces, lave-glace, capteurs, dégivrage", "type": "check"}, {"key": "p4_calibrage", "label": "Calibrage réalisé + rapport joint", "type": "file", "photoKeys": ["ap_calibrage"], "when": "camera", "required": true, "afterTech": true}, {"key": "p4_habitacle", "label": "Habitacle aspiré, consignes données au client (délai avant de rouler, pas de lavage haute pression, ruban à retirer)", "type": "check"}, {"key": "p4_recyclage", "label": "Ancien pare-brise récupéré pour recyclage", "type": "check"}]}, {"key": "p5", "title": "5 · Dossier et paiement", "steps": [{"key": "p5_notif", "label": "Cession de créance notifiée à l'assureur (preuve d'envoi jointe)", "type": "file", "required": true}, {"key": "p5_facture", "label": "Facture envoyée à l'assureur", "type": "check", "required": true}, {"key": "p5_transmis", "label": "Dossier complet transmis", "type": "check"}, {"key": "p5_relances", "label": "Relances automatiques à J+15 et J+30 sans paiement", "type": "info"}, {"key": "p5_paiement", "label": "Paiement reçu (montant, date)", "type": "input", "input": "payment", "required": true}]}], "statusRules": [{"statut": "Garantie vérifiée", "steps": ["p1_garantie"]}, {"statut": "Accord assureur", "steps": ["p1_garantie", "p1_accord"]}, {"statut": "Planifié", "steps": ["p1_accord"], "fields": ["date_intervention"]}, {"statut": "En cours", "phases": ["p1", "p2"]}, {"statut": "Posé", "phases": ["p3"], "steps": ["p4_photos_apres"]}, {"statut": "Facturé", "steps": ["p5_facture"]}, {"statut": "Payé", "steps": ["p5_paiement"]}, {"statut": "Clos", "steps": ["p5_paiement", "p5_transmis"]}]}$cfg$::jsonb, true
where not exists (select 1 from public.checklist_templates);
