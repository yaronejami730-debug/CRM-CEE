-- Retour arrière de l'étape 67 (échoue s'il reste des contacts « Apporteur d'affaires » : les requalifier d'abord)
alter table public.contacts drop constraint if exists contacts_type_check;
alter table public.contacts add constraint contacts_type_check
  check (type = any (array['Technicien', 'Partenaire technicien', 'Calibreur', 'Partenaire', 'Support / Fournisseur', 'À contacter']));
