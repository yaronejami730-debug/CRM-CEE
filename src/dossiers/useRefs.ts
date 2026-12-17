import { useEffect, useState } from 'react'
import { qCalibreurs, qProfiles } from '../offline/queries'
import type { Profile } from './types'

type Cal = { id: string; label: string }
// Dernière valeur connue, partagée entre les écrans : pas de « Non affecté » ni de liste vide le temps d'une relecture
let last: { techniciens: Profile[]; calibreurs: Cal[] } | null = null

export function useRefs() {
  const [techniciens, setTech] = useState<Profile[]>(last?.techniciens ?? [])
  const [calibreurs, setCal] = useState<Cal[]>(last?.calibreurs ?? [])
  const [ready, setReady] = useState(!!last)   // false tant que rien n'a jamais été lu : les noms s'affichent « … » plutôt que faux
  useEffect(() => {
    let alive = true
    // contacts : lisible seulement par l'admin (RLS) ; liste vide pour un technicien
    Promise.allSettled([qProfiles(), qCalibreurs()]).then(([p, c]) => {
      const t = p.status === 'fulfilled' ? p.value : last?.techniciens ?? []
      const k = c.status === 'fulfilled' ? c.value.map((x) => ({ id: x.id, label: x.entreprise || `${x.prenom} ${x.nom}`.trim() })) : last?.calibreurs ?? []
      last = { techniciens: t, calibreurs: k }
      if (!alive) return
      setTech(t); setCal(k); setReady(true)
    })
    return () => { alive = false }
  }, [])
  return { techniciens, calibreurs, ready }
}
