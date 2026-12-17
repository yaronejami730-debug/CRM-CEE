-- Étape 101 (25/11/2026) : quand un dossier a un technicien de l'app, une date ET une heure (posées par le bureau ou validées depuis
-- ses créneaux), le technicien reçoit « Intervention confirmée » (notification + e-mail, SMS sans notification). Une fois par
-- date/heure : si elle change, il est prévenu à nouveau. dossiers.tech_rdv_notifie garde « AAAA-MM-JJ HH:MM » déjà envoyé.
-- Envoi par la tâche planifiée (fonction rappels → technicien, chaque minute). Rejouable. Après 100_statut_nrp.sql.
alter table public.dossiers add column if not exists tech_rdv_notifie text;
-- déjà prévenus par la validation d'un créneau : ne pas renvoyer
update public.dossiers d set tech_rdv_notifie = to_char(d.date_intervention, 'YYYY-MM-DD') || ' ' || left(d.heure_intervention::text, 5)
 where d.tech_rdv_notifie is null and d.date_intervention is not null and d.heure_intervention is not null
   and exists (select 1 from public.tech_creneaux c where c.dossier_id = d.id and c.choisi_at is not null);
