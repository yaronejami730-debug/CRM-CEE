import { useCallback, useEffect, useState } from 'react'
import { CATEGORIE_COURT } from '../../supabase/functions/_shared/cee'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../supabase'
import { ETAT, ETATS, aCompter, aTraiter, niveauNrp } from '../saisie/etatsLead'
import RappelLead, { PastilleRappel } from '../saisie/RappelLead'
import { abonnerPush, CONSIGNE_IPHONE, installee, iPhone, pushPossible } from '../saisie/webApp'
import { appelerRingover, lancerAppelCrm } from '../lib/ringover'
import { Ban, Phone, PhoneMissed, RotateCcw } from '../ui/icons'
import JourParJour, { type JourData } from '../stats/JourParJour'
import LeadsStats, { type LeadsStatsData } from '../stats/LeadsStats'

// Page « Leads » du CRM (28/11/2026, SQL 125) : les mêmes leads LeadGold que l'app de saisie, en lignes, avec la liste de statuts,
// « Appeler » qui ouvre Ringover dans le navigateur avec le numéro, les notifications sur cet ordinateur, et les statistiques
// (jour par jour jusqu'à la pose, provenance, dépenses pub).
interface Lead {
  id: string; fiche_estimee?: string | null; contact_prenom: string | null; contact_nom: string | null; telephone: string | null; email: string | null; plaque: string | null
  ville: string | null; code_postal: string | null; source: string | null; vehicule: string | null; dommage: string | null; notes: string | null
  statut: string; etat: string; next_callback_at?: string | null; call_count: number; last_call_at: string | null; demande_at: string | null; created_at: string; dossier_id: string | null; dossier_numero: string | null
}
const FN = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/crm-outils`
const src = (s: string | null): [string, string] => (/google/i.test(s ?? '') ? ['Google', 'google'] : /meta/i.test(s ?? '') ? ['Meta', 'meta'] : /site/i.test(s ?? '') ? ['Site', 'site'] : ['Autre', 'autre'])
const ilYa = (iso: string) => { const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 1 ? 'à l’instant' : m < 60 ? `il y a ${m} min` : m < 24 * 60 ? `il y a ${Math.floor(m / 60)} h` : new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) }
const telFr = (t: string | null) => { const d = (t ?? '').replace(/\D/g, ''); const n = d.startsWith('33') && d.length === 11 ? `0${d.slice(2)}` : d; return n.length === 10 ? n.replace(/(\d{2})(?=\d)/g, '$1 ') : t ?? '' }
const chargerJours = async (jours: number): Promise<JourData | null> => { const { data, error } = await supabase.rpc('leads_jour_par_jour', { p_jours: jours }); if (error) throw new Error('Statistiques indisponibles.'); return data as JourData }
const chargerStats = async (jours: number): Promise<LeadsStatsData | null> => { const { data, error } = await supabase.rpc('leads_pub_stats', { p_jours: jours, p_argent: true }); if (error) throw new Error('Statistiques indisponibles.'); return data as LeadsStatsData }

async function outil<T>(body: Record<string, unknown>): Promise<T> {
  const { data } = await supabase.auth.getSession()
  const r = await fetch(FN, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session?.access_token ?? ''}`, apikey: import.meta.env.VITE_SUPABASE_ANON_KEY }, body: JSON.stringify(body) })
  const j = (await r.json().catch(() => ({}))) as T & { error?: string }
  if (!r.ok) throw new Error(j.error ?? 'Erreur.')
  return j
}

function Notifs() {
  const [etat, setEtat] = useState<'' | 'ok' | 'busy'>(() => (typeof Notification !== 'undefined' && Notification.permission === 'granted' && localStorage.getItem('crm-notifs') === 'oui' ? 'ok' : ''))
  const [err, setErr] = useState(''), [test, setTest] = useState('')
  // 30/11/2026 : clé VAPID chargée à l'avance, pour que la demande d'autorisation soit le premier « await » du clic (exigé par Safari iOS)
  const [vapid, setVapid] = useState('')
  useEffect(() => { if (pushPossible()) void outil<{ vapid: string }>({ action: 'vapid' }).then((v) => setVapid(v.vapid)).catch(() => undefined) }, [])
  useEffect(() => {   // abonnement remis à jour à chaque visite (il peut changer)
    if (etat !== 'ok' || !vapid) return
    void abonnerPush(vapid).then((s) => supabase.rpc('crm_push_abonner', { p_endpoint: s.endpoint, p_p256dh: s.keys?.p256dh, p_auth: s.keys?.auth })).catch(() => undefined)
  }, [etat, vapid])
  if (iPhone() && !installee()) return <span className="crm-notifs"><small>📲 Pour recevoir les notifications du bureau sur cet iPhone / iPad : {CONSIGNE_IPHONE}</small></span>
  if (!pushPossible()) return null
  if (etat === 'ok') return <span className="crm-notifs ok">Notifications actives sur cet appareil
    {/* 09/12/2026 : notification test ; l'appui ouvre le dernier dossier ouvert dans le CRM */}
    <button type="button" className="btn ghost" disabled={test === '…'} onClick={async () => {
      setTest('…')
      const d = localStorage.getItem('crm-dernier-dossier')
      try { const r = await outil<{ push: number }>({ action: 'test_push', page: d ? `/crm/dossiers/${d}` : '/crm/leads' }); setTest(r.push > 0 ? `Envoyée à ${r.push} appareil${r.push > 1 ? 's' : ''}${d ? ' (ouvre le dernier dossier consulté)' : ''}.` : 'Aucun appareil abonné pour votre compte.') }
      catch (e) { setTest((e as Error).message) }
    }}>🔔 Tester</button>{test && test !== '…' && <small>{test}</small>}</span>
  return (
    <span className="crm-notifs">
      <button type="button" className="btn primary" disabled={etat === 'busy' || !vapid} onClick={async () => {
        setEtat('busy'); setErr('')
        try {
          const s = await abonnerPush(vapid)
          const { error } = await supabase.rpc('crm_push_abonner', { p_endpoint: s.endpoint, p_p256dh: s.keys?.p256dh, p_auth: s.keys?.auth })
          if (error) throw new Error('Enregistrement impossible.')
          localStorage.setItem('crm-notifs', 'oui'); setEtat('ok')
        } catch (e) { setErr((e as Error).message); setEtat('') }
      }}>Activer les notifications sur cet appareil</button>
      {err && <small className="error">{err}</small>}
    </span>
  )
}

export default function LeadsCRM() {
  const nav = useNavigate()
  const [l, setL] = useState<Lead[] | null>(null), [err, setErr] = useState('')
  const [onglet, setOnglet] = useState<'a' | 'dossiers' | 'perdus' | 'stats'>('a'), [filtre, setFiltre] = useState(''), [q, setQ] = useState('')
  const [rappelDe, setRappelDe] = useState<Lead | null>(null)   // 02/12/2026 : date et heure du rappel (SQL 139)
  const lire = useCallback(async () => {
    const { data, error } = await supabase.rpc('crm_leads')
    if (error) setErr('Leads indisponibles.'); else { setErr(''); setL(data as unknown as Lead[]) }
  }, [])
  useEffect(() => { void lire(); const t = window.setInterval(() => { if (!document.hidden) void lire() }, 20_000); const v = () => { if (!document.hidden) void lire() }; document.addEventListener('visibilitychange', v); return () => { window.clearInterval(t); document.removeEventListener('visibilitychange', v) } }, [lire])

  async function statut(x: Lead, etat: string | null, appel = false) {
    setL((p) => p?.map((y) => (y.id === x.id ? { ...y, etat: etat ?? (appel && y.etat === 'nouveau' ? 'appele' : y.etat), next_callback_at: etat && etat !== 'rappeler' ? null : y.next_callback_at, call_count: y.call_count + (appel ? 1 : 0) } : y)) ?? p)
    const { error } = await supabase.rpc('crm_lead_etat', { p_id: x.id, p_etat: etat, p_appel: appel })
    if (error) { setErr('Statut pas enregistré. Réessayez.'); void lire() }
  }
  async function programmer(x: Lead, iso: string) {
    const { error } = await supabase.rpc('crm_lead_rappel', { p_id: x.id, p_quand: iso })
    if (error) throw new Error(/function|exist/i.test(error.message) ? 'Rappels pas encore activés (SQL 139 à appliquer).' : 'Rappel pas enregistré. Réessayez.')
    setL((p) => p?.map((y) => (y.id === x.id ? { ...y, etat: 'rappeler', next_callback_at: iso } : y)) ?? p)
  }
  const etatDe = (x: Lead) => (x.dossier_id ? 'dossier' : x.etat)
  const tous = l ?? []
  const nAT = tous.filter((x) => aCompter(etatDe(x))).length   // 09/12/2026 : les « Appelé » restent dans la liste mais ne comptent plus
  const aT = tous.filter((x) => aTraiter(etatDe(x))), dos = tous.filter((x) => etatDe(x) === 'dossier'), perdus = tous.filter((x) => ETAT[etatDe(x)]?.groupe === 'perdu')
  const FILTRES: [string, string, (e: string) => boolean][] = [['', 'Tous', () => true], ['nouveau', 'À appeler', (e) => e === 'nouveau'], ['appele', 'Appelés', (e) => e === 'appele'], ['nrp', 'NRP', (e) => e.startsWith('nrp')], ['rappeler', 'À rappeler', (e) => e === 'rappeler'], ['reflechit', 'Réfléchit', (e) => e === 'reflechit']]
  const test = FILTRES.find((f) => f[0] === filtre)?.[2] ?? (() => true)
  const vus = (onglet === 'a' ? aT.filter((x) => test(etatDe(x))) : onglet === 'dossiers' ? dos : onglet === 'perdus' ? perdus : [])
    .filter((x) => !q.trim() || [x.contact_prenom, x.contact_nom, x.telephone, x.email, x.ville, x.code_postal, x.vehicule].join(' ').toLowerCase().includes(q.trim().toLowerCase()))
  const nrp = (e: string) => { const m = /^nrp(\d)$/.exec(e); return `nrp${Math.min(5, m ? Number(m[1]) + 1 : 1)}` }

  return (
    <div className="page leads-crm">
      <div className="page-head"><div className="page-head-main"><h1 className="page-title">Leads</h1><p className="muted">LeadGold · Meta, Google, site · le plus récent en haut</p></div><Notifs /></div>
      <div className="sx-filtres">
        <button type="button" className={`sx-filtre${onglet === 'a' ? ' actif' : ''}${nAT ? ' chaud' : ''}`} onClick={() => setOnglet('a')}><span>À traiter</span><b>{nAT}</b></button>
        <button type="button" className={`sx-filtre${onglet === 'dossiers' ? ' actif' : ''}`} onClick={() => setOnglet('dossiers')}><span>Dossiers créés</span><b>{dos.length}</b></button>
        <button type="button" className={`sx-filtre${onglet === 'perdus' ? ' actif' : ''}`} onClick={() => setOnglet('perdus')}><span>Terminés</span><b>{perdus.length}</b></button>
        <button type="button" className={`sx-filtre${onglet === 'stats' ? ' actif' : ''}`} onClick={() => setOnglet('stats')}><span>Statistiques</span></button>
      </div>
      {onglet === 'stats' ? <><JourParJour charger={chargerJours} /><LeadsStats charger={chargerStats} /></> : <>
        <div className="leads-crm-outils">
          {onglet === 'a' && <div className="ld-etats" role="group" aria-label="Filtrer par statut">{FILTRES.map(([cle, nom, t]) => { const n = aT.filter((x) => t(etatDe(x))).length; return (cle === '' || n > 0) && <button key={cle} type="button" className={`ld-etat-f${filtre === cle ? ' on' : ''}`} onClick={() => setFiltre(cle)}>{nom} <b>{n}</b></button> })}</div>}
          <input type="search" value={q} placeholder="🔎 Nom, téléphone, ville, véhicule…" aria-label="Rechercher un lead" onChange={(e) => setQ(e.target.value)} />
        </div>
        {err && <p className="error" role="alert">{err}</p>}
        {!l && !err && <p className="muted">Chargement…</p>}
        {l && vus.length === 0 && <p className="muted">Aucun lead ici.</p>}
        {vus.length > 0 && <div className="ldl" role="table" aria-label="Leads">
          <div className="ldl-l ldl-tete" role="row"><span>Provenance</span><span>Client</span><span>Téléphone</span><span>Demande</span><span>Reçu</span><span>Statut</span><span /></div>
          {vus.map((x) => {
            const [s, cls] = src(x.source), e = etatDe(x)
            const nom = [x.contact_prenom, x.contact_nom].filter(Boolean).join(' ')
            const demande = [[x.code_postal, x.ville].filter(Boolean).join(' ')].filter(Boolean).join(' · ')
            return (
              <div key={x.id} role="row" className={`ldl-l${e === 'nouveau' ? ' neuf' : ''}`}>
                <span className="ldl-src"><span className={`ld-src ${cls}`}>{s}</span></span>
                <span className="ldl-nom"><b>{nom || x.email || 'Contact'}</b>{x.email && nom ? <small>{x.email}</small> : null}</span>
                <span className="ldl-tel">{x.telephone ? <a href={`tel:${telFr(x.telephone).replace(/\s/g, '')}`} onClick={(ev) => { if (appelerRingover(x.telephone, lancerAppelCrm)) ev.preventDefault(); void statut(x, null, true) }}>{telFr(x.telephone)}</a> : '—'}</span>
                <span className="ldl-dem">{x.fiche_estimee ? <span className={`fiche-est f-${x.fiche_estimee}`} title="Fiche estimée d’après la pub / la data (pas le vrai RFR) : à confirmer à la saisie">≈ {CATEGORIE_COURT[x.fiche_estimee as keyof typeof CATEGORIE_COURT] ?? ''}</span> : null}{demande || (x.fiche_estimee ? '' : '—')}</span>
                <span className="ldl-quand" title={new Date(x.demande_at ?? x.created_at).toLocaleString('fr-FR')}>{ilYa(x.demande_at ?? x.created_at)}</span>
                <span className="ldl-etat">
                  {e === 'dossier' ? <span className="ld-etat-sel g-gagne e-dossier">Dossier {x.dossier_numero ?? 'créé'}</span>
                    : <select className={`ld-etat-sel g-${ETAT[e]?.groupe ?? 'traiter'} e-${e}`} value={e} aria-label="Statut du lead" onChange={(ev) => { if (ev.target.value === 'rappeler') setRappelDe(x); else void statut(x, ev.target.value) }}>
                      {ETATS.filter((y) => y.cle !== 'dossier').map((y) => <option key={y.cle} value={y.cle}>{y.nom}</option>)}
                    </select>}
                  {e === 'rappeler' && x.next_callback_at && <PastilleRappel iso={x.next_callback_at} onClick={() => setRappelDe(x)} />}
                  {x.call_count > 0 && <small className="muted">{x.call_count} appel{x.call_count > 1 ? 's' : ''}</small>}
                </span>
                <span className="ldl-act">
                  {e === 'dossier' ? <button type="button" className="ldl-b" onClick={() => nav(`/dossiers/${x.dossier_id}`)}>Ouvrir le dossier</button> : <>
                    {x.telephone && <a className="ldl-b appel" href={`tel:${telFr(x.telephone).replace(/\s/g, '')}`} title="Appeler" onClick={(ev) => { if (appelerRingover(x.telephone, lancerAppelCrm)) ev.preventDefault(); void statut(x, null, true) }}><Phone aria-hidden="true" /><span className="ldl-b-txt">Appeler</span></a>}
                    {aTraiter(e) && <button type="button" className="ldl-b" title="Pas de réponse (NRP suivant)" onClick={() => void statut(x, nrp(e))}><PhoneMissed aria-hidden="true" /><span className="ldl-b-txt">{niveauNrp(e) ? `NRP ${niveauNrp(e)}` : 'NRP'}</span></button>}
                    {aTraiter(e) ? <button type="button" className="ldl-b" title="Pas intéressé" onClick={() => void statut(x, 'pas_interesse')}><Ban aria-hidden="true" /></button>
                      : <button type="button" className="ldl-b" onClick={() => void statut(x, 'nouveau')}><RotateCcw aria-hidden="true" /><span className="ldl-b-txt">Remettre</span></button>}
                  </>}
                </span>
              </div>)
          })}
        </div>}
      </>}
      {rappelDe && <RappelLead nom={[rappelDe.contact_prenom, rappelDe.contact_nom].filter(Boolean).join(' ') || rappelDe.telephone || 'Ce lead'} valeur={rappelDe.next_callback_at}
        onFermer={() => setRappelDe(null)} onValider={(iso) => programmer(rappelDe, iso)} />}
    </div>
  )
}
