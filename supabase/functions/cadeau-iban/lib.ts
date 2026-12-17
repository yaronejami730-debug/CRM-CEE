// IBAN d'un virement d'avantage commercial (16/12/2026, SQL 169) : logique pure de la fonction cadeau-iban, testée par vitest (lib.test.ts).
// Le contrôle de l'IBAN est la MÊME règle que src/cadeaux/iban.ts (CRM), recopiée ici car une fonction Deno n'importe pas le code du site :
// toute modification doit être faite aux deux endroits (lib.test.ts compare les deux sur une série d'exemples).
// Rien ici n'écrit, ne journalise ni ne renvoie un IBAN complet : seuls ses 4 derniers caractères sortent (ibanFin).
// 17/12/2026 : le déroulé des trois actions (enregistrer, lire, retirer) est ici aussi, avec un accès au coffre injecté (fetch réel dans
// index.ts, faux dans lib.test.ts), pour tester les règles : un IBAN en place est archivé avant d'être remplacé, « retirer » ne supprime
// que la ligne lue (sinon 409), et seule l'action « lire » renvoie l'IBAN complet.
import { decryptBytes, encryptBytes, keyIdOf, type KeyRing } from '../_shared/crypto.ts'

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** Taille maximale du corps JSON (octets) : { action, dossier, iban, titulaire } tient largement dedans */
export const MAX_CORPS = 2000
export const MAX_TITULAIRE = 140

const LONGUEURS: Record<string, number> = {
  FR: 27, MC: 27, BE: 16, LU: 20, DE: 22, ES: 24, IT: 27, PT: 25, NL: 18, CH: 21, GB: 22, IE: 22, AT: 20, PL: 28, RO: 24, GR: 27, SE: 24, DK: 18, FI: 18, NO: 15,
}
/** Sans espaces ni tirets, en majuscules (copie de src/cadeaux/iban.ts) */
export const ibanCompact = (s: string): string => (s ?? '').replace(/[\s\u00a0\u202f.-]/g, '').toUpperCase()

/** Forme, longueur du pays quand elle est connue, clé modulo 97 (ISO 13616) : copie de src/cadeaux/iban.ts */
export function ibanValide(s: string): boolean {
  const i = ibanCompact(s)
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(i)) return false
  const l = LONGUEURS[i.slice(0, 2)]
  if (l && i.length !== l) return false
  let reste = 0
  for (const ch of i.slice(4) + i.slice(0, 4)) {
    const v = ch >= 'A' ? String(ch.charCodeAt(0) - 55) : ch
    for (const c of v) reste = (reste * 10 + Number(c)) % 97
  }
  return reste === 1
}
/** Les 4 derniers caractères, seuls gardés en clair (cadeau_avantages.iban_fin, imprimés sur l'attestation) */
export const ibanFin = (s: string): string => ibanCompact(s).slice(-4)

/** Titulaire du compte : sans caractères de contrôle, espaces resserrés, 140 caractères au plus */
export function nettoyerTitulaire(s: unknown): string {
  if (typeof s !== 'string') return ''
  return s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_TITULAIRE).trim()
}

export type Corps =
  | { action: 'enregistrer'; dossier: string; iban: string; titulaire: string }
  | { action: 'lire' | 'retirer'; dossier: string }

/** Corps de la requête, validé. Les messages d'erreur ne reprennent jamais ce qui a été envoyé. */
export function lireCorps(raw: string): { ok: true; corps: Corps } | { ok: false; error: string } {
  let o: Record<string, unknown>
  try {
    const v = JSON.parse(raw) as unknown
    if (!v || typeof v !== 'object' || Array.isArray(v)) return { ok: false, error: 'Requête invalide.' }
    o = v as Record<string, unknown>
  } catch { return { ok: false, error: 'Requête invalide.' } }
  const dossier = typeof o.dossier === 'string' ? o.dossier.trim().toLowerCase() : ''
  if (!UUID.test(dossier)) return { ok: false, error: 'Dossier invalide.' }
  if (o.action === 'lire' || o.action === 'retirer') return { ok: true, corps: { action: o.action, dossier } }
  if (o.action !== 'enregistrer') return { ok: false, error: 'Action inconnue.' }
  const iban = typeof o.iban === 'string' ? ibanCompact(o.iban) : ''
  if (!iban || !ibanValide(iban)) return { ok: false, error: 'IBAN invalide : vérifiez-le (clé de contrôle fausse ou longueur incorrecte).' }
  const titulaire = nettoyerTitulaire(o.titulaire)
  if (!titulaire) return { ok: false, error: 'Titulaire du compte manquant.' }
  return { ok: true, corps: { action: 'enregistrer', dossier, iban, titulaire } }
}

/** Lit le corps sans jamais dépasser `max` octets (null si trop gros : la lecture s'arrête là) */
export async function lireTexteBorne(req: Request, max = MAX_CORPS): Promise<string | null> {
  const annonce = Number(req.headers.get('content-length') ?? '')
  if (Number.isFinite(annonce) && annonce > max) return null
  if (!req.body) return ''
  const lecteur = req.body.getReader()
  const morceaux: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await lecteur.read()
    if (done) break
    total += value.byteLength
    if (total > max) { await lecteur.cancel().catch(() => undefined); return null }
    morceaux.push(value)
  }
  const tout = new Uint8Array(total)
  let i = 0
  for (const m of morceaux) { tout.set(m, i); i += m.byteLength }
  return new TextDecoder().decode(tout)
}

/** Données associées (AAD) du chiffrement : le chiffré est lié à SA ligne ; recopié ailleurs, il ne se déchiffre plus */
export const aadIban = (avantageId: string) => `cadeau-iban:${avantageId}`
export const aadArchive = (archiveId: string) => `cadeau-iban-archive:${archiveId}`

/** Chiffré rangé dans une colonne text (même façon que client_tokens.token_chiffre) */
export const b64 = (u: Uint8Array): string => { let s = ''; for (const x of u) s += String.fromCharCode(x); return btoa(s) }
export const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

/** Filtre PostgREST d'UNE ligne précise de cadeau_iban : son avantage ET son chiffré (base64 encodé : « + », « / », « = » passent tels quels) */
export const filtreLigne = (avantageId: string, chiffre: string) => `avantage_id=eq.${avantageId}&chiffre=eq.${encodeURIComponent(chiffre)}`

// ---------- Actions (17/12/2026) ----------

/** Ligne de cadeau_iban telle qu'elle est lue (chiffré base64, titulaire en clair) */
export interface LigneCoffre { chiffre: string; titulaire: string | null }
/** Résultat d'une écriture conditionnelle : 'change' = la ligne n'est plus celle qui a été lue (ou une ligne existe déjà) */
export type Ecriture = 'ok' | 'change' | 'erreur'
/** Accès au coffre avec la clé de service. Aucune méthode ne lève : un échec réseau rend 'erreur' ou false. */
export interface Coffre {
  lire(): Promise<LigneCoffre | null | 'erreur'>
  /** Ajout sans écraser : 'change' si une ligne existe déjà pour l'avantage */
  ajouter(l: LigneCoffre & { created_at: string }): Promise<Ecriture>
  /** Remplace SEULEMENT la ligne dont le chiffré vaut `ancien` ; 'change' si aucune ligne n'a été touchée */
  remplacer(ancien: string, l: LigneCoffre & { created_at: string }): Promise<Ecriture>
  /** Supprime SEULEMENT la ligne dont le chiffré vaut `ancien` ; 'change' si aucune ligne n'a été supprimée */
  supprimer(ancien: string): Promise<Ecriture>
  archiver(l: { id: string; chiffre: string; titulaire: string | null }): Promise<boolean>
  majAvantage(champs: Record<string, unknown>): Promise<boolean>
  journal(action: string, details: Record<string, unknown>): Promise<boolean>
}
export interface Contexte {
  ring: KeyRing
  avantage: { id: string; iban_retire_at: string | null }
  coffre: Coffre
  /** identifiant de la ligne d'archive (crypto.randomUUID par défaut) */
  uuid?: () => string
  maintenant?: () => string
}
export interface Reponse { status: number; body: Record<string, unknown> }

export const SANS_IBAN = 'Aucun IBAN enregistré pour ce dossier.'
export const IBAN_CHANGE = 'L’IBAN vient de changer : rechargez la page.'
const BASE_KO = 'Base indisponible. Réessayez.'
const rep = (status: number, body: Record<string, unknown>): Reponse => ({ status, body })
const texte = (u: Uint8Array) => new TextDecoder().decode(u)

/** Réponse d'un PATCH ou DELETE PostgREST en « return=representation » : au moins une ligne touchée ? (réponse illisible = 'erreur') */
export async function lignesTouchees(r: Response): Promise<Ecriture> {
  if (!r.ok) return 'erreur'
  const v = (await r.json().catch(() => null)) as unknown
  if (!Array.isArray(v)) return 'erreur'
  return v.length > 0 ? 'ok' : 'change'
}

async function dechiffrer(ctx: Contexte, c: LigneCoffre): Promise<Uint8Array | null> {
  let brut: Uint8Array
  try { brut = unb64(c.chiffre) } catch { console.log(JSON.stringify({ erreur: 'dechiffrement', cle: null })); return null }
  try { return await decryptBytes(ctx.ring, brut, aadIban(ctx.avantage.id)) }
  catch { console.log(JSON.stringify({ erreur: 'dechiffrement', cle: keyIdOf(brut) })); return null }
}

/** Archive (10 ans) : rechiffré sous l'identifiant de SA ligne d'archive. Le clair est effacé dans tous les cas. → id de l'archive, ou null */
async function archiver(ctx: Contexte, c: LigneCoffre, clair: Uint8Array): Promise<string | null> {
  const id = (ctx.uuid ?? (() => crypto.randomUUID()))()
  try {
    const chiffre = b64(await encryptBytes(ctx.ring, clair, aadArchive(id)))
    return (await ctx.coffre.archiver({ id, chiffre, titulaire: c.titulaire })) ? id : null
  } catch { return null } finally { clair.fill(0) }
}

/** enregistrer : un IBAN déjà en place est d'abord archivé (17/12/2026 : sinon l'IBAN réellement crédité disparaissait de l'archive 10 ans),
 *  puis remplacé seulement s'il n'a pas changé entre-temps (sinon 409). Journal : « cadeau_iban_remplace » (fin de l'ANCIEN seulement),
 *  puis « cadeau_iban_enregistre » (fin du nouveau). */
export async function actionEnregistrer(ctx: Contexte, iban: string, titulaire: string): Promise<Reponse> {
  const { coffre } = ctx
  const fin = ibanFin(iban)
  const ancien = await coffre.lire()
  if (ancien === 'erreur') return rep(502, { error: BASE_KO })
  let remplace: { fin: string; archive: string } | null = null
  if (ancien) {
    const clairAncien = await dechiffrer(ctx, ancien)
    if (!clairAncien) return rep(500, { error: 'IBAN en place illisible (clé ou donnée altérée) : il n’a pas été remplacé.' })
    const finAncien = ibanFin(texte(clairAncien))
    const archive = await archiver(ctx, ancien, clairAncien)
    if (!archive) return rep(502, { error: 'Archivage de l’IBAN en place impossible : rien n’a été remplacé. Réessayez.' })
    remplace = { fin: finAncien, archive }
  }
  const clair = new TextEncoder().encode(iban)
  let chiffre: string
  try { chiffre = b64(await encryptBytes(ctx.ring, clair, aadIban(ctx.avantage.id))) } finally { clair.fill(0) }
  const ligne = { chiffre, titulaire, created_at: (ctx.maintenant ?? (() => new Date().toISOString()))() }
  const w = ancien ? await coffre.remplacer(ancien.chiffre, ligne) : await coffre.ajouter(ligne)
  if (w === 'change') return rep(409, { error: IBAN_CHANGE })
  if (w !== 'ok') return rep(502, { error: 'IBAN non enregistré. Réessayez.' })
  if (!(await coffre.majAvantage({ iban_fin: fin, iban_retire_at: null }))) return rep(502, { error: 'IBAN enregistré, mais le dossier n’a pas été mis à jour. Réessayez.' })
  if (remplace) await coffre.journal('cadeau_iban_remplace', remplace)
  await coffre.journal('cadeau_iban_enregistre', { fin })
  return rep(200, { ibanFin: fin })
}

/** lire et retirer : la ligne en place, déchiffrée (ou la réponse d'erreur) */
async function enPlace(ctx: Contexte): Promise<{ c: LigneCoffre; clair: Uint8Array } | Reponse> {
  const c = await ctx.coffre.lire()
  if (c === 'erreur') return rep(502, { error: BASE_KO })
  if (!c) return rep(404, { error: ctx.avantage.iban_retire_at ? 'IBAN déjà retiré de la base active (archivé).' : SANS_IBAN })
  const clair = await dechiffrer(ctx, c)
  if (!clair) return rep(500, { error: 'IBAN illisible (clé ou donnée altérée).' })
  return { c, clair }
}

/** lire : seule action qui rend l'IBAN complet. Lecture journalisée : sans trace écrite, rien n'est rendu. */
export async function actionLire(ctx: Contexte): Promise<Reponse> {
  const x = await enPlace(ctx)
  if ('status' in x) return x
  const iban = texte(x.clair)
  x.clair.fill(0)
  if (!(await ctx.coffre.journal('cadeau_iban_lu', { fin: ibanFin(iban) }))) return rep(502, { error: 'Lecture refusée : le journal est indisponible. Réessayez.' })
  return rep(200, { iban, titulaire: x.c.titulaire })
}

/** retirer : archive rechiffrée sous l'identifiant de SA ligne, puis retrait de la base active de la SEULE ligne lue
 *  (17/12/2026 : un IBAN enregistré entre-temps n'est plus supprimé sans archive ; 409 et iban_retire_at non posé). */
export async function actionRetirer(ctx: Contexte): Promise<Reponse> {
  const x = await enPlace(ctx)
  if ('status' in x) return x
  const fin = ibanFin(texte(x.clair))
  const archive = await archiver(ctx, x.c, x.clair)
  if (!archive) return rep(502, { error: 'Archivage impossible : l’IBAN reste dans la base active. Réessayez.' })
  const del = await ctx.coffre.supprimer(x.c.chiffre)
  if (del === 'change') return rep(409, { error: IBAN_CHANGE })
  if (del !== 'ok') return rep(502, { error: 'IBAN archivé, mais pas retiré de la base active. Réessayez.' })
  if (!(await ctx.coffre.majAvantage({ iban_retire_at: (ctx.maintenant ?? (() => new Date().toISOString()))() }))) return rep(502, { error: 'IBAN retiré, mais le dossier n’a pas été mis à jour. Réessayez.' })
  await ctx.coffre.journal('cadeau_iban_retire', { fin, archive })
  return rep(200, { ok: true })
}
