import { describe, expect, it } from 'vitest'
import { controleDepot, erreurDepot, estSlotDepot, MAX_DEPOT } from '../../supabase/functions/_shared/depot-piece'

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])
const PDF = new TextEncoder().encode('%PDF-1.7 ...')

describe('pièce ajoutée par le bureau (CRM et lien /saisie)', () => {
  it('pièces acceptées : avis d’impôt, attestation, trois photos du vitrage', () => {
    expect(['cl_carte_grise', 'cl_memo_assurance', 'cl_bris_1', 'cl_bris_2', 'cl_bris_3'].every(estSlotDepot)).toBe(true)
    expect(estSlotDepot('cl_vin')).toBe(false)
    expect(estSlotDepot('../photos')).toBe(false)
    expect(estSlotDepot(null)).toBe(false)
  })
  it('photo ou PDF pour l’avis d’impôt et l’attestation, photo seulement pour le vitrage', () => {
    expect(controleDepot('cl_carte_grise', 'image/jpeg', JPEG)).toBeNull()
    expect(controleDepot('cl_memo_assurance', 'application/pdf', PDF)).toBeNull()
    expect(controleDepot('cl_bris_1', 'image/jpeg', JPEG)).toBeNull()
    expect(controleDepot('cl_bris_1', 'application/pdf', PDF)?.status).toBe(400)
  })
  it('le contenu est vérifié, pas seulement le type annoncé', () => {
    expect(controleDepot('cl_carte_grise', 'image/jpeg', PDF)?.status).toBe(415)
    expect(controleDepot('cl_carte_grise', 'application/pdf', JPEG)?.status).toBe(415)
    expect(controleDepot('cl_carte_grise', 'image/png', JPEG)?.status).toBe(415)
    expect(controleDepot('cl_carte_grise', 'text/html', new TextEncoder().encode('<script>'))?.status).toBe(415)
  })
  it('fichier vide, trop gros ou pièce inconnue : refusé', () => {
    expect(controleDepot('cl_carte_grise', 'image/jpeg', new Uint8Array())?.status).toBe(400)
    expect(controleDepot('cl_carte_grise', 'image/jpeg', new Uint8Array(MAX_DEPOT + 1))?.status).toBe(413)
    expect(controleDepot('cl_vin', 'image/jpeg', JPEG)?.status).toBe(400)
  })
  it('messages de la base traduits pour l’équipe', () => {
    expect(erreurDepot('Dossier clôturé')).toMatch(/clôturé/)
    expect(erreurDepot('Trop de documents pour cette pièce')).toMatch(/déjà 4 fichiers/)
    expect(erreurDepot('Trop de photos pour cette pièce')).toMatch(/déjà 4 fichiers/)
    expect(erreurDepot('')).toMatch(/Réessayez/)
  })
})
