-- Retour arrière de 45_equipe_et_leads.sql (les données saisies dans les colonnes supprimées sont perdues).
alter table public.dossiers drop column if exists docs_verified_sms_at;
alter table public.contacts drop constraint if exists contacts_type_check;
update public.contacts set type = 'Partenaire' where type = 'Partenaire technicien';
alter table public.contacts add constraint contacts_type_check check (type in ('Technicien','Partenaire','Calibreur','Support / Fournisseur','À contacter'));
alter table public.leads drop constraint if exists leads_identite_chk;
alter table public.leads drop column if exists siret, drop column if exists code_postal, drop column if exists contact_prenom;
