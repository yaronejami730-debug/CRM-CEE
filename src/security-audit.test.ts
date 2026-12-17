// Audit de sécurité (lecture seule du code) : tests adversariaux sur la logique pure du chiffrement, des jetons et du portail.
// Ces tests documentent ce qui tient et ce qui ne tient pas ; ils ne touchent ni réseau ni base.
import { describe, expect, it } from 'vitest'
import { decryptBytes, encryptBytes, hex, isEncrypted, keyIdOf, MAGIC, parseKeyHex, parseKeyRing } from '../supabase/functions/_shared/crypto'
import { generateToken, sha256Hex, TOKEN_RE } from '../supabase/functions/_shared/token'
import { ipKey, isJpeg, isPdf, parseRequest, SLOT_RE } from '../supabase/functions/client-portal/lib'
import { buildRequest } from '../supabase/functions/client-portal/extract'

const KEY = parseKeyRing(`1:${'11'.repeat(32)}`)!
const KEY2 = parseKeyRing(`2:${'22'.repeat(32)}`)!
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...Array.from({ length: 300 }, (_, i) => (i * 7) % 256)])

describe('crypto.ts : ce qui tient', () => {
  it('IV unique par fichier sur 2000 chiffrements de la même clé', async () => {
    const ivs = new Set<string>()
    for (let i = 0; i < 2000; i++) ivs.add(hex((await encryptBytes(KEY, jpeg, 'x')).subarray(6, 18)))
    expect(ivs.size).toBe(2000)
  })
  it('AAD = identifiant : un fichier recopié sous une autre ligne ne se déchiffre pas ; une autre clé non plus', async () => {
    const s = await encryptBytes(KEY, jpeg, 'a1')
    await expect(decryptBytes(KEY, s, 'a2')).rejects.toBeTruthy()
    await expect(decryptBytes(KEY2, s, 'a1')).rejects.toBeTruthy()
    expect(await decryptBytes(KEY, s, 'a1')).toEqual(jpeg)
  })
  it('intégrité : chaque octet (en-tête, IV, corps, étiquette) est protégé ou détecté', async () => {
    const s = await encryptBytes(KEY, jpeg, 'a1')
    for (const pos of [0, 4, 6, 17, 18, s.length - 17, s.length - 1]) {
      const t = new Uint8Array(s); t[pos] ^= 0x01
      await expect(decryptBytes(KEY, t, 'a1')).rejects.toBeTruthy()
    }
    await expect(decryptBytes(KEY, s.subarray(0, s.length - 1), 'a1')).rejects.toBeTruthy()   // tronqué
  })
  it('la clé doit faire exactement 256 bits en hexadécimal : une clé absente ou faible est refusée (→ 503, pas de stockage en clair)', () => {
    for (const k of ['', 'abc', 'ff'.repeat(16), 'ff'.repeat(33), 'g'.repeat(64), ' ' + 'ff'.repeat(32)]) expect(parseKeyHex(k)).toBeNull()
    expect(parseKeyHex('FF'.repeat(32))).toHaveLength(32)
  })
})

describe('crypto.ts : réserves', () => {
  it('identifiant de clé dans l’en-tête : la rotation est possible, les anciens fichiers restent lisibles avec l’ancienne clé dans la liste', async () => {
    const s = await encryptBytes(KEY, jpeg, 'a1')
    expect(s.subarray(0, 4)).toEqual(MAGIC); expect(s[4]).toBe(2); expect(keyIdOf(s)).toBe(1)
    const rotated = parseKeyRing(`1:${'11'.repeat(32)},2:${'22'.repeat(32)}`)!
    expect(await decryptBytes(rotated, s, 'a1')).toEqual(jpeg)              // ancienne clé encore listée : lisible
    await expect(decryptBytes(KEY2, s, 'a1')).rejects.toThrow(/clé 1 absente/)   // ancienne clé retirée : erreur explicite, pas silencieuse
  })
  it('un document vide chiffré reste un fichier valide (en-tête + étiquette) et se déchiffre en document vide', async () => {
    const s = await encryptBytes(KEY, new Uint8Array(0), 'a1')
    expect(s.length).toBe(18 + 16); expect(isEncrypted(s)).toBe(true)
    expect(await decryptBytes(KEY, s, 'a1')).toEqual(new Uint8Array(0))
  })
  it('la « preuve » (isEncrypted) ne prouve que le format : 4 octets EPB1 + version + taille, pas que le contenu est chiffré', () => {
    const faux = new Uint8Array(64); faux.set(MAGIC, 0); faux[4] = 2; faux[5] = 1; faux.set(jpeg.subarray(0, 40), 18)
    expect(isEncrypted(faux)).toBe(true)   // un fichier « EPB1 » + JPEG en clair passerait la preuve de FORMAT : d'où le déchiffrement de contrôle dans l'action proof
  })
})

describe('token.ts : jeton de lien', () => {
  it('256 bits aléatoires, 43 caractères base64url, seule l’empreinte SHA-256 est stockée', async () => {
    const t = generateToken()
    expect(TOKEN_RE.test(t)).toBe(true)
    const seen = new Set<string>(); for (let i = 0; i < 1000; i++) seen.add(generateToken()); expect(seen.size).toBe(1000)
    expect(await sha256Hex(t)).toMatch(/^[0-9a-f]{64}$/)
    // l'encodage est injectif : deux séquences d'octets différentes → deux jetons différents
    expect(generateToken(() => new Uint8Array(32).fill(0))).not.toBe(generateToken(() => new Uint8Array(32).fill(1)))
  })
})

describe('client-portal/lib.ts : réserves', () => {
  it('limitation par IP : seule la dernière valeur de x-forwarded-for (ajoutée par la plate-forme) compte', async () => {
    const a = await ipKey('1.2.3.4, 203.0.113.9', 'sel'), b = await ipKey('5.6.7.8, 203.0.113.9', 'sel')
    expect(a).toBe(b)   // même adresse réelle (203.0.113.9) : même compteur, quoi que le client ajoute devant
  })
  it('vérification de format par signature seulement : un PDF avec JavaScript, ou un JPEG « polyglotte », sont acceptés', () => {
    const pdfJs = new TextEncoder().encode('%PDF-1.7\n1 0 obj << /OpenAction << /S /JavaScript /JS (app.alert(1)) >> >> endobj\n%%EOF')
    expect(isPdf(pdfJs)).toBe(true)
    const jpegHtml = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new TextEncoder().encode('<script>alert(1)</script>')])
    expect(isJpeg(jpegHtml)).toBe(true)
  })
  it('requête JSON : jeton validé par regex avant tout accès base ; actions inconnues refusées', () => {
    expect(parseRequest(JSON.stringify({ action: 'state', token: 'x'.repeat(43) })).ok).toBe(true)
    expect(parseRequest(JSON.stringify({ action: 'state', token: 'x'.repeat(42) })).ok).toBe(false)
    expect(parseRequest(JSON.stringify({ action: 'drop', token: 'x'.repeat(43) })).ok).toBe(false)
    expect(parseRequest('x'.repeat(16_001)).ok).toBe(false)
    expect(SLOT_RE.test('cl_bris_7')).toBe(false); expect(SLOT_RE.test('../x')).toBe(false)
  })
  it('OpenAI : le document complet part en clair (base64) ; store:false ne garantit pas la non-conservation (abus/ZDR à régler côté compte)', () => {
    const r = buildRequest('m', 'image/jpeg', 'QUJD')
    expect(JSON.stringify(r)).toContain('data:image/jpeg;base64,QUJD'); expect(r.store).toBe(false)
  })
})
