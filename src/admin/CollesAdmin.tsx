import { useEffect, useState } from 'react'
import { supabase } from '../supabase'
import { REGLAGES_DEFAUT, reglagesDe, type Reglages } from '../../supabase/functions/_shared/conseil-colle'

// Conseil météo du technicien (09/12/2026, SQL 146) : catalogue des colles (valeurs des fiches techniques des fabricants) et seuils.
// L'app technicien propose la colle d'après ces valeurs ; rien n'est imposé.

interface ColleRow {
  id?: string; nom: string; marque: string | null; type: 'mono' | 'bi'; temp_min: number; temp_max: number; liberation_min: number
  application: 'chaud' | 'froid'; prise_acceleree: boolean; vitrage_lourd: boolean; standard: boolean; remarque: string | null; actif: boolean; ordre: number
}
const VIDE: ColleRow = { nom: '', marque: null, type: 'mono', temp_min: 5, temp_max: 35, liberation_min: 60, application: 'froid', prise_acceleree: false, vitrage_lourd: false, standard: false, remarque: null, actif: true, ordre: 0 }
const CHAMPS_REGLAGES: { k: keyof Reglages; l: string; u: string }[] = [
  { k: 'frais', l: 'En dessous : temps frais (colle à prise accélérée conseillée)', u: '°C' },
  { k: 'froid', l: 'En dessous : temps froid (bi-composant en priorité)', u: '°C' },
  { k: 'coefFrais', l: 'Délai d’une mono-composant par temps frais (multiplié par)', u: '×' },
  { k: 'coefFroid', l: 'Délai d’une mono-composant par temps froid (multiplié par)', u: '×' },
  { k: 'probaPluie', l: 'Pluie : probabilité à partir de laquelle on propose l’abri', u: '%' },
  { k: 'mmPluie', l: 'Pluie : cumul sur le créneau à partir duquel on propose l’abri', u: 'mm' },
  { k: 'humidite', l: 'Humidité forte à partir de', u: '%' },
  { k: 'vent', l: 'Vent fort à partir de', u: 'km/h' },
  { k: 'chaud', l: 'Forte chaleur à partir de', u: '°C' },
  { k: 'adhesifsH', l: 'Maintien par adhésifs', u: 'h' },
  { k: 'immobilisationMinimum', l: 'Immobilisation minimale annoncée au client, quelle que soit la colle', u: 'min' },
]

export default function CollesAdmin() {
  const [colles, setColles] = useState<ColleRow[] | null>(null), [edit, setEdit] = useState<ColleRow | null>(null)
  const [reglages, setReglages] = useState<Reglages>(REGLAGES_DEFAUT), [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null), [busy, setBusy] = useState(false)
  const lire = async () => {
    const [c, r] = await Promise.all([supabase.from('colles').select('*').order('ordre').order('nom'), supabase.from('conseil_meteo_reglages').select('reglages').eq('id', 1).maybeSingle()])
    setColles((c.data as ColleRow[] | null) ?? []); setReglages(reglagesDe(r.data?.reglages))
    if (c.error) setMsg({ ok: false, t: c.error.message })
  }
  useEffect(() => { void lire() }, [])

  async function enregistrer(c: ColleRow) {
    if (!c.nom.trim()) { setMsg({ ok: false, t: 'Donnez un nom à la colle.' }); return }
    if (c.temp_min >= c.temp_max) { setMsg({ ok: false, t: 'La température minimale doit être inférieure à la maximale.' }); return }
    setBusy(true); setMsg(null)
    const { id, ...ligne } = { ...c, nom: c.nom.trim(), marque: c.marque?.trim() || null, remarque: c.remarque?.trim() || null }
    // une seule colle « standard »
    if (ligne.standard) await supabase.from('colles').update({ standard: false }).neq('id', id ?? '00000000-0000-0000-0000-000000000000')
    const { error } = id ? await supabase.from('colles').update(ligne).eq('id', id) : await supabase.from('colles').insert(ligne)
    setBusy(false)
    if (error) { setMsg({ ok: false, t: error.message.includes('row-level') ? 'Réservé aux administrateurs.' : error.message }); return }
    setEdit(null); setMsg({ ok: true, t: 'Colle enregistrée.' }); void lire()
  }
  async function enregistrerReglages() {
    setBusy(true); setMsg(null)
    const { error } = await supabase.from('conseil_meteo_reglages').update({ reglages, updated_at: new Date().toISOString() }).eq('id', 1)
    setBusy(false); setMsg(error ? { ok: false, t: error.message.includes('row-level') ? 'Réservé aux administrateurs.' : error.message } : { ok: true, t: 'Seuils enregistrés.' })
  }
  const num = (v: string) => (v === '' ? 0 : Number(v))

  return (
    <div className="page">
      <header className="page-head"><div className="page-head-main"><h1>Colles et conseil météo</h1>
        <p className="sub">L’app du technicien propose la colle selon la météo de la pose, d’après ces valeurs (fiches techniques des fabricants). Un conseil : le technicien reste libre.</p></div></header>
      <main style={{ display: 'grid', gap: 16 }}>
        {msg && <p className={msg.ok ? 'okmsg' : 'error'} role="status">{msg.t}</p>}
        <section className="panel">
          <h2 className="ph">Catalogue des colles</h2>
          {colles === null ? <p className="muted">Chargement…</p> : colles.length === 0 ? <p className="muted">Aucune colle pour l’instant. Ajoutez celles que vous utilisez avec les valeurs de leur fiche technique : sans catalogue, le technicien reçoit un conseil général (type de colle).</p>
            : <div className="table-wrap"><table className="table"><thead><tr><th>Colle</th><th>Type</th><th>Plage</th><th>Libération</th><th>Atouts</th><th /></tr></thead><tbody>
              {colles.map((c) => <tr key={c.id} style={c.actif ? undefined : { opacity: 0.5 }}>
                <td><b>{c.nom}</b>{c.marque ? <span className="muted"> · {c.marque}</span> : null}{c.remarque ? <div className="muted small">{c.remarque}</div> : null}</td>
                <td>{c.type === 'bi' ? 'Bi-composant' : 'Mono-composant'}<div className="muted small">à {c.application}</div></td>
                <td>{c.temp_min} à {c.temp_max} °C</td>
                <td>{c.liberation_min} min</td>
                <td className="small">{[c.standard && '★ standard', c.prise_acceleree && 'prise accélérée', c.vitrage_lourd && 'vitrage lourd', !c.actif && 'désactivée'].filter(Boolean).join(' · ')}</td>
                <td><button type="button" className="btn ghost small" onClick={() => setEdit(c)}>Modifier</button></td>
              </tr>)}
            </tbody></table></div>}
          {!edit && <button type="button" className="btn primary" style={{ width: 'auto', marginTop: 12 }} onClick={() => setEdit({ ...VIDE, ordre: (colles?.length ?? 0) + 1 })}>＋ Ajouter une colle</button>}
          {edit && <div className="form" style={{ display: 'grid', gap: 10, marginTop: 14, maxWidth: 620 }}>
            <h3 style={{ margin: 0 }}>{edit.id ? 'Modifier la colle' : 'Nouvelle colle'}</h3>
            <label>Nom<input value={edit.nom} maxLength={80} onChange={(e) => setEdit({ ...edit, nom: e.target.value })} /></label>
            <label>Marque (facultatif)<input value={edit.marque ?? ''} maxLength={60} onChange={(e) => setEdit({ ...edit, marque: e.target.value })} /></label>
            <label>Type<select value={edit.type} onChange={(e) => setEdit({ ...edit, type: e.target.value as 'mono' | 'bi' })}><option value="mono">Mono-composant</option><option value="bi">Bi-composant</option></select></label>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
              <label>Temp. min (°C)<input type="number" value={edit.temp_min} onChange={(e) => setEdit({ ...edit, temp_min: num(e.target.value) })} /></label>
              <label>Temp. max (°C)<input type="number" value={edit.temp_max} onChange={(e) => setEdit({ ...edit, temp_max: num(e.target.value) })} /></label>
              <label>Libération (min)<input type="number" min={0} max={2880} value={edit.liberation_min} onChange={(e) => setEdit({ ...edit, liberation_min: num(e.target.value) })} /></label>
            </div>
            <label>Application<select value={edit.application} onChange={(e) => setEdit({ ...edit, application: e.target.value as 'chaud' | 'froid' })}><option value="froid">À froid</option><option value="chaud">À chaud</option></select></label>
            <label className="check"><input type="checkbox" checked={edit.standard} onChange={(e) => setEdit({ ...edit, standard: e.target.checked })} /> Colle standard (celle de tous les jours)</label>
            <label className="check"><input type="checkbox" checked={edit.prise_acceleree} onChange={(e) => setEdit({ ...edit, prise_acceleree: e.target.checked })} /> Prise accélérée</label>
            <label className="check"><input type="checkbox" checked={edit.vitrage_lourd} onChange={(e) => setEdit({ ...edit, vitrage_lourd: e.target.checked })} /> Adaptée aux vitrages lourds (panoramique)</label>
            <label className="check"><input type="checkbox" checked={edit.actif} onChange={(e) => setEdit({ ...edit, actif: e.target.checked })} /> Proposée aux techniciens</label>
            <label>Remarque (facultatif)<textarea value={edit.remarque ?? ''} maxLength={300} rows={2} onChange={(e) => setEdit({ ...edit, remarque: e.target.value })} /></label>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="btn primary" style={{ width: 'auto' }} disabled={busy} onClick={() => void enregistrer(edit)}>{busy ? 'Enregistrement…' : 'Enregistrer'}</button>
              <button type="button" className="btn ghost" style={{ width: 'auto' }} disabled={busy} onClick={() => setEdit(null)}>Annuler</button>
            </div>
          </div>}
        </section>
        <section className="panel">
          <h2 className="ph">Seuils du conseil</h2>
          <div style={{ display: 'grid', gap: 10, maxWidth: 620 }}>
            {CHAMPS_REGLAGES.map((x) => <label key={x.k} style={{ display: 'grid', gridTemplateColumns: '1fr 110px', gap: 10, alignItems: 'center' }}>{x.l}
              <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="number" step="any" value={reglages[x.k]} onChange={(e) => setReglages({ ...reglages, [x.k]: num(e.target.value) })} /><span className="muted small">{x.u}</span></span></label>)}
            <div><button type="button" className="btn primary" style={{ width: 'auto' }} disabled={busy} onClick={() => void enregistrerReglages()}>Enregistrer les seuils</button></div>
          </div>
        </section>
      </main>
    </div>
  )
}
