// Lecture minimale de l'EXIF d'un JPEG : position GPS et date de prise de vue. Sert de repli quand le navigateur ne donne pas de position,
// et pour les images venant de la galerie. Aucune dépendance ; toute donnée illisible donne simplement « rien » (jamais d'erreur).
export interface ExifInfo { gps: { lat: number; lng: number } | null; date: Date | null }

const EMPTY: ExifInfo = { gps: null, date: null }

export function parseExif(buf: ArrayBuffer): ExifInfo {
  try {
    const v = new DataView(buf)
    if (v.byteLength < 12 || v.getUint16(0) !== 0xffd8) return EMPTY
    let o = 2
    while (o + 4 < v.byteLength) {
      if (v.getUint8(o) !== 0xff) return EMPTY
      const marker = v.getUint8(o + 1), len = v.getUint16(o + 2)
      if (marker === 0xe1 && v.getUint32(o + 4) === 0x45786966) return readTiff(v, o + 10, Math.min(v.byteLength, o + 2 + len))
      if (marker === 0xda) return EMPTY   // début des données image : plus d'EXIF après
      o += 2 + len
    }
  } catch { /* fichier tronqué ou étrange */ }
  return EMPTY
}

function readTiff(v: DataView, t: number, end: number): ExifInfo {
  const le = v.getUint16(t) === 0x4949
  const u16 = (p: number) => v.getUint16(p, le), u32 = (p: number) => v.getUint32(p, le)
  if (u16(t + 2) !== 0x2a) return EMPTY
  const ifd = (off: number) => {   // tag → position de l'entrée
    const out = new Map<number, number>(); const p = t + off
    if (p + 2 > end) return out
    const n = u16(p)
    for (let i = 0; i < n && p + 2 + i * 12 + 12 <= end; i++) out.set(u16(p + 2 + i * 12), p + 2 + i * 12)
    return out
  }
  const text = (e: number) => {
    const n = u32(e + 4), p = n <= 4 ? e + 8 : t + u32(e + 8); let s = ''
    for (let i = 0; i < n; i++) { const c = v.getUint8(p + i); if (c === 0) break; s += String.fromCharCode(c) }
    return s
  }
  const rationals = (e: number) => {
    const n = u32(e + 4), p = t + u32(e + 8), out: number[] = []
    for (let i = 0; i < n; i++) { const d = u32(p + i * 8 + 4); out.push(d ? u32(p + i * 8) / d : 0) }
    return out
  }
  const ifd0 = ifd(u32(t + 4))
  let date: Date | null = null
  const exifPtr = ifd0.get(0x8769)
  if (exifPtr !== undefined) {
    const dt = ifd(u32(exifPtr + 8)).get(0x9003)   // DateTimeOriginal « AAAA:MM:JJ HH:MM:SS » (heure locale de l'appareil)
    const m = dt !== undefined ? /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(text(dt)) : null
    if (m) date = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])
  }
  let gps: ExifInfo['gps'] = null
  const gpsPtr = ifd0.get(0x8825)
  if (gpsPtr !== undefined) {
    const g = ifd(u32(gpsPtr + 8))
    const la = g.get(2), lo = g.get(4), lar = g.get(1), lor = g.get(3)
    if (la !== undefined && lo !== undefined && lar !== undefined && lor !== undefined) {
      const deg = (e: number) => { const [d = 0, m = 0, s = 0] = rationals(e); return d + m / 60 + s / 3600 }
      const lat = deg(la) * (text(lar).startsWith('S') ? -1 : 1), lng = deg(lo) * (text(lor).startsWith('W') ? -1 : 1)
      if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat !== 0 || lng !== 0)) gps = { lat, lng }
    }
  }
  return { gps, date }
}

export async function readExif(blob: Blob): Promise<ExifInfo> {
  try { return parseExif(await blob.slice(0, 256 * 1024).arrayBuffer()) } catch { return EMPTY }
}
