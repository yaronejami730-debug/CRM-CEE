import { afterEach, describe, expect, it, vi } from 'vitest'
import { PDFDocument, PDFPage } from 'pdf-lib'
import { EMPTY_SOCIETE } from '../documents/pdfKit'
import { chiffrer } from './chiffrage'
import { buildDevisEbauchePdf, remiseFranchise, texteMentionAvantage, type DevisEbaucheInput } from './pdfDevisEbauche'
import type { Instantane, PieceRow } from '../cadeaux/types'
import { SAISIE_VIDE } from '../cadeaux/attestation'

// 16/12/2026 (propriétaire) : franchise offerte = ligne « Remise commerciale (franchise offerte) » chiffrée, déduite du total ;
// mention de l'avantage remis seulement si l'option des réglages « cadeaux » est allumée et qu'une attestation existe.
const prix = { prixHT: 100, source: 'facture' as const, detail: 'facture', releves: 1 }
const ch = chiffrer({ vitrage: 'pare_brise', vitrageLibelle: 'Pare-brise', prix, eurocodes: ['2436AGNMV'], accessoires: [], calibrage: true, technicienHT: 100, reseauHT: 0, autresHT: 0, recetteReelleHT: null, sidexaHT: null })
const base: DevisEbaucheInput = { numero: 'D-1', client: 'Mme Test', vehicule: 'Renault Clio', plaque: null, vin: null, prix, ch }
const eur = (n: number) => `${n.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`.replace(/[  ]/g, ' ')
const r2 = (n: number) => Math.round(n * 100) / 100

/** Textes réellement dessinés dans le PDF, dans l'ordre */
async function dessine(x: DevisEbaucheInput): Promise<{ textes: string[]; octets: Uint8Array }> {
  const textes: string[] = []
  const dt = PDFPage.prototype.drawText
  const espion = vi.spyOn(PDFPage.prototype, 'drawText').mockImplementation(function (this: PDFPage, t: string, o?: Parameters<typeof dt>[1]) { textes.push(t); return dt.call(this, t, o) })
  const octets = await buildDevisEbauchePdf(x, EMPTY_SOCIETE, new Date('2026-12-16T12:00:00Z'))
  espion.mockRestore()
  return { textes, octets }
}
/** Montants de la ligne qui suit un libellé (colonnes Plancher HT et Proposé HT) */
const apres = (textes: string[], libelle: string, n = 2) => { const i = textes.indexOf(libelle); return i < 0 ? null : textes.slice(i + 1, i + 1 + n) }

afterEach(() => { vi.restoreAllMocks() })

describe('ébauche de devis : remise « franchise offerte »', () => {
  it('remiseFranchise : TTC saisi, HT à 20 % ; rien si 0, négatif ou absent', () => {
    expect(remiseFranchise(150)).toEqual({ ttc: 150, ht: 125 })
    expect(remiseFranchise(100)).toEqual({ ttc: 100, ht: 83.33 })
    for (const v of [0, -10, null, undefined, Number.NaN]) expect(remiseFranchise(v)).toBeNull()
  })

  it('sans franchise offerte : pas de ligne de remise, totaux inchangés', async () => {
    for (const f of [undefined, 0]) {
      const { textes, octets } = await dessine({ ...base, franchiseOfferteTTC: f })
      expect(new TextDecoder().decode(octets.slice(0, 5))).toBe('%PDF-')
      expect(textes.some((t) => /Remise commerciale/.test(t))).toBe(false)
      expect(apres(textes, 'Total HT')).toEqual([eur(ch.venteBasseHT!), eur(ch.venteHauteHT!)])
      expect(apres(textes, 'Total TTC')).toEqual([eur(r2(ch.venteBasseHT! * 1.2)), eur(r2(ch.venteHauteHT! * 1.2))])
    }
  })

  it('franchise offerte de 150 € TTC : ligne chiffrée –125,00 € HT, total diminué d’autant', async () => {
    const { textes, octets } = await dessine({ ...base, franchiseOfferteTTC: 150 })
    expect((await PDFDocument.load(octets)).getPageCount()).toBeGreaterThanOrEqual(1)
    expect(apres(textes, 'Remise commerciale (franchise offerte)')).toEqual([`–${eur(125)}`, `–${eur(125)}`])
    expect(textes.some((t) => t.includes(`–${eur(150)} TTC`))).toBe(true)
    const bas = r2(ch.venteBasseHT! - 125), haut = r2(ch.venteHauteHT! - 125)
    expect(apres(textes, 'Total HT après remise')).toEqual([eur(bas), eur(haut)])
    expect(apres(textes, 'Total TTC')).toEqual([eur(r2(bas * 1.2)), eur(r2(haut * 1.2))])
    // le TTC baisse exactement de la franchise offerte
    expect(r2(r2(ch.venteHauteHT! * 1.2) - r2(haut * 1.2))).toBe(150)
    expect(textes).not.toContain('Total HT')
  })

  it('jamais les mots interdits dans l’ébauche, même avec remise et mention', async () => {
    const { textes } = await dessine({ ...base, franchiseOfferteTTC: 150, mentionAvantage: 'Avantage commercial remis au client : Chèque cadeau de 50,00 € TTC' })
    expect(textes.join(' ')).not.toMatch(/marge|bénéfice|chiffre d.affaires/i)
  })
})

describe('ébauche de devis : mention de l’avantage remis', () => {
  const saisie = { ...SAISIE_VIDE, type: 'cheque' as const, valeur: 50, emetteur: 'Cadhoc', numero: '123', dateRemise: '2026-12-16' }
  const piece = (o: Partial<PieceRow>): Pick<PieceRow, 'kind' | 'version' | 'instantane'> => ({ kind: 'attestation', version: 1, instantane: { saisie } as Instantane, ...o })
  const avantage = { saisie }

  it('option allumée + attestation : la mention est écrite', () => {
    expect(texteMentionAvantage({ reglages: { mentionDevis: true }, avantage, pieces: [piece({})] }))
      .toBe('Avantage commercial remis au client : Chèque cadeau de 50,00 € TTC')
  })
  it('valeur et type pris dans la DERNIÈRE version de l’attestation ; virement sans « (exceptionnel) »', () => {
    const v2 = { ...saisie, type: 'virement' as const, valeur: 80 }
    const t = texteMentionAvantage({ reglages: { mentionDevis: true }, avantage, pieces: [piece({}), piece({ version: 2, instantane: { saisie: v2 } as Instantane })] })
    expect(t?.replace(/[  ]/g, ' ')).toBe('Avantage commercial remis au client : Virement bancaire de 80,00 € TTC')
  })
  it('option éteinte, pas d’avantage, ou pas d’attestation (preuves seules) : aucune mention', () => {
    expect(texteMentionAvantage({ reglages: { mentionDevis: false }, avantage, pieces: [piece({})] })).toBeNull()
    expect(texteMentionAvantage({ reglages: { mentionDevis: true }, avantage: null, pieces: [piece({})] })).toBeNull()
    expect(texteMentionAvantage({ reglages: { mentionDevis: true }, avantage, pieces: [piece({ kind: 'signature', version: null, instantane: null })] })).toBeNull()
    expect(texteMentionAvantage({ reglages: { mentionDevis: true }, avantage, pieces: [] })).toBeNull()
  })
  it('dans le PDF : présente seulement quand elle est fournie', async () => {
    const m = texteMentionAvantage({ reglages: { mentionDevis: true }, avantage, pieces: [piece({})] })!
    const avec = await dessine({ ...base, mentionAvantage: m })
    expect(avec.textes.some((t) => t.startsWith('Avantage commercial remis au client : Chèque cadeau de 50,00 € TTC'))).toBe(true)
    // la mention n'est pas chiffrée : les totaux ne bougent pas
    expect(apres(avec.textes, 'Total HT')).toEqual([eur(ch.venteBasseHT!), eur(ch.venteHauteHT!)])
    const eteinte = texteMentionAvantage({ reglages: { mentionDevis: false }, avantage, pieces: [piece({})] })
    const sans = await dessine({ ...base, mentionAvantage: eteinte })
    expect(sans.textes.some((t) => /Avantage commercial/.test(t))).toBe(false)
    // option éteinte : PDF identique à l'ébauche sans mention (mêmes textes)
    expect(sans.textes).toEqual((await dessine(base)).textes)
  })
})
