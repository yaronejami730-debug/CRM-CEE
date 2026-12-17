// 16/12/2026 : exports de la page « Cadeaux » : CSV pour Excel (BOM, échappement, montants, dates) et ZIP des packs comptables.
// 17/12/2026 : CSV des avantages attestés seulement ; pack sans facture du dossier signalé.
import { describe, expect, it } from 'vitest'
import { strFromU8, strToU8, unzipSync } from 'fflate'
import type { PieceRow } from './types'
import type { LigneSuivi } from './suivi'
import { champCsv, cheminPack, csvCadeaux, dateCsv, montantCsv, nomPropre, zipPacks, type OutilsPack } from './exportCadeaux'

const ligne = (o: Partial<LigneSuivi>): LigneSuivi => ({ avantageId: 'a1', dossierId: 'd1', dossierNumero: 'N1', client: 'Jean Dupont', type: 'cheque', valeur: 30, dateRemise: '2026-12-16', pastille: 'vert', version: 1, modifiee: false, ...o })
const piece = (o: Partial<PieceRow>): PieceRow => ({
  id: 'p', avantage_id: 'a1', dossier_id: 'd1', kind: 'attestation', version: 1, label: 'Attestation', path: 'x/y.pdf', sha256: '0'.repeat(64), mime: 'application/pdf', size: 10,
  empreinte: null, instantane: null, joint_document_id: null, created_by: null, created_at: '2026-12-16T10:00:00Z', ...o,
})

describe('CSV', () => {
  it('BOM UTF-8, en-tête, séparateur « ; », fin de ligne Windows', () => {
    const t = csvCadeaux([ligne({})])
    expect(t.charCodeAt(0)).toBe(0xfeff)
    const rangs = t.slice(1).split('\r\n')
    expect(rangs[0]).toBe('Mois;Dossier;Client;Type;Valeur TTC;Date de remise;Preuve')
    expect(rangs[1]).toBe('décembre 2026;N1;Jean Dupont;Chèque cadeau;30,00;16/12/2026;Complet')
    expect(rangs[2]).toBe('')   // le fichier finit par un retour à la ligne
  })
  it('montants « 30,00 » sans séparateur de milliers, valeur absente = vide', () => {
    expect(montantCsv(30)).toBe('30,00'); expect(montantCsv(1234.5)).toBe('1234,50'); expect(montantCsv(0.1 + 0.2)).toBe('0,30'); expect(montantCsv(null)).toBe('')
  })
  it('dates JJ/MM/AAAA', () => { expect(dateCsv('2026-01-05')).toBe('05/01/2026'); expect(dateCsv('')).toBe('') })
  it('échappement : point-virgule, guillemets, retour à la ligne, formule neutralisée', () => {
    expect(champCsv('Dupont; Jean')).toBe('"Dupont; Jean"')
    expect(champCsv('Le "grand" Jean')).toBe('"Le ""grand"" Jean"')
    expect(champCsv('ligne1\nligne2')).toBe('"ligne1\nligne2"')
    expect(champCsv('=SOMME(A1)')).toBe("'=SOMME(A1)")
    expect(champCsv('-2+3')).toBe("'-2+3")
    expect(champCsv('Jean')).toBe('Jean')
  })
  it('ligne complète échappée, sans date, virement, pastille orange', () => {
    const t = csvCadeaux([ligne({ client: 'Martin; "Zoé"', dossierNumero: null, type: 'virement', valeur: 1500, dateRemise: '', pastille: 'orange' })])
    expect(t.slice(1).split('\r\n')[1]).toBe('Sans date;;"Martin; ""Zoé""";Virement bancaire (exceptionnel);1500,00;;Attestation sans preuve complète')
  })
  it('17/12/2026 : un avantage sans attestation (cadeau seulement prévu) n’est pas exporté', () => {
    const t = csvCadeaux([ligne({ avantageId: 'a1' }), ligne({ avantageId: 'a2', dossierNumero: 'N2', client: 'Paul Prévu', version: null, pastille: 'gris' })])
    const rangs = t.slice(1).split('\r\n')
    expect(rangs).toHaveLength(3)                      // en-tête, une ligne, fin de fichier
    expect(t).not.toContain('Paul Prévu')
    expect(csvCadeaux([ligne({ version: null })]).slice(1)).toBe('Mois;Dossier;Client;Type;Valeur TTC;Date de remise;Preuve\r\n')
  })
})

describe('noms des packs', () => {
  it('nettoyés et rangés par mois', () => {
    expect(nomPropre(' a/b:c*?"<>|d ', 'x')).toBe('a b c d')
    expect(nomPropre('...', 'x')).toBe('x')
    expect(cheminPack({ dateRemise: '2026-12-16', dossierNumero: 'N/12', client: 'Jean: Dupont' })).toBe('2026-12/N 12-Jean Dupont.pdf')
    expect(cheminPack({ dateRemise: '', dossierNumero: null, client: '' })).toBe('Sans date/sans numéro-client.pdf')
  })
})

describe('ZIP des packs', () => {
  const outils = (illisible: string[] = []): OutilsPack => ({
    ordre: (l) => [...l].sort((a, b) => a.created_at.localeCompare(b.created_at)),
    lire: async (p) => { if (illisible.includes(p.id)) throw new Error('lecture impossible'); return strToU8(p.id) },
    fabriquer: async (o) => strToU8(`${o.titre}|${o.pieces.map((p) => `${p.nom}=${strFromU8(p.octets)}`).join(',')}`),
  })
  it('un pack par avantage, une pièce illisible sautée sans arrêter le ZIP, progression', async () => {
    const lignes = [ligne({}), ligne({ avantageId: 'a2', dossierNumero: 'N2', client: 'Paul', dateRemise: '2026-11-02' }), ligne({ avantageId: 'a3', dossierNumero: 'N3' })]
    const pieces = [piece({ id: 'p1' }), piece({ id: 'p2', kind: 'signature', version: null, label: 'Signature du client', created_at: '2026-12-17T10:00:00Z' }), piece({ id: 'p3', avantage_id: 'a2' })]
    const progres: string[] = []
    const r = await zipPacks(lignes, pieces, { outils: outils(['p2']), onProgres: (f, t) => progres.push(`${f}/${t}`) })
    expect(r.packs).toBe(2)
    // 17/12/2026 : aucune facture du dossier dans ces deux packs : signalé, packs produits quand même
    expect(r.erreurs).toEqual(['Dossier N1 (Jean Dupont) : facture du dossier absente du pack', 'Dossier N1 (Jean Dupont) : Signature du client illisible (lecture impossible)',
      'Dossier N2 (Paul) : facture du dossier absente du pack'])
    expect(r.sansPiece).toEqual(['Dossier N3 (Jean Dupont)'])
    expect(progres).toEqual(['0/3', '1/3', '2/3', '3/3'])
    const z = unzipSync(r.zip)
    expect(Object.keys(z).sort()).toEqual(['2026-11/N2-Paul.pdf', '2026-12/N1-Jean Dupont.pdf'])
    expect(strFromU8(z['2026-12/N1-Jean Dupont.pdf']!)).toBe('Pack comptable – dossier n° N1 – Jean Dupont|Attestation (version 1)=p1')
  })
  it('même nom dans le même mois : suffixe (2) ; pack impossible signalé', async () => {
    const o = outils()
    const r = await zipPacks([ligne({}), ligne({ avantageId: 'a2' }), ligne({ avantageId: 'a3', dossierNumero: 'N3' })],
      [piece({ id: 'p1' }), piece({ id: 'p2', avantage_id: 'a2' }), piece({ id: 'p3', avantage_id: 'a3' })],
      { outils: { ...o, fabriquer: async (x) => { if (x.titre.includes('N3')) throw new Error('PDF cassé'); return o.fabriquer(x) } } })
    expect(Object.keys(unzipSync(r.zip)).sort()).toEqual(['2026-12/N1-Jean Dupont (2).pdf', '2026-12/N1-Jean Dupont.pdf'])
    expect(r.erreurs.filter((e) => !e.includes('facture du dossier absente'))).toEqual(['Dossier N3 (Jean Dupont) : pack impossible (PDF cassé)'])
  })
  it('17/12/2026 : facture du dossier présente : rien à signaler ; absente : signalée, pack produit quand même', async () => {
    const r = await zipPacks([ligne({}), ligne({ avantageId: 'a2', dossierNumero: 'N2', client: 'Paul' })], [
      piece({ id: 'f1', kind: 'facture_dossier', version: null, label: 'Facture du dossier', created_at: '2026-12-15T10:00:00Z' }), piece({ id: 'p1' }),
      piece({ id: 'p2', avantage_id: 'a2' }), piece({ id: 'p3', avantage_id: 'a2', kind: 'facture_achat', version: null, label: 'Facture d’achat' }),
    ], { outils: outils() })
    expect(r.packs).toBe(2)
    expect(r.erreurs).toEqual(['Dossier N2 (Paul) : facture du dossier absente du pack'])
    const z = unzipSync(r.zip)
    expect(strFromU8(z['2026-12/N1-Jean Dupont.pdf']!)).toBe('Pack comptable – dossier n° N1 – Jean Dupont|Facture du dossier=f1,Attestation (version 1)=p1')
    expect(strFromU8(z['2026-12/N2-Paul.pdf']!)).toBe('Pack comptable – dossier n° N2 – Paul|Attestation (version 1)=p2,Facture d’achat=p3')
  })
})
