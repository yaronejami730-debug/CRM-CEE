/** 16/12/2026 (demande du propriétaire) : suivi comptable des avantages remis aux clients (page « Cadeaux », administrateur seulement).
 *  Calculs purs (aucun appel réseau), testés dans suivi.test.ts :
 *  - une ligne par avantage (cadeau_avantages + ses pièces, lues par listerTout) : dossier, client, type, valeur TTC, date de remise, pastille ;
 *  - regroupement par mois de la date de remise (les avantages sans date sont à part, « Sans date », et ne comptent dans aucun exercice) ;
 *  - exercice comptable selon le mois de début choisi dans les réglages (1 = année civile) ;
 *  - total de l'exercice et alerte au seuil des réglages (3 000 € par défaut) ;
 *  - liste nominative des bénéficiaires ; nombre de clients par montant exact de cadeau.
 *  17/12/2026 (relecture) : ce qui est compté et exporté est ce qui a été ATTESTÉ.
 *  - type, valeur et date de remise viennent de la dernière version de l'attestation (saisie imprimée, lue par listerTout) ; la saisie
 *    en cours ne sert que pour un avantage sans attestation. Si elle diffère de l'attestation (type, valeur ou date), la ligne est
 *    marquée « modifiée depuis vN » (attestation à régénérer) ;
 *  - un avantage SANS attestation (cadeau seulement prévu, par exemple choisi dans la marge) n'est pas « remis » : il ne compte ni dans
 *    le total de l'exercice, ni dans l'alerte au seuil, ni dans les bénéficiaires, ni dans la répartition, ni dans le CSV. La page le
 *    liste à part, « À remettre (sans attestation) ». */
import { etatPreuves, derniereAttestation, type AvantageRow, type PieceRow } from './types'
import { lireSaisie, pastille, type Pastille, type TypeAvantage } from './attestation'

export interface LigneSuivi {
  avantageId: string
  /** null si le dossier a été supprimé ou purgé (la pièce comptable reste) */
  dossierId: string | null
  dossierNumero: string | null
  client: string
  /** 17/12/2026 : type, valeur et date de remise de la DERNIÈRE attestation ; ceux de la saisie en cours s'il n'y a pas d'attestation */
  type: TypeAvantage | null
  /** valeur TTC en euros */
  valeur: number | null
  /** AAAA-MM-JJ, ou '' si pas encore saisie */
  dateRemise: string
  pastille: Pastille
  /** numéro de la dernière version de l'attestation, null s'il n'y en a pas */
  version: number | null
  /** 17/12/2026 : la saisie en cours diffère de la dernière attestation (type, valeur ou date de remise) : « modifiée depuis vN » */
  modifiee: boolean
  /** 17/12/2026 : un IBAN chiffré est encore dans la base active (pas encore « retiré » après le virement) */
  ibanEnBase?: boolean
}

/** 17/12/2026 : pièce utile au suivi. `imprime` = saisie imprimée sur cette version de l'attestation (listerTout, jsonb brut) ;
 *  absente ou null pour une preuve. */
export type PieceSuivi = Pick<PieceRow, 'avantage_id' | 'kind' | 'version'> & { imprime?: unknown; signe?: unknown }

/** Clé du groupe des avantages sans date de remise */
export const SANS_DATE = 'Sans date'
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']
const JOUR = /^\d{4}-\d{2}-\d{2}$/
const deux = (n: number) => String(n).padStart(2, '0')
const cents = (n: number) => Math.round(n * 100) / 100

/** Une ligne par avantage réellement saisi (type, valeur ou attestation), dans l'ordre des dates de remise.
 *  17/12/2026 : avec une attestation, type, valeur, date de remise et pastille sont ceux de sa dernière version (ce qui a été attesté). */
export function lignesSuivi(avantages: AvantageRow[], pieces: PieceSuivi[]): LigneSuivi[] {
  const parAvantage = new Map<string, PieceSuivi[]>()
  for (const p of pieces) { const l = parAvantage.get(p.avantage_id); if (l) l.push(p); else parAvantage.set(p.avantage_id, [p]) }
  const lignes: LigneSuivi[] = []
  for (const a of avantages) {
    const s = lireSaisie(a.saisie), ps = parAvantage.get(a.id) ?? []
    const att = derniereAttestation(ps)
    // une ligne vide (bloc ouvert puis abandonné) n'est pas un avantage remis
    if (!s.type && !(s.valeur != null && s.valeur > 0) && !att) continue
    // 17/12/2026 : la saisie imprimée sur la dernière attestation fait foi ; si elle manque (instantané illisible), la saisie en cours
    // est prise faute de mieux, sans drapeau « modifiée »
    const imprime = att?.imprime != null ? lireSaisie(att.imprime) : null
    const ref = imprime ?? s
    const modifiee = !!imprime && (imprime.type !== s.type || imprime.valeur !== s.valeur || imprime.dateRemise !== s.dateRemise)
    // 17/12/2026 : comme dans le bloc, la signature du client ne compte que si la dernière attestation la porte (champ `signe` lu par listerTout)
    const preuves = etatPreuves(ps)
    if (att && 'signe' in att && att.signe !== true) preuves.signature = false
    lignes.push({
      avantageId: a.id, dossierId: a.dossier_id, dossierNumero: a.dossier_numero?.trim() || null, client: (a.client_nom ?? '').trim(),
      type: ref.type, valeur: ref.valeur, dateRemise: ref.dateRemise, pastille: pastille(!!att, ref.type, preuves), version: att?.version ?? null, modifiee,
      ibanEnBase: !!a.iban_fin && !a.iban_retire_at,
    })
  }
  return lignes.sort(parDate)
}

/** 17/12/2026 : avantage attesté = au moins une version de l'attestation. Seul un avantage attesté est « remis » : compté dans le total
 *  de l'exercice, l'alerte au seuil, les bénéficiaires, la répartition et le CSV. */
export const estAttestee = (l: Pick<LigneSuivi, 'version'>) => l.version != null
/** 17/12/2026 : avantages remis (attestés) d'un côté, « à remettre » (cadeau prévu, sans attestation) de l'autre */
export function separerLignes(lignes: LigneSuivi[]): { remis: LigneSuivi[]; aRemettre: LigneSuivi[] } {
  const remis: LigneSuivi[] = [], aRemettre: LigneSuivi[] = []
  for (const l of lignes) (estAttestee(l) ? remis : aRemettre).push(l)
  return { remis, aRemettre }
}
function parDate(a: LigneSuivi, b: LigneSuivi): number {
  if (a.dateRemise !== b.dateRemise) return !a.dateRemise ? 1 : !b.dateRemise ? -1 : a.dateRemise < b.dateRemise ? -1 : 1
  return (a.dossierNumero ?? '').localeCompare(b.dossierNumero ?? '', 'fr', { numeric: true })
}

/** « 2026-12 » → « décembre 2026 » ; SANS_DATE reste tel quel */
export function libelleMois(cle: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(cle)
  return m ? `${MOIS[Number(m[2]) - 1] ?? m[2]} ${m[1]}` : cle
}
/** Clé de mois (AAAA-MM) d'une date de remise, SANS_DATE si elle est vide */
export const cleMois = (dateRemise: string) => (JOUR.test(dateRemise) ? dateRemise.slice(0, 7) : SANS_DATE)

export interface GroupeMois { cle: string; libelle: string; lignes: LigneSuivi[]; total: number }
/** Groupes par mois de remise, du plus ancien au plus récent ; « Sans date » en dernier */
export function regrouperParMois(lignes: LigneSuivi[]): GroupeMois[] {
  const g = new Map<string, LigneSuivi[]>()
  for (const l of [...lignes].sort(parDate)) { const k = cleMois(l.dateRemise); const x = g.get(k); if (x) x.push(l); else g.set(k, [l]) }
  return [...g.keys()].sort((a, b) => (a === SANS_DATE ? 1 : b === SANS_DATE ? -1 : a < b ? -1 : a > b ? 1 : 0))
    .map((k) => { const ls = g.get(k)!; return { cle: k, libelle: libelleMois(k), lignes: ls, total: cents(ls.reduce((s, l) => s + (l.valeur ?? 0), 0)) } })
}

export interface Exercice { du: string; au: string; libelle: string }
/** Exercice comptable qui contient `date` (AAAA-MM-JJ), quand l'exercice commence le 1er du mois `debutExercice` (1 = janvier) */
export function exercice(date: string, debutExercice = 1): Exercice {
  const m = /^(\d{4})-(\d{2})/.exec(date)
  if (!m) throw new RangeError(`Date invalide : ${date}`)
  const debut = Number.isInteger(debutExercice) && debutExercice >= 1 && debutExercice <= 12 ? debutExercice : 1
  const an = Number(m[1]) - (Number(m[2]) < debut ? 1 : 0)
  // dernier jour du mois qui précède le mois de début, l'année suivante (jour 0 du mois de début)
  const fin = new Date(Date.UTC(an + 1, debut - 1, 0))
  return {
    du: `${an}-${deux(debut)}-01`,
    au: `${fin.getUTCFullYear()}-${deux(fin.getUTCMonth() + 1)}-${deux(fin.getUTCDate())}`,
    libelle: debut === 1 ? `Exercice ${an}` : `Exercice ${an}-${an + 1}`,
  }
}
/** La date de remise tombe-t-elle dans l'exercice ? (sans date : jamais) */
export const dansExercice = (dateRemise: string, ex: Exercice) => JOUR.test(dateRemise) && dateRemise >= ex.du && dateRemise <= ex.au
/** Exercices à proposer : celui du jour et tous ceux qui ont au moins un avantage daté, du plus récent au plus ancien
 *  (17/12/2026 : avantage attesté seulement) */
export function exercicesListe(lignes: Pick<LigneSuivi, 'dateRemise' | 'version'>[], debutExercice: number, aujourdhui: string): Exercice[] {
  const t = new Map<string, Exercice>()
  for (const d of [aujourdhui, ...lignes.filter(estAttestee).map((l) => l.dateRemise).filter((d) => JOUR.test(d))]) { const e = exercice(d, debutExercice); t.set(e.du, e) }
  return [...t.values()].sort((a, b) => (a.du < b.du ? 1 : -1))
}
/** Total TTC des avantages remis pendant l'exercice (17/12/2026 : attestés seulement ; sert aussi à l'alerte au seuil) */
export const totalExercice = (lignes: LigneSuivi[], ex: Exercice) => cents(lignes.reduce((s, l) => s + (estAttestee(l) && dansExercice(l.dateRemise, ex) ? l.valeur ?? 0 : 0), 0))

/** Même client écrit avec d'autres espaces, majuscules ou accents : une seule personne */
const cleClient = (c: string) => c.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toLowerCase()

export interface Beneficiaire { client: string; nombre: number; total: number; dossiers: { id: string | null; numero: string | null }[] }
/** Liste nominative : un bénéficiaire par client, avec le nombre d'avantages, leur total et les dossiers ; du plus gros total au plus petit
 *  (17/12/2026 : avantages attestés seulement) */
export function beneficiaires(lignes: LigneSuivi[]): Beneficiaire[] {
  const t = new Map<string, Beneficiaire>()
  for (const l of lignes) {
    if (!estAttestee(l)) continue
    const k = cleClient(l.client)
    const b = t.get(k) ?? { client: l.client || 'Client sans nom', nombre: 0, total: 0, dossiers: [] }
    b.nombre += 1; b.total = cents(b.total + (l.valeur ?? 0))
    if (!b.dossiers.some((d) => d.id === l.dossierId && d.numero === l.dossierNumero)) b.dossiers.push({ id: l.dossierId, numero: l.dossierNumero })
    t.set(k, b)
  }
  return [...t.values()].sort((a, b) => b.total - a.total || a.client.localeCompare(b.client, 'fr'))
}

/** Nombre de clients (distincts) par montant exact de cadeau, du plus petit montant au plus grand ; sans valeur : non compté
 *  (17/12/2026 : sans attestation non plus) */
export function repartitionMontants(lignes: LigneSuivi[]): { montant: number; clients: number }[] {
  const t = new Map<number, Set<string>>()
  for (const l of lignes) {
    if (!estAttestee(l) || !(l.valeur != null && l.valeur > 0)) continue
    const v = cents(l.valeur), s = t.get(v) ?? new Set<string>()
    s.add(cleClient(l.client) || l.avantageId); t.set(v, s)
  }
  return [...t.entries()].map(([montant, s]) => ({ montant, clients: s.size })).sort((a, b) => a.montant - b.montant)
}

export type NiveauAlerte = 'ok' | 'proche' | 'depasse'
/** Alerte du total de l'exercice : « depasse » dès que le seuil est atteint, « proche » à partir de 80 % du seuil. Seuil ≤ 0 = pas d'alerte. */
export function alerteSeuil(total: number, seuil: number): { niveau: NiveauAlerte; ecart: number } {
  if (!(seuil > 0)) return { niveau: 'ok', ecart: 0 }
  const ecart = cents(total - seuil)
  return { niveau: total >= seuil ? 'depasse' : total >= seuil * 0.8 ? 'proche' : 'ok', ecart }
}
