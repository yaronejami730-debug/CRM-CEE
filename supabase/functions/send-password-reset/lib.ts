// Logique pure de send-password-reset (testée par vitest, sans Deno ni réseau).
import { emailLayout, esc } from '../_shared/email-layout.ts'
import type { Mail } from '../send-client-link/lib.ts'

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/
export function parseReset(b: unknown): string | null {
  if (!b || typeof b !== 'object') return null
  const e = (b as Record<string, unknown>).email
  if (typeof e !== 'string') return null
  const v = e.trim().toLowerCase()
  return v.length <= 254 && EMAIL.test(v) ? v : null
}

export const TOKEN_HASH_RE = /^[A-Za-z0-9_-]{20,200}$/
export const resetLink = (base: string, tokenHash: string) => `${base.replace(/\/+$/, '')}/reset-password?token_hash=${encodeURIComponent(tokenHash)}&type=recovery`

export function buildResetEmail(o: { link: string; baseUrl: string }): Mail {
  const text = `Bonjour,\n\nVous avez demandé à réinitialiser votre mot de passe Eco Habitat. Choisissez-en un nouveau ici :\n${o.link}\n\nCe lien est personnel et à usage unique, valable 1 heure. Si vous n’êtes pas à l’origine de cette demande, ignorez ce message : votre mot de passe reste inchangé.\n\nEco Habitat`
  const html = emailLayout({
    baseUrl: o.baseUrl, title: 'Réinitialisez votre mot de passe', preheader: 'Choisissez un nouveau mot de passe pour accéder à Eco Habitat.',
    body: `<p style="margin:0 0 14px">Bonjour,</p><p style="margin:0">Vous avez demandé à réinitialiser votre mot de passe. Cliquez sur le bouton ci-dessous pour en choisir un nouveau.</p>`,
    cta: { label: 'Choisir un nouveau mot de passe', url: o.link },
    note: `Ce lien est personnel et à usage unique, valable 1 heure. Si vous n’êtes pas à l’origine de cette demande, ignorez ce message : votre mot de passe reste inchangé.<br>Si le bouton ne fonctionne pas, copiez cette adresse dans votre navigateur :<br>${esc(o.link)}`,
  })
  return { subject: 'Eco Habitat : réinitialisation du mot de passe', html, text }
}
