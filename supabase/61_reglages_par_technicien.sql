-- Étape 61 : réglages PAR TECHNICIEN (carburant, circulation, montée du prix, horaires, jours travaillés, durées). Rejouable.
-- `reglages` ne contient que ce qui diffère des réglages généraux : {"tarifs": {"carburant": "e10", "gazole": 1.82, "creneau": "pointe", "courbe": "max"},
-- "planning": {"debutJour": 480, "finJour": 1080, "joursOuvres": [1,2,3,4,5], "dureeMin": 60, "dureeMaxMin": 105, "maxParJour": 4}}. Vide = réglages généraux.
-- Retour arrière : supabase/down/61_reglages_par_technicien.down.sql
alter table public.partenaires_tarif add column if not exists reglages jsonb not null default '{}'::jsonb
  check (jsonb_typeof(reglages) = 'object' and pg_column_size(reglages) < 4000);
