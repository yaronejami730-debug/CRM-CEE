// 17/12/2026 (Eco Habitat, SQL 173) : commande et pose de la pompe à chaleur, sur la fiche du dossier.
// Poseur = technicien du dossier (choisi dans l'onglet « Technicien »). Télépro et source se remplissent seuls (lien de saisie, lead), modifiables ici.
import { useEffect, useState } from 'react'
import { supabase } from '../supabase'
import type { Dossier } from './types'

type Champs = { pac_modele: string; pac_prix: string; poseur_prix: string; telepro: string; lead_source: string }
type D = Dossier & { pac_modele?: string | null; pac_prix?: number | null; poseur_prix?: number | null; telepro?: string | null; lead_source?: string | null; tech_contact_id?: string | null }

const enChamps = (d: D): Champs => ({
  pac_modele: d.pac_modele ?? '', pac_prix: d.pac_prix != null ? String(d.pac_prix) : '', poseur_prix: d.poseur_prix != null ? String(d.poseur_prix) : '',
  telepro: d.telepro ?? '', lead_source: d.lead_source ?? '',
})
const prix = (x: string): number | null | 'ko' => { const t = x.replace(/\s/g, '').replace(',', '.').replace(/€$/, ''); if (!t) return null; const n = Number(t); return Number.isFinite(n) && n >= 0 && n <= 1_000_000 ? Math.round(n * 100) / 100 : 'ko' }
const euros = (n: number) => n.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' })

export default function CommandePac({ dossier, onChange }: { dossier: Dossier; onChange: () => void }) {
  const d = dossier as D
  const [f, setF] = useState<Champs>(() => enChamps(d))
  const [poseur, setPoseur] = useState<string>('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { setF(enChamps(d)) }, [d.id, d.pac_modele, d.pac_prix, d.poseur_prix, d.telepro, d.lead_source]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let vivant = true
    if (!d.tech_contact_id) { setPoseur(''); return }
    void supabase.from('contacts').select('nom, prenom, entreprise').eq('id', d.tech_contact_id).maybeSingle().then(({ data }) => {
      if (!vivant || !data) return
      const c = data as { nom?: string | null; prenom?: string | null; entreprise?: string | null }
      setPoseur([[c.prenom, c.nom].filter(Boolean).join(' '), c.entreprise].filter(Boolean).join(' · '))
    })
    return () => { vivant = false }
  }, [d.tech_contact_id])

  const pPac = prix(f.pac_prix), pPoseur = prix(f.poseur_prix)
  const marge = typeof pPac === 'number' && typeof pPoseur === 'number' ? pPac - pPoseur : null
  const change = (k: keyof Champs) => (e: React.ChangeEvent<HTMLInputElement>) => { setF({ ...f, [k]: e.target.value }); setMsg('') }

  async function enregistrer(e: React.FormEvent) {
    e.preventDefault()
    if (pPac === 'ko' || pPoseur === 'ko') return setMsg('Prix invalide : un nombre en euros, par ex. 12 500.')
    setBusy(true)
    const row = { pac_modele: f.pac_modele.trim() || null, pac_prix: pPac, poseur_prix: pPoseur, telepro: f.telepro.trim() || null, lead_source: f.lead_source.trim() || null }
    const { error } = await supabase.from('dossiers').update(row).eq('id', d.id)
    setBusy(false)
    if (error) return setMsg('Enregistrement impossible. Réessayez.')
    setMsg('Enregistré.')
    onChange()
  }

  return (
    <form className="dform commande-pac" onSubmit={enregistrer}>
      <div className="cp-grille">
        <label>Pompe à chaleur posée (marque, modèle)<input value={f.pac_modele} onChange={change('pac_modele')} maxLength={200} placeholder="ex. Atlantic Alfea Excellia A.I. 11 kW" /></label>
        <label>Prix de la PAC (€)<input inputMode="decimal" value={f.pac_prix} onChange={change('pac_prix')} placeholder="ex. 12 500" /></label>
        <label>Poseur<input value={poseur || (d.tech_contact_id ? '…' : '')} readOnly placeholder="À choisir dans l’onglet Technicien" /></label>
        <label>Prix du poseur (€)<input inputMode="decimal" value={f.poseur_prix} onChange={change('poseur_prix')} placeholder="ex. 1 800" /></label>
        <label>Télépro<input value={f.telepro} onChange={change('telepro')} maxLength={120} placeholder="Nom du télépro" /></label>
        <label>Source du lead<input value={f.lead_source} onChange={change('lead_source')} maxLength={300} placeholder="ex. DATA 2025, Facebook…" /></label>
      </div>
      {marge != null && <p className="muted">Marge sur la pose : <strong>{euros(marge)}</strong> (prix de la PAC − prix du poseur)</p>}
      <div className="row"><button className="btn primary" disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer'}</button>{msg && <span className="muted">{msg}</span>}</div>
    </form>
  )
}
