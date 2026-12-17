import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { PDFDocument, PDFPage } from 'pdf-lib'
import { fabriquerPack, imageVersJpeg, ordrePack, sortePiece, type PiecePack } from './packComptable'
import type { KindPiece } from './types'

// 16/12/2026 : pack comptable = page de garde + facture + dernière attestation + preuves, en un seul PDF.
const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'))
const JPG = new Uint8Array(readFileSync(process.cwd() + '/src/export/__fixtures__/photo.jpg'))
const ILLISIBLE = new TextEncoder().encode('pas un pdf du tout')

async function pdfDePages(n: number) {
  const d = await PDFDocument.create()
  for (let i = 0; i < n; i++) d.addPage([595, 842]).drawText(`page ${i + 1}`, { x: 50, y: 700 })
  return d.save()
}
async function rendu(o: Parameters<typeof fabriquerPack>[0]) {
  const drawn: string[] = []
  const dt = PDFPage.prototype.drawText
  const spy = vi.spyOn(PDFPage.prototype, 'drawText').mockImplementation(function (this: PDFPage, t: string, x?: Parameters<typeof dt>[1]) { drawn.push(t); return dt.call(this, t, x) })
  try {
    const b = await fabriquerPack(o)
    return { b, pdf: await PDFDocument.load(b), txt: drawn.join('\n') }
  } finally { spy.mockRestore() }
}

describe('pack comptable : fusion', () => {
  it('PDF de 2 pages + PNG + pièce illisible → page de garde + 2 + 1 + 1 pages', async () => {
    const pieces: PiecePack[] = [
      { nom: 'Facture du dossier F-2026-0042.pdf', mime: 'application/pdf', octets: await pdfDePages(2) },
      { nom: 'Signature du client.png', mime: 'image/png', octets: PNG },
      { nom: 'abime.pdf', mime: 'application/pdf', octets: ILLISIBLE },
    ]
    const { b, pdf, txt } = await rendu({ titre: 'Pack comptable – dossier D-26-0100', pieces })
    expect(new TextDecoder().decode(b.slice(0, 5))).toBe('%PDF-')
    expect(pdf.getPageCount()).toBe(1 + 2 + 1 + 1)
    expect(txt).toContain('PACK COMPTABLE – DOSSIER D-26-0100')
    expect(txt).toContain('3 pièces · 5 pages · généré le')
    expect(txt).toContain('pages 2 à 3')
    expect(txt).toContain('page 4')
    expect(txt).toContain('page 5 · non intégrable')
    expect(txt).toContain('Pièce non intégrable : abime.pdf')
    // la liste de la page de garde (dessinée en dernier, une fois les pages connues) suit l'ordre reçu
    const garde = txt.slice(txt.indexOf('PACK COMPTABLE'))
    const i1 = garde.indexOf('Facture du dossier F-2026-0042.pdf'), i2 = garde.indexOf('Signature du client.png'), i3 = garde.indexOf('abime.pdf')
    expect(i1).toBeGreaterThan(-1); expect(i2).toBeGreaterThan(i1); expect(i3).toBeGreaterThan(i2)
    expect(txt).not.toContain('?')
  })

  it('autre image (WebP) : convertie en JPEG si possible, sinon page « non intégrable »', async () => {
    const webp: PiecePack = { nom: 'capture.webp', mime: 'image/webp', octets: new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]) }
    const conv = vi.fn(async () => JPG)
    const ok = await rendu({ titre: 'Pack', pieces: [webp], versJpeg: conv })
    expect(conv).toHaveBeenCalledWith(webp.octets, 'image/webp')
    expect(ok.pdf.getPageCount()).toBe(2)
    expect(ok.txt).not.toContain('non intégrable')
    const ko = await rendu({ titre: 'Pack', pieces: [webp], versJpeg: async () => null })
    expect(ko.pdf.getPageCount()).toBe(2)
    expect(ko.txt).toContain('Pièce non intégrable : capture.webp')
    // sans conversion fournie, hors navigateur : imageVersJpeg rend null
    const nu = await rendu({ titre: 'Pack', pieces: [webp] })
    expect(nu.txt).toContain('Pièce non intégrable : capture.webp')
  })

  it('le type MIME peut mentir : les octets décident (PNG annoncé JPEG, JPEG annoncé PDF)', async () => {
    const { pdf, txt } = await rendu({ titre: 'Pack', pieces: [
      { nom: 'a.jpg', mime: 'image/jpeg', octets: PNG },
      { nom: 'b.pdf', mime: 'application/pdf', octets: JPG },
      { nom: 'c.txt', mime: 'text/plain', octets: new TextEncoder().encode('bonjour') },
    ] })
    expect(pdf.getPageCount()).toBe(4)
    expect(txt).not.toContain('non intégrable : a.jpg')
    expect(txt).not.toContain('non intégrable : b.pdf')
    expect(txt).toContain('Pièce non intégrable : c.txt')
  })

  it('image large : page A4 paysage ; beaucoup de pièces : la page de garde reste sur une page', async () => {
    const large = await rendu({ titre: 'Pack', pieces: [{ nom: 'photo.jpg', mime: 'image/jpeg', octets: JPG }] })
    const { width, height } = large.pdf.getPage(1).getSize()
    expect(Math.round(Math.max(width, height))).toBe(842)
    expect(Math.round(Math.min(width, height))).toBe(595)
    const beaucoup = Array.from({ length: 60 }, (_, i) => ({ nom: `preuve-${i + 1}.png`, mime: 'image/png', octets: PNG }))
    const r = await rendu({ titre: 'Pack', pieces: beaucoup })
    expect(r.pdf.getPageCount()).toBe(61)
    expect(r.txt).toMatch(/… et \d+ autres pièces \(pages suivantes\)/)
  })

  it('sortePiece et imageVersJpeg hors navigateur', async () => {
    expect(sortePiece(PNG, '')).toBe('png')
    expect(sortePiece(JPG, 'image/png')).toBe('jpeg')
    expect(sortePiece(new TextEncoder().encode('\n\n%PDF-1.7'), '')).toBe('pdf')
    expect(sortePiece(new Uint8Array([1, 2, 3]), 'image/heic')).toBe('image')
    expect(sortePiece(new Uint8Array([1, 2, 3]), 'application/zip')).toBe('autre')
    expect(await imageVersJpeg(PNG, 'image/png')).toBeNull()
  })
})

describe('pack comptable : ordre', () => {
  const p = (id: string, kind: KindPiece, created_at: string, version: number | null = null) => ({ id, kind, version, created_at })
  it('facture du dossier, DERNIÈRE attestation seulement, puis les preuves par date croissante', () => {
    const r = ordrePack([
      p('cap', 'capture', '2026-12-14T10:00:00Z'),
      p('att1', 'attestation', '2026-12-10T10:00:00Z', 1),
      p('fa', 'facture_achat', '2026-12-12T10:00:00Z'),
      p('att3', 'attestation', '2026-12-15T10:00:00Z', 3),
      p('fd', 'facture_dossier', '2026-12-16T10:00:00Z'),
      p('sig', 'signature', '2026-12-11T10:00:00Z'),
      p('att2', 'attestation', '2026-12-13T10:00:00Z', 2),
    ])
    expect(r.map((x) => x.id)).toEqual(['fd', 'att3', 'sig', 'fa', 'cap'])
  })
  it('sans facture ni attestation : preuves par date ; liste vide : vide', () => {
    expect(ordrePack([p('b', 'avis_virement', '2026-12-12T00:00:00Z'), p('a', 'message_iban', '2026-12-11T00:00:00Z')]).map((x) => x.id)).toEqual(['a', 'b'])
    expect(ordrePack([])).toEqual([])
  })
})
