import { getFix, type Fix } from '../lib/geo'
import { readExif } from '../lib/exif'

// fixSource : d'où vient la position (navigateur, sinon lecture de l'EXIF) ; captureMode : appareil photo ou galerie
export interface Captured { blob: Blob; deviceTime: Date; fix: Fix | null; hasExif: boolean; captureMode?: 'camera' | 'galerie'; fixSource?: 'navigateur' | 'exif' | null }

const exifFix = (g: { lat: number; lng: number } | null): Fix | null => (g ? { lat: g.lat, lng: g.lng, accuracy: Number.NaN } : null)

// JPEG obligatoire (le stockage refuse le reste) : une image d'un autre format est convertie, si le navigateur sait la lire
async function asJpeg(f: Blob): Promise<Blob> {
  if (f.type === 'image/jpeg') return f
  const bmp = await createImageBitmap(f)
  const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height
  c.getContext('2d')!.drawImage(bmp, 0, 0); bmp.close()
  return new Promise<Blob>((r, j) => c.toBlob((b) => (b ? r(b) : j(new Error('conversion'))), 'image/jpeg', 0.95))
}

/**
 * Ouvre directement l'appareil photo du téléphone (photo brute, aucune surcouche, aucune demande d'autorisation de la caméra à chaque photo).
 * À appeler DIRECTEMENT depuis le clic de l'utilisateur (sans attendre avant), sinon le navigateur refuse de l'ouvrir.
 * galerie : autorise aussi le choix d'une photo existante (jamais pour une photo obligatoire, sauf réglage du modèle). Renvoie null si annulé.
 */
export function pickPhoto(galerie = false): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'; input.accept = 'image/*'
    if (!galerie) input.setAttribute('capture', 'environment')   // caméra arrière directement
    input.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0'
    let done = false
    const finish = (f: File | null) => { if (done) return; done = true; window.removeEventListener('focus', onFocus); input.remove(); resolve(f) }
    // annulation : événement « cancel » ; à défaut (anciens navigateurs), retour sur la page sans fichier choisi
    const onFocus = () => setTimeout(() => { if (!input.files?.length) finish(null) }, 1500)
    input.addEventListener('change', () => finish(input.files?.[0] ?? null))
    input.addEventListener('cancel', () => finish(null))
    document.body.appendChild(input)
    window.addEventListener('focus', onFocus)
    input.click()
  })
}

/** Photo choisie → preuves (heure, position navigateur ou EXIF, mode de capture). */
export async function capturedFromFile(file: File, galerie = false): Promise<Captured> {
  const deviceTime = new Date()
  const ex = await readExif(file).catch(() => ({ gps: null, date: null }))
  let blob: Blob
  try { blob = await asJpeg(file) } catch { throw new Error('Image illisible. Reprends la photo.') }
  const hasExif = file.type === 'image/jpeg' && (!!ex.gps || !!ex.date)
  if (galerie) {
    const fix = exifFix(ex.gps)   // la position actuelle de l'appareil n'est pas celle de la photo : EXIF seulement
    return { blob, deviceTime: ex.date ?? new Date(file.lastModified || Date.now()), fix, hasExif, captureMode: 'galerie', fixSource: fix ? 'exif' : null }
  }
  let fix = await getFix(3000), fixSource: Captured['fixSource'] = fix ? 'navigateur' : null
  if (!fix) { fix = exifFix(ex.gps); if (fix) fixSource = 'exif' }
  return { blob, deviceTime, fix, hasExif, captureMode: 'camera', fixSource }
}
