// Lectures IA des documents du dossier, pour l'onglet Marge (10/12/2026, demande du propriétaire).
// L'onglet Documents range dans dossier_documents.lecture_ia (SQL 152) la lecture d'un devis / d'une facture Réseau Glace (la recette HT)
// et des factures / bons de livraison fournisseur (VSF, Distri Pare-Brise : les pièces HT de CE dossier, et les lignes des autres dossiers).
// Ce fichier est le point d'entrée partagé : types + résumé de tout le dossier. Rien n'est vérifié automatiquement : l'IA lit, l'humain contrôle.
export {
  CATEGORIE_LABEL, RATTACHEMENT_LABEL, corrigerRattachement, eurocodesDe, lectureValide, rerattacher, resumer, typeDuKind,
  type AutreDossier, type Categorie, type LectureDocument, type LigneLue, type Rattachement, type ResumeLecture, type TypeLecture,
} from '../../supabase/functions/_shared/lecture-documents'
import { lectureValide, lignesPourAutreDossier, type AutreDossier, type LectureDocument, type LigneLue } from '../../supabase/functions/_shared/lecture-documents'

/** Ce que la marge peut reprendre des documents lus : { recetteHT, lignes[], piecesHT pour ce dossier, autresDossiers[] } */
export interface LectureMarge {
  /** total HT du devis / de la facture Réseau Glace (la facture l'emporte sur le devis, la plus récente d'abord) ; null si rien de lu */ recetteHT: number | null
  /** lignes du document Réseau Glace retenu */ lignes: LigneLue[]
  /** 10/12/2026 (audit) : calibrage HT facturé dans le document Réseau Glace retenu (le coût du calibreur doit alors être compté) ; null si aucun */ calibrageHT: number | null
  /** pièces HT de CE dossier, toutes factures fournisseur confondues (lignes sûres) ; null si rien de lu */ piecesHT: number | null
  /** lignes fournisseur « à vérifier » (pas comptées) */ piecesHTAVerifier: number
  /** port / frais sans véhicule, à répartir à la main */ fraisCommunsHT: number
  /** véhicules des autres dossiers présents sur les mêmes factures fournisseur */ autresDossiers: (AutreDossier & { document: string })[]
  /** tout a été relu par l'équipe (« J'ai contrôlé ») */ toutControle: boolean
  /** nombre de documents lus */ documents: number
  /** 10/12/2026 (audit) : documents fournisseur écartés du calcul des pièces (bon de livraison repris par la facture, ou même document déposé deux fois) */ ecartes: string[]
  /** 11/12/2026 : pièces de CE dossier trouvées sur une facture déposée dans un AUTRE dossier (même plaque ou même Eurocode), déjà comptées dans piecesHT */
  depuisAutresDossiers: { document: string; montantHT: number; lignes: number }[]
  /** 11/12/2026 : toutes les lignes fournisseur lues (rapport de coût de revient : Eurocode, rattachement, ce qui l'a décidé) */
  lignesFournisseur: (LigneLue & { document: string; autreDossier?: boolean })[]
}

/** 11/12/2026 : factures fournisseur des autres dossiers, et ce qui désigne CE dossier (plaque, Eurocodes saisis) */
export interface AutresFactures { docs: DocAvecLecture[]; plaque: string | null; eurocodes: string[] }

/** 10/12/2026 (audit) : un bon de livraison et la facture du même fournisseur portent les mêmes pièces → seule la facture compte ;
 *  le même document (même fournisseur, même type, même numéro) déposé deux fois ne compte qu'une fois (le plus récent). */
function sansDoublons<T extends { d: DocAvecLecture; l: LectureDocument }>(fo: T[]): { gardes: T[]; ecartes: T[] } {
  const four = (x: T) => (x.l.fournisseur ?? '').toLowerCase().replace(/[^a-z0-9]/g, '') || '?'
  const estFacture = (x: T) => x.l.typeDocument === 'facture'
  const avecFacture = new Set(fo.filter(estFacture).map(four))
  const vus = new Set<string>(), ecartes: T[] = []
  for (const x of [...fo].sort((a, b) => b.d.created_at.localeCompare(a.d.created_at))) {   // le plus récent est gardé
    const cle = x.l.numero ? `${four(x)}|${x.l.typeDocument ?? ''}|${x.l.numero.replace(/\s+/g, '')}` : ''
    if ((!estFacture(x) && avecFacture.has(four(x))) || (cle && vus.has(cle))) { ecartes.push(x); continue }
    if (cle) vus.add(cle)
  }
  return { gardes: fo.filter((x) => !ecartes.includes(x)), ecartes }
}

type DocAvecLecture = { id: string; label?: string; created_at: string; lecture_ia?: unknown }

export function lectureMarge(docs: DocAvecLecture[], autres?: AutresFactures | null): LectureMarge {
  const lus = docs.map((d) => ({ d, l: lectureValide(d.lecture_ia) })).filter((x): x is { d: DocAvecLecture; l: LectureDocument } => !!x.l)
  const rg = lus.filter((x) => x.l.type === 'reseauglace')
    .sort((a, b) => Number(b.l.typeDocument === 'facture') - Number(a.l.typeDocument === 'facture') || b.d.created_at.localeCompare(a.d.created_at))[0]
  const { gardes: fo, ecartes } = sansDoublons(lus.filter((x) => x.l.type === 'fournisseur'))
  const c2 = (n: number) => Math.round(n * 100) / 100
  const pieces = fo.map((x) => x.l.resume.piecesHT).filter((n): n is number => n != null)
  // 11/12/2026 : une facture VSF déposée dans un autre dossier peut porter le pare-brise de celui-ci (plaque ou Eurocode identique)
  const dejaLa = new Set(docs.map((d) => d.id))
  const venues: (LigneLue & { document: string; autreDossier?: boolean })[] = []
  const depuisAutresDossiers = (autres?.docs ?? []).filter((d) => !dejaLa.has(d.id)).flatMap((d) => {
    const l = lectureValide(d.lecture_ia)
    if (!l || l.type !== 'fournisseur') return []
    const r = lignesPourAutreDossier(l, autres!.plaque, autres!.eurocodes)
    venues.push(...r.lignes.map((x) => ({ ...x, rattachement: 'ce_dossier' as const, document: d.label ?? d.id, autreDossier: true })))
    return r.lignes.length ? [{ document: d.label ?? d.id, montantHT: r.montantHT, lignes: r.lignes.length }] : []
  })
  for (const x of depuisAutresDossiers) pieces.push(x.montantHT)
  return {
    recetteHT: rg?.l.resume.recetteHT ?? null,
    lignes: rg?.l.lignes ?? [],
    calibrageHT: typeof rg?.l.resume.parCategorie?.calibrage === 'number' && rg.l.resume.parCategorie.calibrage > 0 ? c2(rg.l.resume.parCategorie.calibrage) : null,
    piecesHT: pieces.length ? c2(pieces.reduce((t, n) => t + n, 0)) : null,
    piecesHTAVerifier: c2(fo.reduce((t, x) => t + x.l.resume.piecesHTAVerifier, 0)),
    fraisCommunsHT: c2(fo.reduce((t, x) => t + x.l.resume.fraisCommunsHT, 0)),
    autresDossiers: fo.flatMap((x) => x.l.resume.autresDossiers.map((a) => ({ ...a, document: x.d.label ?? x.d.id }))),
    toutControle: lus.length > 0 && lus.every((x) => !!x.l.verifie),
    documents: lus.length + depuisAutresDossiers.length,
    ecartes: ecartes.map((x) => x.d.label ?? x.d.id),
    depuisAutresDossiers,
    lignesFournisseur: [...fo.flatMap((x) => x.l.lignes.map((y) => ({ ...y, document: x.d.label ?? x.d.id }))), ...venues],
  }
}

// 10/12/2026 (fusion des chantiers « documents lus par l'IA » et « marge automatique ») : forme minimale que la marge
// (preremplirMarge, MargeDossier) sait reprendre. LectureMarge ci-dessus la satisfait ; null = rien de lu pour ce montant.
export interface LectureDocuments {
  /** recette du dossier : devis / facture Réseau Glace, HT */ recetteHT?: number | null
  /** pièces achetées pour CE dossier : facture fournisseur, HT */ piecesHT?: number | null
  /** 10/12/2026 (audit) : calibrage facturé à Réseau Glace (HT) : coché d'office dans la marge, avec le coût du calibreur */ calibrageHT?: number | null
  lignes?: readonly unknown[]
}
