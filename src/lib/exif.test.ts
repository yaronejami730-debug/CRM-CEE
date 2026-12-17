import { describe, expect, it } from 'vitest'
import { parseExif } from './exif'

// JPEG minimal avec un bloc EXIF (little-endian) contenant GPS et DateTimeOriginal.
function jpeg(o: { lat?: [number, string]; lng?: [number, string]; date?: string } = {}): ArrayBuffer {
  const b: number[] = []
  // TIFF construit à la main : IFD0 (2 entrées : Exif, GPS) à l'offset 8
  const T: number[] = []
  const put = (a: number[]) => T.push(...a)
  const w16 = (n: number) => [n & 255, n >> 8], w32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255]
  const hasGps = !!(o.lat && o.lng), hasDate = !!o.date
  const n0 = (hasDate ? 1 : 0) + (hasGps ? 1 : 0)
  const ifd0 = 8, exifIfd = ifd0 + 2 + n0 * 12 + 4, exifLen = hasDate ? 2 + 12 + 4 : 0
  const dateOff = exifIfd + exifLen, dateLen = hasDate ? 20 : 0
  const gpsIfd = dateOff + dateLen, gpsEntries = hasGps ? 4 : 0, gpsLen = hasGps ? 2 + gpsEntries * 12 + 4 : 0
  const latOff = gpsIfd + gpsLen, lngOff = latOff + 24
  put([0x49, 0x49, 0x2a, 0, ...w32(8)])
  put(w16(n0))
  if (hasDate) put([...w16(0x8769), ...w16(4), ...w32(1), ...w32(exifIfd)])
  if (hasGps) put([...w16(0x8825), ...w16(4), ...w32(1), ...w32(gpsIfd)])
  put(w32(0))
  if (hasDate) { put(w16(1)); put([...w16(0x9003), ...w16(2), ...w32(20), ...w32(dateOff)]); put(w32(0)); put([...[...o.date!].map((c) => c.charCodeAt(0)), 0]) }
  const dms = (deg: number) => { const d = Math.floor(deg), m = Math.floor((deg - d) * 60), s = ((deg - d) * 60 - m) * 60; return [[d, 1], [m, 1], [Math.round(s * 1000), 1000]] }
  if (hasGps) {
    put(w16(4))
    put([...w16(1), ...w16(2), ...w32(2), ...[...o.lat![1]].map((c) => c.charCodeAt(0)), 0, 0, 0])
    put([...w16(2), ...w16(5), ...w32(3), ...w32(latOff)])
    put([...w16(3), ...w16(2), ...w32(2), ...[...o.lng![1]].map((c) => c.charCodeAt(0)), 0, 0, 0])
    put([...w16(4), ...w16(5), ...w32(3), ...w32(lngOff)])
    put(w32(0))
    for (const deg of [o.lat![0], o.lng![0]]) for (const [n, d] of dms(deg)) put([...w32(n), ...w32(d)])
  }
  b.push(0xff, 0xd8, 0xff, 0xe1); const len = 2 + 6 + T.length; b.push(len >> 8, len & 255)
  b.push(0x45, 0x78, 0x69, 0x66, 0, 0, ...T)
  b.push(0xff, 0xda, 0, 2)
  return new Uint8Array(b).buffer
}

describe('lecture EXIF', () => {
  it('lit la position GPS (nord / est) et la date de prise de vue', () => {
    const r = parseExif(jpeg({ lat: [48.8566, 'N'], lng: [2.3522, 'E'], date: '2026:10:20 14:05:09' }))
    expect(r.gps!.lat).toBeCloseTo(48.8566, 3); expect(r.gps!.lng).toBeCloseTo(2.3522, 3)
    expect(r.date).toEqual(new Date(2026, 9, 20, 14, 5, 9))
  })
  it('hémisphères sud et ouest : coordonnées négatives', () => {
    const r = parseExif(jpeg({ lat: [33.9, 'S'], lng: [18.4, 'W'] }))
    expect(r.gps!.lat).toBeCloseTo(-33.9, 2); expect(r.gps!.lng).toBeCloseTo(-18.4, 2)
  })
  it('sans GPS : rien (jamais d\'erreur)', () => {
    expect(parseExif(jpeg({ date: '2026:10:20 14:05:09' })).gps).toBeNull()
    expect(parseExif(new Uint8Array([1, 2, 3]).buffer)).toEqual({ gps: null, date: null })
    expect(parseExif(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 4, 0x45]).buffer)).toEqual({ gps: null, date: null })
  })
  it('position 0,0 (appareil sans GPS) ignorée', () => {
    expect(parseExif(jpeg({ lat: [0, 'N'], lng: [0, 'E'] })).gps).toBeNull()
  })
})
