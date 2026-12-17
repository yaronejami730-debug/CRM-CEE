import { describe, expect, it } from 'vitest'
import {
  assessContrast,
  assessExposure,
  assessFlatness,
  assessGlare,
  assessPage,
  assessSharpness,
  boxBlur3,
  cropGrey,
  downscaleGrey,
  exposureStatus,
  PAGE_MESSAGE,
  quadHasGap,
  sampleGrey,
  SHARPNESS_BAD,
  SHARPNESS_WARN,
} from './quality'

/** Image grise synthétique : `fn(x, y)` donne la valeur 0..255. */
const grey = (w: number, h: number, fn: (x: number, y: number) => number): Uint8Array => {
  const out = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = Math.max(0, Math.min(255, Math.round(fn(x, y))))
  return out
}
/** Générateur pseudo-aléatoire déterministe (LCG) pour un bruit reproductible. */
const prng = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0
  return seed / 2 ** 32
}
/** Texte simulé : lignes de « lettres » sombres sur papier clair, bords nets. */
const text = (x: number, y: number) => ((y >> 3) % 3 === 0 && x % 7 < 3 ? 40 : 230)

describe('exposureStatus : sombre ou reflet, deux gestes différents', () => {
  it('manque de lumière sous 70 de moyenne', () => {
    expect(exposureStatus(assessExposure(grey(50, 50, () => 40)))).toBe('dark')
  })
  it('surexposition (moyenne > 245) ou plus d’un quart de pixels saturés → glare, pas dark', () => {
    expect(exposureStatus(assessExposure(grey(50, 50, () => 252)))).toBe('glare')
    expect(exposureStatus(assessExposure(grey(100, 100, (x) => (x < 30 ? 255 : 170))))).toBe('glare')
  })
  it('une page normalement éclairée ne dit rien', () => {
    expect(exposureStatus(assessExposure(grey(50, 50, () => 180)))).toBeNull()
  })
})

describe('assessGlare : part saturée et plus grand bloc', () => {
  it('une page claire sans reflet est ok', () => {
    expect(assessGlare(grey(200, 200, () => 200), 200, 200).level).toBe('ok')
  })
  it('un grand bloc blanc (fenêtre reflétée) est un défaut', () => {
    const r = assessGlare(grey(200, 200, (x, y) => (x < 100 && y < 100 ? 255 : 180)), 200, 200)
    expect(r.share).toBeCloseTo(0.25, 2)
    expect(r.block).toBeGreaterThan(0.06)
    expect(r.level).toBe('bad')
  })
  it('un petit bloc est un avertissement', () => {
    const r = assessGlare(grey(200, 200, (x, y) => (x < 48 && y < 48 ? 255 : 180)), 200, 200)
    expect(r.level).toBe('warn')
  })
  it('des pixels saturés épars (pas de bloc) comptent par leur part', () => {
    const r = assessGlare(grey(200, 200, (x, y) => ((x + y) % 7 === 0 ? 255 : 180)), 200, 200)
    expect(r.block).toBe(0)
    expect(r.share).toBeGreaterThan(0.12)
    expect(r.level).toBe('warn')
  })
})

describe('assessContrast', () => {
  it('une image unie n’a rien à lire', () => {
    expect(assessContrast(grey(20, 20, () => 120)).level).toBe('bad')
  })
  it('encre sur papier : ok', () => {
    const r = assessContrast(grey(20, 20, (x) => (x < 10 ? 100 : 200)))
    expect(r.stdev).toBeCloseTo(50, 6)
    expect(r.level).toBe('ok')
  })
})

describe('assessFlatness : l’image est-elle déjà le document ?', () => {
  it('papier jusqu’au bord, même avec du texte : « déjà plate »', () => {
    const r = assessFlatness(grey(400, 500, text), 400, 500)
    expect(r.borderMedian).toBeGreaterThanOrEqual(200)
    expect(r.darkShare).toBeGreaterThan(0.05)
    expect(r.uniformLight).toBe(true)
  })
  it('une table sombre autour de la feuille : non', () => {
    expect(assessFlatness(grey(400, 500, (x, y) => (x > 60 && x < 340 && y > 60 && y < 440 ? text(x, y) : 50)), 400, 500).uniformLight).toBe(false)
  })
  it('une table claire mais grise (moins de 200) : non', () => {
    expect(assessFlatness(grey(400, 500, (x, y) => (x > 60 && x < 340 && y > 60 && y < 440 ? text(x, y) : 190)), 400, 500).uniformLight).toBe(false)
  })
})

describe('sampleGrey et cropGrey', () => {
  it('sampleGrey garde un pixel sur `step`', () => {
    const rgba = new Uint8ClampedArray(4 * 4 * 4)
    for (let i = 0; i < 16; i++) rgba.set([i * 10, i * 10, i * 10, 255], i * 4)
    const s = sampleGrey(rgba, 4, 4, 2)
    expect([s.width, s.height]).toEqual([2, 2])
    expect(Array.from(s.grey)).toEqual([0, 20, 80, 100])
  })
  it('cropGrey découpe la boîte normalisée', () => {
    const g = grey(8, 8, (x, y) => y * 8 + x)
    const c = cropGrey(g, 8, 8, { x: 0.25, y: 0.25, width: 0.5, height: 0.5 })
    expect([c.width, c.height]).toEqual([4, 4])
    expect(c.grey[0]).toBe(2 * 8 + 2)
    expect(c.grey[15]).toBe(5 * 8 + 5)
  })
})

describe('quadHasGap : deux documents fusionnés', () => {
  const quad = { topLeft: { x: 0.1, y: 0.1 }, topRight: { x: 0.9, y: 0.1 }, bottomRight: { x: 0.9, y: 0.9 }, bottomLeft: { x: 0.1, y: 0.9 } }
  it('une bande de table au milieu du quadrilatère est vue', () => {
    expect(quadHasGap(grey(200, 200, (x) => (x >= 95 && x < 108 ? 40 : 220)), 200, 200, quad)).toBe(true)
  })
  it('une page pleine, même avec du texte, n’a pas de bande', () => {
    expect(quadHasGap(grey(200, 200, text), 200, 200, quad)).toBe(false)
  })
})

/**
 * Le chemin réel : une photo de téléphone (ici 1600 px) est réduite à ~400 px
 * avant la mesure ; le flou et le bruit sont ajoutés à pleine résolution,
 * comme sur le capteur.
 */
const FULL_W = 1600
const FULL_H = 1200
const bigText = (x: number, y: number) => ((y >> 5) % 3 === 0 && x % 28 < 12 ? 40 : 230)
/** Flou de bougé : flou en boîte séparable de rayon r, trois passes (≈ gaussien). */
const motionBlur = (g: Uint8Array, w: number, h: number, r: number): Uint8Array => {
  let cur = g
  for (let pass = 0; pass < 3; pass++) {
    const tmp = new Uint8Array(w * h)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let s = 0
        let n = 0
        for (let k = -r; k <= r; k++) {
          const xx = x + k
          if (xx >= 0 && xx < w) {
            s += cur[y * w + xx]!
            n++
          }
        }
        tmp[y * w + x] = s / n
      }
    const out = new Uint8Array(w * h)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let s = 0
        let n = 0
        for (let k = -r; k <= r; k++) {
          const yy = y + k
          if (yy >= 0 && yy < h) {
            s += tmp[yy * w + x]!
            n++
          }
        }
        out[y * w + x] = s / n
      }
    cur = out
  }
  return cur
}
const withNoise = (g: Uint8Array, amplitude: number, seed: number): Uint8Array => {
  const noise = prng(seed)
  return new Uint8Array(g.map((v) => Math.max(0, Math.min(255, v + (noise() - 0.5) * 2 * amplitude))))
}
const small = (g: Uint8Array) => downscaleGrey(g, FULL_W, FULL_H, 400)

describe('assessSharpness : robuste au bruit', () => {
  const sharpFull = grey(FULL_W, FULL_H, bigText)
  const blurFull = motionBlur(sharpFull, FULL_W, FULL_H, 8)
  const sharp = small(sharpFull)
  const blurred = small(blurFull)
  const noisyBlur = small(withNoise(blurFull, 22, 7))
  const noisySharp = small(withNoise(sharpFull, 26, 11))
  const score = (g: { grey: Uint8Array; width: number; height: number }) => assessSharpness(g.grey, g.width, g.height)

  it('texte net : ok ; flou de bougé : mauvais', () => {
    expect(score(sharp).level).toBe('ok')
    expect(score(blurred).level).toBe('bad')
  })
  it('le bruit ne fait pas passer un flou pour net', () => {
    const s = score(noisyBlur).score
    expect(s).toBeLessThan(SHARPNESS_WARN)
    expect(s).toBeLessThan(score(sharp).score)
  })
  it('du bruit sur un texte net reste net', () => {
    expect(score(noisySharp).score).toBeGreaterThanOrEqual(SHARPNESS_BAD)
  })
})

describe('assessPage : une seule pastille, la pire', () => {
  const W = 400
  const H = 283
  it('page nette, éclairée, assez grande : rien à dire', () => {
    const r = assessPage(grey(W, H, text), W, H, { kind: 'attestation', pageWidth: 1600 })
    expect(r.level).toBe('ok')
    expect(r.message).toBeNull()
  })
  it('page sombre : défaut, message « sombre »', () => {
    const r = assessPage(grey(W, H, (x, y) => text(x, y) * 0.25), W, H, { kind: 'attestation', pageWidth: 1600 })
    expect(r.level).toBe('bad')
    expect(r.message).toBe(PAGE_MESSAGE.dark)
  })
  it('page trop petite pour un avis d’impôt : avertissement puis défaut', () => {
    expect(assessPage(grey(W, H, text), W, H, { kind: 'carte_grise', pageWidth: 800 }).message).toBe(PAGE_MESSAGE.resolution_warn)
    expect(assessPage(grey(W, H, text), W, H, { kind: 'carte_grise', pageWidth: 500 }).message).toBe(PAGE_MESSAGE.resolution_bad)
    // Le seuil A4 est plus haut.
    expect(assessPage(grey(W, H, text), W, H, { kind: 'attestation', pageWidth: 1000 }).message).toBe(PAGE_MESSAGE.resolution_warn)
  })
  it('page floue : défaut mis en avant, même si elle est petite', () => {
    const b = small(motionBlur(grey(FULL_W, FULL_H, bigText), FULL_W, FULL_H, 8))
    const r = assessPage(b.grey, b.width, b.height, { kind: 'carte_grise', pageWidth: 500 })
    expect(r.level).toBe('bad')
    expect(r.message).toBe(PAGE_MESSAGE.blurry_bad)
  })
  it('boxBlur3 : moyenne 3×3, bords conservés', () => {
    const g = grey(5, 5, (x, y) => (x === 2 && y === 2 ? 90 : 0))
    const b = boxBlur3(g, 5, 5)
    expect(b[2 * 5 + 2]).toBe(10)
    expect(b[0]).toBe(0)
  })
  it('page presque vide : pas « floue », mais « peu lisible »', () => {
    const r = assessPage(grey(W, H, () => 215), W, H, { kind: 'attestation', pageWidth: 1600 })
    expect(r.message).toBe(PAGE_MESSAGE.contrast)
  })
})
