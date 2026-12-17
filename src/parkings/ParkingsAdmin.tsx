import { Link } from 'react-router-dom'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../supabase'
import GeoMap, { type GeoPoint } from '../ui/GeoMap'
import AdresseInput, { type AdresseChoisie } from '../rdv/AdresseInput'
import { chargerParkings, type Parking } from '../rdv/data'
import { STATUT_LABEL, itineraireUrl, streetViewUrl } from '../../supabase/functions/_shared/meteo'
import { Plus, Search } from '../ui/icons'

const STATUTS = ['confirme', 'terrain', 'officiel', 'osm', 'a_verifier', 'ko'] as const
const COULEUR: Record<string, string> = { confirme: '#157A53', terrain: '#0A7886', officiel: '#17428F', osm: '#7A8BA6', a_verifier: '#E0A100', ko: '#B0213A' }
const TYPES = ['Souterrain', 'À étages', 'Couvert'] as const
const AIDE: Record<string, string> = { confirme: 'trouvé dans au moins 2 sources indépendantes', terrain: 'validé sur place par un technicien', officiel: 'présent dans une base officielle seulement', osm: 'présent dans OpenStreetMap seulement', a_verifier: 'à vérifier', ko: 'non viable (jamais proposé)' }

// Réglages › Parkings couverts : base des parkings proposés quand la pluie est probable. Carte, filtre par statut, ajout manuel, correction des statuts.
export default function ParkingsAdmin() {
  const [liste, setListe] = useState<Parking[] | null>(null)
  const [err, setErr] = useState('')
  const [statut, setStatut] = useState(''); const [q, setQ] = useState(''); const [plus, setPlus] = useState(100)
  const [sel, setSel] = useState<string | null>(null); const [ajout, setAjout] = useState(false)

  const load = useCallback(async () => { try { setListe(await chargerParkings()); setErr('') } catch (e) { setErr(`Chargement impossible : ${(e as Error).message}`) } }, [])
  useEffect(() => { void load() }, [load])

  const compte = useMemo(() => { const m: Record<string, number> = {}; (liste ?? []).forEach((p) => { m[p.statut] = (m[p.statut] ?? 0) + 1 }); return m }, [liste])
  const shown = useMemo(() => {
    const k = q.trim().toLowerCase()
    return (liste ?? []).filter((p) => (!statut || p.statut === statut) && (!k || `${p.nom} ${p.commune ?? ''} ${p.dep ?? ''}`.toLowerCase().includes(k)))
  }, [liste, statut, q])
  const points: GeoPoint[] = useMemo(() => shown.map((p) => ({ id: p.id, lat: p.lat, lon: p.lon, color: COULEUR[p.statut] ?? '#7A8BA6', r: 4, title: `${p.nom} · ${p.commune ?? ''} · ${STATUT_LABEL[p.statut]}` })), [shown])
  const cur = (liste ?? []).find((p) => p.id === sel) ?? null

  async function changer(p: Parking, patch: Partial<Parking>) {
    const { error } = await supabase.from('parkings').update({ ...patch, verifie_le: new Date().toISOString().slice(0, 10), verif_source: 'Saisie manuelle (administration)' }).eq('id', p.id)
    if (error) setErr(error.message.replace(/^.*?: /, '')); else await load()
  }

  return (
    <div className="page">
      <header className="page-head">
        <div className="page-head-main"><Link className="back" to="/reglages">← Réglages</Link><h1>Parkings couverts</h1><p className="sub">Lieux de repli proposés quand la pluie est probable : souterrains, à étages, centres commerciaux, gares</p></div>
        <div className="head-actions"><button className="btn primary" onClick={() => setAjout(true)}><Plus size={18} />Ajouter un parking</button></div>
      </header>
      <div className="funnel" role="list">
        <button role="listitem" className={`funnel-i ${statut === '' ? 'on' : ''}`} onClick={() => setStatut('')}><b>{liste?.length ?? '…'}</b><span>Tous</span></button>
        {STATUTS.map((s) => <button key={s} role="listitem" className={`funnel-i ${statut === s ? 'on' : ''}`} onClick={() => setStatut(statut === s ? '' : s)} title={AIDE[s]}><b>{compte[s] ?? 0}</b><span>{STATUT_LABEL[s]}</span></button>)}
      </div>
      {err && <p className="error" role="alert">{err}</p>}
      <div className="toolbar"><div className="toolbar-row"><div className="searchbox"><Search size={18} /><input className="search" type="search" placeholder="Rechercher un nom, une commune, un département…" value={q} onChange={(e) => { setQ(e.target.value); setPlus(100) }} aria-label="Rechercher" /></div></div></div>

      <GeoMap points={points} selectedId={sel} onSelect={setSel} label="Parkings couverts" />
      <div className="legend-statuts">{STATUTS.map((s) => <span key={s}><i style={{ background: COULEUR[s] }} />{STATUT_LABEL[s]}</span>)}</div>
      {cur && (
        <div className="card rdv-pk-detail">
          <div className="rdv-row"><b>{cur.nom}</b><button className="btn small-btn" onClick={() => setSel(null)}>Fermer</button></div>
          <p className="muted small">{cur.commune} ({cur.dep}) · {cur.type} · {cur.hauteur_cm ? `${(cur.hauteur_cm / 100).toFixed(2).replace('.', ',')} m` : 'hauteur inconnue'} · {cur.places ? `${cur.places} places` : 'places ?'}</p>
          {cur.verifie_le && <p className="muted small">Vérifié le {cur.verifie_le}{cur.verif_source ? ` — ${cur.verif_source}` : ''}</p>}
          {cur.remarque && <p className="small">{cur.remarque}</p>}
          <p className="small"><a href={itineraireUrl(cur.lat, cur.lon, cur)} target="_blank" rel="noopener noreferrer">Itinéraire</a> · <a href={streetViewUrl(cur)} target="_blank" rel="noopener noreferrer">Street View</a></p>
        </div>)}

      {!liste ? <p className="muted">Chargement…</p> : shown.length === 0 ? <div className="empty"><b>Aucun parking</b>Change de filtre ou ajoute un parking.</div> : (
        <table className="dtable parkings-table" style={{ display: 'table' }}>
          <thead><tr><th>Parking</th><th>Type</th><th>Hauteur</th><th>Places</th><th>Statut</th></tr></thead>
          <tbody>{shown.slice(0, plus).map((p) => (
            <tr key={p.id} className={sel === p.id ? 'on' : ''} onClick={() => setSel(p.id)}>
              <td className="veh"><b>{p.nom}</b><span>{p.commune} ({p.dep})</span></td><td>{p.type}</td>
              <td onClick={(e) => e.stopPropagation()}><input className="mini-in" inputMode="decimal" defaultValue={p.hauteur_cm ? (p.hauteur_cm / 100).toFixed(2) : ''} placeholder="m" aria-label="Hauteur maximale (m)"
                onBlur={(e) => { const v = e.target.value.replace(',', '.'); const cm = v ? Math.round(Number(v) * 100) : null; if (cm !== (p.hauteur_cm ?? null) && (cm === null || (cm >= 100 && cm <= 600))) void changer(p, { hauteur_cm: cm }) }} /></td>
              <td>{p.places ?? '—'}</td>
              <td onClick={(e) => e.stopPropagation()}><select value={p.statut} aria-label="Statut" onChange={(e) => void changer(p, { statut: e.target.value })}>{STATUTS.map((s) => <option key={s} value={s}>{STATUT_LABEL[s]}</option>)}</select></td>
            </tr>))}</tbody>
        </table>)}
      {shown.length > plus && <div className="actions"><button className="btn" onClick={() => setPlus(plus + 200)}>Afficher plus ({shown.length - plus} restants)</button></div>}
      <p className="hint">Le contrôle automatique des parkings à vérifier se lance avec scripts/verifier-parkings.mjs (clé API Claude), puis scripts/parkings-vers-sql.mjs pour importer le résultat. Retour terrain : un « non » du technicien passe un parking en « Non viable », deux « oui » en « Validé sur place ».</p>
      {ajout && <NouveauParking onClose={() => setAjout(false)} onDone={() => { setAjout(false); void load() }} />}
    </div>)
}

function NouveauParking({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [nom, setNom] = useState(''); const [adr, setAdr] = useState<AdresseChoisie>({ adresse: '', lat: null, lon: null, insee: null, commune: null, codePostal: null })
  const [type, setType] = useState<(typeof TYPES)[number]>('Souterrain'); const [haut, setHaut] = useState(''); const [places, setPlaces] = useState('')
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  async function save(e: React.FormEvent) {
    e.preventDefault(); setErr('')
    if (adr.lat == null || adr.lon == null) return setErr('Choisis une adresse dans les propositions pour localiser le parking.')
    const cm = haut ? Math.round(Number(haut.replace(',', '.')) * 100) : null
    if (cm != null && (!Number.isFinite(cm) || cm < 100 || cm > 600)) return setErr('Hauteur invalide (en mètres, ex. 2,10).')
    setBusy(true)
    const { error } = await supabase.from('parkings').insert({ nom: nom.trim(), commune: adr.commune, dep: adr.codePostal?.slice(0, 2) ?? null, adresse: adr.adresse, lat: adr.lat, lon: adr.lon, type, hauteur_cm: cm, places: places ? Math.round(Number(places)) : null,
      sources: ['Saisie manuelle'], statut: 'a_verifier' })
    setBusy(false)
    if (error) return setErr(error.message.includes('duplicate') ? 'Ce parking existe déjà.' : error.message.replace(/^.*?: /, ''))
    onDone()
  }
  return (
    <div className="overlay" onClick={onClose}>
      <form className="sheet dform" onClick={(e) => e.stopPropagation()} onSubmit={save}>
        <button type="button" className="close" onClick={onClose} aria-label="Fermer">✕</button>
        <h2>Ajouter un parking</h2>
        <label>Nom<input required value={nom} onChange={(e) => setNom(e.target.value)} placeholder="Ex. Parking Indigo République" /></label>
        <AdresseInput label="Adresse" value={adr.adresse} geo={adr.lat != null} onChange={setAdr} />
        <div className="row2"><label>Type<select value={type} onChange={(e) => setType(e.target.value as (typeof TYPES)[number])}>{TYPES.map((t) => <option key={t}>{t}</option>)}</select></label>
          <label>Hauteur maximale (m)<input inputMode="decimal" value={haut} onChange={(e) => setHaut(e.target.value)} placeholder="ex. 2,10" /></label></div>
        <label>Nombre de places<input inputMode="numeric" value={places} onChange={(e) => setPlaces(e.target.value.replace(/\D/g, ''))} /></label>
        <p className="hint">Un parking ajouté à la main est « À vérifier » jusqu’à confirmation.</p>
        {err && <p className="error" role="alert">{err}</p>}
        <div className="actions"><button type="button" className="btn" onClick={onClose}>Annuler</button><button className="btn primary" disabled={busy || !nom.trim()}>{busy ? 'Ajout…' : 'Ajouter'}</button></div>
      </form>
    </div>)
}
