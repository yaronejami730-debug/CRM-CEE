import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PDFDocument, PDFPage } from 'pdf-lib'
import { buildAttestationPdf, dateCourte, dateEnLettres, eur, masquerIban } from './pdfAttestation'
import { SAISIE_VIDE, type SaisieAvantage } from './attestation'
import { ibanValide } from './iban'
import { SOCIETE_ATTESTATION, type Instantane } from './types'

// 16/12/2026 : attestation de remise d'un avantage commercial (une page A4, DA rouge, jamais d'IBAN complet).
const IBAN = 'FR7630006000011234567890189'
const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'))

const saisie = (o: Partial<SaisieAvantage>): SaisieAvantage => ({
  ...SAISIE_VIDE, valeur: 30, dateRemise: '2026-12-16', civilite: 'Mme', adresse: '12 rue de l’Église, 75019 Paris', factureNumero: 'F-2026-0042', factureDate: '2026-12-10', ...o,
})
const base = (o: Partial<SaisieAvantage>, x: Partial<Instantane> = {}): Instantane => ({
  saisie: saisie(o),
  client: { prenom: 'Éloïse', nom: 'Dupont' },
  dossier: { numero: 'D-26-0100', marque: 'Renault', modele: 'Clio', plaque: 'AB-123-CD', dateIntervention: '2026-12-09' },
  conditions: { version: '2', date: '2026-12-01', url: 'https://exemple.fr/conditions' },
  signataire: { nom: 'Jean Martin', qualite: 'Président' },
  societe: SOCIETE_ATTESTATION,
  signatureClient: false, signatureSociete: false,
  genereLe: '2026-12-16T20:10:00Z',
  ...x,
})

/** Texte réellement dessiné (même méthode que exportService.test.ts) */
async function rendu(x: Instantane, images: Parameters<typeof buildAttestationPdf>[1] = {}, meta?: { version?: number }) {
  const drawn: string[] = []
  const dt = PDFPage.prototype.drawText
  const spy = vi.spyOn(PDFPage.prototype, 'drawText').mockImplementation(function (this: PDFPage, t: string, o?: Parameters<typeof dt>[1]) { drawn.push(t); return dt.call(this, t, o) })
  try {
    const b = await buildAttestationPdf(x, images, meta)
    const pdf = await PDFDocument.load(b)
    return { b, pdf, txt: drawn.join('\n'), drawn }
  } finally { spy.mockRestore() }
}

afterEach(() => { vi.unstubAllGlobals() })

describe('attestation : formats', () => {
  it('montants et dates à la française', () => {
    expect(eur(30)).toBe('30,00 €')
    expect(eur(1234.5)).toBe('1 234,50 €')
    expect(eur(null)).toBe('—')
    expect(dateCourte('2026-12-09')).toBe('09/12/2026')
    expect(dateCourte('')).toBe('—')
    expect(dateEnLettres('2026-12-16')).toBe('16 décembre 2026')
    expect(dateEnLettres('2026-08-01')).toBe('1er août 2026')
    expect(dateEnLettres('2026-02-31')).toBe('')
  })
  it('un IBAN complet glissé dans un texte libre est masqué', () => {
    expect(ibanValide(IBAN)).toBe(true)
    expect(masquerIban(`réf ${IBAN} merci`)).toBe('réf …0189 merci')
    expect(masquerIban('réf FR76 3000 6000 0112 3456 7890 189')).toBe('réf …0189')
    expect(masquerIban('commande AB12 3456 7890 1234')).toBe('commande AB12 3456 7890 1234') // pas un IBAN valide : inchangé
  })
})

describe('attestation : PDF', () => {
  it('chèque cadeau : une page A4, contenu du cahier, sans phrase non vérifiable', async () => {
    const { b, pdf, txt } = await rendu(base({ type: 'cheque', emetteur: 'Cadhoc', numero: 'CH-7781' }), {}, { version: 3 })
    expect(new TextDecoder().decode(b.slice(0, 5))).toBe('%PDF-')
    expect(pdf.getPageCount()).toBe(1)
    const { width, height } = pdf.getPage(0).getSize()
    expect([Math.round(width), Math.round(height)]).toEqual([595, 842])
    for (const attendu of [
      'ATTESTATION DE REMISE D’UN AVANTAGE COMMERCIAL',
      'EXPRESS PARE BRISE – SASU – 14 rue Delesseux, 75019 Paris – SIREN 131 644 130 – RCS Paris',
      'D-26-0100', 'n° F-2026-0042 du 10/12/2026', 'Renault Clio', 'AB-123-CD', '09/12/2026',
      'Mme Éloïse Dupont', 'demeurant 12 rue de l’Église', '(conditions version 2 du 01/12/2026) :',
      'un chèque cadeau de 30,00 € TTC (Cadhoc, n° CH-7781)', 'un cadeau', 'un virement bancaire',
      'Fait à Paris, le 16 décembre 2026.', 'Pour EXPRESS PARE BRISE', 'Jean Martin, Président', 'Signature et cachet',
      'Bon pour réception – le client', 'Version 3 · générée le 16/12/2026 à 21:10',
    ]) expect(txt.replace(/\n/g, ' '), attendu).toContain(attendu)
    expect(txt).not.toMatch(/sans incidence/i)
    expect(txt).not.toContain('?')   // aucun caractère remplacé par clean()
    expect(txt).not.toContain('IBAN')
  })

  it('virement : montant en lettres, IBAN se terminant par 0189, référence par défaut, jamais l’IBAN complet', async () => {
    const { pdf, txt } = await rendu(base({ type: 'virement', valeur: 200, titulaire: 'Éloïse Dupont', ibanFin: '0189', ibanEnregistre: true, confirmeDirigeant: true }))
    expect(pdf.getPageCount()).toBe(1)
    const t = txt.replace(/\n/g, ' ')
    expect(t).toContain('un virement bancaire de 200,00 € (deux cents euros)')
    expect(t).toContain('IBAN se terminant par 0189')
    expect(t).toContain('référence Offre commerciale – dossier n° D-26-0100 – facture n° F-2026-0042')
    expect(t).toContain('un chèque cadeau')
    expect(t).not.toContain('chèque cadeau de')
    expect(txt.replace(/\s/g, '')).not.toContain(IBAN)
    expect(txt).not.toContain('?')
  })

  it('IBAN complet dans les champs (référence, fin d’IBAN) : jamais imprimé', async () => {
    const { txt } = await rendu(base({ type: 'virement', valeur: 50, ibanFin: IBAN, refVirement: `virement vers ${IBAN}` }))
    expect(txt.replace(/\s/g, '')).not.toContain(IBAN)
    expect(txt.replace(/\s/g, '')).not.toContain('30006000011234567890')
    expect(txt.replace(/\n/g, ' ')).toContain('IBAN se terminant par 0189')
  })

  it('cadeau physique, sans civilité, sans version de conditions : pas de parenthèse', async () => {
    const { txt } = await rendu(base({ type: 'objet', designation: 'Dashcam Nextbase 322GW', civilite: '' }, { conditions: { version: '', date: '2026-12-01', url: '' } }))
    const t = txt.replace(/\n/g, ' ')
    expect(t).toContain('le cadeau suivant : Dashcam Nextbase 322GW, valeur 30,00 € TTC')
    expect(t).toContain('remis à Éloïse Dupont, demeurant')
    expect(t).not.toContain('conditions version')
    expect(t).toContain('offre commerciale :')
  })

  it('conditions sans date : « (conditions version v) » ; signataire sans nom : qualité seule', async () => {
    const { txt } = await rendu(base({ type: 'objet', designation: 'Casque' }, { conditions: { version: '1.2', date: '', url: '' }, signataire: { nom: '', qualite: 'Gérant' } }))
    const t = txt.replace(/\n/g, ' ')
    expect(t).toContain('(conditions version 1.2) :')
    expect(txt.split('\n')).toContain('Gérant')
  })

  it('champs de 300 caractères : toujours une seule page, coupés avec « … »', async () => {
    const long = (m: string) => `${m} `.repeat(300).slice(0, 300)
    const sansEspace = 'X'.repeat(300)
    for (const s of [
      base({ type: 'objet', designation: long('Désignation très longue'), adresse: long('Adresse interminable'), civilite: 'M.' },
        { societe: long(SOCIETE_ATTESTATION), client: { prenom: long('Prénom'), nom: long('Nom') }, signataire: { nom: long('Signataire'), qualite: long('Qualité') } }),
      base({ type: 'cheque', emetteur: long('Émetteur'), numero: sansEspace, adresse: sansEspace, factureNumero: sansEspace },
        { dossier: { numero: sansEspace, marque: long('Marque'), modele: long('Modèle'), plaque: sansEspace, dateIntervention: long('date') }, conditions: { version: sansEspace, date: '2026-12-01', url: '' } }),
      base({ type: 'virement', valeur: 999999.99, ibanFin: '0189', refVirement: long('Référence') }),
    ]) {
      const { pdf, txt } = await rendu(s, { signatureClient: PNG, signatureSociete: PNG }, { version: 12 })
      expect(pdf.getPageCount()).toBe(1)
      expect(txt).toContain('…')
      expect(txt).toContain('Fait à Paris, le 16 décembre 2026.')
      expect(txt).toContain('Bon pour réception – le client')
    }
  })

  it('images de signature : le cadre vide « Signature et cachet » disparaît ; image illisible : cadre vide', async () => {
    const avec = await rendu(base({ type: 'cheque', emetteur: 'Cadhoc', numero: '1' }), { signatureClient: PNG, signatureSociete: PNG })
    expect(avec.txt).not.toContain('Signature et cachet')
    const jpg = new Uint8Array(readFileSync(process.cwd() + '/src/export/__fixtures__/photo.jpg'))
    const j = await rendu(base({ type: 'cheque', emetteur: 'Cadhoc', numero: '1' }), { signatureSociete: jpg })
    expect(j.txt).not.toContain('Signature et cachet')
    const casse = await rendu(base({ type: 'cheque', emetteur: 'Cadhoc', numero: '1' }), { signatureSociete: new Uint8Array([1, 2, 3, 4]) })
    expect(casse.pdf.getPageCount()).toBe(1)
    expect(casse.txt).toContain('Signature et cachet')
  })

  it('avec le logo (chargé comme dans le navigateur) : toujours une page, pas de nom en texte', async () => {
    const logo = readFileSync(process.cwd() + '/public/logo-couleur.png')
    vi.stubGlobal('fetch', async () => new Response(logo))
    const { pdf, txt } = await rendu(base({ type: 'cheque', emetteur: 'Cadhoc', numero: '1' }))
    expect(pdf.getPageCount()).toBe(1)
    expect(txt).not.toContain('EXPRESS PARE-BRISE')
  })

  it('caractères spéciaux : tabulations, retours, emoji et contrôles ne cassent pas le PDF', async () => {
    const { pdf, txt } = await rendu(base({ type: 'objet', designation: 'Montre\tconnectée\r\n« Œuvre » – 2 € ✓', adresse: 'rue\u0007 du Moulin' }))
    expect(pdf.getPageCount()).toBe(1)
    expect(txt).toContain('Montre connectée « Œuvre » – 2 € ?')   // ✓ hors WinAnsi : remplacé, sans erreur
    expect(txt.replace(/\n/g, ' ')).toContain('demeurant rue du Moulin')
  })
})
