-- Retour arrière de 58 : l'adresse de la carte grise n'est plus conservée (la fonction d'extraction de l'étape 33 est à remettre si besoin).
alter table public.dossiers drop column if exists adresse_carte_grise;
