import { useCallback, useEffect, useState } from 'react'
import { Bar, BarChart, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { supabase } from '../supabase'
import DateChamp from '../ui/DateChamp'

// 02/12/2026 (SQL 136) : tableau de bord de conversion, sur un seul moteur vérifié par un audit croisé (4 auditeurs + 1 juge).
// CONVERTI = pare-brise physiquement POSÉ (statut Posé = acquis_at). Dossiers et leads de test exclus.
// Dépenses : API (si branchée), sinon relevés saisis ici (Google Ads / Meta), sinon ancien relevé ; un même jour n'est jamais compté deux fois.
interface Plat { plateforme: string; leads: number; dossiers: number; acquis: number; depense: number | null; clics: number; impressions: number; conversions: number; cout_lead: number | null; cout_acquisition: number | null }
interface Acq {
  du: string; au: string; leads: number; dossiers: number; dossiers_lead: number; dossiers_direct: number; acquis: number
  taux: number | null; taux_dossier: number | null; taux_lead_dossier: number | null; impressions: number; clics: number; conversions_pub: number
  depense: number | null; cout_clic: number | null; cout_lead: number | null; cout_acquisition: number | null; meta_sans_depense: boolean
  par_plateforme: Plat[]; entonnoir: { cle: string; nom: string; n: number }[]
  jours: { jour: string; leads: number; dossiers: number; poses: number; depense: number | null }[]
  mois: { mois: string; leads: number; dossiers: number; poses: number; google: number | null; meta: number | null }[]
  poses_liste: { numero: string; jour: string; plateforme: string }[]
}
interface Saisie { id: string; plateforme: string; du: string; au: string; depense: number; impressions: number | null; clics: number | null; conversions: number | null; note: string | null }

const NOM: Record<string, string> = { google: 'Google Ads', meta: 'Meta (Facebook, Instagram)', site: 'Site / landing', saisie: 'Saisie manuelle', autre: 'Autre', direct: 'Sans lead (direct)' }
const COUL = { leads: '#3E63DD', dossiers: '#8E4EC6', poses: '#30A46C', depense: '#E5484D' }
const eur = (n: number | null | undefined) => (n == null ? '—' : Number(n).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: n >= 100 ? 0 : 2 }))
const nb = (n: number | null | undefined) => (n == null ? '—' : Number(n).toLocaleString('fr-FR'))
const pct = (n: number | null | undefined) => (n == null ? '—' : `${Number(n).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`)
const jour = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(d)
const dateFr = (s: string) => new Date(`${s}T12:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const jourCourt = (s: string) => new Date(`${s}T12:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const moisFr = (s: string) => new Date(`${s}-15T12:00:00Z`).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' })
function plus(s: string, n: number) { const d = new Date(`${s}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

const DEBUT_PUB = '2026-11-17'
function periodes(): { cle: string; nom: string; du: string; au: string }[] {
  const auj = jour(new Date()), m = auj.slice(0, 8)
  const mp = new Date(`${m}01T12:00:00Z`); mp.setUTCMonth(mp.getUTCMonth() - 1)
  return [
    { cle: 'auj', nom: 'Aujourd’hui', du: auj, au: auj },
    { cle: '7', nom: '7 jours', du: plus(auj, -6), au: auj },
    { cle: '30', nom: '30 jours', du: plus(auj, -29), au: auj },
    { cle: 'mois', nom: 'Ce mois', du: `${m}01`, au: auj },
    { cle: 'mp', nom: 'Mois dernier', du: `${mp.toISOString().slice(0, 8)}01`, au: plus(`${m}01`, -1) },
    { cle: 'tout', nom: 'Depuis le début des pubs', du: DEBUT_PUB, au: auj },
  ]
}

export default function Acquisition() {
  const P = periodes()
  const [du, setDu] = useState(P[5]!.du), [au, setAu] = useState(P[5]!.au)
  const [a, setA] = useState<Acq | null>(null), [err, setErr] = useState(''), [saisies, setSaisies] = useState<Saisie[]>([])
  const lire = useCallback(async () => {
    const [r, s] = await Promise.all([
      supabase.rpc('stats_acquisition', { p_du: du, p_au: au }),
      supabase.from('pub_saisies').select('id,plateforme,du,au,depense,impressions,clics,conversions,note').order('du', { ascending: false }).limit(100),
    ])
    const d = r.data as Partial<Acq> | null
    // base pas encore à jour (SQL 136) : on n'affiche rien plutôt qu'un écran cassé
    if (r.error || !d || !Array.isArray(d.entonnoir)) setErr('Statistiques en cours de mise à jour (SQL 136 à appliquer).'); else { setErr(''); setA(d as Acq) }
    setSaisies((s.data ?? []) as Saisie[])
  }, [du, au])
  useEffect(() => { void lire(); const t = setInterval(() => { if (!document.hidden) void lire() }, 60_000); return () => clearInterval(t) }, [lire])
  const argent = a?.depense != null
  const max = a ? Math.max(1, ...a.entonnoir.map((e) => e.n)) : 1

  return (
    <section className="panel acq">
      <h2 className="ph">Conversion et acquisition</h2>
      <p className="muted small">Un client est <b>converti</b> quand son pare-brise est <b>posé</b> (bouton « Pose terminée », statut Posé). Dossiers et leads de test exclus. Chiffres recalculés toutes les minutes.</p>
      <div className="acq-periode">
        <div className="calib-choix" role="group" aria-label="Période">{P.map((p) => <button key={p.cle} type="button" className={`chip${p.du === du && p.au === au ? ' on' : ''}`} onClick={() => { setDu(p.du); setAu(p.au) }}>{p.nom}</button>)}</div>
        <label>Du <DateChamp value={du} max={au} onChange={(v) => v && setDu(v)} /></label>
        <label>au <DateChamp value={au} min={du} onChange={(v) => v && setAu(v)} /></label>
      </div>
      {err && <p className="error">{err}</p>}
      {a && <>
        <p className="muted small">Du {dateFr(a.du)} au {dateFr(a.au)}</p>
        <div className="stats-tuiles acq-tuiles">
          <div className="stat"><span>Leads reçus</span><b>{nb(a.leads)}</b><small>{a.taux_lead_dossier != null ? `${pct(a.taux_lead_dossier)} deviennent un dossier` : ''}</small></div>
          <div className="stat"><span>Dossiers créés</span><b>{nb(a.dossiers)}</b><small>{a.dossiers_lead} venus d’un lead · {a.dossiers_direct} directs</small></div>
          <div className="stat acq-vert"><span>Posés (convertis)</span><b>{nb(a.acquis)}</b><small>{pct(a.taux)} des leads · {pct(a.taux_dossier)} des dossiers</small></div>
          {argent && <div className="stat"><span>Dépensé en pub</span><b>{eur(a.depense)}</b><small>{nb(a.clics)} clics{a.cout_clic != null ? ` · ${eur(a.cout_clic)} le clic` : ''}</small></div>}
          {argent && <div className="stat"><span>Coût par lead</span><b>{eur(a.cout_lead)}</b><small>dépense ÷ leads</small></div>}
          {argent && <div className="stat acq-cac"><span>Coût d’acquisition</span><b>{eur(a.cout_acquisition)}</b><small>dépense ÷ pare-brise posés</small></div>}
        </div>
        {argent && a.meta_sans_depense && <p className="acq-alerte">⚠️ Des leads viennent de Meta mais aucune dépense Meta n’est saisie : les coûts « tous canaux » sont sous-estimés. Ajoutez un relevé Meta en bas de ce bloc.</p>}

        <div className="acq-grille">
          <div className="acq-carte">
            <h3>Entonnoir des dossiers</h3>
            <p className="muted small">Leads de la période, puis dossiers créés sur la période et jusqu’où ils sont allés.</p>
            <div className="acq-entonnoir">{a.entonnoir.map((e, i) => {
              const prev = i ? a.entonnoir[i - 1]!.n : 0
              return <div key={e.cle} className="acq-etage"><span className="acq-etage-nom">{e.nom}</span>
                <span className="acq-barre"><span style={{ width: `${Math.max(2, (100 * e.n) / max)}%`, background: e.cle === 'pose' ? COUL.poses : e.cle === 'leads' ? COUL.leads : COUL.dossiers }} /></span>
                <b>{e.n}</b><small className="muted">{i && prev ? pct((100 * e.n) / prev) : ''}</small></div>
            })}</div>
          </div>
          <div className="acq-carte">
            <h3>Par plateforme</h3>
            <div className="acq-table"><table className="mini">
              <thead><tr><th>Plateforme</th><th>Leads</th><th>Dossiers</th><th>Posés</th>{argent && <><th>Dépense</th><th>Coût / lead</th><th>Coût / posé</th></>}</tr></thead>
              <tbody>{a.par_plateforme.map((p) => <tr key={p.plateforme}><td>{NOM[p.plateforme] ?? p.plateforme}</td><td>{p.leads}</td><td>{p.dossiers}</td><td><b>{p.acquis}</b></td>
                {argent && <><td>{p.depense ? eur(p.depense) : '—'}</td><td>{eur(p.cout_lead)}</td><td>{eur(p.cout_acquisition)}</td></>}</tr>)}</tbody>
            </table></div>
            {a.poses_liste.length > 0 && <p className="muted small">Posés : {a.poses_liste.map((p) => `${p.numero} (${jourCourt(p.jour)}, ${NOM[p.plateforme] ?? p.plateforme})`).join(' · ')}</p>}
          </div>
        </div>

        {a.jours.length > 1 && <div className="acq-carte">
          <h3>Jour par jour</h3>
          <div className="acq-graphe"><ResponsiveContainer width="100%" height={260}>
            <ComposedChart data={a.jours.map((j) => ({ ...j, j: jourCourt(j.jour) }))} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
              <CartesianGrid stroke="#EEE" vertical={false} />
              <XAxis dataKey="j" tick={{ fontSize: 11 }} interval="preserveStartEnd" />
              <YAxis yAxisId="n" allowDecimals={false} tick={{ fontSize: 11 }} />
              {argent && <YAxis yAxisId="e" orientation="right" tick={{ fontSize: 11 }} unit=" €" width={56} />}
              <Tooltip formatter={(v: number, k: string) => (k === 'Dépense' ? eur(v) : nb(v))} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar yAxisId="n" dataKey="leads" name="Leads" fill={COUL.leads} radius={[3, 3, 0, 0]} />
              <Bar yAxisId="n" dataKey="dossiers" name="Dossiers" fill={COUL.dossiers} radius={[3, 3, 0, 0]} />
              <Bar yAxisId="n" dataKey="poses" name="Posés" fill={COUL.poses} radius={[3, 3, 0, 0]} />
              {argent && <Line yAxisId="e" type="monotone" dataKey="depense" name="Dépense" stroke={COUL.depense} strokeWidth={2} dot={false} />}
            </ComposedChart>
          </ResponsiveContainer></div>
        </div>}

        <div className="acq-carte">
          <h3>Mois par mois</h3>
          <div className="acq-graphe"><ResponsiveContainer width="100%" height={200}>
            <BarChart data={[...a.mois].reverse().filter((m) => m.leads || m.dossiers || m.poses || m.google || m.meta).map((m) => ({ ...m, m: moisFr(m.mois) }))} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
              <CartesianGrid stroke="#EEE" vertical={false} />
              <XAxis dataKey="m" tick={{ fontSize: 11 }} /><YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
              <Tooltip /><Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="leads" name="Leads" fill={COUL.leads} radius={[3, 3, 0, 0]} />
              <Bar dataKey="dossiers" name="Dossiers" fill={COUL.dossiers} radius={[3, 3, 0, 0]} />
              <Bar dataKey="poses" name="Posés" fill={COUL.poses} radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer></div>
          <div className="acq-table"><table className="mini">
            <thead><tr><th>Mois</th><th>Leads</th><th>Dossiers</th><th>Posés</th>{argent && <><th>Google</th><th>Meta</th><th>Coût / lead</th><th>Coût / posé</th></>}</tr></thead>
            <tbody>{a.mois.filter((m) => m.leads || m.dossiers || m.poses || m.google || m.meta).map((m) => {
              const dep = (m.google ?? 0) + (m.meta ?? 0)
              return <tr key={m.mois}><td>{moisFr(m.mois)}</td><td>{m.leads}</td><td>{m.dossiers}</td><td><b>{m.poses}</b></td>
                {argent && <><td>{m.google ? eur(m.google) : '—'}</td><td>{m.meta ? eur(m.meta) : '—'}</td><td>{dep && m.leads ? eur(dep / m.leads) : '—'}</td><td>{dep && m.poses ? eur(dep / m.poses) : '—'}</td></>}</tr>
            })}</tbody>
          </table></div>
        </div>
      </>}
      <Depenses saisies={saisies} onChange={() => void lire()} />
    </section>
  )
}

/** Relevés de dépenses pub (Google Ads, Meta) : on recopie les chiffres de la période affichée dans la plateforme */
function Depenses({ saisies, onChange }: { saisies: Saisie[]; onChange: () => void }) {
  const vide = { plateforme: 'google', du: DEBUT_PUB, au: jour(new Date()), depense: '', impressions: '', clics: '', conversions: '', note: '' }
  const [f, setF] = useState(vide), [ouvert, setOuvert] = useState(false), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const num = (s: string) => (s.trim() === '' ? null : Number(s.replace(/\s/g, '').replace(',', '.')))
  async function ajouter() {
    const dep = num(f.depense)
    if (dep == null || !Number.isFinite(dep) || dep < 0) return setErr('Indiquez le montant dépensé (en €).')
    if (!f.du || !f.au || f.au < f.du) return setErr('Vérifiez les dates.')
    setBusy(true); setErr('')
    const { error } = await supabase.from('pub_saisies').insert({ plateforme: f.plateforme, du: f.du, au: f.au, depense: dep, impressions: num(f.impressions), clics: num(f.clics), conversions: num(f.conversions), note: f.note.trim() || null })
    setBusy(false)
    if (error) return setErr('Enregistrement impossible. Réessayez.')
    setF(vide); setOuvert(false); onChange()
  }
  async function supprimer(id: string) {
    if (!window.confirm('Supprimer ce relevé de dépenses ?')) return
    await supabase.from('pub_saisies').delete().eq('id', id); onChange()
  }
  const champ = (k: keyof typeof f, label: string, type = 'text', mode: 'decimal' | 'numeric' | undefined = undefined) =>
    <label><span>{label}</span><input type={type} inputMode={mode} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>
  return (
    <div className="acq-depenses">
      <h3>Dépenses pub (relevés)</h3>
      <p className="muted small">Dans Google Ads ou Meta, choisissez une période, puis recopiez ici le montant dépensé, les impressions, les clics et les conversions. La dépense est répartie jour par jour : toutes les périodes se calculent seules. Évitez deux relevés qui se chevauchent pour la même plateforme.</p>
      {!ouvert && <button type="button" className="btn small" onClick={() => setOuvert(true)}>＋ Ajouter un relevé</button>}
      {ouvert && <div className="tc-redemande acq-form">
        <label><span>Plateforme</span><select value={f.plateforme} onChange={(e) => setF({ ...f, plateforme: e.target.value })}><option value="google">Google Ads</option><option value="meta">Meta (Facebook, Instagram)</option><option value="autre">Autre</option></select></label>
        {champ('du', 'Du', 'date')}{champ('au', 'Au', 'date')}
        {champ('depense', 'Montant dépensé (€)', 'text', 'decimal')}{champ('impressions', 'Impressions', 'text', 'numeric')}{champ('clics', 'Clics', 'text', 'numeric')}{champ('conversions', 'Conversions', 'text', 'decimal')}
        {champ('note', 'Note (facultatif)')}
        <div className="tech-crm-ligne"><button type="button" className="btn primary small" disabled={busy} onClick={() => void ajouter()}>{busy ? '…' : 'Enregistrer'}</button><button type="button" className="btn ghost small" disabled={busy} onClick={() => { setOuvert(false); setErr('') }}>Annuler</button></div>
        {err && <p className="error small">{err}</p>}
      </div>}
      {saisies.length > 0 && <div className="acq-table"><table className="mini">
        <thead><tr><th>Plateforme</th><th>Période</th><th>Dépense</th><th>Impressions</th><th>Clics</th><th>Conversions</th><th></th></tr></thead>
        <tbody>{saisies.map((s) => <tr key={s.id}><td>{NOM[s.plateforme] ?? s.plateforme}</td><td>{dateFr(s.du)} → {dateFr(s.au)}</td><td>{eur(s.depense)}</td><td>{nb(s.impressions)}</td><td>{nb(s.clics)}</td><td>{nb(s.conversions)}</td>
          <td><button type="button" className="btn ghost small" aria-label="Supprimer" onClick={() => void supprimer(s.id)}>✕</button></td></tr>)}</tbody>
      </table></div>}
    </div>
  )
}
