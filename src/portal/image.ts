// Le client choisit une photo (appareil ou galerie) : on la ré-encode en JPEG réduit. Cela uniformise le format (HEIC, PNG…) et retire
// l'EXIF (dont la position GPS de l'appareil du client, inutile et sensible).
export const MAX_SIDE = 2400
export const fitSize = (w: number, h: number, max = MAX_SIDE) => { const k = Math.min(1, max / Math.max(w, h)); return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) } }

/** Pourquoi une photo n'a pas pu être décodée : format inconnu, ou trop lourde pour la mémoire du téléphone. */
export type DecodeFailure = 'unreadable' | 'too_large'
export class DecodeError extends Error {
  constructor(public readonly reason: DecodeFailure) {
    super(DECODE_MESSAGE[reason])
    this.name = 'DecodeError'
  }
}
export const DECODE_MESSAGE: Record<DecodeFailure, string> = {
  unreadable: 'Cette photo ne peut pas être lue. Choisissez-la depuis la galerie, ou prenez-la avec l’appareil photo.',
  too_large: 'Photo trop lourde pour le téléphone. Prenez-la directement avec l’appareil photo, ou choisissez une capture d’écran de la photo.',
}

/** Une image décodée, prête à être dessinée, avec sa taille. */
export interface Decoded { source: CanvasImageSource; width: number; height: number; close?: () => void }

/** Les primitives du navigateur, injectables pour les tests (Node n'a ni createImageBitmap ni <img>). */
export interface DecodeDeps {
  /** Décodage natif, orientation EXIF appliquée ; rejette si le format est inconnu ou la mémoire manque. */
  bitmap: (file: Blob) => Promise<Decoded>
  /** Décodage par <img> : plus tolérant en mémoire (Safari sous-échantillonne les très grandes images). Rejette si le format est inconnu. */
  image: (file: Blob) => Promise<Decoded>
  /** Un canvas vide de la taille demandée ; lève si le navigateur refuse (trop grand pour la mémoire). */
  canvas: (w: number, h: number) => HTMLCanvasElement
}

const browserDeps: DecodeDeps = {
  bitmap: async (file) => {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions)
    return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() }
  },
  image: (file) => new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => { URL.revokeObjectURL(url); img.naturalWidth ? resolve({ source: img, width: img.naturalWidth, height: img.naturalHeight }) : reject(new Error('image vide')) }
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('format illisible')) }
    img.src = url
  }),
  canvas: (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c },
}

/**
 * Décode une photo en une copie ≤ `maxEdge` px, orientation appliquée, fond blanc (un PNG transparent ne devient pas noir en JPEG).
 * 22/11/2026 : on lit d'abord par <img>, puis le natif (createImageBitmap) seulement si <img> échoue. Avant, le natif passait en premier :
 * sur une photo de photothèque iPhone (48 Mpx), il décodait l'image entière (~200 Mo) et Safari rechargeait la page sans prévenir :
 * la photo choisie était perdue. <img> laisse Safari sous-échantillonner, et seule la copie réduite (≤ 2400 px) est dessinée.
 * Les deux lectures échouent : format illisible. Lecture possible mais dessin impossible : trop lourde pour la mémoire du téléphone.
 */
export async function decodeScaled(file: Blob, maxEdge = MAX_SIDE, deps: DecodeDeps = browserDeps): Promise<HTMLCanvasElement> {
  let decoded: Decoded | null = null
  try { decoded = await deps.image(file) } catch { /* format que <img> ne lit pas : essai natif */ }
  if (!decoded) {
    try { decoded = await deps.bitmap(file) } catch { throw new DecodeError('unreadable') }
  }
  try {
    const { w, h } = fitSize(decoded.width, decoded.height, maxEdge)
    const c = deps.canvas(w, h)
    const g = c.getContext('2d')
    if (!g) throw new Error('canvas')
    g.fillStyle = '#fff'
    g.fillRect(0, 0, w, h)
    g.drawImage(decoded.source, 0, 0, w, h)
    return c
  } catch {
    throw new DecodeError(Math.max(decoded.width, decoded.height) > 4000 ? 'too_large' : 'unreadable')
  } finally {
    decoded.close?.()
  }
}

export async function toJpeg(file: Blob): Promise<Blob> {
  const c = await decodeScaled(file)
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.85))
  if (!blob) throw new Error('Cette photo ne peut pas être traitée. Réessayez.')
  return blob
}
