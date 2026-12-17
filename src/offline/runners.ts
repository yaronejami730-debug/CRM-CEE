import { supabase } from '../supabase'
import { stampImage } from '../lib/stamp'
import type { Op, PhotoOp } from './outbox'

// Opérations idempotentes : une reprise après échec partiel ne duplique rien.
const exists = (e: unknown) => /exists|Duplicate|409/i.test(String((e as { message?: string; statusCode?: string })?.message ?? '') + String((e as { statusCode?: string })?.statusCode ?? ''))
const dup = (e: { code?: string } | null) => e?.code === '23505'

type Progress = (patch: Partial<PhotoOp>) => Promise<void>
type DbError = { code?: string; message?: string } | null

// Colonnes ajoutées par les dernières migrations : si la base n'est pas encore à jour, on réessaie sans elles plutôt que de bloquer le chantier.
async function write(kind: 'insert' | 'upsert', table: string, row: Record<string, unknown>, optional: string[], opts?: { onConflict: string }): Promise<DbError> {
  const r = { ...row }
  for (let i = 0; i <= optional.length; i++) {
    const t = supabase.from(table)
    const { error } = kind === 'insert' ? await t.insert(r) : await t.upsert(r, opts)
    const col = /'([a-z_]+)' column/.exec(error?.message ?? '')?.[1]
    if (error && col && optional.includes(col) && col in r && /Could not find|PGRST204/.test(`${error.message} ${error.code}`)) { delete r[col]; continue }
    return error
  }
  return null
}

export async function runOp(op: Op, progress?: Progress) {
  if (op.type === 'table') {
    const t = supabase.from(op.table)
    let error: DbError = null
    if (op.action === 'insert') error = (await t.insert(op.values ?? {})).error
    else if (op.action === 'upsert') error = (await t.upsert(op.values ?? {}, op.onConflict ? { onConflict: op.onConflict } : undefined)).error
    else {
      let q = op.action === 'update' ? t.update(op.values ?? {}) : t.delete()
      for (const [k, v] of Object.entries(op.match ?? {})) q = q.eq(k, v as never)
      error = (await q).error
    }
    if (error && !(op.action === 'insert' && dup(error))) throw error   // un doublon à l'insertion = déjà passé lors d'un essai précédent
    return
  }
  if (op.type === 'rpc') {
    const { error } = await supabase.rpc(op.fn, op.args)
    if (error) throw error
    return
  }
  if (op.type === 'item') {
    const error = await write('upsert', 'checklist_items', { dossier_id: op.dossierId, ...op.row }, ['resultat', 'photo_id'], { onConflict: 'dossier_id,step_key' })
    if (error) throw error
    return
  }
  if (op.type === 'photo') {
    const info = { when: new Date(op.deviceTime), fix: op.fix, plaque: op.plaque, numero: op.numero, etape: op.stepN ? `${op.stepN}. ${op.stepLabel}` : op.stepLabel }
    const base = `${op.dossierId}/${op.id}`
    const sent = new Set(op.uploaded ?? [])
    let dims = op.dims
    for (const name of ['original', 'stamped', 'calibreur'] as const) {
      if (sent.has(name)) continue
      let b: Blob = op.blob
      if (name !== 'original') {
        // incrustée : avec GPS ; variante pour le calibreur : sans GPS ni EXIF (il ne doit pas connaître l'adresse du client)
        const r = await stampImage(op.blob, info, name === 'calibreur' ? { gps: false } : {})
        b = r.blob; dims = { width: r.width, height: r.height }
      }
      const r = await supabase.storage.from('photos').upload(`${base}/${name}.jpg`, b, { contentType: 'image/jpeg', upsert: false })
      if (r.error && !exists(r.error)) throw r.error
      sent.add(name)
      await progress?.({ uploaded: [...sent], dims })
    }
    const error = await write('insert', 'photos', {
      id: op.id, dossier_id: op.dossierId, step_key: op.stepKey, step_label: op.stepLabel, plaque: op.plaque, numero: op.numero,
      path_original: `${base}/original.jpg`, path_stamped: `${base}/stamped.jpg`, path_calibreur: `${base}/calibreur.jpg`, sha256: op.sha256,
      width: dims?.width ?? null, height: dims?.height ?? null,
      device_time: op.deviceTime, lat: op.fix?.lat ?? null, lng: op.fix?.lng ?? null, accuracy: op.fix?.accuracy ?? null,
      has_exif: op.hasExif, tsa_token: op.tsa,
      user_agent: op.userAgent ? op.userAgent.slice(0, 300) : undefined, gps_indisponible: !op.fix, gps_source: op.fix ? op.gpsSource ?? 'navigateur' : null,
      capture_mode: op.captureMode ?? 'camera', phase: op.phase, checklist_item: op.checklistItem },
      ['user_agent', 'gps_indisponible', 'gps_source', 'capture_mode', 'phase', 'checklist_item'])
    if (error && !dup(error)) throw error
    return
  }
  const path = `${op.dossierId}/${op.id}.${op.ext}`
  const up = await supabase.storage.from('dossier-docs').upload(path, op.blob, { contentType: op.blob.type || 'application/octet-stream', upsert: false })
  if (up.error && !exists(up.error)) throw up.error
  const { error } = await supabase.from('dossier_documents').insert({
    id: op.id, dossier_id: op.dossierId, kind: op.kind, label: op.label, path, sha256: op.sha256, mime: op.blob.type || 'application/octet-stream', size: op.blob.size,
    signed: !!op.signed, signer_name: op.signed?.name ?? null, signed_at: op.signed?.when ?? null,
    lat: op.fix?.lat ?? null, lng: op.fix?.lng ?? null, accuracy: op.fix?.accuracy ?? null })
  if (error && !dup(error)) throw error
}
