import { describe, expect, it } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import { checkPdfBytes, checkPdfFile, hasEncryptDictionary, imageMime, PDF_MESSAGE } from './pdfCheck'

const bytes = (s: string) => new TextEncoder().encode(s)
/** Un PDF minimal écrit à la main, avec ou sans dictionnaire de chiffrement dans le trailer. */
const handPdf = (trailerExtra = '') =>
  bytes(
    `%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\n` +
      `trailer << /Root 1 0 R ${trailerExtra} >>\n%%EOF\n`,
  )

describe('checkPdfBytes', () => {
  it('un PDF généré (pdf-lib) passe', async () => {
    const doc = await PDFDocument.create()
    doc.addPage([200, 200])
    const pdf = await doc.save()
    expect(checkPdfBytes(pdf)).toEqual({ kind: 'pdf' })
  })
  it('un PDF protégé par mot de passe (/Encrypt) est refusé', () => {
    expect(checkPdfBytes(handPdf('/Encrypt 5 0 R'))).toEqual({ kind: 'encrypted' })
    expect(checkPdfBytes(handPdf('/Encrypt<</Filter/Standard>>'))).toEqual({ kind: 'encrypted' })
  })
  it('« /EncryptMetadata » seul n’est pas un chiffrement', () => {
    expect(hasEncryptDictionary(bytes('%PDF-1.4 /EncryptMetadata true'))).toBe(false)
    expect(checkPdfBytes(handPdf('/EncryptMetadata true'))).toEqual({ kind: 'pdf' })
  })
  it('une image renommée en .pdf est reconnue comme image', () => {
    expect(checkPdfBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]))).toEqual({ kind: 'image', mime: 'image/jpeg' })
    expect(checkPdfBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toEqual({ kind: 'image', mime: 'image/png' })
    expect(imageMime(bytes('RIFF....WEBPVP8 '))).toBe('image/webp')
    expect(imageMime(bytes('\u0000\u0000\u0000\u0018ftypheic'))).toBe('image/heic')
  })
  it('autre chose (texte, ZIP) n’est pas un PDF lisible', () => {
    expect(checkPdfBytes(bytes('Bonjour, ceci est un fichier texte un peu long'))).toEqual({ kind: 'not_pdf' })
    expect(checkPdfBytes(bytes('PK\u0003\u0004 archive zip ........'))).toEqual({ kind: 'not_pdf' })
    expect(checkPdfBytes(new Uint8Array(0))).toEqual({ kind: 'not_pdf' })
  })
  it('les messages sont en français et proposent la photo', () => {
    expect(PDF_MESSAGE.encrypted).toMatch(/mot de passe/)
    expect(PDF_MESSAGE.not_pdf).toMatch(/photographiez/)
  })
  it('checkPdfFile lit un Blob', async () => {
    expect(await checkPdfFile(new Blob([handPdf('/Encrypt 5 0 R')]))).toEqual({ kind: 'encrypted' })
  })
})
