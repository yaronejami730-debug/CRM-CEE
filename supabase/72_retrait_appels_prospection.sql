-- Étape 72 : les écrans « Appels » et « Prospection » sont supprimés du CRM (21/11/2026, plus de leads ni de landing).
-- On retire leurs droits des rôles pour que Réglages › Rôles n'affiche plus de cases mortes. Rejouable. Après 71.
-- Les données (leads, lead_calls, oppositions) ne sont PAS touchées ; le rôle « telepro » reste (vide) tant que des comptes peuvent y être rattachés.
-- Lancé depuis l'éditeur SQL (auth.uid() nul) : le verrou roles_guard laisse passer, y compris pour le Super administrateur.
update public.roles
   set permissions = array_remove(array_remove(permissions, 'appels'), 'prospection')
 where permissions && array['appels', 'prospection'];
