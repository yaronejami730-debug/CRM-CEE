import { toJpeg } from '../portal/image'
import { preparerDirect } from '../portal/jpegDirect'
import { checkPdfFile, PDF_MESSAGE } from '../portal/pdfCheck'

// Pièce ajoutée par le bureau (avis d’impôt, attestation, photo du vitrage) : mêmes contrôles et même préparation que sur le lien du client.
export const MAX_PIECE = 8 * 1024 * 1024
export const ACCEPT_PIECE = { doc: 'image/*,application/pdf,.pdf,.heic,.heif', photo: 'image/*,.heic,.heif' } as const

/** Fichier prêt à partir : un JPEG (photo réduite, position GPS effacée) ou le PDF tel quel. Lève une erreur à afficher telle quelle. */
export async function preparerPiece(file: File, pdfPermis: boolean): Promise<Blob> {
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
    const v = await checkPdfFile(file)
    if (v.kind === 'encrypted' || v.kind === 'not_pdf') throw new Error(PDF_MESSAGE[v.kind])
    if (v.kind === 'pdf') {
      if (!pdfPermis) throw new Error('Pour cette pièce, il faut une photo (pas un PDF).')
      if (file.size > MAX_PIECE) throw new Error('PDF trop volumineux (8 Mo maximum).')
      return new Blob([file], { type: 'application/pdf' })
    }
  }
  const direct = await preparerDirect(file)
  const jpeg = direct ? direct.jpeg : await toJpeg(file).catch(() => { throw new Error('Cette image ne peut pas être lue. Essayez une autre photo ou un PDF.') })
  if (jpeg.size > MAX_PIECE) throw new Error('Photo trop volumineuse (8 Mo maximum).')
  return jpeg
}
