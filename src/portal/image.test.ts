import { describe, expect, it, vi } from 'vitest'
import { DECODE_MESSAGE, DecodeError, decodeScaled, type DecodeDeps, type Decoded } from './image'

/**
 * L'aiguillage du décodage, sans navigateur : les trois primitives (décodage
 * natif, <img>, canvas) sont injectées et simulées.
 */
const drawn: { w: number; h: number; fills: string[]; images: unknown[] }[] = []
const fakeCanvas = (w: number, h: number, failDraw = false) => {
  const rec = { w, h, fills: [] as string[], images: [] as unknown[] }
  drawn.push(rec)
  const ctx = {
    fillStyle: '',
    fillRect: () => rec.fills.push(ctx.fillStyle),
    drawImage: (img: unknown) => {
      if (failDraw) throw new Error('mémoire')
      rec.images.push(img)
    },
  }
  return { width: w, height: h, getContext: () => ctx } as unknown as HTMLCanvasElement
}
const decoded = (width: number, height: number, close?: () => void): Decoded => ({ source: { tag: `${width}x${height}` } as unknown as CanvasImageSource, width, height, close })
const file = new Blob(['x'])

const deps = (o: Partial<DecodeDeps> & { failDraw?: boolean } = {}): DecodeDeps => ({
  bitmap: o.bitmap ?? (() => Promise.reject(new Error('format'))),
  image: o.image ?? (() => Promise.reject(new Error('format'))),
  canvas: o.canvas ?? ((w, h) => fakeCanvas(w, h, o.failDraw)),
})

describe('decodeScaled', () => {
  it('lecture par <img> d’abord (photothèque iPhone 48 Mpx : jamais de décodage natif en pleine taille)', async () => {
    const bitmap = vi.fn(() => Promise.resolve(decoded(8064, 6048)))
    const c = await decodeScaled(file, 2400, deps({ image: () => Promise.resolve(decoded(8064, 6048)), bitmap }))
    expect([c.width, c.height]).toEqual([2400, 1800])
    expect(bitmap).not.toHaveBeenCalled()
    expect(drawn[drawn.length - 1]?.fills).toEqual(['#fff'])
    expect(drawn[drawn.length - 1]?.images).toHaveLength(1)
  })
  it('<img> en échec : décodage natif, bitmap libéré', async () => {
    const close = vi.fn()
    const c = await decodeScaled(file, 2400, deps({ bitmap: () => Promise.resolve(decoded(4000, 3000, close)) }))
    expect([c.width, c.height]).toEqual([2400, 1800])
    expect(close).toHaveBeenCalledOnce()
  })
  it('<img> et natif en échec : format illisible', async () => {
    await expect(decodeScaled(file, 2400, deps())).rejects.toMatchObject({ reason: 'unreadable', message: DECODE_MESSAGE.unreadable })
  })
  it('très grande photo lue mais dessin impossible : trop lourde', async () => {
    const err = await decodeScaled(file, 2400, deps({ image: () => Promise.resolve(decoded(12000, 9000)), failDraw: true })).catch((e) => e)
    expect(err).toBeInstanceOf(DecodeError)
    expect((err as DecodeError).reason).toBe('too_large')
    expect((err as DecodeError).message).toBe(DECODE_MESSAGE.too_large)
  })
  it('petite image lue mais dessin impossible : illisible (le format est en cause, pas la mémoire)', async () => {
    await expect(decodeScaled(file, 2400, deps({ image: () => Promise.resolve(decoded(100, 100)), failDraw: true }))).rejects.toMatchObject({ reason: 'unreadable' })
  })
  it('une petite image n’est pas agrandie', async () => {
    const c = await decodeScaled(file, 2400, deps({ image: () => Promise.resolve(decoded(640, 480)) }))
    expect([c.width, c.height]).toEqual([640, 480])
  })
})
