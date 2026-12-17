import { useEffect, useRef, useState, type ReactNode } from 'react'
import SignatureEcran from '../ui/SignatureEcran'
import { champsManquants, conditionsAffichees, elementsFiges, empreinteSaisie, jointeARemplacer, libelleVirement, lireSaisie, nomType, pastilleBloc, preuvesManquantes,
  SAISIE_VIDE, signatureClientImprimable, TYPES_AVANTAGE, type ElementsFiges, type SaisieAvantage, type TypeAvantage } from './attestation'
import { derniereAttestation, etatPreuves, nomPiece, PREUVES, REGLAGES_CADEAUX_DEFAUT, SOCIETE_ATTESTATION,
  type AvantageRow, type Instantane, type KindPiece, type PieceRow, type ReglagesCadeaux } from './types'
import { ibanCompact, ibanLisible, ibanValide, titulaireDiffere } from './iban'
import { chargerAvantage, deposerPiece, enregistrerSaisie, ibanEnregistrer, ibanLire, ibanRetirer, joindreAssurance, lireFichier, lireReglagesCadeauxBase,
  lireSignatureSociete, MAX_PIECE, mimePiece, ouvrirPiece, retirerAssurance, retirerPreuve, telechargerPiece } from './service'
import { buildAttestationPdf } from './pdfAttestation'
import { fabriquerPack, imageVersJpeg, ordrePack, type PiecePack } from './packComptable'
import './bloc-attestation.css'

// 16/12/2026 (demande du propriétaire, CRM seulement) : attestation de remise d'un avantage commercial, dans l'onglet Marge (administrateur).
//  - Saisie : type (chèque cadeau / cadeau physique / virement exceptionnel, jamais d'espèces), valeur TTC (UNE seule saisie : elle écrit aussi
//    le coût cadeau de la marge par onValeur), civilité, adresse, facture, date de remise, détails selon le type.
//  - La saisie est enregistrée seule (cadeau_avantages, SQL 169) 1 s après la dernière modification, et avant chaque génération ou action IBAN.
//  - « Générer l'attestation » (puis « Régénérer » dès que ce qui est imprimé change) : PDF rangé dans le bucket privé « cadeaux »,
//    chaque version gardée avec un instantané de ce qui a été imprimé. Jamais jointe à l'assurance sans le bouton dédié.
//  - Preuves de remise (signature du client à l'écran, capture, facture d'achat, avis de virement…), pastille gris / orange / vert, pack comptable.
//  - IBAN : jamais gardé ici au-delà de la saisie en cours et de l'affichage de 30 s ; chiffré par la fonction cadeau-iban.
//  Aucune fenêtre du navigateur (alert / confirm) : toutes les confirmations sont à l'écran.
// 17/12/2026 (relecture) :
//  - la signature du client à l'écran n'est imprimée que sur la version qu'il a signée (ou une version de même saisie), sinon
//    « Nouvelle signature du client nécessaire » ; conditions, signataire et signature de la société figés à la v1 ;
//  - date de remise : vide tant qu'elle n'est pas choisie (aujourd'hui affiché), posée au jour de la génération ;
//  - quitter le virement avec un IBAN enregistré : retrait de l'IBAN après confirmation à l'écran ;
//  - pastille orange « attestation à régénérer » quand la saisie a changé depuis la dernière version ;
//  - un échec du seul rechargement après un dépôt réussi n'est plus affiché comme un échec ; onGenere prévient l'onglet Marge.

/** Le dossier complet est passé par l'onglet Marge ; seuls ces champs servent ici */
export interface DossierAttestation {
  id: string; numero?: string | null
  client_prenom?: string | null; client_nom?: string | null; client_adresse?: string | null; adresse_carte_grise?: string | null
  marque?: string | null; modele?: string | null; plaque?: string | null; date_intervention?: string | null
  cadeau_id?: string | null; cadeau_nom?: string | null; cadeau_valeur?: number | null; cadeau_type?: string | null
}

const eur = (n: number) => `${n.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`
const aujourdhui = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
const jourValide = (s: string | null | undefined) => { const j = String(s ?? '').slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(j) ? j : '' }
const jourFr = (s: string) => (s ? new Date(`${s}T12:00:00`).toLocaleDateString('fr-FR') : '—')
const quandFr = (iso: string) => new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Paris' })
const montantTxt = (n: number | null) => (n == null ? '' : String(n).replace('.', ','))
/** « 1 234,50 » → 1234.5 ; vide ou illisible → null */
function lireMontant(s: string): number | null {
  const t = s.replace(/[\s  €]/g, '').replace(',', '.')
  if (!t) return null
  const n = Number(t)
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null
}
const memeMontant = (a: number | null | undefined, b: number | null | undefined) => Math.abs((a ?? 0) - (b ?? 0)) < 0.005

/** Type d'avantage d'après l'identifiant du cadeau (préfixes cheque_ / objet_ / virement_), sinon d'après le type du dossier.
 *  Un identifiant du catalogue sans préfixe (gta, switch_lite, ipad7…) est un objet. */
function typeDepuis(id: string | null | undefined, typeDossier?: string | null): TypeAvantage | null {
  const i = (id ?? '').trim()
  if (i.startsWith('virement_')) return 'virement'
  if (i.startsWith('cheque_')) return 'cheque'
  if (i.startsWith('objet_')) return 'objet'
  if (typeDossier === 'objet' || typeDossier === 'cheque') return typeDossier
  return i ? 'objet' : null
}

/** Conflit de version (index unique cadeau_pieces_version_uq) : une autre génération est passée juste avant.
 *  Le service le signale par « Une autre version vient d'être enregistrée… » (code 23505 sur l'attestation). */
function estConflit(e: unknown): boolean {
  const o = (e ?? {}) as { code?: string; message?: string }
  return o.code === '23505' || /23505|duplicate|autre version/i.test(String(o.message ?? ''))
}
/** Message d'erreur lisible : celui du service (déjà en français, sans détail technique), sinon le texte par défaut
 *  (une erreur brute du navigateur ou de la bibliothèque PDF n'est jamais montrée) */
function texteErreur(e: unknown, defaut: string): string {
  const m = e instanceof Error ? e.message : ''
  return m && m.length <= 200 && !/fetch|network|JWT|violates|duplicate|null value|syntax|Failed|undefined|TypeError|Cannot|is not|propert|Unexpected/i.test(m) ? m : defaut
}
function telecharger(octets: Uint8Array, nom: string) {
  const url = URL.createObjectURL(new Blob([octets as BlobPart], { type: 'application/pdf' }))
  const a = document.createElement('a'); a.href = url; a.download = nom; a.click()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}

/** 17/12/2026 : l'IBAN n'existe déjà plus côté serveur (retiré ailleurs, ou jamais arrivé) : rien à retirer, la saisie peut être nettoyée */
const ibanDejaAbsent = (e: unknown) => /Aucun IBAN enregistré|déjà retiré/i.test(e instanceof Error ? e.message : '')

/** 17/12/2026 : 'quitterVirement' = changement de type alors qu'un IBAN est enregistré ; 'ibanAbandon' = encart « IBAN encore enregistré » */
type Confirmation = { quoi: 'preuve'; piece: PieceRow } | { quoi: 'iban' } | { quoi: 'quitterVirement'; type: TypeAvantage } | { quoi: 'ibanAbandon' } | null
interface PropsMarge { valeurMarge: number | null; chequeMarge: boolean; cadeauIdMarge: string | null; nomCadeauMarge: string | null; lu: { numero: string | null; date: string | null } | null; dossier: DossierAttestation }

/** Saisie de départ quand rien n'est encore enregistré : marge d'abord, puis cadeau annoncé au client (dossier), fiche du dossier, facture lue */
function preremplir(p: PropsMarge): SaisieAvantage {
  const d = p.dossier
  const typeMarge = typeDepuis(p.cadeauIdMarge) ?? (p.valeurMarge && p.valeurMarge > 0 ? (p.chequeMarge ? 'cheque' : 'objet') : null)
  const typeDossier = typeDepuis(d.cadeau_id, d.cadeau_type)
  const type = typeMarge ?? typeDossier
  const valeur = p.valeurMarge && p.valeurMarge > 0 ? p.valeurMarge : d.cadeau_valeur != null && Number(d.cadeau_valeur) > 0 ? Math.round(Number(d.cadeau_valeur) * 100) / 100 : null
  const designation = type !== 'objet' ? '' : (typeMarge === 'objet' && p.nomCadeauMarge) || (typeDossier === 'objet' && d.cadeau_nom) || ''
  // 17/12/2026 : pas de date de remise préremplie (elle serait figée au jour du premier enregistrement automatique, souvent bien avant
  // la remise) : le champ affiche aujourd'hui, et la date du jour est posée juste avant de produire l'attestation si rien n'a été choisi.
  return { ...SAISIE_VIDE, type, valeur, designation: designation.slice(0, 300), dateRemise: '',
    adresse: (d.adresse_carte_grise || d.client_adresse || '').trim().slice(0, 300),
    factureNumero: (p.lu?.numero ?? '').trim().slice(0, 60), factureDate: jourValide(p.lu?.date) }
}

export default function BlocAttestation({ dossier, valeurMarge, chequeMarge, cadeauIdMarge, nomCadeauMarge = null, lu, onValeur, onGenere }: {
  dossier: DossierAttestation
  /** coût cadeau actuel de la marge (TTC), null s'il est vide */
  valeurMarge: number | null
  /** la marge compte le cadeau sans TVA (chèque, virement) */
  chequeMarge: boolean
  /** cadeau choisi dans le catalogue de la marge */
  cadeauIdMarge: string | null
  /** nom de ce cadeau dans le catalogue (désignation d'un objet) */
  nomCadeauMarge?: string | null
  /** facture lue dans l'onglet Marge (numéro, date AAAA-MM-JJ) */
  lu: { numero: string | null; date: string | null } | null
  /** une seule saisie du montant : écrit le coût cadeau de la marge (enregistré avec « Enregistrer la marge ») */
  onValeur: (valeur: number | null, type: TypeAvantage) => void
  /** 17/12/2026 : appelé après chaque version produite (générée ou signée) : l'onglet Marge relit la mention de l'avantage (bloc Devis) */
  onGenere?: () => void
}) {
  const [etat, setEtat] = useState<'chargement' | 'erreur' | 'pret'>('chargement'), [essai, setEssai] = useState(0), [erreurChargement, setErreurChargement] = useState('')
  const [avantage, setAvantage] = useState<AvantageRow | null>(null), [pieces, setPieces] = useState<PieceRow[]>([])
  const [reglages, setReglages] = useState<ReglagesCadeaux>(REGLAGES_CADEAUX_DEFAUT), [sigSociete, setSigSociete] = useState<Uint8Array | null>(null)
  const [saisie, setSaisie] = useState<SaisieAvantage | null>(null), [valeurTxt, setValeurTxt] = useState('')
  const [enreg, setEnreg] = useState<'' | 'attente' | 'cours' | 'ok' | 'erreur'>('')
  const [busy, setBusy] = useState(''), [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)
  const [confirmer, setConfirmer] = useState<Confirmation>(null), [signer, setSigner] = useState(false), [copie, setCopie] = useState(false), [reporte, setReporte] = useState(false)
  // IBAN : la saisie en cours (vidée après l'enregistrement chiffré) et l'affichage limité à 30 s ; rien d'autre n'est gardé
  const [ibanSaisi, setIbanSaisi] = useState(''), [ibanVu, setIbanVu] = useState<{ iban: string; titulaire: string | null } | null>(null), [changerIban, setChangerIban] = useState(false)
  const minuteurIban = useRef<number | null>(null)

  const nomClient = [dossier.client_prenom, dossier.client_nom].map((x) => (x ?? '').trim()).filter(Boolean).join(' ')
  const numero = (dossier.numero ?? '').trim()
  const props: PropsMarge = { valeurMarge, chequeMarge, cadeauIdMarge, nomCadeauMarge, lu, dossier }
  const propsRef = useRef(props); propsRef.current = props
  const onValeurRef = useRef(onValeur); onValeurRef.current = onValeur
  const onGenereRef = useRef(onGenere); onGenereRef.current = onGenere
  // saisie courante (lue par l'enregistrement différé), numéro de modification et dernier numéro enregistré
  const sRef = useRef<SaisieAvantage | null>(null), rev = useRef(0), revSauvee = useRef(0)
  const avRef = useRef<AvantageRow | null>(null), chaine = useRef<Promise<unknown>>(Promise.resolve()), minuteur = useRef<number | null>(null)
  const prec = useRef<{ valeurMarge: number | null; cadeauIdMarge: string | null; luNum: string; luDate: string } | null>(null)
  const fichier = useRef<HTMLInputElement>(null), cible = useRef<Exclude<KindPiece, 'attestation'> | null>(null)
  const ident = { dossierId: dossier.id, dossierNumero: dossier.numero ?? null, clientNom: nomClient }
  const identRef = useRef(ident); identRef.current = ident

  // ---- chargement : avantage + pièces, réglages, présence de la signature de la société ----
  useEffect(() => {
    let fini = false
    setEtat('chargement')
    void (async () => {
      try {
        // réglages et signature de la société sont imprimés : illisibles = rien n'est généré (pas d'attestation avec des réglages par défaut)
        const [ch, reg, sig] = await Promise.all([chargerAvantage(dossier.id), lireReglagesCadeauxBase(), lireSignatureSociete()])
        if (fini) return
        const p = propsRef.current
        const brut = ch.avantage?.saisie
        const dejaSaisi = !!brut && typeof brut === 'object' && Object.keys(brut as object).length > 0
        let s = dejaSaisi ? lireSaisie(brut) : preremplir(p)
        let sale = false, aPousser: { v: number; t: TypeAvantage } | null = null
        if (dejaSaisi) {
          if (s.valeur != null && s.valeur > 0) {
            // la saisie enregistrée (seule, sans clic) est la plus récente : la marge non enregistrée la reprend
            if (!memeMontant(p.valeurMarge, s.valeur) || (s.type && (s.type !== 'objet') !== p.chequeMarge)) aPousser = { v: s.valeur, t: s.type ?? (p.chequeMarge ? 'cheque' : 'objet') }
          } else if (p.valeurMarge && p.valeurMarge > 0) { s = { ...s, valeur: p.valeurMarge }; sale = true }
          if (!s.factureNumero && p.lu?.numero) { s = { ...s, factureNumero: p.lu.numero.trim().slice(0, 60) }; sale = true }
          if (!s.factureDate && jourValide(p.lu?.date)) { s = { ...s, factureDate: jourValide(p.lu?.date) }; sale = true }
        }
        avRef.current = ch.avantage; setAvantage(ch.avantage); setPieces(ch.pieces)
        setReglages(reg); setSigSociete(sig)
        sRef.current = s; setSaisie(s); setValeurTxt(montantTxt(s.valeur))
        rev.current = 0; revSauvee.current = 0
        prec.current = { valeurMarge: p.valeurMarge, cadeauIdMarge: p.cadeauIdMarge, luNum: p.lu?.numero ?? '', luDate: p.lu?.date ?? '' }
        setEnreg(dejaSaisi ? 'ok' : '')
        setEtat('pret')
        if (sale) modifier({})
        if (aPousser) { onValeurRef.current(aPousser.v, aPousser.t); setReporte(true) }
      } catch (e) {
        if (!fini) { setErreurChargement(texteErreur(e, 'L’attestation n’a pas pu être chargée.')); setEtat('erreur') }
      }
    })()
    return () => { fini = true }
  }, [dossier.id, essai]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---- en quittant : l'enregistrement en attente part tout de suite ; l'IBAN affiché est oublié ----
  useEffect(() => () => {
    if (minuteur.current) { clearTimeout(minuteur.current); minuteur.current = null; void enregistrer().catch(() => undefined) }
    if (minuteurIban.current) clearTimeout(minuteurIban.current)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // ---- la marge change (cadeau choisi dans le catalogue, cadeau minimum, facture importée) : la saisie suit ----
  const luNum = lu?.numero ?? '', luDate = lu?.date ?? ''
  useEffect(() => {
    const s = sRef.current, avant = prec.current
    if (etat !== 'pret' || !s || !avant) return
    prec.current = { valeurMarge, cadeauIdMarge, luNum, luDate }
    const p: Partial<SaisieAvantage> = {}
    const idChange = cadeauIdMarge !== avant.cadeauIdMarge
    if (idChange) {
      const t = typeDepuis(cadeauIdMarge)
      if (t && t !== s.type) p.type = t
      if (t === 'objet' && nomCadeauMarge) p.designation = nomCadeauMarge.slice(0, 300)
    }
    if (!memeMontant(valeurMarge, avant.valeurMarge) && !memeMontant(valeurMarge, s.valeur)) {
      p.valeur = valeurMarge && valeurMarge > 0 ? valeurMarge : null
      setValeurTxt(montantTxt(p.valeur))
    }
    if (luNum !== avant.luNum && luNum && !s.factureNumero) p.factureNumero = luNum.trim().slice(0, 60)
    if (luDate !== avant.luDate && jourValide(luDate) && !s.factureDate) p.factureDate = jourValide(luDate)
    if (Object.keys(p).length) modifier(p)
    // un objet choisi dans le catalogue est compté TTC dans la marge (le catalogue pose toujours « chèque »)
    const t2 = p.type ?? s.type
    if (idChange && t2 && valeurMarge != null && (t2 !== 'objet') !== chequeMarge) onValeurRef.current(valeurMarge, t2)
  }, [valeurMarge, cadeauIdMarge, luNum, luDate, etat]) // eslint-disable-line react-hooks/exhaustive-deps

  /** Modifie la saisie ; enregistrement automatique 1 s après la dernière modification */
  function modifier(p: Partial<SaisieAvantage>) {
    if (!sRef.current) return
    const s = { ...sRef.current, ...p }
    sRef.current = s; setSaisie(s); rev.current += 1; setEnreg('attente'); setMsg(null)
    if (minuteur.current) clearTimeout(minuteur.current)
    minuteur.current = window.setTimeout(() => { minuteur.current = null; void enregistrer().catch(() => undefined) }, 1000)
  }

  /** Enregistre la saisie maintenant (les appels passent l'un après l'autre) ; renvoie la ligne de l'avantage */
  function enregistrer(): Promise<AvantageRow> {
    if (minuteur.current) { clearTimeout(minuteur.current); minuteur.current = null }
    // photo de la saisie au moment de l'appel (même si l'enregistrement précédent n'est pas fini)
    const s = sRef.current, r = rev.current, id = identRef.current
    const p = chaine.current.then(async () => {
      if (!s) throw new Error('Saisie absente.')
      if (avRef.current && r <= revSauvee.current) return avRef.current
      setEnreg('cours')
      try {
        const av = await enregistrerSaisie({ ...id, saisie: s })
        avRef.current = av; setAvantage(av); revSauvee.current = Math.max(revSauvee.current, r)
        setEnreg(rev.current === r ? 'ok' : 'attente')
        return av
      } catch (e) { setEnreg('erreur'); throw e }
    })
    chaine.current = p.catch(() => undefined)
    return p
  }

  async function recharger(): Promise<PieceRow[]> {
    const r = await chargerAvantage(dossier.id)
    if (r.avantage) { avRef.current = r.avantage; setAvantage(r.avantage) }
    setPieces(r.pieces)
    return r.pieces
  }
  /** 17/12/2026 : rechargement après une action déjà réussie : un échec ici (coupure réseau) n'est pas un échec de l'action. null = pas rechargé. */
  async function rechargerSansEchec(): Promise<PieceRow[] | null> {
    try { return await recharger() } catch { return null }
  }
  /** 17/12/2026 : la pièce déposée entre tout de suite dans la liste, sans attendre (ni dépendre) du rechargement */
  function ajouterPiece(p: PieceRow) { setPieces((ps) => (ps.some((x) => x.id === p.id) ? ps : [...ps, p])) }
  /** 17/12/2026 : l'avantage suit localement ce que le serveur vient de faire (si le rechargement échoue, l'écran reste juste) */
  function majAvantage(p: Partial<AvantageRow>) { if (avRef.current) { avRef.current = { ...avRef.current, ...p }; setAvantage(avRef.current) } }

  if (etat === 'chargement') return <p className="muted">Chargement de l’attestation…</p>
  if (etat === 'erreur' || !saisie) return (
    <div className="av">
      <p className="error" role="status">{erreurChargement || 'L’attestation n’a pas pu être chargée.'} <span className="muted small">(Connexion, ou base pas encore à jour : SQL 169.)</span></p>
      <button type="button" className="btn" onClick={() => setEssai((n) => n + 1)}>Réessayer</button>
    </div>)

  const s = saisie
  /** 17/12/2026 : conditions, signataire, signature de la société : ceux de la dernière version dès qu'elle existe (figés à la v1), sinon les réglages */
  const figesDe = (ps: PieceRow[]) => elementsFiges(derniereAttestation(ps)?.instantane ?? null, reglages, !!sigSociete)
  const extraDe = (sig: PieceRow | null, f: ElementsFiges) => ({
    client: nomClient, numero, vehicule: `${dossier.marque ?? ''} ${dossier.modele ?? ''}`.trim(), plaque: dossier.plaque ?? '', dateIntervention: dossier.date_intervention ?? '',
    conditions: `${f.conditions.version}|${f.conditions.date}|${f.conditions.url}`, signataire: `${f.signataire.nom}|${f.signataire.qualite}`,
    signatureClient: sig?.id ?? '', signatureSociete: f.signatureSociete ? 1 : 0,
  })
  const derniere = derniereAttestation(pieces)
  const figes = figesDe(pieces)
  // 17/12/2026 : signature du client imprimable seulement sur ce qu'il a signé (sinon elle ne compte pas dans l'empreinte : rien à régénérer pour elle)
  const sigEtat = signatureClientImprimable(pieces, s)
  const sigImprimable = sigEtat.imprimable ? sigEtat.sig : null
  const nouvelleSignature = !!sigEtat.sig && !sigEtat.imprimable
  const empreinte = empreinteSaisie(s, extraDe(sigImprimable, figes))
  const versions = pieces.filter((p) => p.kind === 'attestation').sort((a, b) => (b.version ?? 0) - (a.version ?? 0))
  const aJour = !!derniere && derniere.empreinte === empreinte
  const manquants = champsManquants(s, { nomClient, ibanSaisi })
  const etatP = etatPreuves(pieces)
  // 17/12/2026 : la signature à l'écran ne prouve la remise que si la dernière version la porte (sinon elle portait sur une autre saisie)
  const preuves = { ...etatP, signature: etatP.signature && derniere?.instantane?.signatureClient === true }
  const { couleur, texte: textePastille } = pastilleBloc({ attestation: !!derniere, aJour, type: s.type, preuves })
  const attendues = preuvesManquantes(s.type, preuves)
  const ibanFinVu = s.ibanFin || avantage?.iban_fin || ''
  const ibanRetireLe = avantage?.iban_retire_at ?? null
  // 17/12/2026 : IBAN encore dans la base active alors que l'avantage n'est plus un virement
  // 17/12/2026 : l'état du serveur fait foi (iban_fin posé, iban_retire_at vide), même si le drapeau de la saisie n'a pas été enregistré
  const ibanEnBase = (s.ibanEnregistre || !!avantage?.iban_fin) && !ibanRetireLe
  const ibanResteHorsVirement = s.type !== 'virement' && ibanEnBase
  const libelle = libelleVirement(numero, s.factureNumero)
  const conditionsLien = conditionsAffichees(derniere?.instantane ?? null, reglages)
  const aRemplacer = jointeARemplacer(pieces)
  /** 17/12/2026 : ce que le client signe à l'écran (type et valeur), affiché au-dessus de la zone de signature */
  const resumeAvantage = !s.type ? '' : `${s.type === 'objet' && s.designation.trim() ? `${nomType(s.type)} (${s.designation.trim()})` : nomType(s.type)}${s.valeur != null && s.valeur > 0 ? ` de ${eur(s.valeur)}${s.type === 'virement' ? '' : ' TTC'}` : ''}`
  const occupe = !!busy

  /** Ce qui est imprimé sur la version : gardé avec elle (17/12/2026 : conditions, signataire et signature de la société figés) */
  function instantane(sv: SaisieAvantage, avecSignature: boolean, f: ElementsFiges): Instantane {
    return {
      saisie: sv,
      client: { prenom: (dossier.client_prenom ?? '').trim(), nom: (dossier.client_nom ?? '').trim() },
      dossier: { numero, marque: dossier.marque ?? '', modele: dossier.modele ?? '', plaque: dossier.plaque ?? '', dateIntervention: dossier.date_intervention ?? '' },
      conditions: { ...f.conditions },
      signataire: { ...f.signataire },
      societe: SOCIETE_ATTESTATION,
      signatureClient: avecSignature,
      signatureSociete: f.signatureSociete,
      genereLe: new Date().toISOString(),
    }
  }

  /** Nouvelle version de l'attestation (version = dernière + 1) ; en cas de conflit de version, recharge et réessaie une fois.
   *  17/12/2026 : renvoie la pièce déposée ; date de remise vide = aujourd'hui (Paris), posée dans la saisie avant d'enregistrer ;
   *  la signature du client n'est imprimée que si elle porte sur cette saisie (sinon cadre vide, instantane.signatureClient = false). */
  async function produire(liste: PieceRow[]): Promise<PieceRow> {
    if (sRef.current && !sRef.current.dateRemise) modifier({ dateRemise: aujourdhui() })
    const av = await enregistrer()
    let ps = liste
    for (let tour = 0; ; tour++) {
      const version = (derniereAttestation(ps)?.version ?? 0) + 1
      const sv = sRef.current!
      const etatSig = signatureClientImprimable(ps, sv)
      const sig = etatSig.imprimable ? etatSig.sig : null
      const f = figesDe(ps)
      const inst = instantane(sv, !!sig, f)
      const emp = empreinteSaisie(sv, extraDe(sig, f))
      const octetsSig = sig ? await lireFichier(sig) : null
      const pdf = await buildAttestationPdf(inst, { signatureClient: octetsSig, signatureSociete: f.signatureSociete ? sigSociete : null }, { version })
      try {
        return await deposerPiece({ avantage: av, kind: 'attestation', fichier: new Blob([pdf as BlobPart], { type: 'application/pdf' }),
          nom: `Attestation de remise d’un avantage commercial (v ${version})`, version, empreinte: emp, instantane: inst })
      } catch (e) {
        if (tour === 0 && estConflit(e)) { ps = (await chargerAvantage(dossier.id)).pieces; continue }
        throw e
      }
    }
  }
  /** 17/12/2026 : après une version produite : la pièce entre dans la liste, rechargement sans échec, l'onglet Marge est prévenu ; texte final */
  async function apresProduction(piece: PieceRow, avecSignature: boolean): Promise<string> {
    ajouterPiece(piece)
    const ok = await rechargerSansEchec()
    try { onGenereRef.current?.() } catch { /* l'onglet Marge ne bloque jamais l'attestation */ }
    const signee = piece.instantane?.signatureClient === true
    return `${avecSignature && !signee ? ' Nouvelle signature du client nécessaire : la saisie a changé depuis sa signature, elle n’est pas imprimée.' : ''}${ok ? '' : ' (Liste pas encore actualisée : rechargez la page au besoin.)'}`
  }

  async function generer() {
    setBusy('generer'); setMsg(null); setConfirmer(null)
    try {
      const piece = await produire(pieces)
      const suite = await apresProduction(piece, pieces.some((p) => p.kind === 'signature'))
      setMsg({ ok: true, t: `Attestation v ${piece.version} enregistrée avec le dossier.${suite}` })
    } catch (e) { setMsg({ ok: false, t: texteErreur(e, 'L’attestation n’a pas pu être générée. Réessayez.') }) }
    setBusy('')
  }

  // ---- signature du client à l'écran : preuve, puis nouvelle version signée ----
  async function signatureValidee(png: Uint8Array) {
    setBusy('signature'); setMsg(null)
    let sigPiece: PieceRow
    try {
      const av = await enregistrer()
      sigPiece = await deposerPiece({ avantage: av, kind: 'signature', fichier: new Blob([png as BlobPart], { type: 'image/png' }), nom: 'Signature du client (à l’écran)' })
    } catch (e) { setMsg({ ok: false, t: texteErreur(e, 'La signature n’a pas pu être enregistrée. Réessayez.') }); setBusy(''); return }
    // 17/12/2026 : la signature est enregistrée : quoi qu'il arrive ensuite, le client n'est plus invité à signer de nouveau
    setSigner(false); ajouterPiece(sigPiece)
    const ps = (await rechargerSansEchec()) ?? [...pieces.filter((p) => p.id !== sigPiece.id), sigPiece]
    if (champsManquants(sRef.current!, { nomClient, ibanSaisi }).length) {
      setMsg({ ok: true, t: 'Signature enregistrée. Complétez les champs manquants pour générer l’attestation signée.' })
    } else {
      try {
        const piece = await produire(ps)
        const suite = await apresProduction(piece, true)
        setMsg({ ok: true, t: `Signature enregistrée : attestation v ${piece.version} générée avec la signature du client.${suite}` })
      } catch (e) {
        setMsg({ ok: false, t: `Signature enregistrée, mais l’attestation signée n’a pas pu être générée : ${texteErreur(e, 'réessayez avec « Régénérer ».')}` })
      }
    }
    setBusy('')
  }

  // ---- preuves déposées (PDF ou image ; sur téléphone : appareil photo, galerie ou fichiers) ----
  function choisirFichier(kind: Exclude<KindPiece, 'attestation'>) { cible.current = kind; fichier.current?.click() }
  async function deposer(f: File) {
    const kind = cible.current
    if (!kind) return
    if (f.size > MAX_PIECE) { setMsg({ ok: false, t: 'Fichier trop lourd (20 Mo maximum).' }); return }
    setBusy('preuve'); setMsg(null)
    try {
      let blob: Blob = f, nom = f.name
      if (!mimePiece(f.type, f.name)) {
        // autre format d'image (GIF, AVIF…) : converti en JPEG quand le navigateur sait le lire
        const jpeg = f.type.startsWith('image/') ? await imageVersJpeg(new Uint8Array(await f.arrayBuffer()), f.type) : null
        if (!jpeg) throw new Error('Format non pris en charge : PDF ou image (JPEG, PNG, WebP, HEIC).')
        blob = new Blob([jpeg as BlobPart], { type: 'image/jpeg' }); nom = `${f.name.replace(/\.[^.]*$/, '')}.jpg`
      }
      const av = await enregistrer()
      // le nom finit par l'extension du fichier : le service en déduit le type quand le navigateur ne le donne pas (HEIC)
      const debut = `${nomPiece(kind)} – `
      await deposerPiece({ avantage: av, kind, fichier: blob, nom: `${debut}${nom.slice(-(200 - debut.length))}` })
      await recharger()
      setMsg({ ok: true, t: `${nomPiece(kind)} ajoutée.` })
    } catch (e) { setMsg({ ok: false, t: texteErreur(e, 'Le fichier n’a pas pu être déposé. Réessayez.') }) }
    setBusy('')
  }
  async function retirer(p: PieceRow) {
    setBusy('retirer'); setMsg(null); setConfirmer(null)
    try { await retirerPreuve(p); await recharger(); setMsg({ ok: true, t: `${nomPiece(p.kind)} retirée.` }) }
    catch (e) { setMsg({ ok: false, t: texteErreur(e, 'La pièce n’a pas pu être retirée. Réessayez.') }) }
    setBusy('')
  }

  // ---- dossier assurance : copie de l'attestation, seulement sur demande ----
  async function assurance(p: PieceRow, joindre: boolean) {
    setBusy('assurance'); setMsg(null)
    try {
      const n = joindre ? await joindreAssurance(p) : await retirerAssurance(p)
      setPieces((ps) => ps.map((x) => (x.id === n.id ? n : x)))
      setMsg({ ok: true, t: joindre ? `Attestation v ${p.version} jointe au dossier assurance.` : `Attestation v ${p.version} retirée du dossier assurance.` })
    } catch (e) { setMsg({ ok: false, t: texteErreur(e, 'Action impossible pour le moment. Réessayez.') }) }
    setBusy('')
  }
  /** 17/12/2026 : une version plus ancienne est jointe au dossier assurance : la retirer, puis joindre la dernière */
  async function remplacerAssurance(ancienne: PieceRow, nouvelle: PieceRow) {
    setBusy('assurance'); setMsg(null)
    try {
      const a = await retirerAssurance(ancienne)
      setPieces((ps) => ps.map((x) => (x.id === a.id ? a : x)))
    } catch (e) {
      setMsg({ ok: false, t: texteErreur(e, `La v ${ancienne.version} n’a pas pu être retirée du dossier assurance. Réessayez.`) }); setBusy(''); return
    }
    try {
      const n = await joindreAssurance(nouvelle)
      setPieces((ps) => ps.map((x) => (x.id === n.id ? n : x)))
      setMsg({ ok: true, t: `La v ${nouvelle.version} remplace la v ${ancienne.version} dans le dossier assurance.` })
    } catch (e) {
      setMsg({ ok: false, t: `La v ${ancienne.version} a été retirée du dossier assurance, mais la v ${nouvelle.version} n’a pas pu être jointe : ${texteErreur(e, 'réessayez avec « Joindre au dossier assurance ».')}` })
    }
    setBusy('')
  }

  async function ouvrir(p: PieceRow) {
    try { await ouvrirPiece(p) } catch (e) { setMsg({ ok: false, t: texteErreur(e, 'Aperçu impossible. Réessayez.') }) }
  }
  async function telechargerVersion(p: PieceRow) {
    try { await telechargerPiece(p, `attestation-${numero || 'dossier'}-v${p.version ?? 1}.pdf`) }
    catch (e) { setMsg({ ok: false, t: texteErreur(e, 'Téléchargement impossible. Réessayez.') }) }
  }

  // ---- pack comptable : facture du dossier + dernière attestation + preuves, en un seul PDF ----
  async function pack() {
    setBusy('pack'); setMsg(null)
    try {
      const liste: PiecePack[] = []
      for (const p of ordrePack(pieces)) liste.push({ nom: p.label, mime: p.mime, octets: await lireFichier(p) })
      const octets = await fabriquerPack({ titre: `Pack comptable – dossier ${numero || '?'}`, pieces: liste, versJpeg: imageVersJpeg })
      telecharger(octets, `pack-comptable-${(numero || dossier.id).replace(/[^\w.-]+/g, '-')}.pdf`)
      setMsg({ ok: true, t: 'Pack comptable téléchargé.' })
    } catch (e) { setMsg({ ok: false, t: texteErreur(e, 'Le pack comptable n’a pas pu être créé. Réessayez.') }) }
    setBusy('')
  }

  // ---- IBAN (virement exceptionnel) : chiffré par la fonction cadeau-iban, jamais gardé en clair ----
  async function enregistrerIban() {
    if (!ibanValide(ibanSaisi)) { setMsg({ ok: false, t: 'IBAN invalide : vérifiez la saisie (clé de contrôle).' }); return }
    if (!s.titulaire.trim()) { setMsg({ ok: false, t: 'Saisissez d’abord le titulaire du compte.' }); return }
    setBusy('iban'); setMsg(null)
    try {
      await enregistrer()
      const r = await ibanEnregistrer(dossier.id, ibanCompact(ibanSaisi), s.titulaire.trim())
      setIbanSaisi(''); setChangerIban(false); setIbanVu(null)
      modifier({ ibanFin: r.ibanFin, ibanEnregistre: true })
      // 17/12/2026 : la fonction remet iban_retire_at à vide (nouvel IBAN après un retrait) : l'écran suit même si le rechargement échoue
      majAvantage({ iban_fin: r.ibanFin, iban_retire_at: null })
      await enregistrer()
      await rechargerSansEchec()
      setMsg({ ok: true, t: `IBAN enregistré (chiffré), se terminant par ${r.ibanFin}.` })
    } catch (e) { setMsg({ ok: false, t: texteErreur(e, 'L’IBAN n’a pas pu être enregistré. Réessayez.') }) }
    setBusy('')
  }
  async function afficherIban() {
    setBusy('iban'); setMsg(null)
    try {
      await enregistrer()
      const r = await ibanLire(dossier.id)
      setIbanVu(r)
      if (minuteurIban.current) clearTimeout(minuteurIban.current)
      minuteurIban.current = window.setTimeout(() => { minuteurIban.current = null; setIbanVu(null) }, 30000)
    } catch (e) { setMsg({ ok: false, t: texteErreur(e, 'L’IBAN n’a pas pu être lu. Réessayez.') }) }
    setBusy('')
  }
  function masquerIban() { if (minuteurIban.current) { clearTimeout(minuteurIban.current); minuteurIban.current = null } setIbanVu(null) }
  async function retirerIban() {
    setBusy('iban'); setMsg(null); setConfirmer(null)
    try {
      await enregistrer()
      await ibanRetirer(dossier.id)
      masquerIban()
      majAvantage({ iban_retire_at: new Date().toISOString() })
      await rechargerSansEchec()
      setMsg({ ok: true, t: 'IBAN retiré de la base active (archivé avec les pièces comptables).' })
    } catch (e) { setMsg({ ok: false, t: texteErreur(e, 'L’IBAN n’a pas pu être retiré. Réessayez.') }) }
    setBusy('')
  }
  /** 17/12/2026 : aucun virement n'aura lieu (type changé, ou IBAN resté en base hors virement) : l'IBAN est retiré de la base active,
   *  puis la saisie oublie l'IBAN et le titulaire. `nouveauType` : le type demandé, appliqué seulement une fois l'IBAN retiré. */
  async function abandonnerIban(nouveauType: TypeAvantage | null) {
    setBusy('iban'); setMsg(null); setConfirmer(null)
    try {
      await enregistrer()
      try { await ibanRetirer(dossier.id) } catch (e) { if (!ibanDejaAbsent(e)) throw e }
      masquerIban(); setIbanSaisi(''); setChangerIban(false)
      majAvantage({ iban_retire_at: avRef.current?.iban_retire_at ?? new Date().toISOString() })
      await rechargerSansEchec()
      const nettoyage: Partial<SaisieAvantage> = { ibanEnregistre: false, ibanFin: '', titulaire: '' }
      if (nouveauType) appliquerType(nouveauType, nettoyage)
      else modifier(nettoyage)
      setMsg({ ok: true, t: `IBAN retiré de la base active (archivé avec les pièces comptables).${nouveauType ? ` Avantage passé en « ${nomType(nouveauType)} ».` : ''}` })
    } catch (e) {
      const t = texteErreur(e, 'L’IBAN n’a pas pu être retiré. Réessayez.')
      setMsg({ ok: false, t: nouveauType ? `${t} Le type d’avantage n’a pas changé.` : t })
    }
    setBusy('')
  }
  async function copier() {
    try { await navigator.clipboard.writeText(libelle); setCopie(true); setTimeout(() => setCopie(false), 2500) }
    catch { setMsg({ ok: false, t: 'Copie impossible : sélectionnez le libellé et copiez-le.' }) }
  }

  // ---- saisie ----
  function changerValeur(t: string) {
    setValeurTxt(t)
    const v = lireMontant(t)
    modifier({ valeur: v })
    onValeurRef.current(v, s.type ?? (chequeMarge ? 'cheque' : 'objet')); setReporte(true)
  }
  function changerType(t: TypeAvantage) {
    // 17/12/2026 : quitter le virement avec un IBAN enregistré (pas encore retiré) : confirmation à l'écran, puis retrait de l'IBAN
    if (s.type === 'virement' && t !== 'virement' && ibanEnBase) { setConfirmer({ quoi: 'quitterVirement', type: t }); setMsg(null); return }
    if (confirmer?.quoi === 'quitterVirement') setConfirmer(null)
    appliquerType(t)
  }
  /** Change le type (saisie la plus récente : peut être appelé après une attente) ; `plus` = autres champs modifiés en même temps */
  function appliquerType(t: TypeAvantage, plus: Partial<SaisieAvantage> = {}) {
    const sv = sRef.current ?? s
    const p: Partial<SaisieAvantage> = { ...plus, type: t }
    if (t === 'objet' && !sv.designation.trim()) p.designation = ((typeDepuis(cadeauIdMarge) === 'objet' && nomCadeauMarge) || (typeDepuis(dossier.cadeau_id, dossier.cadeau_type) === 'objet' && dossier.cadeau_nom) || '').slice(0, 300)
    modifier(p)
    if (sv.valeur != null) { onValeurRef.current(sv.valeur, t); setReporte(true) }
  }
  const texte = (label: ReactNode, v: string, set: (x: string) => void, o: { aide?: ReactNode; type?: string; max?: number; placeholder?: string; large?: boolean } = {}) => (
    <label className={`av-champ${o.large ? ' large' : ''}`}><span>{label}</span>
      <input type={o.type ?? 'text'} value={v} maxLength={o.max ?? 300} placeholder={o.placeholder} onChange={(e) => set(e.target.value)} />
      {o.aide && <small className="muted">{o.aide}</small>}</label>)
  const seg = <T extends string>(v: T, opts: [T, string][], set: (x: T) => void, label: string) => (
    <span className="mg-seg large av-seg" role="group" aria-label={label}>{opts.map(([k, l]) => (
      <button key={k || 'aucun'} type="button" className={v === k ? 'on' : ''} aria-pressed={v === k} onClick={() => set(k)}>{l}</button>))}</span>)

  const preuvesType = PREUVES.filter((p) => (s.type ? p.pour.includes(s.type) : false))
  const autres = pieces.filter((p) => p.kind !== 'attestation' && !preuvesType.some((x) => x.kind === p.kind))
  const ligne = (p: PieceRow) => (
    <li key={p.id} className="av-piece">
      <span className="av-piece-nom">{p.label}<small className="muted"> · {quandFr(p.created_at)}</small></span>
      <span className="av-piece-act">
        <button type="button" className="mg-lien" onClick={() => void ouvrir(p)}>Aperçu</button>
        {confirmer?.quoi === 'preuve' && confirmer.piece.id === p.id
          ? <span className="av-confirm">Retirer cette pièce ?
            <button type="button" className="btn danger small-btn" disabled={occupe} onClick={() => void retirer(p)}>Oui, retirer</button>
            <button type="button" className="btn ghost small-btn" onClick={() => setConfirmer(null)}>Annuler</button></span>
          : <button type="button" className="mg-lien av-retirer" disabled={occupe} onClick={() => setConfirmer({ quoi: 'preuve', piece: p })}>Retirer</button>}
      </span>
    </li>)

  return (
    <div className="av">
      <input ref={fichier} type="file" accept="application/pdf,image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void deposer(f) }} />

      <div className="av-tete">
        <span className={`av-pastille ${couleur}`}><i aria-hidden />{textePastille}</span>
        <span className={`av-etat ${enreg}`} role="status">{enreg === 'cours' ? 'Enregistrement…' : enreg === 'attente' ? 'Modifié…' : enreg === 'ok' ? 'Enregistré ✓' : enreg === 'erreur' ? 'Non enregistré : réessayez' : ''}</span>
        {enreg === 'erreur' && <button type="button" className="mg-lien" onClick={() => void enregistrer().catch(() => undefined)}>Réessayer</button>}
        {/* 17/12/2026 : conditions de la dernière version (celles du dossier), sinon celles des réglages */}
        {conditionsLien.url && <a className="av-conditions" href={conditionsLien.url} target="_blank" rel="noopener noreferrer">
          Conditions de l’offre{conditionsLien.version ? ` (version ${conditionsLien.version}${conditionsLien.date ? ` du ${jourFr(conditionsLien.date)}` : ''})` : ''} ↗</a>}
      </div>
      {couleur !== 'vert' && attendues.length > 0 && <p className="av-attendu">Preuves attendues : {attendues.join(' ; ')}.</p>}

      {/* ---- 1. L'avantage ---- */}
      <div className="av-q">
        <span className="av-titre">Type d’avantage</span>
        {seg<TypeAvantage | ''>(s.type ?? '', TYPES_AVANTAGE.map((x) => [x.type, x.nom] as [TypeAvantage, string]), (t) => { if (t) changerType(t) }, 'Type d’avantage')}
        {confirmer?.quoi === 'quitterVirement' && <div className="av-confirm-bloc" role="alertdialog" aria-label="Retirer l’IBAN enregistré">
          <span>Un IBAN est enregistré pour ce dossier{ibanFinVu ? ` (se terminant par ${ibanFinVu})` : ''}. Passer à « {nomType(confirmer.type)} » le retire de la base active
            (archivé avec les pièces comptables).</span>
          <span className="av-confirm-act">
            <button type="button" className="btn danger small-btn" disabled={occupe} onClick={() => void abandonnerIban(confirmer.type)}>{busy === 'iban' ? 'Retrait…' : 'Oui, retirer l’IBAN et changer'}</button>
            <button type="button" className="btn ghost small-btn" disabled={occupe} onClick={() => setConfirmer(null)}>Annuler</button></span>
        </div>}
        {/* 17/12/2026 : IBAN encore en base alors que l'avantage n'est plus un virement (type changé par la marge, par exemple) */}
        {ibanResteHorsVirement && confirmer?.quoi !== 'quitterVirement' && <div className="av-confirm-bloc">
          <span className="av-iban-reste">⚠ Un IBAN est encore enregistré pour ce dossier{ibanFinVu ? ` (se terminant par ${ibanFinVu})` : ''} : aucun virement n’est prévu, retirez-le de la base.</span>
          {confirmer?.quoi === 'ibanAbandon'
            ? <span className="av-confirm-act">L’IBAN sera retiré de la base active et archivé avec les pièces comptables.
              <button type="button" className="btn danger small-btn" disabled={occupe} onClick={() => void abandonnerIban(null)}>{busy === 'iban' ? 'Retrait…' : 'Oui, retirer l’IBAN'}</button>
              <button type="button" className="btn ghost small-btn" disabled={occupe} onClick={() => setConfirmer(null)}>Annuler</button></span>
            : <span className="av-confirm-act"><button type="button" className="btn" disabled={occupe} onClick={() => setConfirmer({ quoi: 'ibanAbandon' })}>Retirer l’IBAN de la base</button></span>}
        </div>}
        <div className="av-grille">
          <label className="av-champ"><span>Valeur TTC</span>
            <span className="mg-saisie"><input value={valeurTxt} inputMode="decimal" placeholder="0,00" onChange={(e) => changerValeur(e.target.value)} onFocus={(e) => e.target.select()} /><b className="mg-u">€ TTC</b></span>
            <small className="muted">Même montant que le coût cadeau de la marge (une seule saisie).</small></label>
          {/* 17/12/2026 : vide = aujourd'hui affiché ; la date du jour est posée à la génération si elle n'a pas été choisie */}
          {texte('Date de remise', s.dateRemise || aujourdhui(), (x) => modifier({ dateRemise: jourValide(x) }),
            { type: 'date', aide: s.dateRemise ? undefined : 'Aujourd’hui par défaut : posée au jour de la génération.' })}
        </div>
        {reporte && <p className="muted small">Coût cadeau de la marge mis à jour depuis ce bloc : il est gardé avec « Enregistrer la marge » (en bas de l’onglet).</p>}

        {s.type === 'cheque' && <div className="av-grille">
          {texte('Émetteur du chèque cadeau', s.emetteur, (x) => modifier({ emetteur: x }), { placeholder: 'Ex. : Illicado, Fnac…', max: 120 })}
          {texte('Numéro du chèque cadeau', s.numero, (x) => modifier({ numero: x }), { max: 80 })}
        </div>}
        {s.type === 'objet' && texte('Désignation (marque, modèle)', s.designation, (x) => modifier({ designation: x }), { large: true, max: 200, placeholder: 'Ex. : Nintendo Switch Lite' })}
        {s.type === 'virement' && <div className="av-virement">
          <p className="mg-alerte">⚠ Virement = à valider par le dirigeant. Exceptionnel : préférez un chèque cadeau ou un cadeau physique.</p>
          {/* 17/12/2026 : « (obligatoire) » dans le même élément que le texte (sinon il se détache à droite sur iPhone) */}
          <label className="mg-case"><input type="checkbox" checked={s.confirmeDirigeant} onChange={(e) => modifier({ confirmeDirigeant: e.target.checked })} /> <span>Virement validé par le dirigeant <b>(obligatoire)</b></span></label>
          {texte('Titulaire du compte', s.titulaire, (x) => modifier({ titulaire: x }), { max: 140, large: true })}
          {/* 17/12/2026 : comparaison avec le nom de famille seul (RIB au format « NOM Prénom » ou « M OU MME NOM PRÉNOM ») */}
          {titulaireDiffere(s.titulaire, (dossier.client_nom ?? '').trim()) && <p className="mg-alerte">⚠ Le titulaire du compte ne semble pas être le client ({nomClient}). Vérifiez (compte joint, nom d’usage) avant de virer.</p>}
          {/* 17/12/2026 : avis de virement déposé, IBAN toujours en base : rappel de le retirer (règle : retiré de la base active après le virement) */}
          {etatP.avisVirement && ibanEnBase && <p className="mg-info av-info">Avis de virement déposé : retirez maintenant l’IBAN de la base (« Virement fait »).</p>}

          {ibanRetireLe && !changerIban ? <div className="av-iban-zone">
              <p className="av-iban-info">🗄️ IBAN{ibanFinVu ? ` se terminant par ${ibanFinVu}` : ''} retiré de la base le {quandFr(ibanRetireLe)} (archivé avec les pièces comptables).</p>
              {/* 17/12/2026 : virement rejeté ou IBAN à refaire après le retrait */}
              <button type="button" className="mg-lien" disabled={occupe} onClick={() => { setChangerIban(true); setIbanSaisi(''); masquerIban() }}>Saisir un nouvel IBAN</button>
            </div>
            : ibanEnBase && !changerIban ? <div className="av-iban-zone">
              <p className="av-iban-info">🔒 IBAN enregistré (chiffré), se terminant par <b>{ibanFinVu || '????'}</b></p>
              {ibanVu && <p className="av-iban-vu"><span className="av-iban-txt">{ibanLisible(ibanVu.iban)}</span>{ibanVu.titulaire ? <small> · {ibanVu.titulaire}</small> : null}
                <small className="muted"> · masqué dans 30 s</small> <button type="button" className="mg-lien" onClick={masquerIban}>Masquer</button></p>}
              <div className="av-actions">
                {!ibanVu && <button type="button" className="btn" disabled={occupe} onClick={() => void afficherIban()}>{busy === 'iban' ? '…' : '👁️ Afficher l’IBAN'}</button>}
                {confirmer?.quoi === 'iban'
                  ? <span className="av-confirm">Le virement est fait ? L’IBAN sera retiré de la base active et archivé.
                    <button type="button" className="btn danger small-btn" disabled={occupe} onClick={() => void retirerIban()}>Oui, retirer l’IBAN</button>
                    <button type="button" className="btn ghost small-btn" onClick={() => setConfirmer(null)}>Annuler</button></span>
                  : <button type="button" className="btn" disabled={occupe} onClick={() => setConfirmer({ quoi: 'iban' })}>✅ Virement fait : retirer l’IBAN de la base</button>}
                <button type="button" className="mg-lien" disabled={occupe} onClick={() => { setChangerIban(true); masquerIban() }}>Remplacer l’IBAN</button>
              </div>
            </div>
            : <div className="av-iban-zone">
              <label className="av-champ large"><span>IBAN du client</span>
                <input className="av-iban-txt" type="text" value={ibanLisible(ibanSaisi)} autoComplete="off" inputMode="text" autoCapitalize="characters" autoCorrect="off" spellCheck={false}
                  placeholder="FR76 …" maxLength={50} onChange={(e) => setIbanSaisi(ibanCompact(e.target.value).slice(0, 34))} />
                {/* 17/12/2026 : sur téléphone, le champ ne montre pas tout l'IBAN : relu en entier ici (affiché sous 900 px seulement) */}
                {ibanSaisi && <span className="av-iban-relu" aria-hidden>{ibanLisible(ibanSaisi)}</span>}
                <small className={ibanSaisi && !ibanValide(ibanSaisi) ? 'error' : 'muted'}>{!ibanSaisi ? 'Jamais gardé en clair : chiffré dès l’enregistrement, seuls les 4 derniers caractères restent visibles.'
                  : ibanValide(ibanSaisi) ? 'IBAN valide ✓' : 'IBAN incomplet ou clé de contrôle fausse.'}</small></label>
              <div className="av-actions">
                <button type="button" className="btn primary" disabled={occupe || !ibanValide(ibanSaisi) || !s.titulaire.trim()} onClick={() => void enregistrerIban()}>{busy === 'iban' ? 'Enregistrement…' : '🔒 Enregistrer l’IBAN (chiffré)'}</button>
                {changerIban && <button type="button" className="btn ghost" disabled={occupe} onClick={() => { setChangerIban(false); setIbanSaisi('') }}>Annuler</button>}
              </div>
            </div>}

          {texte('Référence du virement', s.refVirement, (x) => modifier({ refVirement: x }), { max: 120, aide: 'Une fois le virement fait (référence donnée par la banque).' })}
          <div className="av-libelle">
            <span className="av-titre">Libellé à copier dans l’ordre de virement</span>
            {/* 17/12/2026 : zone de texte sur 2 lignes (un champ d'une ligne coupait le libellé sur iPhone) ; « Copier » dessous sur téléphone */}
            <span className="av-libelle-l"><textarea readOnly rows={2} value={libelle} onFocus={(e) => e.target.select()} aria-label="Libellé du virement" />
              <button type="button" className="btn" onClick={() => void copier()}>{copie ? 'Copié ✓' : 'Copier'}</button></span>
          </div>
        </div>}
      </div>

      {/* ---- 2. Le client et la facture ---- */}
      <div className="av-q">
        <span className="av-titre">Client et facture</span>
        <p className="small">Bénéficiaire : <b>{nomClient || '— (nom absent de la fiche du dossier)'}</b></p>
        <div className="av-grille">
          <div className="av-champ"><span>Civilité</span>{seg(s.civilite, [['', '—'], ['M.', 'M.'], ['Mme', 'Mme']], (x) => modifier({ civilite: x }), 'Civilité')}</div>
          {texte('Adresse du client', s.adresse, (x) => modifier({ adresse: x }), { large: true, aide: 'Adresse de l’avis d’impôt par défaut.' })}
          {texte('Facture n°', s.factureNumero, (x) => modifier({ factureNumero: x }), { max: 60 })}
          {texte('Date de la facture', s.factureDate, (x) => modifier({ factureDate: jourValide(x) }), { type: 'date' })}
        </div>
      </div>

      {/* ---- 3. Génération et versions ---- */}
      <div className="av-q">
        <span className="av-titre">Attestation</span>
        {manquants.length > 0 && <div className="av-manque"><b>À compléter avant de générer :</b><ul>{manquants.map((m) => <li key={m}>{m}</li>)}</ul></div>}
        {derniere && !aJour && manquants.length === 0 && <p className="mg-info av-info">Modifiée depuis la version {derniere.version} : régénérez l’attestation.</p>}
        {/* 17/12/2026 : la signature du client ne porte pas sur la saisie actuelle : elle ne sera pas imprimée */}
        {nouvelleSignature && <p className="mg-alerte av-info">Nouvelle signature du client nécessaire : la saisie a changé depuis sa signature
          {sigEtat.signee ? ` (v ${sigEtat.signee.version})` : ''}, elle n’est pas imprimée sur une nouvelle version.</p>}
        <div className="av-actions">
          <button type="button" className="btn primary av-generer" disabled={occupe || manquants.length > 0 || aJour} onClick={() => void generer()}>
            {busy === 'generer' ? 'Création du PDF…' : !derniere ? '📄 Générer l’attestation' : aJour ? `Attestation à jour (v ${derniere.version})` : `🔄 Régénérer (v ${(derniere.version ?? 0) + 1})`}</button>
        </div>
        {/* 17/12/2026 : une version plus ancienne est jointe au dossier assurance : proposer de la remplacer par la dernière */}
        {aRemplacer && <div className="av-confirm-bloc av-remplacer" role="status">
          <span>La v {aRemplacer.ancienne.version} est jointe au dossier assurance : la remplacer par la v {aRemplacer.nouvelle.version} ?</span>
          <span className="av-confirm-act"><button type="button" className="btn" disabled={occupe} onClick={() => void remplacerAssurance(aRemplacer.ancienne, aRemplacer.nouvelle)}>
            {busy === 'assurance' ? 'Remplacement…' : `Remplacer par la v ${aRemplacer.nouvelle.version}`}</button></span>
        </div>}
        {versions.length > 0 && <ul className="av-liste">{versions.map((p) => (
          <li key={p.id} className="av-version">
            <span className="av-piece-nom"><b>v {p.version}</b> <small className="muted">· {quandFr(p.created_at)}</small>
              {p.joint_document_id && <small className="av-joint"> · Jointe au dossier assurance</small>}</span>
            <span className="av-piece-act">
              <button type="button" className="mg-lien" onClick={() => void ouvrir(p)}>Aperçu</button>
              <button type="button" className="mg-lien" onClick={() => void telechargerVersion(p)}>Télécharger</button>
              {p.joint_document_id
                ? <button type="button" className="mg-lien" disabled={occupe} onClick={() => void assurance(p, false)}>Retirer du dossier assurance</button>
                : p.id === derniere?.id && <button type="button" className="mg-lien" disabled={occupe} onClick={() => void assurance(p, true)}>Joindre au dossier assurance</button>}
            </span>
          </li>))}</ul>}
        <small className="muted">L’attestation n’est jamais envoyée à l’assurance sans « Joindre au dossier assurance » (demande d’un assureur ou d’un expert).</small>
      </div>

      {/* ---- 4. Preuves de remise ---- */}
      <div className="av-q">
        <span className="av-titre">Preuves de remise</span>
        {!s.type && <p className="muted small">Choisissez d’abord le type d’avantage.</p>}
        {preuvesType.map((x) => {
          const deposees = pieces.filter((p) => p.kind === x.kind).sort((a, b) => b.created_at.localeCompare(a.created_at))
          return (
            <div key={x.kind} className="av-preuve">
              <div className="av-preuve-tete">
                <span><b>{deposees.length ? '✓ ' : ''}{x.nom}</b><small className="muted"> — {x.aide}{x.kind === 'facture_dossier' ? ' (la facture lue par l’IA n’est pas gardée : déposez son PDF ici)' : ''}</small></span>
                {x.kind === 'signature'
                  ? !signer && <button type="button" className="btn" disabled={occupe} onClick={() => { setSigner(true); setMsg(null) }}>✍️ Faire signer le client à l’écran</button>
                  : <button type="button" className="btn" disabled={occupe} onClick={() => choisirFichier(x.kind)}>{busy === 'preuve' && cible.current === x.kind ? 'Envoi…' : '📎 Ajouter (PDF ou photo)'}</button>}
              </div>
              {x.kind === 'signature' && signer && <div className="av-sig">
                {/* 17/12/2026 : le client voit ce qu'il signe (type et valeur) */}
                <SignatureEcran titre={`Bon pour réception – ${resumeAvantage}${resumeAvantage ? ' – ' : ''}${nomClient || 'le client'} signe ci-dessous`} onValider={signatureValidee} onAnnuler={() => setSigner(false)} occupe={busy === 'signature'} />
              </div>}
              {deposees.length > 0 && <ul className="av-liste">{deposees.map(ligne)}</ul>}
            </div>)
        })}
        {autres.length > 0 && <div className="av-preuve">
          <div className="av-preuve-tete"><span><b>Autres pièces déposées</b><small className="muted"> — pour un autre type d’avantage</small></span></div>
          <ul className="av-liste">{autres.map(ligne)}</ul>
        </div>}
      </div>

      {/* ---- 5. Pack comptable ---- */}
      <div className="av-q">
        <div className="av-actions">
          <button type="button" className="btn" disabled={occupe || pieces.length === 0} onClick={() => void pack()}>{busy === 'pack' ? 'Création du pack…' : '🗂️ Pack comptable (PDF)'}</button>
          <small className="muted">Facture du dossier + dernière attestation + preuves, en un seul PDF.{pieces.some((p) => p.kind === 'facture_dossier') ? '' : ' Ajoutez la facture du dossier pour un pack complet.'}</small>
        </div>
      </div>

      {msg && <p className={msg.ok ? 'tech-ok' : 'error'} role="status">{msg.t}</p>}
    </div>
  )
}
