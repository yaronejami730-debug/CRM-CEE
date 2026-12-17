import { useEffect, useState } from 'react'
import { ETAPES_BUREAU } from '../../supabase/functions/_shared/etapes'

// Statistiques complètes (26/11/2026, SQL 120) : LES MÊMES dans le CRM (page Stats) et dans l'app de saisie (onglet Dashboard).
// Composant d'affichage seulement : `charger` lit public.stats_completes (rpc dans le CRM, serveur de la saisie dans l'app).
export interface StatsData {
  jours: number
  entonnoir: { cle: string; nom: string; n: number; h?: number | null }[]
  liens: { envoyes: number; par_sms_email: number; email_seul: number; sms_seul: number; ouverts: number; jamais_ouverts: number; h_ouverture: number | null }
  relances: { total: number; avec_sms: number; bureau: number; dossiers_relances: number; par_numero: { n: number; envoyees: number; reponses: number }[]; complets_sans_relance: number; complets_apres_relance: number; jamais_complets_relances: number }
  leads: { recus: number; ouverts: number; transformes: number; perdus: number; h_dossier: number | null; par_source: { source: string; recus: number; transformes: number }[] }
  appels: { dossiers: number; leads: number; nrp_dossiers: number }
  reseauglace: { messages: number; demandes: number; h_accord: number | null }
  notifications: Record<string, number>
  par_jour: { j: string; crees: number; liens: number; complets: number; leads: number }[]
  par_etape: Record<string, number>
  bloques: number
}

const duree = (h: number | null | undefined) => (h == null ? '—' : h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : h < 48 ? `${Math.round(h)} h` : `${(h / 24).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} j`)
const pc = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)} %` : '—')
const NOTIF: Record<string, string> = { message: 'Messages', piece: 'Documents reçus', declaration: 'Déclarations', relance: 'Relances client', rappel: 'Rappels', photos: 'Photos', appel: 'Appels', etape: 'Changements d’étape', technicien: 'Technicien', suivi: 'À traiter' }
const jourCourt = (j: string) => new Date(`${j}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })

function Courbe({ titre, serie, cle }: { titre: string; serie: StatsData['par_jour']; cle: 'crees' | 'liens' | 'complets' | 'leads' }) {
  const max = Math.max(1, ...serie.map((x) => x[cle])), total = serie.reduce((a, x) => a + x[cle], 0)
  return (
    <div className="sc-carte">
      <span className="sc-lib">{titre}</span><b className="sc-n">{total}</b>
      <div className="sc-barres">{serie.map((x) => <i key={x.j} title={`${jourCourt(x.j)} : ${x[cle]}`} style={{ height: `${Math.max(4, (x[cle] / max) * 100)}%` }} />)}</div>
      <small>{serie.length ? `${jourCourt(serie[0]!.j)} → aujourd’hui` : ''}</small>
    </div>
  )
}

export default function StatsCompletes({ charger }: { charger: (jours: number) => Promise<StatsData | null> }) {
  const [jours, setJours] = useState(30)
  const [s, setS] = useState<StatsData | null>(null), [err, setErr] = useState('')
  useEffect(() => { let ok = true; setErr(''); charger(jours).then((r) => { if (ok) setS(r) }).catch((e: Error) => { if (ok) setErr(e.message || 'Statistiques indisponibles.') }); return () => { ok = false } }, [jours, charger])
  const base = s?.entonnoir[0]?.n ?? 0
  return (
    <div className="sc">
      <div className="sc-tete">
        <h2>Statistiques complètes</h2>
        <div className="sc-periode" role="group" aria-label="Période">{[7, 30, 90].map((n) => <button key={n} type="button" className={jours === n ? 'on' : ''} onClick={() => setJours(n)}>{n} jours</button>)}</div>
      </div>
      {err && <p className="error">{err}</p>}
      {!s && !err && <p className="muted">Chargement…</p>}
      {s && <>
        <p className="muted small sc-note">Dossiers créés ces {s.jours} derniers jours, suivis jusqu’à aujourd’hui.</p>

        <section className="sc-bloc">
          <h3>Le parcours d’un dossier</h3>
          {s.entonnoir.map((e, i) => (
            <div key={e.cle} className="sc-etape">
              <span className="sc-etape-nom">{e.nom}</span>
              <span className="sc-jauge"><i style={{ width: `${base ? (e.n / base) * 100 : 0}%` }} /></span>
              <b>{e.n}</b><small>{i === 0 ? '' : pc(e.n, base)}</small>
              <small className="sc-delai">{i === 0 || e.h === undefined ? '' : `${duree(e.h)}`}</small>
            </div>))}
          <p className="muted small">= délai médian depuis l’étape qui compte (lien → documents, complet → Réseau Glace…). « Intervention faite » : depuis la création.</p>
        </section>

        <div className="sc-grille">
          <div className="sc-carte"><span className="sc-lib">Liens envoyés</span><b className="sc-n">{s.liens.envoyes}</b>
            <p>{s.liens.par_sms_email} par SMS + e-mail · {s.liens.email_seul} e-mail seul{s.liens.sms_seul ? ` · ${s.liens.sms_seul} SMS seul` : ''}</p>
            <small>Ouverts : {s.liens.ouverts} ({pc(s.liens.ouverts, s.liens.envoyes)}) en {duree(s.liens.h_ouverture)} · jamais ouverts : {s.liens.jamais_ouverts}</small></div>
          <div className="sc-carte"><span className="sc-lib">Relances au client</span><b className="sc-n">{s.relances.total}</b>
            <p>{s.relances.dossiers_relances} clients relancés · {s.relances.avec_sms} avec SMS · {s.relances.bureau} alertes au bureau</p>
            <small>Complets sans relance : {s.relances.complets_sans_relance} · après relance : {s.relances.complets_apres_relance} · relancés jamais complets : {s.relances.jamais_complets_relances}</small></div>
          <div className="sc-carte"><span className="sc-lib">Leads des pubs</span><b className="sc-n">{s.leads.recus}</b>
            <p>{s.leads.transformes} devenus dossiers ({pc(s.leads.transformes, s.leads.recus)}) · {s.leads.perdus} pas intéressés</p>
            <small>Lead → dossier en {duree(s.leads.h_dossier)}{s.leads.par_source.length ? ` · ${s.leads.par_source.map((x) => `${x.source} ${x.recus}`).join(' · ')}` : ''}</small></div>
          <div className="sc-carte"><span className="sc-lib">Réseau Glace</span><b className="sc-n">{s.reseauglace.messages}</b>
            <p>messages reçus · {s.reseauglace.demandes} demandes à traiter détectées</p>
            <small>Réseau Glace → accord : {duree(s.reseauglace.h_accord)} (médiane)</small></div>
          <div className="sc-carte"><span className="sc-lib">Appels</span><b className="sc-n">{s.appels.dossiers + s.appels.leads}</b>
            <p>{s.appels.dossiers} sur les dossiers · {s.appels.leads} sur les leads</p>
            <small>{s.appels.nrp_dossiers} client{s.appels.nrp_dossiers > 1 ? 's' : ''} ne répond{s.appels.nrp_dossiers > 1 ? 'ent' : ''} pas (NRP)</small></div>
          <div className={`sc-carte${s.bloques ? ' alerte' : ''}`}><span className="sc-lib">Dossiers bloqués</span><b className="sc-n">{s.bloques}</b>
            <p>sans changement d’étape depuis plus de 7 jours (avant l’intervention)</p></div>
        </div>

        <section className="sc-bloc">
          <h3>Qui répond à quelle relance</h3>
          <div className="sc-table" role="table">
            <div className="sc-ligne tete" role="row"><span>Relance</span><span>Envoyées</span><span>Ont tout envoyé ensuite</span><span>Taux</span></div>
            <div className="sc-ligne" role="row"><span>Sans relance</span><span>—</span><span>{s.relances.complets_sans_relance}</span><span /></div>
            {s.relances.par_numero.map((r) => (
              <div key={r.n} className="sc-ligne" role="row"><span>{r.n}ʳᵉ relance</span><span>{r.envoyees}</span><span>{r.reponses}</span><span>{pc(r.reponses, r.envoyees)}</span></div>))}
          </div>
          <p className="muted small">« Ont tout envoyé ensuite » : clients dont l’avis d’impôt + l’attestation sont arrivées après cette relance (et avant la suivante).</p>
        </section>

        <div className="sc-grille">
          <Courbe titre="Dossiers créés par jour" serie={s.par_jour} cle="crees" />
          <Courbe titre="Liens envoyés par jour" serie={s.par_jour} cle="liens" />
          <Courbe titre="Dossiers complets par jour" serie={s.par_jour} cle="complets" />
          <Courbe titre="Leads par jour" serie={s.par_jour} cle="leads" />
        </div>

        <section className="sc-bloc">
          <h3>Où en sont les dossiers en cours</h3>
          {ETAPES_BUREAU.map((e) => { const n = s.par_etape[e.cle] ?? 0, max = Math.max(1, ...Object.values(s.par_etape)); return (
            <div key={e.cle} className={`sc-etape court${n ? '' : ' vide'}`}><span className={`etape e-${e.cle}`}><i aria-hidden="true" />{e.nom}</span><span className="sc-jauge"><i style={{ width: `${(n / max) * 100}%` }} /></span><b>{n}</b></div>) })}
        </section>

        {Object.keys(s.notifications).length > 0 && <section className="sc-bloc">
          <h3>Notifications envoyées au bureau</h3>
          <div className="sc-puces">{Object.entries(s.notifications).sort((a, b) => b[1] - a[1]).map(([k, n]) => <span key={k}>{NOTIF[k] ?? k} <b>{n}</b></span>)}</div>
        </section>}
      </>}
    </div>
  )
}
