import { Link } from 'react-router-dom'
import { Bar, BarChart, CartesianGrid, Cell, ComposedChart, Line, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { Part, Tableau } from './stats'

// Graphiques du tableau de bord (15/12/2026), chargés à part : la page et ses chiffres s'affichent avant recharts.
const ORANGE = '#4E8A2A', VERT = '#157A53', BLEU = '#1D58B5'
const court = (j: string) => new Date(`${j}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })
const long = (j: string) => new Date(`${j}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
const pct = (n: number, t: number) => (t ? `${Math.round((n / t) * 100)} %` : '—')

function Bulle({ active, payload, label }: { active?: boolean; payload?: { name: string; value: number; color: string }[]; label?: string }) {
  if (!active || !payload?.length) return null
  return (
    <div className="tb-bulle">
      {label && <b>{long(label)}</b>}
      {payload.map((p) => <span key={p.name}><i style={{ background: p.color }} />{p.name}<em>{p.value}</em></span>)}
    </div>
  )
}

function Donut({ parts, centre, sous, vide, lien }: { parts: Part[]; centre: number; sous: string; vide: string; lien?: (p: Part) => string }) {
  const total = parts.reduce((n, p) => n + p.n, 0)
  if (!total) return <div className="tb-vide">{vide}</div>
  return (
    <div className="tb-donut">
      <div className="tb-donut-rond">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={parts} dataKey="n" nameKey="nom" innerRadius="64%" outerRadius="96%" paddingAngle={parts.length > 1 ? 2 : 0} stroke="none" isAnimationActive={false}>
              {parts.map((p) => <Cell key={p.cle} fill={p.couleur} />)}
            </Pie>
            <Tooltip content={({ active, payload }) => (active && payload?.[0] ? <div className="tb-bulle"><span><i style={{ background: (payload[0].payload as Part).couleur }} />{(payload[0].payload as Part).nom}<em>{payload[0].value as number} · {pct(payload[0].value as number, total)}</em></span></div> : null)} />
          </PieChart>
        </ResponsiveContainer>
        <div className="tb-donut-centre"><b>{centre}</b><small>{sous}</small></div>
      </div>
      <ul className="tb-legende">
        {parts.map((p) => {
          const corps = <><i style={{ background: p.couleur }} /><span className="tb-leg-nom">{p.nom}</span><b>{p.n}</b><small>{pct(p.n, total)}</small></>
          return <li key={p.cle}>{lien ? <Link to={lien(p)}>{corps}</Link> : <div>{corps}</div>}</li>
        })}
      </ul>
    </div>
  )
}

export default function Graphiques({ t, jours }: { t: Tableau; jours: number }) {
  const maxA = Math.max(1, ...t.assureurs.map((a) => a.n))
  const nLeads = t.provenance.reduce((n, p) => n + p.n, 0)
  return (
    <>
      <div className="tb-grille tb-g-activite">
        <section className="tb-carte">
          <div className="tb-carte-tete">
            <div><h2>Activité jour par jour</h2><p>Sur {jours} jours : dossiers créés, poses faites et leads reçus</p></div>
            <div className="tb-cles"><span><i style={{ background: ORANGE }} />Créés</span><span><i style={{ background: VERT }} />Poses</span><span><i className="ligne" style={{ background: BLEU }} />Leads</span></div>
          </div>
          <div className="tb-courbe">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={t.serie} margin={{ top: 8, right: 8, left: -18, bottom: 0 }} barGap={2} barCategoryGap={jours > 30 ? '12%' : '22%'}>
                <CartesianGrid vertical={false} stroke="#F2ECE8" />
                <XAxis dataKey="jour" tickFormatter={court} tick={{ fontSize: 11, fill: '#5E5955' }} tickLine={false} axisLine={{ stroke: '#ECE3DE' }} minTickGap={18} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#5E5955' }} tickLine={false} axisLine={false} width={44} />
                <Tooltip content={<Bulle />} cursor={{ fill: 'rgba(78,138,42,.06)' }} />
                <Bar dataKey="crees" name="Créés" fill={ORANGE} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                <Bar dataKey="poses" name="Poses" fill={VERT} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                <Line dataKey="leads" name="Leads" type="monotone" stroke={BLEU} strokeWidth={2.2} dot={jours <= 7 ? { r: 3, fill: BLEU } : false} activeDot={{ r: 4 }} isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </section>
        <section className="tb-carte">
          <div className="tb-carte-tete"><div><h2>Dossiers en cours par étape</h2><p>Aujourd’hui, tous dossiers ouverts</p></div></div>
          <Donut parts={t.etapes} centre={t.enCours} sous="en cours" vide="Aucun dossier en cours." lien={() => '/dossiers'} />
        </section>
      </div>

      <div className="tb-grille tb-g-deux">
        <section className="tb-carte">
          <div className="tb-carte-tete"><div><h2>D’où viennent les leads</h2><p>{nLeads ? `${nLeads} lead${nLeads > 1 ? 's' : ''} sur ${jours} jours · ${t.leadsVersDossier} devenu${t.leadsVersDossier > 1 ? 's' : ''} dossier` : `Sur ${jours} jours`}</p></div></div>
          <Donut parts={t.provenance} centre={nLeads} sous={nLeads > 1 ? 'leads' : 'lead'} vide="Aucun lead visible sur la période." />
        </section>
        <section className="tb-carte">
          <div className="tb-carte-tete"><div><h2>Assureurs les plus fréquents</h2><p>Dossiers créés sur {jours} jours</p></div></div>
          {!t.assureurs.length ? <div className="tb-vide">Aucun dossier créé sur la période.</div> : (
            <div className="tb-barres" style={{ height: Math.max(150, t.assureurs.length * 38 + 10) }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={t.assureurs} layout="vertical" margin={{ top: 0, right: 36, left: 0, bottom: 0 }} barCategoryGap="24%">
                  <XAxis type="number" hide domain={[0, maxA]} />
                  <YAxis type="category" dataKey="nom" width={124} tick={{ fontSize: 12.5, fill: '#17171A', fontWeight: 600 }} tickLine={false} axisLine={false} />
                  <Tooltip cursor={{ fill: 'rgba(23,23,26,.04)' }} content={({ active, payload }) => (active && payload?.[0] ? <div className="tb-bulle"><span><i style={{ background: (payload[0].payload as Part).couleur }} />{(payload[0].payload as Part).nom}<em>{payload[0].value as number} dossier{(payload[0].value as number) > 1 ? 's' : ''}</em></span></div> : null)} />
                  <Bar dataKey="n" name="Dossiers" radius={[0, 6, 6, 0]} isAnimationActive={false} label={{ position: 'right', fontSize: 12, fontWeight: 700, fill: '#17171A' }}>
                    {t.assureurs.map((a) => <Cell key={a.cle} fill={a.couleur} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>
      </div>
    </>
  )
}
