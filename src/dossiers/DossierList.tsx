import EtapeChip from '../ui/EtapeChip'
import { ETAPES_BUREAU, etapeValide } from '../../supabase/functions/_shared/etapes'
import { blocageTech } from '../../supabase/functions/technicien/lib'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../supabase'
import { useAuth } from '../lib/auth'
import { STATUTS_DOSSIER, STATUTS_TECHNICIEN, STATUT_ANNULE, STATUT_VERS_TECHNICIEN, type Dossier } from './types'
import { useRefs } from './useRefs'
import { getFix } from '../lib/geo'
import { flowChip, needsCalibrage } from '../dispatch/flow'
import { prefetch, qDossiers } from '../offline/queries'
import { verifierCirconstances } from '../../supabase/functions/_shared/circonstances-regle'
import { describeLoadError } from '../offline/cache'
import DossierForm from './DossierForm'
import Plate from '../ui/Plate'
import StatusChip from '../ui/StatusChip'
import { Plus, Search, Send, Wrench } from '../ui/icons'
import NewClientSheet from './NewClientSheet'
import { ChoixVueRG, useVueRG } from '../ui/VueRG'
import { surMajBdg } from '../lib/bdgDirect'

const DispatchSheet = lazy(() => import('../dispatch/DispatchSheet'))
const MeteoAlertes = lazy(() => import('../rdv/MeteoAlertes'))

const TERMINES = ['Clos', 'Annulé', 'Payé']
// Avant l'intervention, c'est l'étape du bureau (en couleur) qui dit où en est le dossier ; ensuite, le statut du parcours (pose…)
const AVANT_RDV = ['Nouveau', 'Infos client reçues', 'Garantie vérifiée', 'Accord assureur']
// 25/11/2026 : l'étape du dossier couvre tout le parcours (SQL 99) : toujours affichée au bureau
const etapeVisible = (_d: Dossier) => true
void AVANT_RDV
// Action la plus utile pour un dossier, proposée directement sur sa ligne (administrateur). Jamais sur un dossier terminé,
// et « Envoyer au technicien » seulement quand le client a rempli son portail (avant : proposé même sur un dossier clos).
function rowAction(d: Dossier): { kind: 'tech' | 'calibreur'; label: string } | null {
  if (TERMINES.includes(d.statut)) return null
  // 30/11/2026 : déjà envoyé par l'app technicien (tech_envoye_at), ou intervention faite / dossier annulé : jamais « Envoyer au technicien »
  if (!d.sent_to_tech_at && !d.tech_envoye_at && !blocageTech(d)) return d.statut === 'Nouveau' ? null : { kind: 'tech', label: 'Envoyer au technicien' }
  if (d.tech_done_at && needsCalibrage(d) && !d.sent_to_calibreur_at) return { kind: 'calibreur', label: 'Envoyer au calibreur' }
  return null
}

// Dernière liste lue : en revenant d'un dossier, la liste est là tout de suite, puis se rafraîchit
let LAST: Dossier[] | null = null

export default function DossierList() {
  const { isStaff, can } = useAuth()
  const nav = useNavigate()
  const { techniciens, calibreurs, ready: refsReady } = useRefs()
  const [rows, setRows] = useState<Dossier[]>(LAST ?? [])
  // techniciens de l'app (contacts) : le nom affiché dans la colonne Technicien (25/11/2026)
  const [nomsTech, setNomsTech] = useState<Record<string, string>>({})
  useEffect(() => { void supabase.from('contacts').select('id,prenom,nom,entreprise').in('type', ['Technicien', 'Partenaire technicien']).then(({ data }) => setNomsTech(Object.fromEntries(((data ?? []) as { id: string; prenom: string | null; nom: string | null; entreprise: string | null }[]).map((c) => [c.id, c.entreprise || [c.prenom, c.nom].filter(Boolean).join(' ')])))) }, [])
  // Statut (SQL 100) : NRP 1, 2, 3… quand le client ne répond pas, vide quand on l'a joint
  async function nrp(d: Dossier, action: string) {
    const { data, error: er } = await supabase.rpc('dossier_nrp', { p_dossier: d.id, p_action: action })
    if (!er) setRows((r) => r.map((x) => (x.id === d.id ? { ...x, nrp: data as number, nrp_at: action === 'vide' ? null : new Date().toISOString(), nrp_source: action === 'vide' ? null : 'manuel' } : x)))
  }
  const quandJoint = (iso: string) => new Date(iso).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).replace(':', ' h ')
  // Statut (SQL 100-102) : menu NRP 1 à 5 / Client joint ; sous le menu, quand le client a été joint (Ringover ou à la main)
  const statutNrp = (d: Dossier) => {
    const x = d as Dossier & { nrp?: number; nrp_at?: string | null; nrp_source?: string | null }, n = x.nrp ?? 0
    const valeur = n > 0 ? `nrp${Math.min(n, 5)}` : x.nrp_at ? 'joint' : 'vide'
    return (
      <span className="nrp" onClick={(e) => e.stopPropagation()}>
        <select className={`nrp-select${n >= 3 ? ' fort' : n > 0 ? ' on' : valeur === 'joint' ? ' ok' : ''}`} value={valeur} onChange={(e) => void nrp(d, e.target.value)} aria-label="Statut">
          <option value="vide">—</option>
          {[1, 2, 3, 4, 5].map((k) => <option key={k} value={`nrp${k}`}>📵 NRP {k}{k === 5 ? '+' : ''}</option>)}
          <option value="joint">✓ Client joint</option>
        </select>
        {n === 0 && x.nrp_at && <small className="nrp-joint">Joint {quandJoint(x.nrp_at)}{x.nrp_source === 'ringover' ? ' · Ringover' : ''}</small>}
        {n > 0 && x.nrp_at && <small className="nrp-joint">dernier essai {quandJoint(x.nrp_at)}{x.nrp_source === 'ringover' ? ' · Ringover' : ''}</small>}
      </span>)
  }
  const [loading, setLoading] = useState(!LAST)
  const [error, setError] = useState('')
  const [q, setQ] = useState('')
  const [vueRG, setVueRG] = useVueRG()
  const [params] = useSearchParams()
  // Par défaut (bureau) : les dossiers en cours seulement ; « Tous » pour voir aussi les clos et annulés
  const [statut, setStatut] = useState(params.get('statut') ?? (isStaff ? 'en_cours' : ''))
  useEffect(() => { const p = params.get('statut'); if (p) setStatut(p) }, [params])
  const [tech, setTech] = useState('')
  const [etape, setEtape] = useState('')
  const [creating, setCreating] = useState(false)
  const [nouveauClient, setNouveauClient] = useState(false)
  const [dispatch, setDispatch] = useState<{ kind: 'tech' | 'calibreur'; d: Dossier } | null>(null)

  const load = useCallback(async () => {
    try { const data = await qDossiers(); LAST = data; setRows(data); setError(''); void prefetch(data) }
    catch (e) { setError(describeLoadError(e, 'Chargement des dossiers')) }
    setLoading(false)
  }, [])
  useEffect(() => { load() }, [load])
  // 16/12/2026 : Vérif BDG en direct dans la liste
  useEffect(() => surMajBdg((m) => setRows((r) => r.map((x) => (x.id === m.id ? { ...x, verif_bdg: m.v as Dossier['verif_bdg'] } : x)))), [])

  // Messages de l'équipe non lus (SQL 73), affichés en pastille sur la ligne
  const [nonLus, setNonLus] = useState<Record<string, number>>({})
  useEffect(() => { if (isStaff) supabase.rpc('messages_non_lus').then(({ data, error }) => { if (!error) setNonLus(Object.fromEntries(((data ?? []) as { dossier_id: string; n: number }[]).map((x) => [x.dossier_id, x.n]))) }) }, [isStaff, rows])
  // 12/12/2026 : pièces du client reçues (avis d’impôt + attestation ; complet = + photo du bris, voiture de face, kilométrage) → le dossier « flashe »
  const [pieces, setPieces] = useState<Record<string, 1 | 2>>({})
  useEffect(() => {
    if (!isStaff || !navigator.onLine) return
    const ids = rows.filter((d) => !TERMINES.includes(d.statut) && !['Posé', 'Facturé'].includes(d.statut)).map((d) => d.id).slice(0, 400)
    if (!ids.length) return
    const parts: string[][] = []; for (let i = 0; i < ids.length; i += 100) parts.push(ids.slice(i, i + 100))
    void Promise.all(parts.map((p) => Promise.all([
      supabase.from('dossier_documents').select('dossier_id,kind').in('dossier_id', p).in('kind', ['carte_grise_client', 'attestation_client']).then((r) => r.data ?? [], () => []),
      supabase.from('photos').select('dossier_id,step_key').in('dossier_id', p).eq('origine', 'client').in('step_key', ['cl_bris_1', 'cl_bris_2', 'cl_bris_3']).then((r) => r.data ?? [], () => []),
    ]))).then((res) => {
      const recu = new Map<string, Set<string>>()
      for (const [docs, phs] of res) {
        for (const x of docs as { dossier_id: string; kind: string }[]) { const s = recu.get(x.dossier_id) ?? new Set<string>(); s.add(x.kind); recu.set(x.dossier_id, s) }
        for (const x of phs as { dossier_id: string; step_key: string }[]) { const s = recu.get(x.dossier_id) ?? new Set<string>(); s.add(x.step_key); recu.set(x.dossier_id, s) }
      }
      const o: Record<string, 1 | 2> = {}
      for (const [id, s] of recu) if (s.has('carte_grise_client') && s.has('attestation_client')) o[id] = s.has('cl_bris_1') && s.has('cl_bris_2') && s.has('cl_bris_3') ? 2 : 1
      setPieces(o)
    })
  }, [isStaff, rows])
  const aEnvoyerRG = (d: Dossier) => !!pieces[d.id] && ['nouveau', 'attente_documents', 'attente_verif_rg'].includes(etapeValide(d.etape_bureau))
  const flash = (d: Dossier) => (!pieces[d.id] ? null : aEnvoyerRG(d)
    ? <span className={`rg-badge crm${pieces[d.id] === 2 ? ' complet' : ''}`} title="Pièces reçues, dossier pas encore envoyé à Réseau Glace">{pieces[d.id] === 2 ? '🟢 Complet · à envoyer à Réseau Glace' : '🟡 Avis d’impôt + attestation · à envoyer à Réseau Glace'}</span>
    : pieces[d.id] === 2 ? <span className="rg-mini" title="Avis d’impôt, attestation, photos et kilométrage reçus">✓ Complet</span> : null)
  const bulle = (d: Dossier) => (nonLus[d.id] ? <span className="chip orange" title="Messages de l’équipe non lus">💬 {nonLus[d.id]}</span> : null)

  // Dossiers venus d'un lien d'apporteur d'affaires : le nom du technicien apporteur, lu une fois par fiche
  const [apporteurs, setApporteurs] = useState<Record<string, string>>({})
  const demandes = useRef(new Set<string>())
  useEffect(() => {
    const ids = [...new Set(rows.map((d) => d.apporteur_contact_id).filter((x): x is string => !!x && !demandes.current.has(x)))]
    if (!ids.length || !navigator.onLine) return
    ids.forEach((id) => demandes.current.add(id))
    supabase.from('contacts').select('id,prenom,nom,entreprise').in('id', ids).then(({ data, error }) => {
      if (error) { ids.forEach((id) => demandes.current.delete(id)); return }
      setApporteurs((a) => ({ ...a, ...Object.fromEntries(((data ?? []) as { id: string; prenom: string; nom: string; entreprise: string | null }[]).map((c) => [c.id, c.entreprise || `${c.prenom} ${c.nom}`.trim()])) }))
    })
  }, [rows])
  const apporteur = (d: Dossier) => d.apporteur_contact_id ? <span className="chip apporteur" title="Client amené par un technicien (lien d’apporteur d’affaires)">🤝 {apporteurs[d.apporteur_contact_id] ?? 'Apporteur'}</span> : null

  // liste des techniciens pas encore lue : « … » plutôt que « Non affecté » sur un dossier affecté
  const techName = (id: string | null, contact?: string | null) => (contact && nomsTech[contact] ? nomsTech[contact]! : !id ? 'Non affecté' : techniciens.find((t) => t.id === id)?.nom ?? (refsReady ? 'Technicien inconnu' : '…'))
  const shown = useMemo(() => {
    const k = q.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
    return rows.filter((d) => {
      if (statut === 'en_cours') { if (TERMINES.includes(d.statut)) return false }
      else if (statut && (isStaff ? d.statut !== statut : STATUT_VERS_TECHNICIEN[d.statut] !== statut)) return false
      if (tech && d.technicien_id !== tech) return false
      if (etape && !(etapeVisible(d) && etapeValide(d.etape_bureau) === etape)) return false
      if (!k) return true
      return (d.plaque ?? '').replace(/-/g, '').includes(k) || d.numero.replace(/\W/g, '').toUpperCase().includes(k)
        || [d.client_nom, d.client_prenom, d.client_email].some((v) => (v ?? '').toUpperCase().includes(q.trim().toUpperCase()))
        || (/\d{4,}/.test(q.replace(/\D/g, '')) && (d.client_telephone ?? '').replace(/\D/g, '').includes(q.replace(/\D/g, '').replace(/^0/, '')))
    })
      // 12/12/2026 : les dossiers à envoyer à Réseau Glace remontent (complets d'abord), le reste garde son ordre ;
      // 15/12/2026 : sauf en vue « À leur place » (ils restent colorés à leur ligne)
      .map((d, i) => ({ d, i, r: vueRG === 'groupee' && aEnvoyerRG(d) ? pieces[d.id]! : 0 })).sort((a, b) => b.r - a.r || a.i - b.i).map((x) => x.d)
  }, [rows, q, statut, tech, etape, isStaff, pieces, vueRG]) // eslint-disable-line react-hooks/exhaustive-deps
  const compteEtapes = useMemo(() => { const c: Record<string, number> = {}; for (const d of rows) if (etapeVisible(d)) { const e = etapeValide(d.etape_bureau); c[e] = (c[e] ?? 0) + 1 } return c }, [rows])
  const chipStatut = (d: Dossier) => (isStaff && etapeVisible(d) ? <EtapeChip etape={d.etape_bureau} /> : <StatusChip statut={d.statut} simple={!isStaff} />)

  async function create(row: Record<string, unknown>): Promise<string | void> {
    if (!navigator.onLine) return 'La création d’un dossier nécessite une connexion.'
    const fix = await getFix(3000)
    const { data, error } = await supabase.from('dossiers').insert({ ...row, geo_lat: fix?.lat ?? null, geo_lng: fix?.lng ?? null, geo_acc: fix?.accuracy ?? null }).select('id').single()
    if (error) return describeLoadError(error, 'Création du dossier')
    nav(`/dossiers/${data.id}`)
  }

  // une seule pastille d'état : le statut, plus la puce du parcours seulement quand elle demande une action (orange)
  // 15/12/2026 : ⚠️ Plaque = avis d’impôt et taxe foncière ne portent pas la même plaque (rien n'est bloqué, on le signale)
  const alerte = (d: Dossier) => { const c = flowChip(d, isStaff); const pl = isStaff && d.alerte_plaque ? <span className="chip red" title={d.alerte_plaque}>⚠️ Plaque à vérifier</span> : null
    const fl = c && c.tone === 'orange' && !TERMINES.includes(d.statut) ? <span className="chip orange">{c.label}</span> : null
    // 15/12/2026 : cession « pas encore signée » visible dans la liste (à faire signer, sans bloquer le rendez-vous)
    const ce = isStaff && d.cession_signee === false && !d.date_intervention && !TERMINES.includes(d.statut) ? <span className="chip orange" title="Recontacter le client pour signer la cession de créance">✍️ Cession à faire signer</span> : null
    const bd = isStaff && d.verif_bdg ? <span className={`chip ${d.verif_bdg === 'ok' ? 'green' : d.verif_bdg === 'refuse' ? 'red' : 'orange'}`}>{{ ok: '✅ Assuré BDG', assure_attente: '🟡 Assuré · attente assurance', attente: '⏳ Vérif en attente', refuse: '❌ Non assuré BDG' }[d.verif_bdg]}</span> : null
    return pl || fl || ce || bd ? <>{bd}{pl}{ce}{fl}</> : null }
  const rdv = (d: Dossier) => d.date_intervention ? `${new Date(`${d.date_intervention.slice(0, 10)}T12:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'short' })}${d.heure_intervention ? ` à ${d.heure_intervention.slice(0, 5).replace(':00', 'h').replace(':', 'h')}` : ''}` : null
  const client = (d: Dossier) => [d.client_prenom, d.client_nom].filter(Boolean).join(' ') || d.client_telephone || 'Client non renseigné'
  const vehicle = (d: Dossier) => [d.marque, d.modele].filter(Boolean).join(' ') || 'Véhicule non renseigné'
  const action = (d: Dossier) => {
    const a = isStaff ? rowAction(d) : null
    return a ? <button className="btn primary small-btn" onClick={(e) => { e.stopPropagation(); e.preventDefault(); setDispatch({ kind: a.kind, d }) }}><Send size={15} />{a.label}</button> : null
  }

  return (
    <div className="page page-large">
      <header className="page-head">
        <div className="page-head-main"><h1>Dossiers</h1><p className="sub">{loading ? 'Chargement…' : `${shown.length} dossier${shown.length > 1 ? 's' : ''}${statut === 'en_cours' ? ' en cours' : statut ? ` au statut « ${statut} »` : ''}`}</p></div>
        {isStaff && <div className="actions"><button className="btn primary" onClick={() => setNouveauClient(true)}><Plus size={18} />Nouveau client</button>
          <button className="link small" onClick={() => setCreating(true)} title="Saisir tout le dossier à la main, sans portail client">ou saisie complète</button></div>}
      </header>
      {isStaff && !can('tableau_de_bord') && <Suspense fallback={null}><MeteoAlertes /></Suspense>}

      <div className="toolbar">
        <div className="toolbar-row">
          <div className="searchbox"><Search size={18} />
            <input className="search" type="search" placeholder="Plaque, nom, téléphone, n° de dossier…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Rechercher" /></div>
          <select value={statut} onChange={(e) => setStatut(e.target.value)} aria-label="Filtrer par statut">
            {isStaff && <option value="en_cours">En cours</option>}<option value="">{isStaff ? 'Tous (y compris clos)' : 'Tous les statuts'}</option>{(isStaff ? [...STATUTS_DOSSIER, STATUT_ANNULE] : STATUTS_TECHNICIEN).map((x) => <option key={x}>{x}</option>)}</select>
          {isStaff && <select value={tech} onChange={(e) => setTech(e.target.value)} aria-label="Filtrer par technicien">
            <option value="">Tous les techniciens</option>{techniciens.filter((t) => t.role === 'technicien').map((t) => <option key={t.id} value={t.id}>{t.nom}</option>)}</select>}
          {/* 25/11/2026 : l'étape en menu déroulant, comme les autres filtres (demande du propriétaire) */}
          {isStaff && <select value={etape} onChange={(e) => setEtape(e.target.value)} aria-label="Filtrer par étape du dossier">
            <option value="">Toutes les étapes ({Object.values(compteEtapes).reduce((a, b) => a + b, 0)})</option>
            {ETAPES_BUREAU.map((x, i) => <option key={x.cle} value={x.cle}>{i + 1}. {x.nom} ({compteEtapes[x.cle] ?? 0})</option>)}</select>}
          {isStaff && rows.some(aEnvoyerRG) && <ChoixVueRG vue={vueRG} onChange={setVueRG} />}
        </div>
      </div>

      <main>
        {error && <p className="error" role="alert">{error}</p>}
        {loading ? <p className="muted">Chargement…</p> : shown.length === 0 ? (
          <div className="empty"><b>{rows.length === 0 ? (isStaff ? 'Aucun dossier pour le moment' : 'Aucun dossier à traiter') : 'Aucun résultat'}</b>
            {rows.length === 0 ? (isStaff ? 'Crée un dossier pour commencer : plaque, véhicule, client.' : 'Les dossiers que l’administrateur t’envoie apparaissent ici.') : 'Essaie une autre plaque ou retire un filtre.'}</div>
        ) : (
          <>
            <table className="dtable">
              <thead><tr><th>Plaque</th><th>Client</th><th>Rendez-vous</th>{isStaff && <th>Technicien</th>}<th>{isStaff ? 'Étape du dossier' : 'Statut'}</th><th /></tr></thead>
              <tbody>
                {shown.map((d) => (
                  <tr key={d.id} className={aEnvoyerRG(d) ? `rg-flash${pieces[d.id] === 2 ? ' complet' : ''}` : undefined} onClick={() => nav(`/dossiers/${d.id}`)}>
                    <td><Plate value={d.plaque} size="sm" /></td>
                    <td className="veh"><b>{client(d)}{isStaff && !['Annulé', 'Clos', 'Posé', 'Facturé', 'Payé'].includes(d.statut) && !verifierCirconstances(d.contexte_sinistre).ok && <span className="sans-circ" title="Les circonstances n’ont pas été écrites (ou sont insuffisantes)">✍️ Sans circonstances</span>}</b><span>{vehicle(d)} · {d.numero}{apporteur(d)}</span></td>
                    <td className="rdv-ligne">{rdv(d) ? <span className="rdv-pill">📅 {rdv(d)}</span> : <span className="muted">—</span>}</td>
                    {isStaff && <td>{techName(d.technicien_id, d.tech_contact_id)}</td>}
                    <td className="st">{chipStatut(d)}{flash(d)}{alerte(d)}{bulle(d)}</td>
                    {/* 15/12/2026 (propriétaire) : colonne Statut (NRP / client joint) retirée de la liste */}
                    <td className="act">{action(d)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="dcards">
              {shown.map((d) => (
                <Link key={d.id} to={`/dossiers/${d.id}`} className={`dcard${aEnvoyerRG(d) ? ` rg-flash${pieces[d.id] === 2 ? ' complet' : ''}` : ''}`}>
                  <div className="top"><Plate value={d.plaque} size="md" />{chipStatut(d)}</div>
                  {flash(d) && <div className="rg-ligne">{flash(d)}</div>}
                  <div className="veh">{client(d)} · {vehicle(d)}</div>
                  <div className="meta">{rdv(d) && <span>📅 {rdv(d)}</span>}{apporteur(d)}{isStaff && <span><Wrench size={12} style={{ verticalAlign: -1 }} /> {techName(d.technicien_id, d.tech_contact_id)}</span>}{isStaff && (d as { nrp?: number }).nrp ? <span className="nrp-chip">📵 NRP {(d as { nrp?: number }).nrp}</span> : null}</div>
                  {(alerte(d) || action(d) || bulle(d)) && <div className="foot">{alerte(d)}{bulle(d)}{action(d)}</div>}
                </Link>
              ))}
            </div>
          </>
        )}
      </main>

      {creating && (
        <div className="overlay"><div className="sheet">
          <button className="close" onClick={() => setCreating(false)} aria-label="Fermer">✕</button>
          <h2>Nouveau dossier</h2>
          <DossierForm techniciens={techniciens} calibreurs={calibreurs} onSave={create} onCancel={() => setCreating(false)} />
        </div></div>
      )}
      {nouveauClient && <NewClientSheet onClose={() => setNouveauClient(false)} />}
      {dispatch && <Suspense fallback={null}><DispatchSheet kind={dispatch.kind} dossier={dispatch.d} onClose={() => setDispatch(null)} onDone={load} /></Suspense>}
    </div>
  )
}
