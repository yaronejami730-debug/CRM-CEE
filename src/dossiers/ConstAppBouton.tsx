// 17/12/2026 (Eco Habitat) : ouvre ConstApp (Fidealis) prérempli pour ce dossier. À la fin du dépôt, Fidealis renvoie le PDF horodaté
// et le ZIP des photos au serveur (fonction fidealis), rangés dans l'onglet Documents du dossier.
import { useState } from 'react'
import { supabase } from '../supabase'

export default function ConstAppBouton({ dossierId }: { dossierId: string }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  async function ouvrir() {
    setBusy(true); setErr(null)
    const w = window.open('', '_blank')   // ouvert tout de suite (sinon bloqué par Safari), rempli ensuite
    const { data, error } = await supabase.functions.invoke('fidealis', { body: { action: 'lien', dossier: dossierId } })
    setBusy(false)
    const lien = (data as { lien?: string } | null)?.lien
    if (error || !lien) { w?.close(); setErr('ConstApp indisponible. Réessayez.'); return }
    if (w) w.location.href = lien; else window.location.href = lien
  }
  return (
    <div className="constapp">
      <button type="button" className="btn" disabled={busy} onClick={() => void ouvrir()}>{busy ? 'Ouverture…' : '📸 Photos horodatées (ConstApp)'}</button>
      <span className="muted small"> Le PDF et les photos arrivent seuls dans « Documents » à la fin du dépôt.</span>
      {err && <span className="error" role="status"> {err}</span>}
    </div>
  )
}
