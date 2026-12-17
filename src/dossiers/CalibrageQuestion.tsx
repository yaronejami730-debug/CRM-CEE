import { useEffect, useState } from 'react'
import { zoneDossier } from '../../supabase/functions/_shared/photos-vitrage'
import { OuiNon } from '../ui/Choix'

// 09/12/2026 (demande du propriétaire) : « Ce dossier nécessite-t-il un calibrage ? » dès la création du dossier, entre les circonstances
// et le résumé (CRM et saisie). La réponse lance le bon circuit de rendez-vous : technicien seul, ou calibreur puis technicien.
// Même valeur que dans la partie technicien (dossiers.calibrage_reponse / calibrage_requis).
export default function CalibrageQuestion({ valeur, dossier, enregistrer }: {
  valeur: 'oui' | 'non' | null | undefined
  dossier: { vitrage?: string | null; elements_endommages?: string[] | null }
  enregistrer: (v: 'oui' | 'non') => Promise<void>
}) {
  const [v, setV] = useState<'oui' | 'non' | ''>(valeur ?? ''), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  useEffect(() => { setV(valeur ?? '') }, [valeur])
  const zone = zoneDossier(dossier)
  const pasPareBrise = zone.court !== 'pare-brise'
  async function choisir(x: 'oui' | 'non') {
    const avant = v; setV(x); setBusy(true); setErr('')
    try { await enregistrer(x) } catch (e) { setV(avant); setErr((e as Error).message || 'Enregistrement impossible.') }
    setBusy(false)
  }
  return (
    <div className={`calib-q calib-tete${v ? '' : ' a-repondre'}`} role="group" aria-label="Calibrage nécessaire ?">
      <b>📐 Ce dossier nécessite-t-il un calibrage ?</b>
      {/* 10/12/2026 (demande du propriétaire) : beaux boutons Oui / Non, les mêmes partout (src/ui/Choix.tsx) */}
      <OuiNon label="Calibrage nécessaire ?" valeur={v || null} disabled={busy} onChange={(x) => void choisir(x)} />
      <small className="muted">
        {v === 'oui' ? 'Enregistré : calibrage. Rendez-vous : le calibreur d’abord, puis le technicien juste avant lui, le même jour.'
          : v === 'non' ? 'Enregistré : pas de calibrage. Rendez-vous : le technicien seul.'
          : pasPareBrise ? `Pas de pare-brise (${zone.court}) : en principe, pas de calibrage.`
          : 'À répondre dès maintenant : caméra en haut du pare-brise, derrière le rétroviseur ? Dans le doute, mettez Oui.'}
      </small>
      {err && <small className="error" role="alert">{err}</small>}
    </div>
  )
}
