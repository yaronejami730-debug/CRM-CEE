import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../supabase'
import { getSettings } from './docService'
import { EMPTY_SOCIETE, type Societe } from './societe'

const FIELDS: [keyof Societe, string][] = [
  ['nom', 'Raison sociale'], ['forme', 'Forme juridique (SAS, SARL…)'], ['capital', 'Capital (€)'], ['siren', 'SIREN'], ['rcs', 'RCS (ville)'],
  ['adresse', 'Adresse du siège'], ['tva', 'N° TVA intracommunautaire'], ['tel', 'Téléphone'], ['email', 'Email'], ['rcpro', 'Assurance RC pro (assureur, n°)'],
]

export default function SettingsEditor() {
  const [s, setS] = useState<Societe>(EMPTY_SOCIETE)
  const [msg, setMsg] = useState('')
  useEffect(() => { getSettings().then((x) => { setS(x.societe) }) }, [])

  async function save() {
    const { error } = await supabase.from('app_settings').upsert([
      { key: 'societe', value: s }])
    setMsg(error ? 'Échec de l’enregistrement.' : 'Enregistré.')
  }

  return (
    <div className="app">
      <header><Link className="link" to="/reglages">← Réglages</Link><b>Réglages documents</b></header>
      <main className="col">
        <fieldset className="card"><legend>Mentions légales (en-tête de l’export PDF)</legend>
          <div className="dform">{FIELDS.map(([k, l]) => <label key={k}>{l}<input value={s[k]} onChange={(e) => setS({ ...s, [k]: e.target.value })} /></label>)}</div>
        </fieldset>
        <button className="btn primary" onClick={save}>Enregistrer</button>{msg && <p className="muted">{msg}</p>}
      </main>
    </div>
  )
}
