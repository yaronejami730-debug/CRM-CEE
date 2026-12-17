import { describe, expect, it } from 'vitest'
import { estJpeg, MAX_DIRECT, preparerDirect, sansGps, tailleJpeg } from './jpegDirect'

// Faux JPEG : APP1 Exif (petit-boutiste) avec IFD0 = Orientation (6) + pointeur GPS ; bloc GPS = latitude (3 rationnels hors ligne) ;
// APP1 XMP ; SOF0 4032 × 3024 ; SOS.
function fauxJpeg(): { bytes: Uint8Array; latOff: number; gpsOff: number; xmpOff: number } {
  const tiff: number[] = []
  const u16 = (v: number) => [v & 0xff, v >> 8], u32 = (v: number) => [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >>> 24) & 0xff]
  // en-tête TIFF : II, 42, IFD0 à 8
  tiff.push(0x49, 0x49, ...u16(42), ...u32(8))
  // IFD0 : 2 entrées (8..)
  const gpsIfd = 8 + 2 + 2 * 12 + 4   // 38
  tiff.push(...u16(2))
  tiff.push(...u16(0x0112), ...u16(3), ...u32(1), ...u16(6), 0, 0)          // Orientation = 6
  tiff.push(...u16(0x8825), ...u16(4), ...u32(1), ...u32(gpsIfd))           // GPSInfo → 38
  tiff.push(...u32(0))
  // IFD GPS (38..) : 1 entrée latitude, 3 RATIONAL hors ligne
  const latData = gpsIfd + 2 + 12 + 4   // 56
  tiff.push(...u16(1))
  tiff.push(...u16(0x0002), ...u16(5), ...u32(3), ...u32(latData))
  tiff.push(...u32(0))
  for (const v of [48, 1, 51, 1, 30, 1]) tiff.push(...u32(v))   // 48° 51' 30"
  const exif = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff]
  const app1 = [0xff, 0xe1, ...[(exif.length + 2) >> 8, (exif.length + 2) & 0xff], ...exif]
  const xmpHead = [...'http://ns.adobe.com/xap/1.0/'].map((c) => c.charCodeAt(0)).concat(0)
  const xmpBody = [...'<exif:GPSLatitude>48,51N</exif:GPSLatitude>'].map((c) => c.charCodeAt(0))
  const xmp = [...xmpHead, ...xmpBody]
  const app1x = [0xff, 0xe1, (xmp.length + 2) >> 8, (xmp.length + 2) & 0xff, ...xmp]
  const sof = [0xff, 0xc0, 0, 17, 8, 3024 >> 8, 3024 & 0xff, 4032 >> 8, 4032 & 0xff, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]
  const sos = [0xff, 0xda, 0, 12, 3, 1, 0, 2, 0x11, 3, 0x11, 0, 0x3f, 0, 0x12, 0x34, 0xff, 0xd9]
  const all = [0xff, 0xd8, ...app1, ...app1x, ...sof, ...sos]
  const tiffStart = 2 + 4 + 6
  return { bytes: new Uint8Array(all), latOff: tiffStart + latData, gpsOff: tiffStart + gpsIfd, xmpOff: 2 + app1.length + 4 + xmpHead.length }
}

describe('envoi direct d’un JPEG (sans décodage)', () => {
  it('lit la taille dans l’en-tête', () => {
    const { bytes } = fauxJpeg()
    expect(estJpeg(bytes)).toBe(true)
    expect(tailleJpeg(bytes)).toEqual({ w: 4032, h: 3024 })
  })
  it('efface la position GPS et le XMP, garde l’orientation et l’image', () => {
    const { bytes, latOff, gpsOff, xmpOff } = fauxJpeg()
    const out = sansGps(bytes)
    expect(out.length).toBe(bytes.length)
    expect([...out.subarray(latOff, latOff + 24)].every((x) => x === 0)).toBe(true)   // latitude effacée
    expect(out[gpsOff]).toBe(0); expect(out[gpsOff + 1]).toBe(0)                          // bloc GPS vide
    expect(String.fromCharCode(...out.subarray(xmpOff, xmpOff + 20))).toBe(' '.repeat(20))  // XMP neutralisé
    const orientation = out.indexOf(0x12)   // tag 0x0112 (petit-boutiste : 12 01), valeur 6 conservée
    expect(out[orientation + 1]).toBe(0x01); expect(out[orientation + 8]).toBe(6)
    expect([...out.subarray(-18)]).toEqual([...bytes.subarray(-18)])                        // données d'image intactes
    expect(bytes[latOff]).toBe(48)                                                          // l'original n'est pas modifié
  })
  it('prépare l’envoi direct d’un petit JPEG ; refuse un PNG ou un fichier trop lourd', async () => {
    const { bytes } = fauxJpeg()
    const ok = await preparerDirect(new Blob([bytes.buffer as ArrayBuffer], { type: 'image/jpeg' }))
    expect(ok).toMatchObject({ w: 4032, h: 3024 })
    expect(ok!.jpeg.type).toBe('image/jpeg')
    expect(await preparerDirect(new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0])]))).toBeNull()
    expect(await preparerDirect({ size: MAX_DIRECT + 1 } as Blob)).toBeNull()
  })
})
