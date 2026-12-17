import { useEffect, useState } from 'react'

// Jour par jour (28/11/2026, SQL 125) : pour chaque jour d'arrivée des leads LeadGold, combien de leads (Meta, Google),
// appelés, devenus dossiers, envoyés à Réseau Glace, acceptés par l'assurance, posés. Le parcours complet, du lead à la pose.
// Les mêmes chiffres dans l'app de saisie et dans le CRM.
export interface JourData {
  jours: { j: string; leads: number; meta: number; google: number; autres: number; appeles: number; nrp: number; perdus: number; dossiers: number; rg: number; accord: number; poses: number }[]
  total: { leads: number; meta: number; google: number; appeles: number; dossiers: number; rg: number; accord: number; poses: number }
}
const pc = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)} %` : '—')
const jourNom = (j: string) => {
  const d = new Date(`${j}T12:00:00`), auj = new Date(), hier = new Date(Date.now() - 86_400_000)
  const meme = (a: Date, b: Date) => a.toDateString() === b.toDateString()
  return meme(d, auj) ? 'Aujourd’hui' : meme(d, hier) ? 'Hier' : d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' })
}

export default function JourParJour({ charger }: { charger: (jours: number) => Promise<JourData | null> }) {
  const [jours, setJours] = useState(14)
  const [s, setS] = useState<JourData | null>(null), [err, setErr] = useState('')
  useEffect(() => { let ok = true; setErr(''); charger(jours).then((r) => { if (ok) setS(r) }).catch((e: Error) => { if (ok) setErr(e.message || 'Statistiques indisponibles.') }); return () => { ok = false } }, [jours, charger])
  const t = s?.total
  const etapes = t ? [
    { nom: 'Leads', n: t.leads, ic: '' }, { nom: 'Appelés', n: t.appeles, ic: '' }, { nom: 'Dossiers', n: t.dossiers, ic: '' },
    { nom: 'Réseau Glace', n: t.rg, ic: '' }, { nom: 'Accord assurance', n: t.accord, ic: '' }, { nom: 'Posés', n: t.poses, ic: '' },
  ] : []
  const max = Math.max(1, ...(s?.jours ?? []).map((x) => x.leads))
  return (
    <div className="jpj">
      <div className="lsx-tete">
        <div><h2>Jour par jour</h2><p className="muted small">Du lead à la pose du pare-brise, selon le jour d’arrivée du lead</p></div>
        <div className="sc-periode" role="group" aria-label="Période">{[7, 14, 30, 90].map((n) => <button key={n} type="button" className={jours === n ? 'on' : ''} onClick={() => setJours(n)}>{n} j</button>)}</div>
      </div>
      {err && <p className="error">{err}</p>}
      {!s && !err && <p className="muted">Chargement…</p>}
      {s && t && <>
        <div className="jpj-entonnoir">
          {etapes.map((e, i) => (
            <div key={e.nom} className="jpj-etape">
              <span className="jpj-etape-nom">{e.nom}</span>
              <b>{e.n}</b>
              <small>{i === 0 ? `${t.meta} Meta · ${t.google} Google` : `${pc(e.n, t.leads)} des leads${i > 1 ? ` · ${pc(e.n, etapes[i - 1]!.n)} de l’étape d’avant` : ''}`}</small>
              <span className="jpj-jauge"><i style={{ width: t.leads ? `${(e.n / t.leads) * 100}%` : 0 }} /></span>
            </div>))}
        </div>
        {/* 15/12/2026 (propriétaire : « pas très explicatif ») : la même chose en une phrase */}
        <p className="jpj-clair"><b>En clair, sur les {jours} derniers jours :</b> {t.leads} personne{t.leads > 1 ? 's' : ''} nous {t.leads > 1 ? 'ont' : 'a'} laissé leurs coordonnées. On en a appelé {t.appeles} ({pc(t.appeles, t.leads)}). {t.dossiers} {t.dossiers > 1 ? 'sont devenus des dossiers' : 'est devenu un dossier'}, {t.rg} {t.rg > 1 ? 'ont été envoyés' : 'a été envoyé'} à Réseau Glace, l’assurance en a accepté {t.accord} et {t.poses} pare-brise {t.poses > 1 ? 'ont été posés' : 'a été posé'}.{t.poses > 0 ? <> Il faut environ <b>{Math.round(t.leads / t.poses)} leads pour une pose</b>.</> : null}</p>
        <div className="jpj-table" role="table" aria-label="Leads jour par jour">
          <div className="jpj-l tete" role="row"><span>Jour</span><span>Leads</span><span className="jpj-meta">Meta</span><span className="jpj-google">Google</span><span>Appelés</span><span>NRP</span><span>Dossiers</span><span>Rés. Glace</span><span>Accord</span><span>Posés</span></div>
          {s.jours.map((x) => (
            <div key={x.j} className={`jpj-l${x.leads === 0 ? ' vide' : ''}`} role="row">
              <span className="jpj-jour">{jourNom(x.j)}</span>
              <span className="jpj-leads"><b>{x.leads}</b><i className="jpj-mini"><i style={{ width: `${(x.meta / max) * 100}%`, background: '#1877f2' }} /><i style={{ width: `${(x.google / max) * 100}%`, background: '#e8590c' }} /></i></span>
              <span className="jpj-meta">{x.meta || '·'}</span><span className="jpj-google">{x.google || '·'}</span>
              <span>{x.appeles || '·'}</span><span>{x.nrp || '·'}</span>
              <span className={x.dossiers ? 'fort' : ''}>{x.dossiers || '·'}{x.dossiers ? <small> {pc(x.dossiers, x.leads)}</small> : null}</span>
              <span>{x.rg || '·'}</span><span>{x.accord || '·'}</span><span className={x.poses ? 'fort vert' : ''}>{x.poses || '·'}</span>
            </div>))}
          <div className="jpj-l total" role="row"><span>Total</span><span><b>{t.leads}</b></span><span className="jpj-meta">{t.meta}</span><span className="jpj-google">{t.google}</span><span>{t.appeles}</span><span /><span className="fort">{t.dossiers}</span><span>{t.rg}</span><span>{t.accord}</span><span className="fort vert">{t.poses}</span></div>
        </div>
        <p className="jpj-legende"><b>Appelés</b> : appelés au moins une fois · <b>NRP</b> : ne répondent pas pour l’instant · <b>Dossiers</b> : dossier créé à partir du lead (le % = part des leads du jour) · <b>Rés. Glace</b> : envoyé à Réseau Glace · <b>Accord</b> : l’assurance a accepté · <b>Posés</b> : pare-brise posé · « · » = aucun.</p>
      </>}
    </div>
  )
}
