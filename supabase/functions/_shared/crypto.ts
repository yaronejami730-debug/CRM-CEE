// Chiffrement applicatif des documents sensibles du client (avis d’impôt, attestation) : AES-256-GCM, clés tenues par les fonctions
// (secret DOC_ENCRYPTION_KEYS = « 1:<hex 64>,2:<hex 64> » ; la clé d'identifiant le plus élevé chiffre, toutes déchiffrent).
// Jamais dans la base ni dans le stockage : un fichier stocké est illisible pour quiconque n'a que la base, le stockage ou une sauvegarde.
// Rotation : ajouter une clé avec un identifiant supérieur ; les anciens fichiers restent lisibles tant que leur clé est dans la liste.
// Format v2 : « EPB1 » (4) · version = 2 (1) · identifiant de clé (1) · IV (12, aléatoire par fichier) · chiffré + étiquette GCM.
// Format v1 (sans identifiant de clé, clé DOC_ENCRYPTION_KEY historique) : « EPB1 » · 1 · IV · chiffré. Lu, plus jamais écrit.
// Logique pure, testée par vitest avec le Web Crypto de Node.
export const MAGIC = new Uint8Array([0x45, 0x50, 0x42, 0x31])   // "EPB1"
export const ALG = 'aes-256-gcm-v1'   // libellé stocké en base (inchangé entre v1 et v2 : même algorithme)
const IV_LEN = 12
const HEADER_V1 = MAGIC.length + 1 + IV_LEN, HEADER_V2 = MAGIC.length + 2 + IV_LEN

export interface KeyRing { current: number; keys: Map<number, Uint8Array>; legacy: Uint8Array | null }

export function parseKeyHex(hex: string): Uint8Array | null {
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) return null
  return new Uint8Array(hex.match(/../g)!.map((h) => parseInt(h, 16)))
}

/** « 1:hex,2:hex » (+ clé v1 facultative). null si aucune clé valide : les fonctions refusent alors les pièces sensibles, jamais de repli en clair. */
export function parseKeyRing(list: string, legacyHex = ''): KeyRing | null {
  const keys = new Map<number, Uint8Array>()
  for (const part of list.split(',').map((s) => s.trim()).filter(Boolean)) {
    const m = /^(\d{1,3}):([0-9a-fA-F]{64})$/.exec(part)
    if (!m) return null
    const kid = Number(m[1])
    if (kid < 1 || kid > 255 || keys.has(kid)) return null
    keys.set(kid, parseKeyHex(m[2])!)
  }
  if (keys.size === 0) return null
  return { current: Math.max(...keys.keys()), keys, legacy: legacyHex ? parseKeyHex(legacyHex) : null }
}

const buf = (u: Uint8Array): ArrayBuffer => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer
const importKey = (raw: Uint8Array) => crypto.subtle.importKey('raw', buf(raw), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
const aadBytes = (aad: string) => new TextEncoder().encode(aad)

/** Le document chiffré avec la clé courante. `aad` (identifiant du document) lie le fichier à sa ligne : déplacé ailleurs, il ne se déchiffre plus. */
export async function encryptBytes(ring: KeyRing, plain: Uint8Array, aad: string): Promise<Uint8Array> {
  const key = await importKey(ring.keys.get(ring.current)!)
  const iv = crypto.getRandomValues(new Uint8Array(IV_LEN))
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: buf(iv), additionalData: aadBytes(aad) }, key, buf(plain)))
  const out = new Uint8Array(HEADER_V2 + ct.length)
  out.set(MAGIC, 0); out[4] = 2; out[5] = ring.current; out.set(iv, 6); out.set(ct, HEADER_V2)
  return out
}

/** Quelle clé a chiffré ce fichier (0 = format v1, clé historique) ; null si le format est inconnu. */
export function keyIdOf(data: Uint8Array): number | null {
  if (data.length < HEADER_V2 + 16 || !MAGIC.every((b, i) => data[i] === b)) return null
  if (data[4] === 1) return 0
  if (data[4] === 2) return data[5]
  return null
}
export const isEncrypted = (data: Uint8Array): boolean => keyIdOf(data) !== null

/** Déchiffre v1 ou v2. Lève si la clé manque, si l'AAD ou le contenu ne correspondent pas (intégrité garantie par GCM). */
export async function decryptBytes(ring: KeyRing, data: Uint8Array, aad: string): Promise<Uint8Array> {
  const kid = keyIdOf(data)
  if (kid === null) throw new Error('format inconnu')
  const raw = kid === 0 ? ring.legacy : ring.keys.get(kid) ?? null
  if (!raw) throw new Error(`clé ${kid} absente`)
  const head = kid === 0 ? HEADER_V1 : HEADER_V2
  const iv = data.subarray(head - IV_LEN, head), ct = data.subarray(head)
  const key = await importKey(raw)
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf(iv), additionalData: aadBytes(aad) }, key, buf(ct)))
}

/** Ce que l'on montre comme preuve : le fichier stocké n'a la signature ni d'un JPEG ni d'un PDF. */
export function looksLikeJpeg(d: Uint8Array): boolean { return d.length > 3 && d[0] === 0xff && d[1] === 0xd8 && d[2] === 0xff }
export function looksLikePdf(d: Uint8Array): boolean { return d.length > 5 && d[0] === 0x25 && d[1] === 0x50 && d[2] === 0x44 && d[3] === 0x46 && d[4] === 0x2d }
export const hex = (d: Uint8Array) => [...d].map((b) => b.toString(16).padStart(2, '0')).join('')
export const sha256 = async (d: Uint8Array) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', buf(d))))
