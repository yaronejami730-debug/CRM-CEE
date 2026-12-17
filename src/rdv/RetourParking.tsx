import { useEffect, useState } from 'react'
import { supabase } from '../supabase'
import { OuiNon } from '../ui/Choix'

interface Lieu { id: string; nom: string; commune: string | null; lat: number; lon: number; retour_fait: boolean }

// Rendez-vous dans un parking couvert : le technicien voit le lieu choisi, puis répond à deux questions après l'intervention.
// Un « non » classe le parking « non viable » ; deux « oui » le valident sur place (serveur : parking_retour).
export default function RetourParking({ dossierId }: { dossierId: string }) {
  const [lieu, setLieu] = useState<Lieu | null>(null)
  const [viable, setViable] = useState<boolean | null>(null); const [haut, setHaut] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const [fait, setFait] = useState(false)
  useEffect(() => {
    if (!navigator.onLine) return
    supabase.rpc('parking_du_dossier', { p_dossier: dossierId }).then(({ data }) => { const l = data as Lieu | null; setLieu(l); setFait(!!l?.retour_fait) })
  }, [dossierId])
  if (!lieu) return null

  async function envoyer() {
    if (viable == null || haut == null) return
    setBusy(true); setErr('')
    const { error } = await supabase.rpc('parking_retour', { p_dossier: dossierId, p_viable: viable, p_hauteur_ok: haut })
    setBusy(false)
    if (error) setErr('Réponse non enregistrée. Réessaie avec du réseau.'); else setFait(true)
  }
  // 10/12/2026 (demande du propriétaire) : beaux boutons Oui / Non, les mêmes partout (src/ui/Choix.tsx)
  const Oui = ({ v, set }: { v: boolean | null; set: (b: boolean) => void }) => (
    <OuiNon<boolean> compact vOui={true} vNon={false} valeur={v} onChange={set} />)
  return (
    <section className="card dform" aria-label="Parking du rendez-vous">
      <b>🅿️ Rendez-vous dans un parking couvert : {lieu.nom}{lieu.commune ? ` (${lieu.commune})` : ''}</b>
      <p className="small"><a href={`https://www.google.com/maps/dir/?api=1&destination=${lieu.lat},${lieu.lon}`} target="_blank" rel="noopener noreferrer">Itinéraire vers le parking</a></p>
      {fait ? <p className="okmsg">Merci, ta réponse est enregistrée ✓</p> : (
        <>
          <p className="muted small">Après l’intervention, aide-nous à garder la liste à jour :</p>
          {/* 10/12/2026 : div et non label (un label renvoie le clic sur son texte au premier bouton : « Oui » sans le vouloir) */}
          <div className="rp-q" role="group" aria-label="Parking viable ?"><b>Parking viable ? (accès, place, abri)</b><Oui v={viable} set={setViable} /></div>
          <div className="rp-q" role="group" aria-label="Hauteur OK ?"><b>Hauteur OK pour ton véhicule ?</b><Oui v={haut} set={setHaut} /></div>
          {err && <p className="error" role="alert">{err}</p>}
          <div className="actions"><button className="btn primary" disabled={busy || viable == null || haut == null} onClick={envoyer}>{busy ? 'Envoi…' : 'Envoyer'}</button></div>
        </>)}
    </section>)
}
