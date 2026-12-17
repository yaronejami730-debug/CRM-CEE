import { useEffect, useMemo, useState } from 'react'
import { ETATS } from '../saisie/etatsLead'

// « D'où viennent les leads » (28/11/2026, SQL 121 + 124) : tableau de bord des leads LeadGold.
// Chiffres clés, provenance (anneau Meta / Google / site), arrivées jour par jour, heures d'arrivée (carte de chaleur jour × heure),
// statuts, dégâts, marques, départements. Dans le CRM (administrateur) : dépenses Meta / Google Ads, coût d'un lead / d'un dossier.
// L'app de saisie reçoit les mêmes chiffres SANS l'argent. Couleurs vérifiées (validateur dataviz) : Meta, Google, Site.
export interface LeadsStatsData {
  jours: number; total: number; dossiers: number; argent: boolean; maj: string | null
  kpi?: { auj: number; hier: number; j7: number; j7_avant: number; a_traiter: number; jamais_appeles: number; appel_min: number | null; appel_5min: number; appeles: number; dossier_h: number | null }
  par_plateforme: { pf: string; recus: number; pct: number | null; appeles: number; dossiers: number; perdus: number; a_traiter?: number; nrp?: number; depense: number | null; clics: number | null; impressions: number | null }[]
  par_jour: { j: string; meta: number; google: number; autres: number; dep_meta: number | null; dep_google: number | null }[]
  par_etat?: Record<string, number>
  heures?: { d: number; h: number; n: number }[]
  dommages?: { nom: string; n: number }[]
  departements?: { dep: string; n: number }[]
  marques?: { nom: string; n: number }[]
  campagnes: { pf: string; campagne: string | null; depense: number; clics: number; conversions: number }[] | null
}

const NOM: Record<string, string> = { meta: 'Meta', google: 'Google', site: 'Site', autre: 'Autres' }
const NOM_LONG: Record<string, string> = { meta: 'Meta · Facebook / Instagram', google: 'Google', site: 'Site internet', autre: 'Autres' }
const COUL: Record<string, string> = { meta: '#1877f2', google: '#e8590c', site: '#16a34a', autre: '#a1a1aa' }
const DEP: Record<string, string> = { '75': 'Paris', '77': 'Seine-et-Marne', '78': 'Yvelines', '91': 'Essonne', '92': 'Hauts-de-Seine', '93': 'Seine-Saint-Denis', '94': 'Val-de-Marne', '95': 'Val-d’Oise',
  '60': 'Oise', '59': 'Nord', '62': 'Pas-de-Calais', '69': 'Rhône', '13': 'Bouches-du-Rhône', '33': 'Gironde', '31': 'Haute-Garonne', '44': 'Loire-Atlantique', '67': 'Bas-Rhin', '06': 'Alpes-Maritimes', '34': 'Hérault', '42': 'Loire', '45': 'Loiret', '28': 'Eure-et-Loir', '27': 'Eure', '76': 'Seine-Maritime', '89': 'Yonne', '64': 'Pyrénées-Atlantiques', '51': 'Marne', '02': 'Aisne', '10': 'Aube' }
const JOURS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim']
const eur = (n: number | null | undefined, dec = 0) => (n == null ? '—' : `${Number(n).toLocaleString('fr-FR', { minimumFractionDigits: dec, maximumFractionDigits: dec })} €`)
const pc = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)} %` : '—')
const jourCourt = (j: string) => new Date(`${j}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })
const jourLong = (j: string) => new Date(`${j}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
const delai = (min: number | null | undefined) => (min == null ? '—' : min < 60 ? `${min} min` : min < 48 * 60 ? `${Math.round(min / 60)} h` : `${Math.round(min / 1440)} j`)

/** Anneau de répartition (SVG), total au centre */
function Anneau({ parts, total }: { parts: { cle: string; n: number }[]; total: number }) {
  const R = 54, C = 2 * Math.PI * R, ecart = parts.filter((p) => p.n > 0).length > 1 ? 3 : 0
  let pos = 0
  return (
    <svg viewBox="0 0 140 140" className="lsx-anneau" role="img" aria-label={parts.map((p) => `${NOM[p.cle]} ${p.n}`).join(', ')}>
      <circle cx="70" cy="70" r={R} fill="none" stroke="#f1f1f3" strokeWidth="18" />
      {parts.filter((p) => p.n > 0).map((p) => {
        const long = total ? (p.n / total) * C : 0, seg = Math.max(0, long - ecart)
        const el = <circle key={p.cle} cx="70" cy="70" r={R} fill="none" stroke={COUL[p.cle]} strokeWidth="18" strokeDasharray={`${seg} ${C - seg}`} strokeDashoffset={-pos} transform="rotate(-90 70 70)"><title>{`${NOM[p.cle]} : ${p.n} (${pc(p.n, total)})`}</title></circle>
        pos += long
        return el
      })}
      <text x="70" y="66" textAnchor="middle" className="lsx-anneau-n">{total}</text>
      <text x="70" y="86" textAnchor="middle" className="lsx-anneau-l">leads</text>
    </svg>
  )
}

/** Barres empilées par jour, info-bulle au survol / toucher */
function ParJour({ s }: { s: LeadsStatsData }) {
  const [vu, setVu] = useState<number | null>(null)
  const max = Math.max(1, ...s.par_jour.map((x) => x.meta + x.google + x.autres))
  const x = vu != null ? s.par_jour[vu] : null
  return (
    <div className="lsx-jours-zone">
      <div className="lsx-bulle" aria-live="polite">{x ? <><b>{jourLong(x.j)}</b> · {x.meta + x.google + x.autres} lead{x.meta + x.google + x.autres > 1 ? 's' : ''} <span><i style={{ background: COUL.meta }} />Meta {x.meta}</span> <span><i style={{ background: COUL.google }} />Google {x.google}</span>{x.autres ? <span><i style={{ background: COUL.site }} />Autres {x.autres}</span> : null}</> : <span className="muted">Touchez une barre pour le détail du jour</span>}</div>
      <div className="lsx-jours" onMouseLeave={() => setVu(null)}>
        {s.par_jour.map((d, i) => {
          const t = d.meta + d.google + d.autres
          return (
            <button key={d.j} type="button" className={`lsx-jour${vu === i ? ' on' : ''}`} onMouseEnter={() => setVu(i)} onFocus={() => setVu(i)} onClick={() => setVu(i)} aria-label={`${jourCourt(d.j)} : ${t} leads`}>
              <span className="lsx-pile" style={{ height: `${(t / max) * 100}%` }}>
                {d.autres > 0 && <i style={{ flex: d.autres, background: COUL.site }} />}
                {d.google > 0 && <i style={{ flex: d.google, background: COUL.google }} />}
                {d.meta > 0 && <i style={{ flex: d.meta, background: COUL.meta }} />}
              </span>
            </button>)
        })}
      </div>
      <div className="lsx-axe"><span>{jourCourt(s.par_jour[0]!.j)}</span><span>aujourd’hui</span></div>
    </div>
  )
}

/** Carte de chaleur jour × heure : quand les leads arrivent */
function Heures({ heures }: { heures: { d: number; h: number; n: number }[] }) {
  const [vu, setVu] = useState<{ d: number; h: number; n: number } | null>(null)
  const m = new Map(heures.map((x) => [`${x.d}-${x.h}`, x.n])), max = Math.max(1, ...heures.map((x) => x.n))
  const parHeure = Array.from({ length: 24 }, (_, h) => heures.filter((x) => x.h === h).reduce((a, x) => a + x.n, 0))
  const pic = parHeure.indexOf(Math.max(...parHeure))
  const parJour = Array.from({ length: 7 }, (_, d) => heures.filter((x) => x.d === d + 1).reduce((a, x) => a + x.n, 0))
  const jourPic = parJour.indexOf(Math.max(...parJour))
  const total = heures.reduce((a, x) => a + x.n, 0)
  const nuit = heures.filter((x) => x.h >= 21 || x.h < 8).reduce((a, x) => a + x.n, 0)
  return (
    <>
      <div className="lsx-faits">
        <span>Heure de pointe : <b>{pic} h – {pic + 1} h</b></span>
        <span>Jour le plus chargé : <b>{['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'][jourPic]}</b></span>
        <span>Arrivés entre 21 h et 8 h : <b>{pc(nuit, total)}</b></span>
      </div>
      <div className="lsx-bulle">{vu ? <><b>{['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'][vu.d - 1]} {vu.h} h – {vu.h + 1} h</b> · {vu.n} lead{vu.n > 1 ? 's' : ''}</> : <span className="muted">Touchez une case</span>}</div>
      <div className="lsx-heat" onMouseLeave={() => setVu(null)} role="table" aria-label="Leads par jour de la semaine et par heure">
        <span />{Array.from({ length: 24 }, (_, h) => <span key={h} className="lsx-heat-h">{h % 3 === 0 ? h : ''}</span>)}
        {JOURS.map((j, di) => <span key={j} className="lsx-heat-ligne" role="row">
          <span className="lsx-heat-j">{j}</span>
          {Array.from({ length: 24 }, (_, h) => {
            const n = m.get(`${di + 1}-${h}`) ?? 0
            return <button key={h} type="button" className="lsx-heat-c" style={{ background: n ? `rgba(24,119,242,${0.14 + 0.86 * (n / max)})` : undefined }}
              onMouseEnter={() => setVu({ d: di + 1, h, n })} onClick={() => setVu({ d: di + 1, h, n })} aria-label={`${j} ${h} h : ${n}`} />
          })}
        </span>)}
      </div>
    </>
  )
}

function Classement({ titre, lignes }: { titre: string; lignes: { nom: string; n: number }[] }) {
  const max = Math.max(1, ...lignes.map((x) => x.n)), tot = lignes.reduce((a, x) => a + x.n, 0)
  return (
    <section className="lsx-carte">
      <h3>{titre}</h3>
      {lignes.length === 0 ? <p className="muted small">Pas encore de données.</p> : lignes.map((x) => (
        <div key={x.nom} className="lsx-rang" title={`${x.nom} : ${x.n} (${pc(x.n, tot)})`}>
          <span className="lsx-rang-nom">{x.nom}</span>
          <span className="lsx-rang-barre"><i style={{ width: `${(x.n / max) * 100}%` }} /></span>
          <b>{x.n}</b>
        </div>))}
    </section>
  )
}

export default function LeadsStats({ charger }: { charger: (jours: number) => Promise<LeadsStatsData | null>; compact?: boolean }) {
  const [jours, setJours] = useState(30)
  const [s, setS] = useState<LeadsStatsData | null>(null), [err, setErr] = useState('')
  useEffect(() => { let ok = true; setErr(''); charger(jours).then((r) => { if (ok) setS(r) }).catch((e: Error) => { if (ok) setErr(e.message || 'Statistiques indisponibles.') }); return () => { ok = false } }, [jours, charger])
  const pfs = useMemo(() => (s?.par_plateforme ?? []).filter((p) => p.recus > 0 || (p.depense ?? 0) > 0 || p.pf === 'meta' || p.pf === 'google'), [s])
  const k = s?.kpi
  const depTot = pfs.reduce((a, p) => a + Number(p.depense ?? 0), 0)
  const payes = pfs.filter((p) => p.pf === 'meta' || p.pf === 'google')
  const leadsPayes = payes.reduce((a, p) => a + p.recus, 0), dossiersPayes = payes.reduce((a, p) => a + p.dossiers, 0)
  const evol = k && k.j7_avant ? Math.round(((k.j7 - k.j7_avant) / k.j7_avant) * 100) : null
  const etats = ETATS.map((e) => ({ ...e, n: s?.par_etat?.[e.cle] ?? 0 })).filter((e) => e.n > 0)
  const maxEtat = Math.max(1, ...etats.map((e) => e.n))
  return (
    <div className="lsx">
      <div className="lsx-tete">
        <div><h2>D’où viennent les leads</h2><p className="muted small">Leads LeadGold, {s ? `les ${s.jours} derniers jours` : '…'}</p></div>
        <div className="sc-periode" role="group" aria-label="Période">{[7, 30, 90].map((n) => <button key={n} type="button" className={jours === n ? 'on' : ''} onClick={() => setJours(n)}>{n} j</button>)}</div>
      </div>
      {err && <p className="error">{err}</p>}
      {!s && !err && <p className="muted">Chargement…</p>}
      {s && <>
        {k && <div className="lsx-kpis">
          <div className="lsx-kpi"><span>Aujourd’hui</span><b>{k.auj}</b><small>hier {k.hier}</small></div>
          <div className="lsx-kpi"><span>7 derniers jours</span><b>{k.j7}</b><small className={evol == null ? '' : evol >= 0 ? 'hausse' : 'baisse'}>{evol == null ? '—' : `${evol >= 0 ? '▲' : '▼'} ${Math.abs(evol)} % vs 7 j d’avant`}</small></div>
          <div className={`lsx-kpi${k.a_traiter ? ' chaud' : ''}`}><span>À traiter</span><b>{k.a_traiter}</b><small>{k.jamais_appeles} jamais appelé{k.jamais_appeles > 1 ? 's' : ''}</small></div>
          <div className="lsx-kpi"><span>1er appel en</span><b>{delai(k.appel_min)}</b><small>{k.appeles ? `${pc(k.appel_5min, k.appeles)} en moins de 5 min` : 'médiane'}</small></div>
          <div className="lsx-kpi"><span>Devenus dossiers</span><b>{s.dossiers}</b><small>{pc(s.dossiers, s.total)} des leads{k.dossier_h != null ? ` · en ${k.dossier_h} h` : ''}</small></div>
        </div>}

        <div className="lsx-duo">
          <section className="lsx-carte">
            <h3>Provenance</h3>
            <div className="lsx-prov">
              <Anneau parts={pfs.map((p) => ({ cle: p.pf, n: p.recus }))} total={s.total} />
              <div className="lsx-leg">
                {pfs.map((p) => (
                  <div key={p.pf} className="lsx-leg-l">
                    <i style={{ background: COUL[p.pf] }} aria-hidden="true" />
                    <div><b>{NOM_LONG[p.pf]}</b><small>{p.recus} lead{p.recus > 1 ? 's' : ''} · {p.dossiers} dossier{p.dossiers > 1 ? 's' : ''} ({pc(p.dossiers, p.recus)}){p.nrp ? ` · ${p.nrp} NRP` : ''}</small></div>
                    <span className="lsx-leg-pc">{p.pct != null ? `${p.pct} %` : '—'}</span>
                  </div>))}
              </div>
            </div>
            {s.argent && payes.map((p) => <p key={p.pf} className="lsx-argent"><i style={{ background: COUL[p.pf] }} />{NOM[p.pf]} : dépense {eur(p.depense)} · <b>{p.recus && p.depense ? eur(Number(p.depense) / p.recus, 2) : '—'}</b> le lead · <b>{p.dossiers && p.depense ? eur(Number(p.depense) / p.dossiers, 2) : '—'}</b> le dossier</p>)}
          </section>

          <section className="lsx-carte">
            <h3>Où en sont les leads</h3>
            {etats.map((e) => (
              <div key={e.cle} className={`lsx-etat g-${e.groupe}`}>
                <span className="lsx-etat-nom">{e.nom}</span>
                <span className="lsx-rang-barre"><i style={{ width: `${(e.n / maxEtat) * 100}%` }} /></span>
                <b>{e.n}</b>
              </div>))}
            {etats.length === 0 && <p className="muted small">Pas encore de lead.</p>}
          </section>
        </div>

        {s.argent && <div className="lsx-kpis">
          <div className="lsx-kpi"><span>Dépense pub</span><b>{eur(depTot)}</b><small>Meta + Google</small></div>
          <div className="lsx-kpi"><span>Coût d’un lead</span><b>{leadsPayes && depTot ? eur(depTot / leadsPayes, 2) : '—'}</b><small>{leadsPayes} leads</small></div>
          <div className="lsx-kpi"><span>Coût d’un dossier</span><b>{dossiersPayes && depTot ? eur(depTot / dossiersPayes, 2) : '—'}</b><small>{dossiersPayes} dossiers</small></div>
          {!s.maj && <p className="muted small lsx-note">Dépenses pas encore branchées (accès API Meta / Google Ads).</p>}
        </div>}

        {s.par_jour.length > 0 && <section className="lsx-carte">
          <div className="lsx-carte-tete"><h3>Arrivées jour par jour</h3><span className="lsx-cles"><span><i style={{ background: COUL.meta }} />Meta</span><span><i style={{ background: COUL.google }} />Google</span><span><i style={{ background: COUL.site }} />Autres</span></span></div>
          <ParJour s={s} />
        </section>}

        {s.heures && s.heures.length > 0 && <section className="lsx-carte">
          <h3>Quand arrivent les leads</h3>
          <Heures heures={s.heures} />
        </section>}

        <div className="lsx-trio">
          <Classement titre="Dégâts" lignes={s.dommages ?? []} />
          <Classement titre="Marques" lignes={s.marques ?? []} />
          <Classement titre="Départements" lignes={(s.departements ?? []).map((d) => ({ nom: DEP[d.dep] ? `${d.dep} · ${DEP[d.dep]}` : d.dep, n: d.n }))} />
        </div>

        {s.argent && (s.campagnes?.length ?? 0) > 0 && <section className="lsx-carte">
          <h3>Campagnes</h3>
          <div className="sc-table" role="table">
            <div className="sc-ligne tete" role="row"><span>Campagne</span><span>Dépense</span><span>Clics</span><span>Leads (plateforme)</span></div>
            {s.campagnes!.map((c, i) => <div key={i} className="sc-ligne" role="row"><span><i className="ls-point" style={{ background: COUL[c.pf] }} />{c.campagne ?? '—'}</span><span>{eur(c.depense)}</span><span>{c.clics}</span><span>{Math.round(Number(c.conversions))}</span></div>)}
          </div>
        </section>}
        <p className="muted small">Chiffres mis à jour à chaque ouverture. Les leads arrivent de LeadGold toutes les minutes.</p>
      </>}
    </div>
  )
}
