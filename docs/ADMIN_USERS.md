# Créer un utilisateur depuis l'application

Écran **Utilisateurs → + Créer un utilisateur** (admin uniquement, double authentification validée).

## Ce qui se passe
1. L'app appelle la fonction Edge `admin-users` avec la session de l'administrateur.
2. La fonction vérifie le jeton, puis `is_admin()` (rôle admin, compte actif, MFA aal2 si activée).
3. Elle crée le compte (e-mail confirmé) avec un **mot de passe temporaire aléatoire de 16 caractères**, affiché **une seule fois**.
4. Elle fixe rôle, nom et `active = true` dans `profiles`. En cas d'échec, le compte est supprimé (tout ou rien).
5. Elle inscrit `utilisateur_cree` (qui, quel compte, quel rôle) dans le journal d'audit. Le mot de passe n'y figure jamais.
6. À sa première connexion, la personne doit choisir son propre mot de passe (12 caractères minimum).

## Déploiement
```
supabase functions deploy admin-users --project-ref <ref>
```
Aucun secret à ajouter : `SUPABASE_URL`, `SUPABASE_ANON_KEY` et `SUPABASE_SERVICE_ROLE_KEY` sont fournis par Supabase.
Garder la vérification JWT activée (valeur par défaut, ne pas utiliser `--no-verify-jwt`).

## Premier administrateur
Le tout premier compte admin se crée dans Supabase (Authentication → Users → Add user), puis :
```sql
update public.profiles set role = 'admin', active = true, nom = 'Yarone'
 where id = (select id from auth.users where email = 'yaronejami730@gmail.com');
```
