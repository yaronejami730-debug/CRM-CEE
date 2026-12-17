/** 16/12/2026 : contrat de données de l'attestation de remise d'un avantage commercial (CRM, administrateur seulement).
 *  Tables : cadeau_avantages (une ligne par dossier), cadeau_pieces (versions de l'attestation + preuves) — SQL 169.
 *  Fichiers : bucket privé « cadeaux », chemin `<avantage_id>/<piece_id>.<ext>`. IBAN : fonction cadeau-iban (jamais en clair ici). */
import { PREUVES_VIDES, type EtatPreuves, type SaisieAvantage, type TypeAvantage } from './attestation'

export type KindPiece = 'attestation' | 'signature' | 'capture' | 'facture_achat' | 'avis_virement' | 'message_iban' | 'facture_dossier'

/** Preuves proposées selon le type d'avantage (la facture du dossier sert au pack comptable, pour tous les types) */
export const PREUVES: { kind: Exclude<KindPiece, 'attestation'>; nom: string; aide: string; pour: TypeAvantage[] }[] = [
  { kind: 'signature', nom: 'Signature du client', aide: 'Le client signe à l’écran « Bon pour réception »', pour: ['cheque', 'objet'] },
  { kind: 'capture', nom: 'Capture d’un message du client', aide: 'Message envoyé depuis le numéro ou l’e-mail du dossier, date visible', pour: ['cheque', 'objet'] },
  { kind: 'facture_achat', nom: 'Facture d’achat du cadeau', aide: 'Facture du chèque cadeau ou de l’objet', pour: ['cheque', 'objet'] },
  { kind: 'avis_virement', nom: 'Avis de virement', aide: 'Preuve du virement fait par la banque', pour: ['virement'] },
  { kind: 'message_iban', nom: 'Message du client avec son IBAN', aide: 'Le message par lequel le client a donné son IBAN', pour: ['virement'] },
  { kind: 'facture_dossier', nom: 'Facture du dossier', aide: 'Facture envoyée à l’assurance, pour le pack comptable', pour: ['cheque', 'objet', 'virement'] },
]
export const nomPiece = (k: KindPiece) => (k === 'attestation' ? 'Attestation' : PREUVES.find((p) => p.kind === k)?.nom ?? k)

export interface AvantageRow {
  id: string
  dossier_id: string | null
  dossier_numero: string | null
  client_nom: string | null
  saisie: unknown
  iban_fin: string | null
  iban_retire_at: string | null
  created_at: string
  updated_at: string
}

/** Tout ce qui est imprimé sur une version de l'attestation : gardé avec elle (archive, y compris la version des conditions de l'offre) */
export interface Instantane {
  saisie: SaisieAvantage
  client: { prenom: string; nom: string }
  dossier: { numero: string; marque: string; modele: string; plaque: string; dateIntervention: string }
  conditions: { version: string; date: string; url: string }
  signataire: { nom: string; qualite: string }
  /** ligne d'identité de la société imprimée en en-tête */
  societe: string
  /** la signature du client à l'écran est imprimée dans « Bon pour réception » */
  signatureClient: boolean
  /** l'image signature + cachet de la société est imprimée */
  signatureSociete: boolean
  /** ISO, heure de génération */
  genereLe: string
}

export interface PieceRow {
  id: string
  avantage_id: string
  dossier_id: string | null
  kind: KindPiece
  version: number | null
  label: string
  path: string
  sha256: string
  mime: string
  size: number
  empreinte: string | null
  instantane: Instantane | null
  joint_document_id: string | null
  created_by: string | null
  created_at: string
}

/** Identité imprimée par défaut (demande du propriétaire, 16/12/2026) */
export const SOCIETE_ATTESTATION = 'EXPRESS PARE BRISE – SASU – 14 rue Delesseux, 75019 Paris – SIREN 131 644 130 – RCS Paris'

/** Réglages (app_settings, clé « cadeaux », administrateur seulement) */
export interface ReglagesCadeaux {
  signataireNom: string
  signataireQualite: string
  conditionsVersion: string
  /** AAAA-MM-JJ */
  conditionsDate: string
  conditionsUrl: string
  /** « Mentionner l'avantage sur le devis et la facture » : éteint par défaut */
  mentionDevis: boolean
  /** alerte quand le total des avantages de l'exercice dépasse ce montant (€ TTC) */
  seuilAlerte: number
  /** mois de début de l'exercice comptable (1 = janvier) */
  debutExercice: number
  /** historique des versions des conditions de l'offre (archive) */
  conditionsHistorique?: { version: string; date: string; url: string; enregistreLe: string }[]
}
export const REGLAGES_CADEAUX_DEFAUT: ReglagesCadeaux = {
  signataireNom: '', signataireQualite: 'Président', conditionsVersion: '', conditionsDate: '', conditionsUrl: '', mentionDevis: false, seuilAlerte: 3000, debutExercice: 1, conditionsHistorique: [],
}
export function lireReglagesCadeaux(v: unknown): ReglagesCadeaux {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  const s = (k: keyof ReglagesCadeaux, max = 200) => (typeof o[k] === 'string' ? (o[k] as string).trim().slice(0, max) : (REGLAGES_CADEAUX_DEFAUT[k] as string))
  const n = typeof o.seuilAlerte === 'number' && Number.isFinite(o.seuilAlerte) && o.seuilAlerte > 0 ? o.seuilAlerte : REGLAGES_CADEAUX_DEFAUT.seuilAlerte
  const m = typeof o.debutExercice === 'number' && Number.isInteger(o.debutExercice) && o.debutExercice >= 1 && o.debutExercice <= 12 ? o.debutExercice : 1
  const h = Array.isArray(o.conditionsHistorique) ? (o.conditionsHistorique as Record<string, unknown>[]).filter((x) => x && typeof x === 'object' && typeof x.version === 'string')
    .map((x) => ({ version: String(x.version), date: String(x.date ?? ''), url: String(x.url ?? ''), enregistreLe: String(x.enregistreLe ?? '') })).slice(-50) : []
  const d = s('conditionsDate', 10)
  return { signataireNom: s('signataireNom', 120), signataireQualite: s('signataireQualite', 80) || 'Président', conditionsVersion: s('conditionsVersion', 40),
    conditionsDate: /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : '', conditionsUrl: /^https:\/\//.test(s('conditionsUrl', 300)) ? s('conditionsUrl', 300) : '',
    mentionDevis: o.mentionDevis === true, seuilAlerte: n, debutExercice: m, conditionsHistorique: h }
}

/** État des preuves déposées (la dernière version de l'attestation ne compte pas comme preuve) */
export function etatPreuves(pieces: Pick<PieceRow, 'kind'>[]): EtatPreuves {
  const a = (k: KindPiece) => pieces.some((p) => p.kind === k)
  return { ...PREUVES_VIDES, signature: a('signature'), capture: a('capture'), factureAchat: a('facture_achat'), avisVirement: a('avis_virement'), messageIban: a('message_iban') }
}
/** Dernière version de l'attestation, ou null */
export function derniereAttestation<T extends Pick<PieceRow, 'kind' | 'version'>>(pieces: T[]): T | null {
  return pieces.filter((p) => p.kind === 'attestation').sort((a, b) => (b.version ?? 0) - (a.version ?? 0))[0] ?? null
}
