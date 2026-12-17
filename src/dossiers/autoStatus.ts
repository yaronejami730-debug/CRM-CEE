import { useEffect, useRef } from 'react'
import { useOutboxVersion } from '../offline/hooks'
import { qPhotoRows } from '../offline/queries'
import { advanceStatus } from './statusApi'
import { stepsFor } from './photoSteps'
import { statutIndex, type Dossier, type Role, type StatutDossier } from './types'

// Statuts qu'un rôle peut atteindre par avance automatique (miroir de advance_status, supabase/20_statuts.sql).
// Le technicien : Avant pose → Posé. L'opérateur : le suivi administratif. Le super administrateur : tout.
const TECH: StatutDossier[] = ['Avant pose', 'Pendant pose', 'Après pose', 'Posé']
const OPERATEUR: StatutDossier[] = ['Infos client reçues', 'Planifié', 'Clos']

/** Statut à demander pour un statut « voulu » : le plus avancé que le rôle a le droit de prendre, s'il dépasse l'actuel. Sinon null. */
export function autoTarget(role: Role, wanted: StatutDossier, current: StatutDossier): StatutDossier | null {
  const cur = statutIndex(current), want = statutIndex(wanted)
  if (cur < 0 || want <= cur) return null   // dossier annulé, ou rien à avancer
  if (role === 'admin') return wanted
  const allowed = role === 'technicien' ? TECH : role === 'operateur' ? OPERATEUR : []
  const ok = allowed.filter((s) => statutIndex(s) > cur && statutIndex(s) <= want)
  return ok.length ? ok[ok.length - 1] : null
}

/** Avancement du technicien selon les photos déjà envoyées au serveur : le statut suit la dernière étape complète. */
export function photoStatut(d: Dossier, photoKeys: Set<string>): StatutDossier | null {
  if (!d.sent_to_tech_at) return null
  const complete = (phase: string) => stepsFor(d).filter((s) => s.phase === phase && s.required).every((s) => photoKeys.has(s.key))
  let t: StatutDossier = 'Avant pose'
  if (complete('Avant')) t = 'Pendant pose'
  if (t === 'Pendant pose' && complete('Pendant')) t = 'Après pose'
  if (t === 'Après pose' && complete('Après')) t = 'Posé'
  return t
}

/** Le technicien n'a rien à valider à la main : son statut avance quand les photos de l'étape sont envoyées. */
export function useAutoStatus(d: Dossier, role: Role, onChange: () => void) {
  const ver = useOutboxVersion()
  const tried = useRef('')
  useEffect(() => {
    if (role !== 'technicien' || !navigator.onLine) return
    let dead = false
    ;(async () => {
      const keys = new Set((await qPhotoRows(d.id).catch(() => [])).map((p) => p.step_key))
      const wanted = photoStatut(d, keys)
      const target = wanted && autoTarget(role, wanted, d.statut)
      const sig = `${d.id}:${d.statut}:${target}`
      if (dead || !target || tried.current === sig) return
      tried.current = sig   // une seule tentative par état : un refus du serveur ne boucle pas
      if (!(await advanceStatus(d.id, target))) onChange()
    })()
    return () => { dead = true }
  }, [d, role, ver, onChange])
}
