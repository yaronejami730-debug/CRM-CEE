import type { Fix } from './geo'

export interface StampInfo { when: Date; fix: Fix | null; plaque: string; numero: string; etape: string }

// maxSide : plus grand côté de la version incrustée (l'original n'est jamais réduit). 0 = taille d'origine.
export const STAMP_MAX_SIDE = 2400
export interface StampOptions { gps?: boolean; maxSide?: number }
export const stampLines = (i: StampInfo, o: StampOptions = {}) => [
  `${i.when.toLocaleDateString('fr-FR')} ${i.when.toLocaleTimeString('fr-FR')}`,
  ...(o.gps === false ? [] : [i.fix ? `GPS ${i.fix.lat.toFixed(5)}, ${i.fix.lng.toFixed(5)}${Number.isFinite(i.fix.accuracy) ? ` (±${Math.round(i.fix.accuracy)} m)` : ' (EXIF)'}` : 'GPS non disponible']),
  `${i.plaque} · ${i.numero}`,
  i.etape,
]

// Version incrustée : l'original n'est jamais modifié, on dessine sur une copie.
// Version incrustée : l'original n'est jamais modifié, on dessine sur une copie. gps:false = variante « calibreur » (sans position).
// Le canvas ré-encode l'image : l'EXIF (dont le GPS de l'appareil) n'est jamais recopié.
export async function stampImage(original: Blob, info: StampInfo, opts: StampOptions = {}): Promise<{ blob: Blob; width: number; height: number }> {
  const bmp = await createImageBitmap(original)
  const max = opts.maxSide ?? STAMP_MAX_SIDE
  const k = max > 0 ? Math.min(1, max / Math.max(bmp.width, bmp.height)) : 1
  const c = document.createElement('canvas')
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k)
  const ctx = c.getContext('2d')!
  ctx.drawImage(bmp, 0, 0, c.width, c.height)
  const fs = Math.max(16, Math.round(c.width / 38))
  const all = stampLines(info, opts), cut = opts.gps === false ? 1 : 2
  const lines = [all.slice(0, cut).join('  |  '), all.slice(cut).join('  |  ')]
  const h = fs * 2 * 1.5 + fs * 0.6
  ctx.fillStyle = 'rgba(0,0,0,.72)'
  ctx.fillRect(0, c.height - h, c.width, h)
  ctx.fillStyle = '#fff'; ctx.font = `600 ${fs}px system-ui, sans-serif`; ctx.textBaseline = 'top'
  lines.forEach((l, i) => ctx.fillText(l, fs * 0.5, c.height - h + fs * 0.3 + i * fs * 1.5, c.width - fs))
  const width = bmp.width, height = bmp.height   // dimensions de l'original
  bmp.close()
  const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/jpeg', 0.85))
  return { blob, width, height }
}
