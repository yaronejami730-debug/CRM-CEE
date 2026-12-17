// 16/12/2026 : suivi comptable des cadeaux (page « Cadeaux ») : lignes, mois, exercice, bénéficiaires, montants, alerte.
// 17/12/2026 : ce qui est compté est ce qui a été attesté (valeurs de la dernière attestation, « modifiée depuis vN ») ; un avantage
// sans attestation est « à remettre » et ne compte nulle part.
import { describe, expect, it } from 'vitest'
import type { AvantageRow, KindPiece } from './types'
import { SANS_DATE, alerteSeuil, beneficiaires, dansExercice, estAttestee, exercice, exercicesListe, libelleMois, lignesSuivi, regrouperParMois, repartitionMontants, separerLignes, totalExercice, type LigneSuivi } from './suivi'

const av = (id: string, saisie: Record<string, unknown>, o: Partial<AvantageRow> = {}): AvantageRow => ({
  id, dossier_id: `d-${id}`, dossier_numero: `N${id}`, client_nom: `Client ${id}`, saisie, iban_fin: null, iban_retire_at: null, created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:00:00Z', ...o,
})
const pc = (avantage_id: string, kind: KindPiece, version: number | null = null, imprime?: unknown) => ({ avantage_id, kind, version, imprime })
// 17/12/2026 : par défaut, une ligne attestée (v1) ; version: null = sans attestation
const ligne = (o: Partial<LigneSuivi>): LigneSuivi => ({ avantageId: 'a', dossierId: 'd', dossierNumero: 'N1', client: 'Jean Dupont', type: 'cheque', valeur: 30, dateRemise: '2026-12-16', pastille: 'orange', version: 1, modifiee: false, ...o })

describe('lignesSuivi', () => {
  it('une ligne par avantage saisi, pastille et dernière version', () => {
    const l = lignesSuivi([
      av('1', { type: 'cheque', valeur: 30, dateRemise: '2026-12-10' }),
      av('2', { type: 'virement', valeur: 50, dateRemise: '2026-11-02' }),
      av('3', { type: 'objet', valeur: 40, dateRemise: '' }),
    ], [pc('1', 'attestation', 1), pc('1', 'attestation', 2), pc('1', 'signature'), pc('1', 'facture_achat'), pc('2', 'attestation', 1)])
    expect(l.map((x) => x.avantageId)).toEqual(['2', '1', '3'])   // par date, sans date à la fin
    expect(l[1]).toMatchObject({ dossierId: 'd-1', dossierNumero: 'N1', client: 'Client 1', type: 'cheque', valeur: 30, pastille: 'vert', version: 2, modifiee: false })
    expect(l[0]).toMatchObject({ pastille: 'orange', version: 1, modifiee: false })
    expect(l[2]).toMatchObject({ pastille: 'gris', version: null, dateRemise: '', modifiee: false })
  })
  it('ignore un bloc vide, garde un dossier supprimé', () => {
    const l = lignesSuivi([av('1', {}), av('2', { valeur: 20 }, { dossier_id: null, client_nom: '  Paul  ' })], [])
    expect(l).toHaveLength(1)
    expect(l[0]).toMatchObject({ dossierId: null, client: 'Paul', type: null, valeur: 20 })
  })
  it('17/12/2026 : type, valeur et date de remise de la DERNIÈRE attestation, pas de la saisie en cours ; « modifiée depuis vN »', () => {
    // v1 : chèque de 50 € remis le 10/12 ; v2 : chèque de 60 € le 12/12. Ensuite la marge passe la saisie à un cadeau physique de 129 €, sans régénérer.
    const l = lignesSuivi([av('1', { type: 'objet', valeur: 129, dateRemise: '2026-12-17', designation: 'Switch Lite' })], [
      pc('1', 'attestation', 2, { type: 'cheque', valeur: 60, dateRemise: '2026-12-12', emetteur: 'X', numero: '2' }),
      pc('1', 'attestation', 1, { type: 'cheque', valeur: 50, dateRemise: '2026-12-10' }),
      pc('1', 'avis_virement', null, null), pc('1', 'message_iban', null, null),
    ])
    // pastille selon le type ATTESTÉ (chèque) : les pièces d'un virement ne la rendent pas verte
    expect(l[0]).toMatchObject({ type: 'cheque', valeur: 60, dateRemise: '2026-12-12', version: 2, pastille: 'orange', modifiee: true })
  })
  it('17/12/2026 : saisie identique à l’attestation (autres champs changés) : pas « modifiée » ; valeur, type ou date seuls : « modifiée »', () => {
    const imp = { type: 'cheque', valeur: 30, dateRemise: '2026-12-10' }
    const cas = (saisie: Record<string, unknown>) => lignesSuivi([av('1', saisie)], [pc('1', 'attestation', 1, imp)])[0]!.modifiee
    expect(cas({ ...imp, adresse: '1 rue neuve', numero: 'B-2' })).toBe(false)
    expect(cas({ ...imp, valeur: 30.5 })).toBe(true)
    expect(cas({ ...imp, type: 'objet' })).toBe(true)
    expect(cas({ ...imp, dateRemise: '2026-12-11' })).toBe(true)
    expect(cas({})).toBe(true)                                   // saisie vidée après l'attestation : l'attestation fait foi
    expect(lignesSuivi([av('1', {})], [pc('1', 'attestation', 1, imp)])[0]).toMatchObject({ type: 'cheque', valeur: 30, dateRemise: '2026-12-10' })
  })
  it('17/12/2026 : attestation sans saisie imprimée lisible : saisie en cours, sans drapeau', () => {
    const l = lignesSuivi([av('1', { type: 'cheque', valeur: 30, dateRemise: '2026-12-10' })], [pc('1', 'attestation', 1, null)])
    expect(l[0]).toMatchObject({ type: 'cheque', valeur: 30, dateRemise: '2026-12-10', version: 1, modifiee: false })
  })
})

describe('17/12/2026 : avantages sans attestation (« à remettre »)', () => {
  // cadeau seulement choisi dans la marge : type, valeur et date du jour enregistrés, aucune attestation
  const l = lignesSuivi([
    av('1', { type: 'cheque', valeur: 50, dateRemise: '2026-12-10' }),
    av('2', { type: 'cheque', valeur: 2990, dateRemise: '2026-12-17' }, { client_nom: 'Paul Prévu' }),
  ], [pc('1', 'attestation', 1, { type: 'cheque', valeur: 50, dateRemise: '2026-12-10' })])
  const ex = exercice('2026-12-17', 1)
  it('séparés des avantages remis', () => {
    const { remis, aRemettre } = separerLignes(l)
    expect(remis.map((x) => x.avantageId)).toEqual(['1'])
    expect(aRemettre.map((x) => [x.avantageId, x.pastille, x.version])).toEqual([['2', 'gris', null]])
    expect(estAttestee(l[0]!)).toBe(true); expect(estAttestee(l[1]!)).toBe(false)
  })
  it('ne comptent ni dans le total (donc ni dans l’alerte), ni dans les bénéficiaires, ni dans la répartition, ni dans les exercices proposés', () => {
    const total = totalExercice(l, ex)
    expect(total).toBe(50)
    expect(alerteSeuil(total, 3000).niveau).toBe('ok')
    expect(beneficiaires(l).map((b) => b.client)).toEqual(['Client 1'])
    expect(repartitionMontants(l)).toEqual([{ montant: 50, clients: 1 }])
    expect(exercicesListe([{ dateRemise: '2024-05-01', version: null }], 1, '2026-12-16').map((e) => e.libelle)).toEqual(['Exercice 2026'])
  })
})

describe('17/12/2026 : signature et IBAN comme dans le bloc', () => {
  it('la signature ne compte que si la dernière attestation la porte', () => {
    const base = av('1', { type: 'cheque', valeur: 30, dateRemise: '2026-12-10' })
    const sig = (signe: unknown) => lignesSuivi([base], [{ ...pc('1', 'attestation', 2), signe }, pc('1', 'signature'), pc('1', 'facture_achat')])[0]
    expect(sig(true)).toMatchObject({ pastille: 'vert' })
    expect(sig(false)).toMatchObject({ pastille: 'orange' })
    expect(sig(null)).toMatchObject({ pastille: 'orange' })
    // sans champ `signe` (données anciennes), la pièce signature compte
    expect(lignesSuivi([base], [pc('1', 'attestation', 1), pc('1', 'signature'), pc('1', 'facture_achat')])[0]).toMatchObject({ pastille: 'vert' })
  })
  it('signale un IBAN encore dans la base active', () => {
    const s = { type: 'virement', valeur: 50, dateRemise: '2026-12-10' }
    const [enBase, retire, aucun] = lignesSuivi([
      av('1', s, { iban_fin: '0189' }), av('2', s, { iban_fin: '0189', iban_retire_at: '2026-12-12T10:00:00Z' }), av('3', s),
    ], [pc('1', 'attestation', 1), pc('2', 'attestation', 1), pc('3', 'attestation', 1)])
    expect([enBase, retire, aucun].map((l) => l.ibanEnBase)).toEqual([true, false, false])
  })
})

describe('mois', () => {
  it('libellé', () => { expect(libelleMois('2026-12')).toBe('décembre 2026'); expect(libelleMois(SANS_DATE)).toBe(SANS_DATE) })
  it('regroupe par mois, sous-totaux, sans date à part', () => {
    const g = regrouperParMois([ligne({ dateRemise: '2026-12-16', valeur: 30 }), ligne({ dateRemise: '' , valeur: 10 }), ligne({ dateRemise: '2026-11-30', valeur: 20.1 }), ligne({ dateRemise: '2026-12-01', valeur: 0.2 })])
    expect(g.map((x) => [x.cle, x.libelle, x.lignes.length, x.total])).toEqual([['2026-11', 'novembre 2026', 1, 20.1], ['2026-12', 'décembre 2026', 2, 30.2], [SANS_DATE, SANS_DATE, 1, 10]])
    expect(g[1]!.lignes.map((x) => x.dateRemise)).toEqual(['2026-12-01', '2026-12-16'])
  })
})

describe('exercice', () => {
  it('année civile', () => expect(exercice('2026-12-16', 1)).toEqual({ du: '2026-01-01', au: '2026-12-31', libelle: 'Exercice 2026' }))
  it('exercice décalé (début en juillet)', () => {
    expect(exercice('2026-12-16', 7)).toEqual({ du: '2026-07-01', au: '2027-06-30', libelle: 'Exercice 2026-2027' })
    expect(exercice('2026-03-01', 7)).toEqual({ du: '2025-07-01', au: '2026-06-30', libelle: 'Exercice 2025-2026' })
  })
  it('début en mars : fin de février bissextile', () => expect(exercice('2027-05-01', 3).au).toBe('2028-02-29'))
  it('mois de début invalide = janvier', () => expect(exercice('2026-05-01', 13).du).toBe('2026-01-01'))
  it('date invalide refusée', () => expect(() => exercice('', 1)).toThrow())
  it('appartenance, total, liste', () => {
    const ex = exercice('2026-06-01', 1)
    expect(dansExercice('2026-12-31', ex)).toBe(true); expect(dansExercice('2027-01-01', ex)).toBe(false); expect(dansExercice('', ex)).toBe(false)
    expect(totalExercice([ligne({ valeur: 30.1 }), ligne({ valeur: 0.2, dateRemise: '2026-01-01' }), ligne({ valeur: 99, dateRemise: '2025-12-31' }), ligne({ valeur: 5, dateRemise: '' }), ligne({ valeur: null }), ligne({ valeur: 700, version: null })], ex)).toBe(30.3)
    expect(exercicesListe([{ dateRemise: '2024-03-01', version: 1 }, { dateRemise: '', version: 1 }, { dateRemise: '2026-02-01', version: 2 }, { dateRemise: '2022-02-01', version: null }], 1, '2026-12-16').map((e) => e.libelle)).toEqual(['Exercice 2026', 'Exercice 2024'])
  })
})

describe('bénéficiaires et montants', () => {
  const ls = [
    ligne({ avantageId: '1', client: 'Jean Dupont', valeur: 30, dossierId: 'd1', dossierNumero: 'N1' }),
    ligne({ avantageId: '2', client: 'jean  dupont', valeur: 50, dossierId: 'd2', dossierNumero: 'N2' }),
    ligne({ avantageId: '3', client: 'Zoé Martin', valeur: 30, dossierId: null, dossierNumero: 'N3' }),
    ligne({ avantageId: '4', client: 'Hélène Petit', valeur: 30 }),
    ligne({ avantageId: '5', client: 'Hélène Petit', valeur: 30 }),
    ligne({ avantageId: '6', client: 'Sans Valeur', valeur: null }),
    ligne({ avantageId: '7', client: 'Pas Attesté', valeur: 30, version: null }),   // 17/12/2026 : ignoré partout
  ]
  it('liste nominative regroupée par client', () => {
    const b = beneficiaires(ls)
    expect(b[0]).toEqual({ client: 'Jean Dupont', nombre: 2, total: 80, dossiers: [{ id: 'd1', numero: 'N1' }, { id: 'd2', numero: 'N2' }] })
    expect(b.map((x) => x.client)).toEqual(['Jean Dupont', 'Hélène Petit', 'Zoé Martin', 'Sans Valeur'])
    expect(b[1]).toMatchObject({ nombre: 2, total: 60, dossiers: [{ id: 'd', numero: 'N1' }] })
  })
  it('nombre de clients distincts par montant exact, trié', () => {
    expect(repartitionMontants(ls)).toEqual([{ montant: 30, clients: 3 }, { montant: 50, clients: 1 }])
  })
})

describe('alerteSeuil', () => {
  it('niveaux', () => {
    expect(alerteSeuil(1000, 3000).niveau).toBe('ok')
    expect(alerteSeuil(2400, 3000).niveau).toBe('proche')
    expect(alerteSeuil(3000, 3000)).toEqual({ niveau: 'depasse', ecart: 0 })
    expect(alerteSeuil(3120.5, 3000)).toEqual({ niveau: 'depasse', ecart: 120.5 })
    expect(alerteSeuil(5000, 0).niveau).toBe('ok')
  })
})
