import { supabase } from '../supabase'
import { enqueue, nextSeq, type RpcOp, type TableOp } from './outbox'
import { patchCache } from './cache'

// Écriture « qui marche sans réseau » : en ligne, on écrit tout de suite ; hors ligne (ou réseau qui tombe pendant l'envoi),
// l'écriture est mise en file d'attente locale et rejouée au retour du réseau. L'appelant reçoit `enAttente: true` pour le dire.
export interface Resultat { ok: boolean; enAttente: boolean; error?: string }

const reseau = (e: unknown) => {
  const m = String((e as { message?: string })?.message ?? e) + String((e as { code?: string })?.code ?? '')
  return e instanceof TypeError || /fetch|network|load failed|timeout|offline/i.test(m)
}
const texte = (e: unknown) => String((e as { message?: string })?.message ?? e).replace(/^.*?: /, '')
const id = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`)

// Écrans qui lisent depuis le cache : un dossier modifié hors ligne apparaît modifié tout de suite
async function refleter(op: Omit<TableOp, 'id' | 'seq' | 'attempts' | 'type'>) {
  if (op.table !== 'dossiers' || op.action !== 'update' || !op.match?.id) return
  const idD = op.match.id as string, v = op.values ?? {}
  await patchCache<{ id: string } | null>(`dossier:${idD}`, (d) => (d && d.id === idD ? { ...d, ...v } : d)).catch(() => undefined)
  await patchCache<{ id: string }[]>('dossiers', (l) => (Array.isArray(l) ? l.map((d) => (d.id === idD ? { ...d, ...v } : d)) : l)).catch(() => undefined)
}

export async function ecrire(op: Omit<TableOp, 'id' | 'seq' | 'attempts' | 'type'>): Promise<Resultat> {
  const enFile = async () => {
    await enqueue({ ...op, type: 'table', id: id(), seq: nextSeq(), attempts: 0 })
    await refleter(op)
    return { ok: true, enAttente: true }
  }
  if (!navigator.onLine) return enFile()
  try {
    const t = supabase.from(op.table)
    let error: { message: string } | null
    if (op.action === 'insert') error = (await t.insert(op.values ?? {})).error
    else if (op.action === 'upsert') error = (await t.upsert(op.values ?? {}, op.onConflict ? { onConflict: op.onConflict } : undefined)).error
    else {
      let q = op.action === 'update' ? t.update(op.values ?? {}) : t.delete()
      for (const [k, v] of Object.entries(op.match ?? {})) q = q.eq(k, v as never)
      error = (await q).error
    }
    if (!error) return { ok: true, enAttente: false }
    if (reseau(error)) return enFile()
    return { ok: false, enAttente: false, error: texte(error) }
  } catch (e) {
    if (reseau(e)) return enFile()
    return { ok: false, enAttente: false, error: texte(e) }
  }
}

export async function appeler(fn: string, args: Record<string, unknown>, label: string, dossierId = ''): Promise<Resultat> {
  const enFile = async () => {
    const op: RpcOp = { type: 'rpc', fn, args, label, dossierId, id: id(), seq: nextSeq(), attempts: 0 }
    await enqueue(op)
    return { ok: true, enAttente: true }
  }
  if (!navigator.onLine) return enFile()
  try {
    const { error } = await supabase.rpc(fn, args)
    if (!error) return { ok: true, enAttente: false }
    if (reseau(error)) return enFile()
    return { ok: false, enAttente: false, error: texte(error) }
  } catch (e) {
    if (reseau(e)) return enFile()
    return { ok: false, enAttente: false, error: texte(e) }
  }
}

/** Message court pour l'écran après une écriture mise en attente. */
export const EN_ATTENTE = 'Enregistré sur cet appareil : sera envoyé dès que le réseau revient.'
