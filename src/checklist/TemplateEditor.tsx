import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../supabase'
import def from './tech.json'

// Éditeur admin du modèle de checklist (JSON) : modifier sans redéployer.
export default function TemplateEditor() {
  const [txt, setTxt] = useState(JSON.stringify(def, null, 2))
  const [msg, setMsg] = useState('')
  useEffect(() => {
    supabase.from('checklist_templates').select('config').eq('active', true).maybeSingle()
      .then(({ data }) => { if (data?.config) setTxt(JSON.stringify(data.config, null, 2)) })
  }, [])

  async function save() {
    let cfg: { phases?: { key: string; steps: { key: string; label: string; type: string }[] }[]; statusRules?: unknown[] }
    try { cfg = JSON.parse(txt) } catch { return setMsg('JSON invalide.') }
    const keys = cfg.phases?.flatMap((p) => p.steps.map((s) => s.key))
    if (!cfg.phases || !cfg.statusRules || !keys || new Set(keys).size !== keys.length || cfg.phases.some((p) => p.steps.some((s) => !s.key || !s.label || !s.type)))
      return setMsg('Structure invalide : phases[].steps[] avec key unique, label, type ; statusRules requis.')
    await supabase.from('checklist_templates').update({ active: false }).eq('active', true)
    const { error } = await supabase.from('checklist_templates').insert({ name: `Modèle ${new Date().toLocaleString('fr-FR')}`, config: cfg, active: true })
    setMsg(error ? "Échec de l'enregistrement (ancien modèle désactivé : recharge la page)." : 'Modèle enregistré. Actif immédiatement.')
  }

  return (
    <div className="app">
      <header><Link className="link" to="/reglages">← Réglages</Link><b>Modèle de checklist</b></header>
      <main className="col">
        <p className="alert-o">Réglage avancé : ce texte décrit les étapes et les photos demandées au technicien. Une erreur peut bloquer les interventions : en cas de doute, « Recharger le modèle par défaut ».</p>
        <details className="repli"><summary>Aide technique</summary><p className="muted small">Types : ctl, check, photo, sign, file, input, info. Champs : required, when ("camera"), photoKeys, photoGroup, autoField, noteOk, alert.</p></details>
        <textarea className="json" rows={28} value={txt} onChange={(e) => setTxt(e.target.value)} spellCheck={false} />
        <div className="actions"><button className="btn" onClick={() => { setTxt(JSON.stringify(def, null, 2)); setMsg('Modèle par défaut chargé : clique sur Enregistrer pour l’activer.') }}>Recharger le modèle par défaut</button>
        <button className="btn primary" onClick={save}>Enregistrer le modèle</button></div>
        {msg && <p className="muted">{msg}</p>}
      </main>
    </div>
  )
}
