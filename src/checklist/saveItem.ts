import { enqueue, nextSeq } from '../offline/outbox'
import { getFix } from '../lib/geo'
import { uuid } from '../lib/uuid'
import type { CStep } from './engine'

export interface SavePatch {
  done: boolean; value?: Record<string, unknown> | null; note?: string | null
  resultat?: 'ok' | 'ko' | 'na' | null; photo_id?: string | null
}

// Enregistre une réponse de checklist dans la file d'envoi locale (fonctionne hors ligne). La position GPS est celle de l'action.
// Une photo prise juste avant est déjà dans la file avec un numéro d'ordre plus petit : elle part avant la réponse qui la cite.
export async function saveItem(dossierId: string, uid: string, step: CStep, patch: SavePatch) {
  const fix = await getFix(4000)
  await enqueue({
    type: 'item', id: uuid(), seq: nextSeq(), dossierId, attempts: 0,
    row: { step_key: step.key, step_label: step.label.slice(0, 200), done: patch.done, value: patch.value ?? null, note: patch.note ?? null,
      done_by: uid, done_at: new Date().toISOString(), lat: fix?.lat ?? null, lng: fix?.lng ?? null, accuracy: fix?.accuracy ?? null,
      resultat: patch.resultat ?? null, photo_id: patch.photo_id ?? null } })
}
