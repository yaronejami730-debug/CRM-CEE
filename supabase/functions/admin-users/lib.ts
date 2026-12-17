import { emailLayout, esc } from '../_shared/email-layout.ts'
import type { Mail } from '../send-client-link/lib.ts'
// Logique pure de la fonction admin-users (testée par vitest, sans Deno ni réseau).
export const ROLES = ['admin', 'technicien', 'calibreur', 'telepro', 'operateur'] as const
export type Role = (typeof ROLES)[number]
export const MIN_PASSWORD = 12, MAX_PASSWORD = 72
export const ROLE_KEY = /^[a-z][a-z0-9_]{1,30}$/
export interface NewUser { email: string; nom: string; role: string; password?: string }

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/

export function parseNewUser(b: unknown): { ok: true; user: NewUser } | { ok: false; error: string } {
  if (!b || typeof b !== 'object') return { ok: false, error: 'Requête invalide.' }
  const o = b as Record<string, unknown>
  const email = typeof o.email === 'string' ? o.email.trim().toLowerCase() : ''
  const nom = typeof o.nom === 'string' ? o.nom.trim().replace(/\s+/g, ' ') : ''
  // E-mail et nom facultatifs : sans e-mail, un identifiant est généré (voir generateEmail)
  if (email && (!EMAIL.test(email) || email.length > 254)) return { ok: false, error: 'Adresse e-mail invalide.' }
  if (nom && (nom.length < 2 || nom.length > 80)) return { ok: false, error: 'Nom : 2 à 80 caractères.' }
  // Clé de rôle (rôles configurables) : format vérifié ici, existence vérifiée par la fonction dans la table roles
  if (typeof o.role !== 'string' || !ROLE_KEY.test(o.role)) return { ok: false, error: 'Rôle invalide.' }
  // Mot de passe choisi par l'administrateur (facultatif : sinon un mot de passe temporaire est généré)
  if (o.password === undefined || o.password === '') return { ok: true, user: { email, nom, role: o.role } }
  if (typeof o.password !== 'string' || o.password.length < MIN_PASSWORD || o.password.length > MAX_PASSWORD)
    return { ok: false, error: `Mot de passe : ${MIN_PASSWORD} caractères minimum.` }
  return { ok: true, user: { email, nom, role: o.role, password: o.password } }
}

const UP = 'ABCDEFGHJKLMNPQRSTUVWXYZ', LOW = 'abcdefghijkmnopqrstuvwxyz', DIG = '23456789', SYM = '#$%&*+-=?@'
type Rnd = (n: number) => Uint32Array
const sysRnd: Rnd = (n) => crypto.getRandomValues(new Uint32Array(n))

// Tirage uniforme dans [0, max[ par rejet (pas de biais du modulo)
function pick(max: number, rnd: Rnd): number {
  const lim = Math.floor(0x1_0000_0000 / max) * max
  for (;;) { const v = rnd(1)[0]; if (v < lim) return v % max }
}

// Mot de passe temporaire : aléatoire cryptographique, sans caractères ambigus, au moins une majuscule, minuscule, chiffre et symbole
export function generatePassword(len = 16, rnd: Rnd = sysRnd): string {
  const all = UP + LOW + DIG + SYM
  const chars = [UP, LOW, DIG, SYM].map((s) => s[pick(s.length, rnd)])
  while (chars.length < len) chars.push(all[pick(all.length, rnd)])
  for (let i = chars.length - 1; i > 0; i--) { const j = pick(i + 1, rnd); [chars[i], chars[j]] = [chars[j], chars[i]] }
  return chars.join('')
}

// Identifiant généré (pas de vraie boîte mail) : « noam.4821@expresspb.app » ou « technicien.4821@expresspb.app »
export function generateEmail(nom: string, role: string, rnd: Rnd = sysRnd): string {
  const base = nom.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.+|\.+$/g, '').slice(0, 24) || role
  return `${base}.${1000 + pick(9000, rnd)}@expresspb.app`
}

/** Mail de bienvenue d'un nouvel utilisateur (opérateur, technicien, calibreur…) : bouton de connexion, identifiant et mot de passe provisoire ; il choisit son mot de passe dès la première connexion. */
export function buildInviteEmail(o: { nom?: string; email: string; password: string; loginUrl: string; baseUrl: string; roleLabel?: string }): Mail {
  const hello = o.nom?.trim() ? `Bonjour ${o.nom.trim()},` : 'Bonjour,'
  const mono = 'font-family:Menlo,Consolas,monospace;font-size:15px;background:#f1f4f9;padding:3px 8px;border-radius:4px'
  const role = o.roleLabel ? ` Votre rôle : ${o.roleLabel}.` : ''
  const welcome = 'Bienvenue chez Eco Habitat.'
  const ask = 'Veuillez vous connecter via le bouton ci-dessous.'
  const first = 'À votre première connexion, vous choisirez directement votre mot de passe personnel (12 caractères minimum).'
  const text = `${hello}\n\n${welcome}${role}\n${ask}\n\nConnexion : ${o.loginUrl}\nIdentifiant : ${o.email}\nMot de passe provisoire : ${o.password}\n\n${first} Ne transmettez ce message à personne.\n\nEco Habitat`
  const html = emailLayout({
    baseUrl: o.baseUrl, title: 'Bienvenue chez Eco Habitat', preheader: 'Votre compte est prêt : connectez-vous avec le bouton ci-dessous.',
    body: `<p style="margin:0 0 14px">${esc(hello)}</p><p style="margin:0 0 14px">${esc(welcome + role)}<br>${esc(ask)}</p>
<p style="margin:0 0 8px">Identifiant : <span style="${mono}">${esc(o.email)}</span></p>
<p style="margin:0 0 14px">Mot de passe provisoire : <span style="${mono}">${esc(o.password)}</span></p>
<p style="margin:0">${esc(first)}</p>`,
    cta: { label: 'Me connecter', url: o.loginUrl },
    note: 'Ne transmettez ce message à personne. Le mot de passe provisoire ne fonctionne que jusqu’à votre premier changement de mot de passe.',
  })
  return { subject: 'Eco Habitat : bienvenue', html, text }
}

/** Mail de bienvenue d'un nouveau compte : la personne crée SON mot de passe avec le bouton (aucun mot de passe n'est envoyé ni connu de l'administrateur). Lien à usage unique. */
export function buildWelcomeLinkEmail(o: { nom?: string; email: string; link: string; baseUrl: string; roleLabel?: string }): Mail {
  const hello = o.nom?.trim() ? `Bonjour ${o.nom.trim()},` : 'Bonjour,'
  const role = o.roleLabel ? ` Votre rôle : ${o.roleLabel}.` : ''
  const welcome = 'Bienvenue chez Eco Habitat.'
  const ask = 'Votre compte est créé. Choisissez votre mot de passe personnel avec le bouton ci-dessous.'
  const text = `${hello}\n\n${welcome}${role}\n${ask}\n\nIdentifiant : ${o.email}\nCréer mon mot de passe : ${o.link}\n\nCe lien est personnel et à usage unique. S'il a expiré, utilisez « Mot de passe oublié » sur la page de connexion. Ne transmettez ce message à personne.\n\nEco Habitat`
  const html = emailLayout({
    baseUrl: o.baseUrl, title: 'Bienvenue chez Eco Habitat', preheader: 'Votre compte est prêt : créez votre mot de passe.',
    body: `<p style="margin:0 0 14px">${esc(hello)}</p><p style="margin:0 0 14px">${esc(welcome + role)}<br>${esc(ask)}</p><p style="margin:0">Votre identifiant : <b>${esc(o.email)}</b></p>`,
    cta: { label: 'Créer mon mot de passe', url: o.link },
    note: `Ce lien est personnel et à usage unique. S’il a expiré, utilisez « Mot de passe oublié » sur la page de connexion. Ne transmettez ce message à personne.<br>Si le bouton ne fonctionne pas, copiez cette adresse dans votre navigateur :<br>${esc(o.link)}`,
  })
  return { subject: 'Eco Habitat : bienvenue, créez votre mot de passe', html, text }
}
