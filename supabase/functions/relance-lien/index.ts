// Relances automatiques du lien sécurisé : e-mail (Brevo) SEULEMENT, une seule fois, à J+1 après le premier envoi du lien, si le portail n'est pas complet (3 pièces obligatoires, date du sinistre, déclaration enregistrée).
// Chaque e-mail liste ce qui manque. Pas de SMS de relance (21/11/2026). Le bureau reçoit un e-mail pour pouvoir appeler le client.
// Appelée toutes les 10 minutes par pg_cron (pg_net) avec l'en-tête x-relance-secret = RELANCE_LIEN_SECRET. Clé de service uniquement.
// Le bureau (RELANCE_NOTIFY_EMAIL, sinon LEAD_NOTIFY_EMAIL) reçoit à chaque relance les coordonnées du client et les pièces manquantes.
// Sans SMS configuré (ALLMYSMS_*) ou sans numéro valide : e-mail seul. ?dry=1 : liste les relances échues sans rien envoyer.
// Journaux : identifiants de dossiers et compteurs seulement, jamais d'e-mail ni de téléphone.
import { generateToken, sha256Hex } from '../_shared/token.ts'
import { decryptBytes, parseKeyRing } from '../_shared/crypto.ts'
import { brevoEmailPayload, portalLink } from '../send-client-link/lib.ts'
import { bureauSeulement, buildRelanceBureauEmail, buildRelanceEmail, buildRelanceSms, dansFenetreEnvoi, ETAPES_SMS, piecesClient } from './lib.ts'
import { sendAllMySms, smsConfig } from '../_shared/sms.ts'
import { normalizePhone } from '../send-client-link/lib.ts'

import { alertesPosesSuspendues, alerterLienSaisie, relancesBureau, relancesCirconstances } from '../_shared/alerte-saisie.ts'
const env = (k: string) => Deno.env.get(k) ?? ''
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
const TTL_DAYS = 7, BATCH = 30
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
interface Due { dossier_id: string; etape: number; ancre_token_id: string; email: string; prenom: string | null; nom: string | null; telephone: string | null; numero: string | null; plaque: string | null; manquants: string[] }

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'Méthode non autorisée.' })
  const url = env('SUPABASE_URL'), svc = env('SUPABASE_SERVICE_ROLE_KEY'), secret = env('RELANCE_LIEN_SECRET')
  const base = env('PORTAL_BASE_URL'), bkey = env('BREVO_API_KEY'), sender = env('BREVO_SENDER_EMAIL')
  if (!url || !svc || !secret) return json(503, { error: 'Fonction non configurée.' })
  if (req.headers.get('x-relance-secret') !== secret) return json(401, { error: 'Non autorisé.' })
  const H = { apikey: svc, Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' }
  const rpc = (fn: string, body: unknown) => fetch(`${url}/rest/v1/rpc/${fn}`, { method: 'POST', headers: H, body: JSON.stringify(body) })

  if (!dansFenetreEnvoi(new Date())) return json(200, { hors_plage: true })
  // État du jour pour l'équipe : une fois par jour, les dossiers dont le client n'a pas tout envoyé (ne bloque jamais les relances)
  // 26/11/2026 : relances du bureau toutes les 2 heures (de 8 h à 21 h), notification seulement
  if (new URL(req.url).searchParams.get('dry') !== '1') { await relancesBureau(env, url, H).catch(() => undefined); await relancesCirconstances(env, url, H).catch(() => undefined); await alertesPosesSuspendues(env, url, H).catch(() => undefined) }
  // 09/12/2026 : « État du jour » remplacé par « ⚪ N clients : documents pas reçus » (fonction rappels, 9 h, notifs-saisie.ts)
  const r = await rpc('lien_relances_dues', {})
  if (!r.ok) return json(502, { error: 'Lecture impossible.' })
  const dues = ((await r.json()) as Due[]).slice(0, BATCH)
  if (new URL(req.url).searchParams.get('dry') === '1') return json(200, { dry: true, relances: dues.map((d) => ({ dossier: d.dossier_id, etape: d.etape })) })
  if (!base || !bkey || !sender) return json(503, { error: 'Envoi non configuré (PORTAL_BASE_URL, BREVO_API_KEY, BREVO_SENDER_EMAIL).' })
  const bureau = (env('RELANCE_NOTIFY_EMAIL') || env('LEAD_NOTIFY_EMAIL')).trim()
  const ring = parseKeyRing(env('DOC_ENCRYPTION_KEYS'), env('DOC_ENCRYPTION_KEY'))

  let envoyes = 0, echecs = 0
  for (const d of dues) {
    // Avis d’impôt et attestation déjà là : rien au client (ni e-mail ni SMS), notification au bureau dans l'app des dossiers
    if (bureauSeulement(d.manquants)) {
      const rv = await rpc('lien_relance_reserver', { p_dossier: d.dossier_id, p_ancre: d.ancre_token_id, p_etape: d.etape })
      const res = rv.ok ? ((await rv.json()) as { token_id: string }[])[0] : undefined
      // 26/11/2026 : plus aucune alerte pour les photos (on ne relance plus les photos : le technicien les prend sur place)
      if (res) await rpc('lien_relance_resultat', { p_token: res.token_id, p_ok: true, p_canaux: 'bureau' })
      envoyes++
      continue
    }
    // 22/11/2026 : la relance renvoie le MÊME lien (gardé chiffré, SQL 75). Ancien fonctionnement (nouveau lien) seulement pour un lien
    // d'avant le 22/11 qui n'a pas été gardé chiffré.
    let tokenId: string | null = null, link = '', expiresAt = new Date(Date.now() + TTL_DAYS * 86400_000)
    const rv = ring ? await rpc('lien_relance_reserver', { p_dossier: d.dossier_id, p_ancre: d.ancre_token_id, p_etape: d.etape }) : null
    const meme = rv && rv.ok ? ((await rv.json()) as { token_id: string; token_chiffre: string; expires_at: string }[])[0] : undefined
    if (meme && ring) {
      try { link = portalLink(base, new TextDecoder().decode(await decryptBytes(ring, unb64(meme.token_chiffre), `portail:${meme.token_id}`))); tokenId = meme.token_id; expiresAt = new Date(meme.expires_at) }
      catch { console.log(JSON.stringify({ erreur: 'relance-dechiffrement', dossier: d.dossier_id })); await rpc('lien_relance_resultat', { p_token: meme.token_id, p_ok: false }); echecs++; continue }
    } else {
      // lien gardé chiffré mais relance pas d'actualité : rien ; aucun lien gardé chiffré : ancien fonctionnement
      const a = await fetch(`${url}/rest/v1/client_tokens?dossier_id=eq.${d.dossier_id}&kind=eq.portail&revoked_at=is.null&token_chiffre=not.is.null&select=id&limit=1`, { headers: H })
      if (!a.ok || ((await a.json()) as unknown[]).length > 0) continue
      const token = generateToken()
      const e = await rpc('lien_relance_emettre', { p_dossier: d.dossier_id, p_ancre: d.ancre_token_id, p_etape: d.etape, p_hash: await sha256Hex(token), p_ttl_days: TTL_DAYS })
      tokenId = e.ok ? ((await e.json()) as string | null) : null
      if (!tokenId) { if (!e.ok) { echecs++; console.log(JSON.stringify({ erreur: 'relance-emettre', dossier: d.dossier_id, status: e.status })) } continue }
      link = portalLink(base, token)
    }
    let ok = false
    try {
      const mail = buildRelanceEmail({ etape: d.etape, prenom: d.prenom, manquants: piecesClient(d.manquants), link, expires: expiresAt, baseUrl: base })
      const m = await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'api-key': bkey, 'Content-Type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ ...brevoEmailPayload({ senderName: env('BREVO_SENDER_NAME') || 'Eco Habitat', senderEmail: sender, to: d.email, toName: d.prenom, mail }), tags: ['relance-lien'] }) })
      ok = m.ok; if (!ok) console.log(JSON.stringify({ erreur: 'relance-brevo', dossier: d.dossier_id, status: m.status }))
    } catch { console.log(JSON.stringify({ erreur: 'relance-reseau', dossier: d.dossier_id })) }
    // e-mail à chaque relance ; UN SMS sans lien à la 1re relance (24/11/2026), si l'e-mail est parti, AllMySMS configuré, mobile valide
    let canaux = 'email'
    const sms = smsConfig(env), tel = normalizePhone(d.telephone)
    if (ok && sms && tel && ETAPES_SMS.includes(d.etape) && await sendAllMySms(sms, tel, buildRelanceSms({ etape: d.etape, manquants: piecesClient(d.manquants) }))) canaux = 'email+sms'
    await rpc('lien_relance_resultat', { p_token: tokenId, p_ok: ok, p_canaux: ok ? canaux : null })
    if (ok) envoyes++; else echecs++
    // Web app du lien /saisie : « client relancé, il manque… » (à la dernière relance : à lui de l'appeler)
    // 26/11/2026 : texte tout simple, et seulement l’avis d’impôt / l'attestation (les photos ne comptent plus)
    const quoi = [d.manquants.some((m: string) => m.startsWith('carte_grise')) ? 'l’avis d’impôt' : '', d.manquants.some((m: string) => m.startsWith('attestation')) ? 'la taxe foncière' : '', d.manquants.some((m: string) => m.startsWith('identite')) ? 'la carte d’identité' : ''].filter(Boolean).join(', ') || 'ses papiers'
    if (ok) await alerterLienSaisie(env, url, H, d.dossier_id, 'relance', d.etape >= 4
      ? `Le client n’a toujours pas envoyé ${quoi}. On ne lui écrit plus : appelez-le.`
      : `Rappel envoyé par SMS et e-mail : le client doit encore envoyer ${quoi}.`).catch(() => undefined)
    // Bureau : coordonnées du client pour l'appeler (n'empêche jamais la relance)
    if (false as boolean && ok && bureau) {   // e-mail au bureau coupé le 26/11/2026 : notification seulement
      const mail = buildRelanceBureauEmail({ etape: d.etape, numero: d.numero, plaque: d.plaque, prenom: d.prenom, nom: d.nom, email: d.email, telephone: d.telephone, manquants: d.manquants, canaux, crmUrl: `${base.replace(/\/+$/, '')}/crm/dossiers/${d.dossier_id}`, baseUrl: base })
      await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'api-key': bkey, 'Content-Type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ ...brevoEmailPayload({ senderName: env('BREVO_SENDER_NAME') || 'Eco Habitat', senderEmail: sender, to: bureau, mail }), tags: ['relance-lien-bureau'] }) })
        .then((m) => { if (!m.ok) console.log(JSON.stringify({ erreur: 'relance-bureau', dossier: d.dossier_id, status: m.status })) }).catch(() => undefined)
    }
  }
  console.log(JSON.stringify({ relances: dues.length, envoyes, echecs }))
  return json(200, { echus: dues.length, envoyes, echecs })
})
