// Création d'un utilisateur par un administrateur (MFA validée). Déploiement : voir docs/ADMIN_USERS.md
// Secrets fournis automatiquement par Supabase : SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY.
import { brevoEmailPayload } from '../send-client-link/lib.ts'
import { resetLink, TOKEN_HASH_RE } from '../send-password-reset/lib.ts'
import { buildInviteEmail, buildWelcomeLinkEmail, generateEmail, generatePassword, parseNewUser, ROLES } from './lib.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Max-Age': '86400', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

/** Lien à usage unique pour que la personne choisisse son mot de passe (même mécanisme que « mot de passe oublié »). Chaîne vide si le lien n'a pas pu être créé : on retombe alors sur le mot de passe provisoire. */
async function lienCreationMotDePasse(url: string, headers: Record<string, string>, email: string, base: string): Promise<string> {
  try {
    const g = await fetch(`${url}/auth/v1/admin/generate_link`, { method: 'POST', headers, body: JSON.stringify({ type: 'recovery', email }) })
    if (!g.ok) return ''
    const hashed = ((await g.json()) as { hashed_token?: string }).hashed_token ?? ''
    return TOKEN_HASH_RE.test(hashed) ? resetLink(base, hashed) : ''
  } catch { return '' }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
  if (req.method !== 'POST') return json(405, { error: 'Méthode non autorisée.' })
  const url = env('SUPABASE_URL'), anon = env('SUPABASE_ANON_KEY'), svc = env('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !anon || !svc) return json(503, { error: 'Fonction non configurée.' })

  const auth = req.headers.get('authorization') ?? ''
  if (!/^Bearer\s+\S+$/.test(auth)) return json(401, { error: 'Non connecté.' })

  // 1) Qui appelle ? (jeton vérifié par Supabase Auth)
  const who = await fetch(`${url}/auth/v1/user`, { headers: { apikey: anon, Authorization: auth } })
  if (!who.ok) return json(401, { error: 'Session invalide. Reconnecte-toi.' })
  const caller = (await who.json()) as { id?: string }
  if (!caller.id) return json(401, { error: 'Session invalide.' })

  // 2) Est-il administrateur actif, avec double authentification validée ? (is_admin() applique déjà la règle aal2)
  const adm = await fetch(`${url}/rest/v1/rpc/is_admin`, { method: 'POST', headers: { apikey: anon, Authorization: auth, 'Content-Type': 'application/json' }, body: '{}' })
  if (!adm.ok || (await adm.json()) !== true) return json(403, { error: 'Réservé aux administrateurs (double authentification requise).' })

  // 3) Entrée validée
  let body: unknown
  try { body = JSON.parse(await req.text().then((t) => (t.length > 4000 ? '' : t))) } catch { return json(400, { error: 'Requête invalide.' }) }
  const act = body && typeof body === 'object' ? (body as { action?: unknown }).action : undefined
  const sh = { apikey: svc, Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' }

  // Liste des identifiants (e-mails) des comptes : la table profiles n'a pas l'e-mail, seul Supabase Auth le connaît
  if (act === 'list') {
    const l = await fetch(`${url}/auth/v1/admin/users?per_page=1000`, { headers: sh })
    if (!l.ok) return json(502, { error: 'Liste indisponible. Réessaie.' })
    const users = ((await l.json()) as { users?: { id: string; email?: string }[] }).users ?? []
    return json(200, { users: users.map((u) => ({ id: u.id, email: u.email ?? '' })) })
  }

  // Suppression d'un compte : retire l'utilisateur (et son profil). S'il a un historique (dossiers, photos, réponses de checklist) la base refuse : on le désactive alors.
  if (act === 'delete_user') {
    const id = (body as { id?: unknown }).id
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return json(400, { error: 'Compte invalide.' })
    if (id === caller.id) return json(400, { error: 'Tu ne peux pas supprimer ton propre compte.' })
    const d = await fetch(`${url}/auth/v1/admin/users/${id}`, { method: 'DELETE', headers: sh })
    let supprime = d.ok
    if (!supprime) {
      const off = await fetch(`${url}/rest/v1/profiles?id=eq.${id}`, { method: 'PATCH', headers: sh, body: JSON.stringify({ active: false }) })
      if (!off.ok) return json(502, { error: 'Compte non supprimé. Réessaie.' })
    }
    await fetch(`${url}/rest/v1/audit_log`, { method: 'POST', headers: sh, body: JSON.stringify({ user_id: caller.id, action: supprime ? 'utilisateur_supprime' : 'utilisateur_desactive', details: { cible: id } }) })
    return json(200, { id, supprime, desactive: !supprime })
  }

  // Nouveau mot de passe : le mot de passe actuel n'est jamais lisible (Supabase n'en garde que l'empreinte), on en génère un autre,
  // montré une seule fois à l'administrateur ; la personne devra le changer à sa prochaine connexion. Jamais écrit dans le journal.
  if (act === 'reset_password') {
    const id = (body as { id?: unknown }).id
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return json(400, { error: 'Compte invalide.' })
    const g = await fetch(`${url}/auth/v1/admin/users/${id}`, { headers: sh })
    if (!g.ok) return json(404, { error: 'Compte introuvable.' })
    const target = (await g.json()) as { email?: string; user_metadata?: Record<string, unknown> }
    const password = generatePassword()
    const u = await fetch(`${url}/auth/v1/admin/users/${id}`, { method: 'PUT', headers: sh, body: JSON.stringify({ password, user_metadata: { ...(target.user_metadata ?? {}), must_change: true } }) })
    if (!u.ok) return json(502, { error: 'Mot de passe non modifié. Réessaie.' })
    await fetch(`${url}/rest/v1/audit_log`, { method: 'POST', headers: sh, body: JSON.stringify({ user_id: caller.id, action: 'mot_de_passe_regenere', details: { cible: id } }) })
    // Option « envoyer par e-mail » : la personne reçoit son identifiant et le mot de passe provisoire (Brevo). Si l'envoi échoue, il est rendu à l'administrateur.
    let emailed = false
    const base = env('PORTAL_BASE_URL'), bkey = env('BREVO_API_KEY'), sender = env('BREVO_SENDER_EMAIL')
    if ((body as { send?: unknown }).send === true && target.email && base && bkey && sender) {
      const nom = (await (await fetch(`${url}/rest/v1/profiles?id=eq.${id}&select=nom`, { headers: sh })).json().catch(() => []) as { nom?: string }[])[0]?.nom ?? undefined
      const lien = await lienCreationMotDePasse(url, sh, target.email, base)
      const mail = lien ? buildWelcomeLinkEmail({ nom, email: target.email, link: lien, baseUrl: base }) : buildInviteEmail({ nom, email: target.email, password, loginUrl: base, baseUrl: base })
      const r = await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'api-key': bkey, 'Content-Type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ ...brevoEmailPayload({ senderName: env('BREVO_SENDER_NAME') || 'Eco Habitat', senderEmail: sender, to: target.email, toName: nom || null, mail }), tags: ['acces-utilisateur'] }) }).catch(() => null)
      emailed = !!r?.ok
      if (!emailed) console.log(JSON.stringify({ erreur: 'brevo-reset', status: r?.status ?? 0 }))
    }
    return json(200, { id, email: target.email ?? '', emailed, ...(emailed ? {} : { password }) })
  }

  const p = parseNewUser(body)
  if (!p.ok) return json(400, { error: p.error })
  const { role } = p.user
  const chosen = p.user.password
  const given = p.user.email, nom = p.user.nom

  const svcHeaders = { apikey: svc, Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' }
  // Le rôle doit exister. Table `roles` absente (migration 17 pas encore appliquée) : on n'accepte que les 4 rôles d'origine.
  const rr = await fetch(`${url}/rest/v1/roles?key=eq.${encodeURIComponent(role)}&select=key`, { headers: svcHeaders })
  const withRoles = rr.ok
  if (withRoles ? ((await rr.json()) as unknown[]).length !== 1 : !(ROLES as readonly string[]).includes(role)) return json(400, { error: 'Rôle inconnu.' })
  // Mot de passe choisi par l'admin, sinon généré. Identifiant (e-mail) donné, sinon généré (3 essais si déjà pris).
  const password = chosen ?? generatePassword()

  // 4) Création du compte (déjà confirmé)
  let email = given || generateEmail(nom, role)
  let created: { id?: string } = {}
  for (let attempt = 0; attempt < 3; attempt++) {
    const c = await fetch(`${url}/auth/v1/admin/users`, { method: 'POST', headers: svcHeaders, body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { must_change: true } }) })   // must_change : changement de mot de passe imposé à la première connexion
    if (c.ok) { created = (await c.json()) as { id?: string }; break }
    const err = (await c.json().catch(() => ({}))) as { error_code?: string }
    if (err.error_code === 'weak_password') return json(400, { error: 'Mot de passe trop faible ou trop connu. Choisis-en un autre.' })
    if (c.status === 422 || c.status === 409) {
      if (given) return json(409, { error: 'Cet e-mail a déjà un compte.' })
      email = generateEmail(nom, role); continue
    }
    return json(502, { error: 'Création impossible. Réessaie.' })
  }
  if (!created.id) return json(502, { error: 'Création impossible. Réessaie.' })

  // 5) Profil : rôle, nom, actif (le trigger a déjà créé la ligne, inactive par défaut). En cas d'échec : on annule tout.
  const u = await fetch(`${url}/rest/v1/profiles?id=eq.${created.id}`, { method: 'PATCH', headers: { ...svcHeaders, Prefer: 'return=representation' }, body: JSON.stringify({ ...(withRoles ? { role_key: role } : { role }), nom: nom || email.split('@')[0], active: true }) })
  const rows = u.ok ? ((await u.json()) as unknown[]) : []
  if (rows.length !== 1) {
    await fetch(`${url}/auth/v1/admin/users/${created.id}`, { method: 'DELETE', headers: svcHeaders })
    return json(500, { error: 'Profil non créé. Rien n’a été enregistré.' })
  }

  // 6) Journal d'audit (qui a créé quel compte) — jamais le mot de passe
  await fetch(`${url}/rest/v1/audit_log`, { method: 'POST', headers: svcHeaders, body: JSON.stringify({ user_id: caller.id, action: 'utilisateur_cree', details: { cible: created.id, role } }) })

  // 7) Accès envoyé par e-mail (Brevo) : identifiant + mot de passe provisoire. Si l'envoi échoue (ou pas d'e-mail réel), le mot de passe est rendu à l'administrateur.
  let emailed = false
  const base = env('PORTAL_BASE_URL'), bkey = env('BREVO_API_KEY'), sender = env('BREVO_SENDER_EMAIL')
  if (given && base && bkey && sender) {
    const roleLabel = withRoles ? (await (await fetch(`${url}/rest/v1/roles?key=eq.${encodeURIComponent(role)}&select=label`, { headers: svcHeaders })).json().catch(() => []) as { label?: string }[])[0]?.label : undefined
    const lien = await lienCreationMotDePasse(url, svcHeaders, email, base)
    const mail = lien ? buildWelcomeLinkEmail({ nom: nom || undefined, email, link: lien, baseUrl: base, roleLabel }) : buildInviteEmail({ nom: nom || undefined, email, password, loginUrl: base, baseUrl: base, roleLabel })
    const r = await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'api-key': bkey, 'Content-Type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ ...brevoEmailPayload({ senderName: env('BREVO_SENDER_NAME') || 'Eco Habitat', senderEmail: sender, to: email, toName: nom || null, mail }), tags: ['acces-utilisateur'] }) }).catch(() => null)
    emailed = !!r?.ok
    if (!emailed) console.log(JSON.stringify({ erreur: 'brevo-invite', status: r?.status ?? 0 }))
  }
  return json(200, { id: created.id, email, role, emailed, ...(emailed ? {} : { password }) })
})
