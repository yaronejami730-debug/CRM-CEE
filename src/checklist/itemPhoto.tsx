import { useCallback, useState, type ReactNode } from 'react'
import { capturedFromFile, pickPhoto } from '../dossiers/capture'
import { enqueuePhoto } from '../dossiers/photoService'
import { SERVER_PHASE, galerieAutorisee, type GalerieMode, type Phase, type PhotoStep } from '../dossiers/photoSteps'
import type { Dossier } from '../dossiers/types'

export type ServerPhase = 'avant' | 'pendant' | 'apres'
export const phaseOfKey = (key: string): ServerPhase => (key.startsWith('pe') ? 'pendant' : key.startsWith('ap') ? 'apres' : 'avant')
const LABEL: Record<ServerPhase, Phase> = { avant: 'Avant', pendant: 'Pendant', apres: 'Après' }

export interface PhotoAsk { key: string; label: string; guide?: string; itemKey?: string; phase: ServerPhase; required: boolean; n?: number; frame?: PhotoStep['frame'] }

// Prise de photo à la demande, depuis une ligne de checklist : l'appareil photo du téléphone s'ouvre tout de suite (photo brute),
// puis la photo part dans la file d'envoi. Renvoie l'identifiant de la photo, ou null si annulée / échec.
// À appeler directement depuis un clic : pickPhoto doit s'exécuter avant tout await.
export function useItemPhoto(dossier: Dossier, galerie: GalerieMode = 'facultatives'): { ask: (a: PhotoAsk) => Promise<string | null>; node: ReactNode } {
  const [err, setErr] = useState('')
  const ask = useCallback(async (a: PhotoAsk) => {
    const step: PhotoStep = { key: a.key, phase: LABEL[a.phase], label: a.label.slice(0, 180), guide: a.guide ?? 'Photo du défaut constaté, bien nette', frame: a.frame ?? 'closeup', n: a.n, required: a.required }
    const gal = galerieAutorisee(galerie, a.required)
    const file = await pickPhoto(gal)
    if (!file) return null
    try {
      setErr('')
      return await enqueuePhoto(dossier, step, await capturedFromFile(file, gal), { checklistItem: a.itemKey, phase: SERVER_PHASE[step.phase] })
    } catch (e) { setErr((e as Error).message || 'Photo non enregistrée. Reprends-la.'); return null }
  }, [dossier, galerie])
  return { ask, node: err ? <p className="error" role="alert">{err}</p> : null }
}
