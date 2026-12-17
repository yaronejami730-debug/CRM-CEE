// Envoi direct d'une photo JPEG, SANS la décoder (22/11/2026).
// Pourquoi : dans le navigateur intégré de Gmail (iPhone), décoder une photo de photothèque en pleine résolution dépasse la mémoire
// permise : la page se recharge en silence et la photo est perdue (« rien ne se passe »). Une photo JPEG de taille raisonnable part
// donc telle quelle. La vie privée est respectée : la position GPS (bloc EXIF GPS) et le bloc XMP sont effacés directement dans les
// octets du fichier. L'orientation EXIF est gardée : la photo s'affiche à l'endroit.

/** Taille maximale envoyée telle quelle (le serveur accepte 8 Mo) ; au-delà, on passe par la réduction classique. */
export const MAX_DIRECT = 7.5 * 1024 * 1024

export const estJpeg = (b: Uint8Array) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff

/** Largeur et hauteur lues dans l'en-tête (marqueur SOF), sans décoder l'image ; null si introuvable. */
export function tailleJpeg(b: Uint8Array): { w: number; h: number } | null {
  let i = 2
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null
    const m = b[i + 1]!
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue }
    const len = (b[i + 2]! << 8) | b[i + 3]!
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: (b[i + 5]! << 8) | b[i + 6]!, w: (b[i + 7]! << 8) | b[i + 8]! }
    if (m === 0xda) return null
    i += 2 + len
  }
  return null
}

/** Copie du JPEG avec la position GPS effacée (bloc GPS vidé) et le XMP neutralisé. Le reste de l'image est inchangé. */
export function sansGps(src: Uint8Array): Uint8Array {
  const b = new Uint8Array(src)
  let i = 2
  while (i + 4 < b.length && b[i] === 0xff) {
    const m = b[i + 1]!
    if (m === 0xda || m === 0xd9) break   // début des données d'image : plus de métadonnées après
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue }
    const len = (b[i + 2]! << 8) | b[i + 3]!, debut = i + 4, fin = i + 2 + len
    if (fin > b.length) break
    if (m === 0xe1) {
      const tete = String.fromCharCode(...b.subarray(debut, Math.min(debut + 29, fin)))
      if (tete.startsWith('Exif\0\0')) effacerGps(b, debut + 6, fin)
      else if (tete.startsWith('http://ns.adobe.com/xap/1.0/')) b.fill(0x20, debut + 29, fin)   // XMP (peut répéter la position) : rempli d'espaces
    }
    i = fin
  }
  return b
}

const TAILLE_TYPE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8]
function effacerGps(b: Uint8Array, tiff: number, fin: number) {
  if (tiff + 8 > fin) return
  const le = b[tiff] === 0x49   // « II » = petit-boutiste, « MM » = gros-boutiste
  const u16 = (o: number) => (le ? b[o]! | (b[o + 1]! << 8) : (b[o]! << 8) | b[o + 1]!)
  const u32 = (o: number) => (le ? (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0 : ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0)
  const ifd0 = tiff + u32(tiff + 4)
  if (ifd0 + 2 > fin) return
  const n = u16(ifd0)
  for (let k = 0; k < n; k++) {
    const e = ifd0 + 2 + k * 12
    if (e + 12 > fin) return
    if (u16(e) !== 0x8825) continue   // GPSInfo
    const gps = tiff + u32(e + 8)
    if (gps + 2 > fin) return
    const g = u16(gps)
    for (let j = 0; j < g; j++) {
      const ge = gps + 2 + j * 12
      if (ge + 12 > fin) break
      const taille = (TAILLE_TYPE[u16(ge + 2)] ?? 1) * u32(ge + 4)
      if (taille > 4) { const o = tiff + u32(ge + 8); if (o >= tiff && o + taille <= fin) b.fill(0, o, o + taille) }
      b.fill(0, ge, ge + 12)
    }
    b[gps] = 0; b[gps + 1] = 0   // bloc GPS désormais vide
    return
  }
}

/** Photo prête à partir telle quelle (JPEG ≤ MAX_DIRECT, GPS effacé), ou null : il faut alors la réduire par le décodage classique. */
export async function preparerDirect(file: Blob): Promise<{ jpeg: Blob; w: number; h: number } | null> {
  if (file.size > MAX_DIRECT || file.size < 4) return null
  const b = new Uint8Array(await file.arrayBuffer())
  if (!estJpeg(b)) return null
  const t = tailleJpeg(b)
  return { jpeg: new Blob([sansGps(b).buffer as ArrayBuffer], { type: 'image/jpeg' }), w: t?.w ?? 0, h: t?.h ?? 0 }
}
