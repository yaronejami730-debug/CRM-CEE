import { describe, expect, it } from 'vitest'
import { ALG, decryptBytes, encryptBytes, hex, isEncrypted, keyIdOf, looksLikeJpeg, looksLikePdf, parseKeyHex, parseKeyRing } from '../../supabase/functions/_shared/crypto'

const K1 = '00'.repeat(31) + '01', K2 = 'ab'.repeat(32)
const KEY = parseKeyRing(`1:${K1}`)!
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...Array.from({ length: 500 }, (_, i) => i % 251)])

describe('chiffrement des documents client (AES-256-GCM)', () => {
  it('clé : 64 hexadécimaux exactement', () => {
    expect(parseKeyHex('abc')).toBeNull(); expect(parseKeyHex('zz'.repeat(32))).toBeNull(); expect(ALG).toBe('aes-256-gcm-v1')
    expect(parseKeyRing('')).toBeNull(); expect(parseKeyRing(`1:${K1},1:${K2}`)).toBeNull(); expect(parseKeyRing(`0:${K1}`)).toBeNull(); expect(parseKeyRing(K1)).toBeNull()
    const ring = parseKeyRing(` 1:${K1} , 2:${K2}`)!; expect(ring.current).toBe(2); expect(ring.keys.size).toBe(2)
  })
  it('le fichier stocké ne ressemble ni à un JPEG ni à un PDF, et deux chiffrements diffèrent (IV aléatoire)', async () => {
    const a = await encryptBytes(KEY, jpeg, 'doc-1'), b = await encryptBytes(KEY, jpeg, 'doc-1')
    expect(isEncrypted(a)).toBe(true); expect(looksLikeJpeg(a)).toBe(false); expect(looksLikePdf(a)).toBe(false); expect(looksLikeJpeg(jpeg)).toBe(true)
    expect(hex(a.subarray(0, 6))).toBe('455042310201')   // "EPB1", version 2, clé n° 1
    expect(keyIdOf(a)).toBe(1)
    expect(hex(a)).not.toBe(hex(b)); expect(a.subarray(17)).not.toEqual(jpeg.subarray(0, a.length - 17))
  })
  it('déchiffre avec la bonne clé et le bon identifiant seulement', async () => {
    const sealed = await encryptBytes(KEY, jpeg, 'doc-1')
    expect(await decryptBytes(KEY, sealed, 'doc-1')).toEqual(jpeg)
    await expect(decryptBytes(KEY, sealed, 'doc-2')).rejects.toBeTruthy()                       // fichier recopié sous un autre identifiant
    await expect(decryptBytes(parseKeyRing(`1:${'ff'.repeat(32)}`)!, sealed, 'doc-1')).rejects.toBeTruthy()   // mauvaise clé
    await expect(decryptBytes(parseKeyRing(`2:${K2}`)!, sealed, 'doc-1')).rejects.toThrow(/clé 1 absente/)      // clé retirée de la liste
    const altered = new Uint8Array(sealed); altered[altered.length - 1] ^= 1
    await expect(decryptBytes(KEY, altered, 'doc-1')).rejects.toBeTruthy()                     // octet modifié : intégrité GCM
    await expect(decryptBytes(KEY, jpeg, 'doc-1')).rejects.toThrow(/format/)
  })
})

describe('rotation de clé', () => {
  it('la clé la plus récente chiffre, les anciennes lisent encore, le format v1 reste lisible avec la clé historique', async () => {
    const old = parseKeyRing(`1:${K1}`)!, ring = parseKeyRing(`1:${K1},2:${K2}`)!
    const withOld = await encryptBytes(old, jpeg, 'd'), withNew = await encryptBytes(ring, jpeg, 'd')
    expect(keyIdOf(withOld)).toBe(1); expect(keyIdOf(withNew)).toBe(2)
    expect(await decryptBytes(ring, withOld, 'd')).toEqual(jpeg); expect(await decryptBytes(ring, withNew, 'd')).toEqual(jpeg)
    // v1 : « EPB1 » · 1 · IV · chiffré, sans identifiant de clé
    const v1 = new Uint8Array(withOld.length - 1); v1.set(withOld.subarray(0, 4)); v1[4] = 1; v1.set(withOld.subarray(6), 5)
    expect(keyIdOf(v1)).toBe(0)
    await expect(decryptBytes(ring, v1, 'd')).rejects.toThrow(/clé 0 absente/)
  })
})
