-- 16/12/2026 : chaque lien de saisie nominatif peut avoir son propre code (null = le code principal SAISIE_CODE).
-- Depuis l'écran de connexion du CRM (code seul), le code tapé choisit le lien à ouvrir : un code ne sert qu'à un seul lien.
alter table public.saisie_acces add column if not exists code text check (code ~ '^\d{4,8}$');
create unique index if not exists saisie_acces_code_uniq on public.saisie_acces (code) where code is not null and actif;
-- Le code de chaque personne se pose à part (jamais dans le dépôt) : update public.saisie_acces set code = '<code>' where nom = '<Prénom>';
