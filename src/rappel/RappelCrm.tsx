import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../supabase'
import RappelRapide, { type RappelLigne } from './RappelRapide'

// Rappel du client dans la fiche du dossier (CRM). Lecture : table rappels (personnel, RLS). Programmer / annuler : fonction « rappels »
// (elle envoie l'e-mail de confirmation au client).
const FN = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/rappels`

async function appeler<T>(body: Record<string, unknown>): Promise<T> {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  if (!token) throw new Error('Non connecté.')
  let r: Response
  try { r = await fetch(FN, { method: 'POST', headers: { Authorization: `Bearer ${token}`, apikey: import.meta.env.VITE_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store' }) }
  catch { throw new Error('Connexion impossible. Vérifiez votre réseau.') }
  const j = (await r.json().catch(() => ({}))) as T & { error?: string }
  if (!r.ok) throw new Error(j.error ?? 'Une erreur est survenue. Réessayez.')
  return j
}

export default function RappelCrm({ dossierId, email }: { dossierId: string; email: string | null }) {
  const [rappels, setRappels] = useState<RappelLigne[]>([])
  const lire = useCallback(async () => {
    const { data } = await supabase.from('rappels').select('id,quand,cree_par_nom,confirmation_canal,annule_at').eq('dossier_id', dossierId).is('annule_at', null).order('quand', { ascending: false }).limit(6)
    setRappels((data ?? []) as RappelLigne[])
  }, [dossierId])
  useEffect(() => { void lire() }, [lire])
  return <RappelRapide rappels={rappels} email={email}
    onProgrammer={async (iso, prevenir) => { const r = await appeler<{ email: boolean; sansEmail: boolean; silencieux?: boolean }>({ action: 'creer', dossier: dossierId, quand: iso, prevenir }); await lire(); return r }}
    onAnnuler={async (id) => { await appeler({ action: 'annuler', dossier: dossierId, rappel: id }); await lire() }} />
}
