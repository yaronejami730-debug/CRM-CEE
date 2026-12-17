import { describe, expect, it } from 'vitest'
import { champsManquants, conditionsAffichees, elementsFiges, empreinteSaisie, jointeARemplacer, libelleVirement, lireSaisie, pastille, pastilleBloc, PREUVES_VIDES, preuvesManquantes,
  SAISIE_VIDE, signatureClientImprimable, TEXTE_A_REGENERER, type SaisieAvantage } from './attestation'
import { REGLAGES_CADEAUX_DEFAUT, type ReglagesCadeaux } from './types'

const base = (x: Partial<SaisieAvantage>): SaisieAvantage => ({ ...SAISIE_VIDE, valeur: 30, dateRemise: '2026-12-16', adresse: '1 rue de Paris, 75001 Paris', ...x })

describe('champsManquants', () => {
  it('rien de choisi : type et valeur demandés ; la date de remise n’est plus bloquante (posée à la génération, 17/12/2026)', () => {
    expect(champsManquants(SAISIE_VIDE, { nomClient: 'Martin' })).toEqual(['Type d’avantage', 'Valeur TTC', 'Adresse du client'])
    expect(champsManquants(base({ type: 'objet', designation: 'iPad', dateRemise: '' }), { nomClient: 'Martin' })).toEqual([])
  })
  it('chèque cadeau : émetteur et numéro', () => {
    expect(champsManquants(base({ type: 'cheque' }), { nomClient: 'Martin' })).toEqual(['Émetteur du chèque cadeau', 'Numéro du chèque cadeau'])
    expect(champsManquants(base({ type: 'cheque', emetteur: 'Illicado', numero: 'A123' }), { nomClient: 'Martin' })).toEqual([])
  })
  it('cadeau physique : désignation', () => {
    expect(champsManquants(base({ type: 'objet' }), { nomClient: 'Martin' })).toEqual(['Désignation du cadeau (marque, modèle)'])
  })
  it('virement : titulaire, IBAN enregistré, validation du dirigeant, référence du virement ou n° de facture', () => {
    expect(champsManquants(base({ type: 'virement' }), { nomClient: 'Martin' })).toEqual(['Titulaire du compte', 'IBAN enregistré', 'Validation du dirigeant', 'Référence du virement ou n° de facture'])
    expect(champsManquants(base({ type: 'virement', titulaire: 'X' }), { nomClient: 'Martin', ibanSaisi: 'FR76 1234' })).toContain('IBAN valide')
    const pret = base({ type: 'virement', titulaire: 'X', ibanEnregistre: true, confirmeDirigeant: true })
    expect(champsManquants(pret, { nomClient: 'Martin' })).toEqual(['Référence du virement ou n° de facture'])
    expect(champsManquants({ ...pret, refVirement: '  ' }, { nomClient: 'Martin' })).toEqual(['Référence du virement ou n° de facture'])
    expect(champsManquants({ ...pret, factureNumero: 'F2026-118' }, { nomClient: 'Martin' })).toEqual([])
    expect(champsManquants({ ...pret, refVirement: 'VIR-889' }, { nomClient: 'Martin' })).toEqual([])
  })
  it('chèque ou objet : la référence du virement n’est jamais demandée', () => {
    expect(champsManquants(base({ type: 'objet', designation: 'iPad' }), { nomClient: 'Martin' })).toEqual([])
  })
  it('valeur nulle ou négative refusée ; client sans nom signalé', () => {
    expect(champsManquants(base({ type: 'objet', designation: 'iPad', valeur: 0 }), { nomClient: 'B' })).toEqual(['Valeur TTC'])
    expect(champsManquants(base({ type: 'objet', designation: 'iPad' }), { nomClient: ' ' })).toEqual(['Nom du client (fiche du dossier)'])
  })
})

describe('preuves et pastille', () => {
  it('gris sans attestation, quel que soit l’état des preuves', () => {
    expect(pastille(false, 'cheque', { ...PREUVES_VIDES, signature: true, factureAchat: true })).toBe('gris')
    expect(pastille(true, null, PREUVES_VIDES)).toBe('gris')
  })
  it('chèque / objet : signature OU capture, ET facture d’achat', () => {
    expect(pastille(true, 'cheque', PREUVES_VIDES)).toBe('orange')
    expect(pastille(true, 'cheque', { ...PREUVES_VIDES, signature: true })).toBe('orange')
    expect(pastille(true, 'objet', { ...PREUVES_VIDES, capture: true, factureAchat: true })).toBe('vert')
    expect(pastille(true, 'cheque', { ...PREUVES_VIDES, signature: true, factureAchat: true })).toBe('vert')
    expect(preuvesManquantes('objet', { ...PREUVES_VIDES, factureAchat: true })).toEqual(['Signature du client à l’écran ou capture d’un message du client'])
  })
  it('virement : avis de virement ET message IBAN ; la signature ne suffit pas', () => {
    expect(pastille(true, 'virement', { ...PREUVES_VIDES, signature: true, factureAchat: true })).toBe('orange')
    expect(pastille(true, 'virement', { ...PREUVES_VIDES, avisVirement: true })).toBe('orange')
    expect(pastille(true, 'virement', { ...PREUVES_VIDES, avisVirement: true, messageIban: true })).toBe('vert')
  })
})

describe('divers', () => {
  it('libellé du virement', () => {
    expect(libelleVirement('D-26-0043', 'F2026-118')).toBe('Offre commerciale – dossier n° D-26-0043 – facture n° F2026-118')
    expect(libelleVirement(null, '')).toBe('Offre commerciale – dossier n° ? – facture n° ?')
  })
  it('lireSaisie : forme inconnue nettoyée, IBAN complet jamais gardé', () => {
    const s = lireSaisie({ type: 'especes', valeur: -3, ibanFin: 'FR7630006000011234567890189', dateRemise: '16/12/2026', confirmeDirigeant: 'oui', civilite: 'Dr', factureDate: 'hier' })
    expect(s).toEqual({ ...SAISIE_VIDE, ibanFin: '0189' })
    expect(lireSaisie(null)).toEqual(SAISIE_VIDE)
    expect(lireSaisie({ type: 'objet', valeur: 29.999 }).valeur).toBe(30)
  })
  it('empreinte : change si un champ imprimé change, pas sur la case du dirigeant', () => {
    const a = base({ type: 'cheque', emetteur: 'Illicado', numero: '1' })
    expect(empreinteSaisie(a)).toBe(empreinteSaisie({ ...a, confirmeDirigeant: true }))
    expect(empreinteSaisie(a)).not.toBe(empreinteSaisie({ ...a, numero: '2' }))
    expect(empreinteSaisie(a, { facture: 'F1' })).not.toBe(empreinteSaisie(a, { facture: 'F2' }))
  })
  it('empreinte (17/12/2026) : seulement ce qui est imprimé pour le type choisi', () => {
    // le titulaire n'est jamais imprimé
    const v = base({ type: 'virement', titulaire: 'Dupond', ibanFin: '0189', ibanEnregistre: true, refVirement: 'R1' })
    expect(empreinteSaisie(v)).toBe(empreinteSaisie({ ...v, titulaire: 'Dupont' }))
    expect(empreinteSaisie(v)).not.toBe(empreinteSaisie({ ...v, ibanFin: '0190' }))
    expect(empreinteSaisie(v)).not.toBe(empreinteSaisie({ ...v, refVirement: 'R2' }))
    expect(empreinteSaisie(v)).toBe(empreinteSaisie({ ...v, emetteur: 'Illicado', numero: '9', designation: 'iPad' }))
    // émetteur et numéro : chèque seulement ; désignation : objet seulement
    const c = base({ type: 'cheque', emetteur: 'Illicado', numero: '1' })
    expect(empreinteSaisie(c)).toBe(empreinteSaisie({ ...c, designation: 'iPad', ibanFin: '0189', refVirement: 'R', titulaire: 'X' }))
    const o = base({ type: 'objet', designation: 'iPad' })
    expect(empreinteSaisie(o)).toBe(empreinteSaisie({ ...o, emetteur: 'Illicado', numero: '1' }))
    expect(empreinteSaisie(o)).not.toBe(empreinteSaisie({ ...o, designation: 'iPad Air' }))
    // champs imprimés pour tous les types
    expect(empreinteSaisie(o)).not.toBe(empreinteSaisie({ ...o, dateRemise: '2026-12-17' }))
    expect(empreinteSaisie(o)).not.toBe(empreinteSaisie({ ...o, factureNumero: 'F9' }))
  })
})

describe('pastille du bloc (17/12/2026)', () => {
  const complet = { ...PREUVES_VIDES, signature: true, factureAchat: true }
  it('version existante mais saisie changée : orange « attestation à régénérer », même avec des preuves complètes', () => {
    expect(pastilleBloc({ attestation: true, aJour: false, type: 'cheque', preuves: complet })).toEqual({ couleur: 'orange', texte: TEXTE_A_REGENERER })
    expect(TEXTE_A_REGENERER).toBe('Attestation à régénérer')
  })
  it('à jour : pastille habituelle', () => {
    expect(pastilleBloc({ attestation: true, aJour: true, type: 'cheque', preuves: complet })).toEqual({ couleur: 'vert', texte: 'Complet' })
    expect(pastilleBloc({ attestation: true, aJour: true, type: 'cheque', preuves: PREUVES_VIDES })).toEqual({ couleur: 'orange', texte: 'Attestation sans preuve complète' })
    expect(pastilleBloc({ attestation: false, aJour: false, type: 'cheque', preuves: complet })).toEqual({ couleur: 'gris', texte: 'Pas d’attestation' })
  })
})

type P = { kind: string; created_at: string; version: number | null; joint_document_id: string | null; instantane: { saisie: SaisieAvantage; signatureClient: boolean } | null }
const sig = (t: string): P => ({ kind: 'signature', created_at: t, version: null, joint_document_id: null, instantane: null })
const att = (v: number, t: string, saisie: SaisieAvantage, signee: boolean, joint: string | null = null): P => ({ kind: 'attestation', created_at: t, version: v, joint_document_id: joint, instantane: { saisie, signatureClient: signee } })

describe('signature du client imprimée (17/12/2026)', () => {
  const s50 = base({ type: 'cheque', emetteur: 'Illicado', numero: '1', valeur: 50 })
  const s80 = { ...s50, valeur: 80 }
  it('aucune signature : rien à imprimer', () => {
    expect(signatureClientImprimable([att(1, '2026-12-16T10:00:00Z', s50, false)], s50)).toMatchObject({ sig: null, imprimable: false })
  })
  it('signature sans version depuis : la prochaine version la porte (c’est celle que le client signe)', () => {
    const ps = [att(1, '2026-12-16T10:00:00Z', s50, false), sig('2026-12-16T11:00:00Z')]
    expect(signatureClientImprimable(ps, s50)).toMatchObject({ imprimable: true, signee: null })
    expect(signatureClientImprimable(ps, s50).sig).toBe(ps[1])
  })
  it('valeur changée après la version signée : plus imprimée (nouvelle signature nécessaire)', () => {
    const ps = [att(1, '2026-12-16T10:00:00Z', s50, false), sig('2026-12-16T11:00:00Z'), att(2, '2026-12-16T11:00:01Z', s50, true)]
    expect(signatureClientImprimable(ps, s50)).toMatchObject({ imprimable: true, signee: ps[2] })
    expect(signatureClientImprimable(ps, s80).imprimable).toBe(false)
    expect(signatureClientImprimable(ps, { ...s50, type: 'objet', designation: 'iPad' }).imprimable).toBe(false)
    // une v3 non signée (80 €) ne change pas la référence : revenir à 50 € rend la signature de nouveau imprimable
    const ps3 = [...ps, att(3, '2026-12-16T12:00:00Z', s80, false)]
    expect(signatureClientImprimable(ps3, s80).imprimable).toBe(false)
    expect(signatureClientImprimable(ps3, s50).imprimable).toBe(true)
  })
  it('ce qui n’est pas imprimé ne compte pas (titulaire, case du dirigeant)', () => {
    const ps = [sig('2026-12-16T11:00:00Z'), att(1, '2026-12-16T11:00:01Z', s50, true)]
    expect(signatureClientImprimable(ps, { ...s50, titulaire: 'X', confirmeDirigeant: true }).imprimable).toBe(true)
  })
  it('nouvelle signature : la référence devient la version qui suit celle-ci', () => {
    const ps = [sig('2026-12-16T11:00:00Z'), att(1, '2026-12-16T11:00:01Z', s50, true), att(2, '2026-12-16T12:00:00Z', s80, false), sig('2026-12-16T13:00:00Z')]
    expect(signatureClientImprimable(ps, s80)).toMatchObject({ imprimable: true, signee: null })
    const ps2 = [...ps, att(3, '2026-12-16T13:00:01Z', s80, true)]
    expect(signatureClientImprimable(ps2, s80)).toMatchObject({ imprimable: true, signee: ps2[4] })
    expect(signatureClientImprimable(ps2, s50).imprimable).toBe(false)
  })
  it('versions après la signature mais aucune ne la porte : pas imprimée', () => {
    const ps = [sig('2026-12-16T11:00:00Z'), att(1, '2026-12-16T11:00:01Z', s50, false)]
    expect(signatureClientImprimable(ps, s50).imprimable).toBe(false)
  })
})

describe('conditions, signataire et signature de la société figés à la v1 (17/12/2026)', () => {
  const r: ReglagesCadeaux = { ...REGLAGES_CADEAUX_DEFAUT, conditionsVersion: '2', conditionsDate: '2026-12-10', conditionsUrl: 'https://exemple.fr/v2', signataireNom: 'Nouveau', signataireQualite: 'Président' }
  const inst = { conditions: { version: '1', date: '2026-11-01', url: 'https://exemple.fr/v1' }, signataire: { nom: 'Ancien', qualite: 'Gérant' }, signatureSociete: true }
  it('sans version : réglages courants', () => {
    expect(elementsFiges(null, r, true)).toEqual({ conditions: { version: '2', date: '2026-12-10', url: 'https://exemple.fr/v2' }, signataire: { nom: 'Nouveau', qualite: 'Président' }, signatureSociete: true })
    expect(elementsFiges(null, r, false).signatureSociete).toBe(false)
  })
  it('avec une version : ceux de la dernière version, quels que soient les réglages', () => {
    expect(elementsFiges(inst, r, true)).toEqual({ ...inst })
    expect(elementsFiges({ ...inst, signatureSociete: false }, r, true).signatureSociete).toBe(false)
    // image retirée des réglages : cadre vide
    expect(elementsFiges(inst, r, false).signatureSociete).toBe(false)
  })
  it('lien affiché : celui de la dernière version, sinon des réglages', () => {
    expect(conditionsAffichees(inst, r)).toEqual(inst.conditions)
    expect(conditionsAffichees(null, r)).toEqual({ version: '2', date: '2026-12-10', url: 'https://exemple.fr/v2' })
    expect(conditionsAffichees({ conditions: { version: '1', date: '', url: '' } }, r).url).toBe('https://exemple.fr/v2')
  })
})

describe('dossier assurance : ancienne version jointe (17/12/2026)', () => {
  const s = base({ type: 'objet', designation: 'iPad' })
  it('v1 jointe, v2 générée : proposer de remplacer v1 par v2', () => {
    const ps = [att(1, '2026-12-16T10:00:00Z', s, false, 'doc1'), att(2, '2026-12-16T11:00:00Z', s, false)]
    expect(jointeARemplacer(ps)).toEqual({ ancienne: ps[0], nouvelle: ps[1] })
  })
  it('rien à proposer : dernière déjà jointe, aucune jointe, ou une seule version', () => {
    expect(jointeARemplacer([att(1, 'a', s, false, 'doc1'), att(2, 'b', s, false, 'doc2')])).toBeNull()
    expect(jointeARemplacer([att(1, 'a', s, false), att(2, 'b', s, false)])).toBeNull()
    expect(jointeARemplacer([att(1, 'a', s, false, 'doc1')])).toBeNull()
    expect(jointeARemplacer([])).toBeNull()
  })
})
