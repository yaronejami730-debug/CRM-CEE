-- Étape 45 : leads (prénom, code postal, SIRET), contacts internes (techniciens, partenaires techniciens, calibreurs), SMS « documents vérifiés ».
--  1. leads : contact_prenom (contact_nom reste le nom de famille), code_postal, siret (14 chiffres, professionnels).
--  2. contacts.type : « Technicien » (nos employés), « Partenaire technicien » (société sous-traitante), « Calibreur ».
--     Les anciens « Partenaire » deviennent « Partenaire technicien ». « Support / Fournisseur » et « À contacter » ne sont plus proposés
--     mais les fiches existantes restent valides.
--  3. dossiers.docs_verified_sms_at : horodatage de l'envoi du SMS « Vos documents ont bien été vérifiés » (un seul envoi par dossier).
-- Rejouable. Après 44_suivi_otp.sql.

alter table public.leads add column if not exists contact_prenom text;
alter table public.leads add column if not exists code_postal text;
alter table public.leads add column if not exists siret text;
alter table public.leads drop constraint if exists leads_identite_chk;
alter table public.leads add constraint leads_identite_chk check (
  length(coalesce(contact_prenom, '')) <= 120
  and (code_postal is null or code_postal ~ '^[0-9]{5}$')
  and (siret is null or siret ~ '^[0-9]{14}$'));

alter table public.contacts drop constraint if exists contacts_type_check;
update public.contacts set type = 'Partenaire technicien' where type = 'Partenaire';
alter table public.contacts add constraint contacts_type_check
  check (type in ('Technicien', 'Partenaire technicien', 'Calibreur', 'Partenaire', 'Support / Fournisseur', 'À contacter'));

alter table public.dossiers add column if not exists docs_verified_sms_at timestamptz;
