/** 16/12/2026 (propriétaire, CRM seulement) : attestation de remise d'un avantage commercial au client.
 *  Ce module ne fait que des calculs (aucun appel réseau) : champs requis, état des preuves (pastille), libellé du virement.
 *  Règles :
 *  - trois types seulement : chèque cadeau, cadeau physique, virement bancaire (exceptionnel, validé par le dirigeant) ; jamais d'espèces ;
 *  - preuve de remise : chèque ou cadeau physique → signature du client à l'écran OU capture d'un message du client, ET facture d'achat ;
 *    virement → avis de virement ET message du client qui donne son IBAN ;
 *  - pastille : gris = pas d'attestation ; orange = attestation sans preuve complète ; vert = attestation + preuves complètes. */
import { ibanValide } from './iban'
import type { Instantane, ReglagesCadeaux } from './types'

export type TypeAvantage = 'cheque' | 'objet' | 'virement'
export const TYPES_AVANTAGE: { type: TypeAvantage; nom: string; aide: string }[] = [
  { type: 'cheque', nom: 'Chèque cadeau', aide: 'Émetteur et numéro du chèque' },
  { type: 'objet', nom: 'Cadeau physique', aide: 'Marque et modèle' },
  { type: 'virement', nom: 'Virement bancaire (exceptionnel)', aide: 'À valider par le dirigeant' },
]
export const nomType = (t: TypeAvantage | null | undefined) => TYPES_AVANTAGE.find((x) => x.type === t)?.nom ?? ''

/** Ce qui est saisi dans le bloc. L'IBAN complet n'est JAMAIS ici : seulement s'il est enregistré (chiffré côté serveur) et ses 4 derniers caractères. */
export interface SaisieAvantage {
  type: TypeAvantage | null
  /** valeur TTC en euros (préremplie depuis la marge : une seule saisie) */
  valeur: number | null
  emetteur: string
  numero: string
  designation: string
  titulaire: string
  ibanFin: string
  ibanEnregistre: boolean
  /** case « Virement validé par le dirigeant » */
  confirmeDirigeant: boolean
  /** référence du virement, une fois fait (sinon le libellé à copier est proposé) */
  refVirement: string
  /** date de remise AAAA-MM-JJ */
  dateRemise: string
  /** « M. », « Mme » ou rien (alors seul le nom est écrit) */
  civilite: '' | 'M.' | 'Mme'
  /** domicile du client (adresse de l’avis d’impôt par défaut), écrit après « demeurant » */
  adresse: string
  /** facture du dossier (préremplie depuis la facture lue dans l'onglet Marge) */
  factureNumero: string
  factureDate: string
}
export const SAISIE_VIDE: SaisieAvantage = { type: null, valeur: null, emetteur: '', numero: '', designation: '', titulaire: '', ibanFin: '', ibanEnregistre: false, confirmeDirigeant: false, refVirement: '', dateRemise: '', civilite: '', adresse: '', factureNumero: '', factureDate: '' }

/** Relit une saisie enregistrée (jsonb) sans faire confiance à sa forme */
export function lireSaisie(v: unknown): SaisieAvantage {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  const s = (k: string) => (typeof o[k] === 'string' ? (o[k] as string).slice(0, 300) : '')
  const t = o.type === 'cheque' || o.type === 'objet' || o.type === 'virement' ? o.type : null
  const val = typeof o.valeur === 'number' && Number.isFinite(o.valeur) && o.valeur >= 0 ? Math.round(o.valeur * 100) / 100 : null
  const jour = (k: string) => (/^\d{4}-\d{2}-\d{2}$/.test(s(k)) ? s(k) : '')
  const d = jour('dateRemise')
  return { type: t, valeur: val, emetteur: s('emetteur'), numero: s('numero'), designation: s('designation'), titulaire: s('titulaire'),
    ibanFin: s('ibanFin').replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(-4), ibanEnregistre: o.ibanEnregistre === true,
    confirmeDirigeant: o.confirmeDirigeant === true, refVirement: s('refVirement'), dateRemise: d,
    civilite: o.civilite === 'M.' || o.civilite === 'Mme' ? o.civilite : '', adresse: s('adresse'), factureNumero: s('factureNumero').slice(0, 60), factureDate: jour('factureDate') }
}

/** Ce qu'il manque pour générer l'attestation (vide = bouton actif). `ibanSaisi` = IBAN tapé mais pas encore enregistré.
 *  17/12/2026 : la date de remise n'est plus demandée : vide, elle est posée au jour de la génération (heure de Paris) juste avant de produire.
 *  17/12/2026 : virement : la référence du virement OU le n° de facture est exigé (sinon le PDF imprimerait « facture n° ? » dans la référence). */
export function champsManquants(s: SaisieAvantage, o: { nomClient: string; ibanSaisi?: string } = { nomClient: '' }): string[] {
  const m: string[] = []
  if (!s.type) m.push('Type d’avantage')
  if (!(s.valeur != null && s.valeur > 0)) m.push('Valeur TTC')
  if (!o.nomClient.trim()) m.push('Nom du client (fiche du dossier)')
  if (!s.adresse.trim()) m.push('Adresse du client')
  if (s.type === 'cheque') { if (!s.emetteur.trim()) m.push('Émetteur du chèque cadeau'); if (!s.numero.trim()) m.push('Numéro du chèque cadeau') }
  if (s.type === 'objet' && !s.designation.trim()) m.push('Désignation du cadeau (marque, modèle)')
  if (s.type === 'virement') {
    if (!s.titulaire.trim()) m.push('Titulaire du compte')
    if (!s.ibanEnregistre) m.push(o.ibanSaisi && !ibanValide(o.ibanSaisi) ? 'IBAN valide' : 'IBAN enregistré')
    if (!s.confirmeDirigeant) m.push('Validation du dirigeant')
    if (!s.refVirement.trim() && !s.factureNumero.trim()) m.push('Référence du virement ou n° de facture')
  }
  return m
}

export interface EtatPreuves { signature: boolean; capture: boolean; factureAchat: boolean; avisVirement: boolean; messageIban: boolean }
export const PREUVES_VIDES: EtatPreuves = { signature: false, capture: false, factureAchat: false, avisVirement: false, messageIban: false }

/** Pièces encore attendues pour que la preuve soit complète */
export function preuvesManquantes(type: TypeAvantage | null, p: EtatPreuves): string[] {
  if (!type) return []
  if (type === 'virement') return [!p.avisVirement && 'Avis de virement', !p.messageIban && 'Message du client qui donne son IBAN'].filter(Boolean) as string[]
  return [!(p.signature || p.capture) && 'Signature du client à l’écran ou capture d’un message du client', !p.factureAchat && 'Facture d’achat du cadeau'].filter(Boolean) as string[]
}

export type Pastille = 'gris' | 'orange' | 'vert'
export function pastille(attestation: boolean, type: TypeAvantage | null, p: EtatPreuves): Pastille {
  if (!attestation || !type) return 'gris'
  return preuvesManquantes(type, p).length ? 'orange' : 'vert'
}
export const TEXTE_PASTILLE: Record<Pastille, string> = { gris: 'Pas d’attestation', orange: 'Attestation sans preuve complète', vert: 'Complet' }
export const TEXTE_A_REGENERER = 'Attestation à régénérer'

/** 17/12/2026 : pastille du bloc de l'onglet Marge. Une version existe mais la saisie a changé depuis (pas à jour) : orange « attestation à régénérer »,
 *  même si les preuves sont complètes (la dernière attestation ne dit plus ce qui est saisi). Sinon, la pastille habituelle. */
export function pastilleBloc(o: { attestation: boolean; aJour: boolean; type: TypeAvantage | null; preuves: EtatPreuves }): { couleur: Pastille; texte: string } {
  if (o.attestation && !o.aJour) return { couleur: 'orange', texte: TEXTE_A_REGENERER }
  const c = pastille(o.attestation, o.type, o.preuves)
  return { couleur: c, texte: TEXTE_PASTILLE[c] }
}

/** Libellé à copier dans l'ordre de virement */
export function libelleVirement(numeroDossier: string | null | undefined, numeroFacture: string | null | undefined): string {
  return `Offre commerciale – dossier n° ${(numeroDossier ?? '').trim() || '?'} – facture n° ${(numeroFacture ?? '').trim() || '?'}`
}

/** Empreinte stable d'une saisie : une attestation générée devient « à régénérer » dès que cette empreinte change.
 *  17/12/2026 : seulement ce qui est IMPRIMÉ pour le type choisi. Le titulaire du compte n'est jamais imprimé : il n'y est plus.
 *  Émetteur et numéro ne comptent que pour un chèque cadeau, la désignation que pour un cadeau physique, la fin de l'IBAN et la référence
 *  du virement que pour un virement (les positions restent fixes : champ vide quand il n'est pas imprimé). */
export function empreinteSaisie(s: SaisieAvantage, extra: Record<string, string | number | null | undefined> = {}): string {
  const si = (ok: boolean, v: string) => (ok ? v : '')
  const champs = [s.type, s.valeur, si(s.type === 'cheque', s.emetteur.trim()), si(s.type === 'cheque', s.numero.trim()), si(s.type === 'objet', s.designation.trim()),
    si(s.type === 'virement', s.ibanFin), si(s.type === 'virement', s.refVirement.trim()), s.dateRemise,
    s.civilite, s.adresse.trim(), s.factureNumero.trim(), s.factureDate,
    ...Object.keys(extra).sort().map((k) => `${k}=${extra[k] ?? ''}`)]
  return JSON.stringify(champs)
}

const quand = (iso: string) => { const t = Date.parse(iso); return Number.isNaN(t) ? 0 : t }
/** Forme minimale d'une pièce lue ici (PieceRow de types.ts) */
type PieceAttestation = { kind: string; created_at: string; version: number | null; joint_document_id?: string | null; instantane: Pick<Instantane, 'saisie' | 'signatureClient'> | null }

/** 17/12/2026 (bloquant) : la signature du client à l'écran n'est imprimée que sur la version qu'il a signée, ou sur une version dont la saisie
 *  a la même empreinte que celle-ci. La version signée = la première attestation générée APRÈS la dernière signature et qui la porte.
 *  Aucune attestation depuis la signature (champs incomplets au moment de signer) : la prochaine version la porte, elle devient la version signée.
 *  `imprimable` faux alors qu'une signature existe = « Nouvelle signature du client nécessaire ». */
export function signatureClientImprimable<P extends PieceAttestation>(pieces: P[], saisie: SaisieAvantage): { sig: P | null; imprimable: boolean; signee: P | null } {
  const sig = pieces.filter((p) => p.kind === 'signature').sort((a, b) => quand(b.created_at) - quand(a.created_at))[0] ?? null
  if (!sig) return { sig: null, imprimable: false, signee: null }
  const apres = pieces.filter((p) => p.kind === 'attestation' && quand(p.created_at) >= quand(sig.created_at)).sort((a, b) => (a.version ?? 0) - (b.version ?? 0))
  if (!apres.length) return { sig, imprimable: true, signee: null }
  const signee = apres.find((p) => p.instantane?.signatureClient === true) ?? null
  if (!signee?.instantane?.saisie) return { sig, imprimable: false, signee }
  return { sig, imprimable: empreinteSaisie(lireSaisie(signee.instantane.saisie)) === empreinteSaisie(lireSaisie(saisie)), signee }
}

export interface ElementsFiges { conditions: { version: string; date: string; url: string }; signataire: { nom: string; qualite: string }; signatureSociete: boolean }
/** 17/12/2026 : dès qu'une version existe, conditions de l'offre, signataire et signature + cachet de la société viennent de la dernière version
 *  (figés à la v1 : un changement de réglages ne rend pas les attestations passées « à régénérer » et n'imprime pas les conditions du jour
 *  sur un dossier conclu sous une version antérieure). Les réglages courants ne servent qu'à la v1.
 *  `signatureSocieteDispo` : l'image est lisible dans les réglages (sinon le cadre reste vide, même si la version figée la portait). */
export function elementsFiges(inst: Partial<Pick<Instantane, 'conditions' | 'signataire' | 'signatureSociete'>> | null, r: ReglagesCadeaux, signatureSocieteDispo: boolean): ElementsFiges {
  const c = inst?.conditions, g = inst?.signataire
  return {
    conditions: c ? { version: String(c.version ?? ''), date: String(c.date ?? ''), url: String(c.url ?? '') } : { version: r.conditionsVersion, date: r.conditionsDate, url: r.conditionsUrl },
    signataire: g ? { nom: String(g.nom ?? ''), qualite: String(g.qualite ?? '') } : { nom: r.signataireNom, qualite: r.signataireQualite },
    signatureSociete: (inst ? inst.signatureSociete === true : true) && signatureSocieteDispo,
  }
}
/** 17/12/2026 : lien des conditions affiché dans le bloc : celui de la dernière version, sinon celui des réglages (version et date suivent le lien) */
export function conditionsAffichees(inst: Partial<Pick<Instantane, 'conditions'>> | null, r: ReglagesCadeaux): { version: string; date: string; url: string } {
  const c = inst?.conditions
  return c?.url ? { version: String(c.version ?? ''), date: String(c.date ?? ''), url: c.url } : { version: r.conditionsVersion, date: r.conditionsDate, url: r.conditionsUrl }
}

/** 17/12/2026 : une version plus ancienne est jointe au dossier assurance et la dernière ne l'est pas : proposer de la remplacer */
export function jointeARemplacer<P extends Pick<PieceAttestation, 'kind' | 'version' | 'joint_document_id'>>(pieces: P[]): { ancienne: P; nouvelle: P } | null {
  const atts = pieces.filter((p) => p.kind === 'attestation').sort((a, b) => (b.version ?? 0) - (a.version ?? 0))
  const nouvelle = atts[0]
  if (!nouvelle || nouvelle.joint_document_id) return null
  const ancienne = atts.slice(1).find((p) => !!p.joint_document_id)
  return ancienne ? { ancienne, nouvelle } : null
}
