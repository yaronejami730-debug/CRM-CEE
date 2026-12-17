import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { qDossiers } from '../offline/queries'
import { supabase } from '../supabase'
import { describeLoadError } from '../offline/cache'
import type { Dossier } from '../dossiers/types'
import { useRefs } from '../dossiers/useRefs'
import { needsCalibrage } from '../dispatch/flow'
import { computeMetrics, type Alert } from './metrics'
import Plate from '../ui/Plate'
import { Plus } from '../ui/icons'
import NewClientSheet from '../dossiers/NewClientSheet'
import { calculerTableau, DEPUIS_LEADS, LEAD_COLONNES, PERIODES, type LeadStat, type Periode, type Tendance } from './stats'
import './dashboard.css'

const Graphiques = lazy(() => import('./Graphiques'))
const MeteoAlertes = lazy(() => import('../rdv/MeteoAlertes'))
const ACompleter = lazy(() => import('./ACompleter'))
import ATraiter, { type LigneATraiter } from './ATraiter'
const CreneauxAConfirmer = lazy(() => import('../tech/TechCrm').then((m) => ({ default: m.CreneauxAConfirmer })))
const MercisAEnvoyer = lazy(() => import('../tech/TechCrm').then((m) => ({ default: m.MercisAEnvoyer })))

// Accueil du bureau (21/11/2026) : « Aujourd'hui ». Ce qu'il faut faire maintenant, calculé depuis les dossiers déjà chargés
// (même cache hors ligne que la liste). Aucune nouvelle règle métier : on regroupe l'existant.
const FINAL = ['Clos', 'Annulé', 'Payé']
const KIND: Record<Alert['kind'], string> = { declaration: 'Déclaration tardive', bloque: 'Sans mouvement', relance15: 'Relance J+15', impaye30: 'Impayé J+30', calibrage: 'À envoyer au calibreur', non_ouvert: 'Pas ouvert par le technicien', non_calibre: 'Non calibré' }
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const heure = (h: string | null | undefined) => (h ? h.slice(0, 5).replace(':', 'h') : '—')
const DAY = 86_400_000
const CLE_PERIODE = 'tb-periode'
const periodeLue = (): Periode => { const n = Number(localStorage.getItem(CLE_PERIODE)); return (PERIODES as number[]).includes(n) ? (n as Periode) : 30 }

// Petite tendance : flèche, écart et pourcentage contre la période d'avant
function Pastille({ x, avant }: { x: Tendance; avant: string }) {
  const sens = x.ecart > 0 ? 'hausse' : x.ecart < 0 ? 'baisse' : 'stable'
  const txt = x.ecart === 0 ? '= stable' : `${x.ecart > 0 ? '▲ +' : '▼ −'}${Math.abs(x.ecart)}${x.pct != null ? ` (${x.pct > 0 ? '+' : ''}${x.pct} %)` : ''}`
  return <><span className={`tb-pastille ${sens}`}>{txt}</span><small>{avant}</small></>
}
// Courbe miniature en SVG (sans recharts, pour s'afficher tout de suite)
function Spark({ valeurs, couleur }: { valeurs: number[]; couleur: string }) {
  if (valeurs.length < 2 || !valeurs.some(Boolean)) return null
  const max = Math.max(...valeurs), W = 100, H = 28
  const pts = valeurs.map((v, i) => `${((i / (valeurs.length - 1)) * W).toFixed(1)},${(H - 2 - (v / max) * (H - 4)).toFixed(1)}`)
  return (
    <svg className="tb-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      <polygon points={`0,${H} ${pts.join(' ')} ${W},${H}`} fill={couleur} opacity=".12" />
      <polyline points={pts.join(' ')} fill="none" stroke={couleur} strokeWidth="1.6" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  )
}

export default function Dashboard() {
  const [rows, setRows] = useState<Dossier[] | null>(null)
  const [error, setError] = useState('')
  const [nouveau, setNouveau] = useState(false)
  const { techniciens } = useRefs()
  // Messages de l'équipe pas encore lus (SQL 73) ; sans réseau ou sans la table : rien d'affiché
  const [nonLus, setNonLus] = useState<Record<string, number>>({})
  useEffect(() => { supabase.rpc('messages_non_lus').then(({ data, error }) => { if (!error) setNonLus(Object.fromEntries(((data ?? []) as { dossier_id: string; n: number }[]).map((x) => [x.dossier_id, x.n]))) }) }, [])

  // 02/12/2026 : « À traiter » lu ici (chiffre en haut + liste groupée) ; calibrages du jour
  const [aTraiter, setATraiter] = useState<LigneATraiter[] | null>(null)
  useEffect(() => {
    const lire = () => void supabase.rpc('a_traiter').then(({ data, error }) => { if (!error) setATraiter((data ?? []) as LigneATraiter[]) })
    lire(); const t = setInterval(() => { if (!document.hidden) lire() }, 60_000); return () => clearInterval(t)
  }, [])
  const [calJour, setCalJour] = useState<{ dossier_id: string; prevu_at: string; rapport_at: string | null }[]>([])
  useEffect(() => {
    const d0 = new Date(); d0.setHours(0, 0, 0, 0); const d1 = new Date(d0.getTime() + DAY)
    void supabase.from('cal_missions').select('dossier_id,prevu_at,rapport_at').is('annule_at', null).gte('prevu_at', d0.toISOString()).lt('prevu_at', d1.toISOString()).order('prevu_at')
      .then(({ data }) => setCalJour((data ?? []) as { dossier_id: string; prevu_at: string; rapport_at: string | null }[]), () => undefined)
  }, [])
  const [tousMsg, setTousMsg] = useState(false)
  // 15/12/2026 : une seule lecture des leads (clients, 6 derniers mois) pour la provenance et les leads du jour. Sans droit : aucune ligne.
  const [leads, setLeads] = useState<LeadStat[] | null>(null)
  useEffect(() => {
    void supabase.from('leads').select(LEAD_COLONNES).eq('kind', 'client').gte('created_at', DEPUIS_LEADS()).order('created_at', { ascending: false }).limit(5000)
      .then(({ data, error }) => setLeads(error ? [] : ((data ?? []) as unknown as LeadStat[])), () => setLeads([]))
  }, [])
  const [jours, setJours] = useState<Periode>(periodeLue)
  const choisir = (p: Periode) => { setJours(p); try { localStorage.setItem(CLE_PERIODE, String(p)) } catch { /* navigation privée */ } }
  useEffect(() => {
    qDossiers().then(setRows).catch((e) => setError(describeLoadError(e, 'Chargement du tableau de bord')))
  }, [])

  const now = new Date()
  const auj = iso(now), demain = iso(new Date(now.getTime() + DAY))
  const v = useMemo(() => {
    if (!rows) return null
    const actifs = rows.filter((d) => !FINAL.includes(d.statut))
    const jour = (j: string) => actifs.filter((d) => d.date_intervention?.slice(0, 10) === j).sort((a, b) => (a.heure_intervention ?? '').localeCompare(b.heure_intervention ?? ''))
    const m = computeMetrics(rows, {}, now, { billing: false })
    const calibreur = m.alerts.filter((a) => a.kind === 'calibrage').map((a) => a.dossier)
    return {
      aujourdhui: jour(auj),
      demain: jour(demain).length,
      // À faire, dans l'ordre du parcours
      afaire: [
        { titre: 'Client à relancer', aide: 'portail envoyé, pas encore rempli depuis plus d’un jour', items: actifs.filter((d) => d.statut === 'Nouveau' && now.getTime() - new Date(d.created_at).getTime() > DAY) },
        { titre: 'Prêt à planifier', aide: 'infos du client reçues, pas encore de rendez-vous', items: actifs.filter((d) => d.statut === 'Infos client reçues' && !d.date_intervention) },
        { titre: 'Rendez-vous pris, technicien pas prévenu', aide: 'à envoyer ou à proposer au technicien', items: actifs.filter((d) => !!d.date_intervention && !d.tech_envoye_at && !d.sent_to_tech_at) },
        { titre: 'À envoyer au calibreur', aide: 'intervention terminée, calibrage requis', items: calibreur.filter((d) => needsCalibrage(d)) },
      ].filter((g) => g.items.length > 0),
      surveiller: m.alerts.filter((a) => a.kind !== 'calibrage'),
      enCours: actifs.length,
    }
  }, [rows, auj, demain]) // eslint-disable-line react-hooks/exhaustive-deps
  const t = useMemo(() => (rows ? calculerTableau(rows, leads ?? [], jours, new Date()) : null), [rows, leads, jours, auj])

  // 26/11/2026 : les techniciens sont des contacts de l'app /tech (tech_contact_id), plus des comptes
  const [nomsTech, setNomsTech] = useState<Record<string, string>>({})
  useEffect(() => { void supabase.from('contacts').select('id,prenom,nom,entreprise').in('type', ['Technicien', 'Partenaire technicien']).then(({ data }) => setNomsTech(Object.fromEntries(((data ?? []) as { id: string; prenom: string | null; nom: string | null; entreprise: string | null }[]).map((c) => [c.id, [c.prenom, c.nom].filter(Boolean).join(' ') || c.entreprise || 'Technicien'])))) }, [])
  const nomTech = (d: Dossier) => (d.tech_contact_id ? nomsTech[d.tech_contact_id] ?? '…' : d.technicien_id ? techniciens.find((t) => t.id === d.technicien_id)?.nom ?? 'Technicien' : 'Pas de technicien')
  const prevenu = (d: Dossier) => !!d.tech_contact_id && !!d.tech_envoye_at
  const ligne = (d: Dossier, droite?: React.ReactNode, lien = `/dossiers/${d.id}`) => (
    <Link key={d.id} to={lien} className="auj-ligne">
      <Plate value={d.plaque} size="sm" />
      <span className="auj-qui"><b>{[d.client_prenom, d.client_nom].filter(Boolean).join(' ') || d.client_telephone || d.numero}</b>
        <span className="muted small">{[d.marque, d.modele].filter(Boolean).join(' ') || 'Véhicule à renseigner'}{d.rdv_commune ? ` · ${d.rdv_commune}` : ''}</span></span>
      {droite}
    </Link>
  )

  const msgs = rows ? rows.filter((d) => nonLus[d.id]) : []
  const nMsg = Object.values(nonLus).reduce((a, b) => a + b, 0)
  const parId = (id: string) => rows?.find((d) => d.id === id)
  const aller = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  const tendanceDe = (x: Tendance, avant: string) => <Pastille x={x} avant={avant} />
  const avantP = `vs ${jours} j d’avant`
  return (
    <div className="page dash-auj db2 tb">
      <header className="tb-tete">
        <div><h1>Tableau de bord</h1><p className="sub" style={{ textTransform: 'capitalize' }}>{now.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}</p></div>
        <div className="tb-actions">
          <div className="tb-periode" role="group" aria-label="Période">
            {PERIODES.map((p) => <button key={p} type="button" className={p === jours ? 'on' : ''} aria-pressed={p === jours} onClick={() => choisir(p)}>{p} j</button>)}
          </div>
          <button className="btn primary" onClick={() => setNouveau(true)}><Plus size={18} />Nouveau client</button>
        </div>
      </header>
      <Suspense fallback={null}><MeteoAlertes /></Suspense>
      {error && <p className="error" role="alert">{error}</p>}
      {!v || !t ? <p className="muted">Chargement…</p> : (<>
        {/* 15/12/2026 : chiffres clés avec tendance (période choisie contre la même durée juste avant) */}
        <div className="tb-kpis">
          <Link to="/dossiers" className="tb-kpi c-orange">
            <span className="tb-kpi-nom">Dossiers en cours</span><b>{t.enCours}</b>
            <span className="tb-kpi-pied"><span className={`tb-pastille ${t.crees.actuel ? 'neutre' : 'zero'}`}>+{t.crees.actuel} créé{t.crees.actuel > 1 ? 's' : ''}</span><small>sur {jours} j</small></span>
          </Link>
          <Link to="/dossiers" className="tb-kpi c-bleu">
            <span className="tb-kpi-nom">Dossiers créés · {jours} j</span><b>{t.crees.actuel}</b>
            <span className="tb-kpi-pied">{tendanceDe(t.crees, avantP)}</span>
            <Spark valeurs={t.serie.map((x) => x.crees)} couleur="#1D58B5" />
          </Link>
          <Link to="/agenda" className="tb-kpi c-vert">
            <span className="tb-kpi-nom">Poses faites · {jours} j</span><b>{t.poses.actuel}</b>
            <span className="tb-kpi-pied">{tendanceDe(t.poses, avantP)}</span>
            <Spark valeurs={t.serie.map((x) => x.poses)} couleur="#157A53" />
          </Link>
          <Link to="/agenda" className="tb-kpi c-teal">
            <span className="tb-kpi-nom">Poses cette semaine</span><b>{t.semaine.actuel}</b>
            <span className="tb-kpi-pied">{tendanceDe(t.semaine, 'vs semaine dernière')}</span>
          </Link>
          <button type="button" className="tb-kpi c-violet" onClick={() => aller('db-atraiter')}>
            <span className="tb-kpi-nom">À envoyer à Réseau Glace</span><b>{t.aEnvoyerRG}</b>
            <span className="tb-kpi-pied"><small>avis d’impôt + attestation reçues</small></span>
          </button>
          <Link to="/leads" className="tb-kpi c-ambre">
            <span className="tb-kpi-nom">Leads du jour</span><b>{leads ? t.leadsJour.actuel : '…'}</b>
            <span className="tb-kpi-pied">{tendanceDe(t.leadsJour, 'vs hier')}</span>
            <Spark valeurs={t.serie.map((x) => x.leads)} couleur="#B4440B" />
          </Link>
        </div>

        <Suspense fallback={<div className="tb-attente"><div /><div /></div>}><Graphiques t={t} jours={jours} /></Suspense>

        <div className="tb-section"><h2>Le travail du jour</h2>
          <div className="tb-raccourcis">
            <button type="button" onClick={() => aller('db-jour')}><b>{v.aujourdhui.length}</b> rendez-vous aujourd’hui{v.demain ? ` · ${v.demain} demain` : ''}{calJour.length ? ` · ${calJour.length} calibrage${calJour.length > 1 ? 's' : ''}` : ''}</button>
            <button type="button" className={aTraiter?.length ? 'chaud' : ''} onClick={() => aller('db-atraiter')}><b>{aTraiter?.length ?? '…'}</b> à traiter</button>
            <button type="button" className={nMsg ? 'violet' : ''} onClick={() => aller('db-messages')}><b>{nMsg}</b> message{nMsg > 1 ? 's' : ''} non lu{nMsg > 1 ? 's' : ''}</button>
            <button type="button" onClick={() => aller('db-afaire')}><b>{v.afaire.reduce((n, g) => n + g.items.length, 0)}</b> à faire</button>
          </div>
        </div>

        <ATraiter lignes={aTraiter} />

        <div className="db-ligne">
          <section className="panel db-panel" id="db-jour">
            <div className="db-tete"><h2>📅 Aujourd’hui</h2><span className="db-compte">{v.aujourdhui.length + calJour.length}</span></div>
            {v.aujourdhui.length === 0 && calJour.length === 0 ? <div className="db-vide">☀️ Aucun rendez-vous aujourd’hui.</div>
              : <div className="db-frise">
                {[...v.aujourdhui.map((d) => ({ t: (d.heure_intervention ?? '99').slice(0, 5), el: (
                  <Link key={d.id} to={`/dossiers/${d.id}`} className="db-rdv">
                    <span className="db-heure">{heure(d.heure_intervention)}</span>
                    <span className="db-rdv-corps"><b>{[d.client_prenom, d.client_nom].filter(Boolean).join(' ') || d.numero}</b>
                      <span className="muted small">{[d.marque, d.modele].filter(Boolean).join(' ') || 'Véhicule'}{d.rdv_commune ? ` · ${d.rdv_commune}` : ''}</span>
                      <span className="small">🔧 {nomTech(d)}</span></span>
                    {prevenu(d) ? <span className="chip green">✓ Technicien prévenu</span> : <span className="chip orange">Technicien à prévenir</span>}
                  </Link>) })),
                ...calJour.map((m) => { const d = parId(m.dossier_id), h = new Date(m.prevu_at); const t = `${String(h.getHours()).padStart(2, '0')}:${String(h.getMinutes()).padStart(2, '0')}`; return { t, el: (
                  <Link key={`c-${m.dossier_id}`} to={`/dossiers/${m.dossier_id}?onglet=calibreur`} className="db-rdv db-cal">
                    <span className="db-heure">{t.replace(':', 'h')}</span>
                    <span className="db-rdv-corps"><b>🎯 Calibrage · {d ? [d.client_prenom, d.client_nom].filter(Boolean).join(' ') || d.numero : 'Dossier'}</b>
                      <span className="muted small">{d ? [d.marque, d.modele, d.plaque].filter(Boolean).join(' · ') : ''}</span></span>
                    {m.rapport_at ? <span className="chip green">✓ Rapport reçu</span> : <span className="chip">Rapport attendu</span>}
                  </Link>) } })].sort((a, b) => a.t.localeCompare(b.t)).map((x) => x.el)}
              </div>}
            <Link className="db-lien" to="/agenda">{v.demain ? `Demain : ${v.demain} rendez-vous · voir l’agenda →` : 'Voir l’agenda →'}</Link>
          </section>
          <div className="db-pile">
            <Suspense fallback={null}><CreneauxAConfirmer /></Suspense>
            <Suspense fallback={null}><MercisAEnvoyer /></Suspense>
            <section className="panel db-panel" id="db-afaire">
              <div className="db-tete"><h2>✅ À faire</h2><span className="db-compte">{v.afaire.reduce((n, g) => n + g.items.length, 0)}</span></div>
              {v.afaire.length === 0 && <div className="db-vide">👍 Rien en attente.</div>}
              <div className="db-tuiles">{v.afaire.map((g, k) => (
                <div key={g.titre} className={`db-tuile t${k % 4}`}>
                  <div className="db-tuile-tete"><span className="db-tuile-n">{g.items.length}</span><div><b>{g.titre}</b><small>{g.aide}</small></div></div>
                  {g.items.slice(0, 3).map((d) => <Link key={d.id} to={`/dossiers/${d.id}`} className="db-mini">{d.plaque ? <Plate value={d.plaque} size="sm" /> : <span className="db-mini-sans">sans plaque</span>}<span className="db-mini-nom">{[d.client_prenom, d.client_nom].filter(Boolean).join(' ') || d.client_telephone || d.numero}</span><span aria-hidden="true">›</span></Link>)}
                  {g.items.length > 3 && <span className="muted small">+ {g.items.length - 3} autres</span>}
                </div>))}</div>
            </section>
          </div>
        </div>

        <div className="db-ligne">
          {msgs.length > 0 && <section className="panel db-panel" id="db-messages">
            <div className="db-tete"><h2>💬 Messages de l’équipe</h2><span className="db-compte">{nMsg}</span></div>
            {(tousMsg ? msgs : msgs.slice(0, 6)).map((d) => ligne(d, <span className="tab-n">{nonLus[d.id]}</span>, `/dossiers/${d.id}?onglet=messages`))}
            {msgs.length > 6 && <button type="button" className="db-voir" onClick={() => setTousMsg(!tousMsg)}>{tousMsg ? 'Réduire' : `Voir les ${msgs.length} dossiers`}</button>}
          </section>}
          <Suspense fallback={null}><ACompleter /></Suspense>
        </div>
      </>)}
      {nouveau && <NewClientSheet onClose={() => setNouveau(false)} />}
    </div>
  )
}
