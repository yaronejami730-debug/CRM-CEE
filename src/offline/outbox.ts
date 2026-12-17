import { db } from './db'
import { runOp } from './runners'
import { supabase } from '../supabase'
import type { Fix } from '../lib/geo'

// nextAt / netFails : réessai différé (réseau faible). Ne comptent pas comme des échecs : l'élément reste, il repart plus tard.
interface Base { id: string; seq: number; dossierId: string; attempts: number; uid?: string; lastError?: string; failed?: boolean; nextAt?: number; netFails?: number }
export interface PhotoOp extends Base {
  type: 'photo'; blob: Blob; sha256: string; stepKey: string; stepLabel: string; stepN?: number
  deviceTime: string; fix: Fix | null; hasExif: boolean; plaque: string; numero: string; tsa: string | null
  // preuve : appareil, origine du GPS, mode de capture, phase et élément de checklist liés
  userAgent?: string; gpsSource?: 'navigateur' | 'exif' | null; captureMode?: 'camera' | 'galerie'; phase?: string; checklistItem?: string
  // reprise : fichiers déjà envoyés (original / stamped / calibreur) et dimensions de l'original ; un nouvel essai ne renvoie que le reste
  uploaded?: string[]; dims?: { width: number; height: number }
}
export interface ItemOp extends Base {
  type: 'item'
  row: { step_key: string; step_label: string; done: boolean; value: Record<string, unknown> | null; note: string | null
    done_by: string; done_at: string; lat: number | null; lng: number | null; accuracy: number | null
    resultat?: 'ok' | 'ko' | 'na' | null; photo_id?: string | null }
}
export interface DocOp extends Base {
  type: 'doc'; blob: Blob; sha256: string; kind: string; label: string; ext: string
  signed?: { name: string; when: string }; fix: Fix | null
}
// Écriture générique (dossier, rendez-vous, contact…) faite sans réseau : rejouée telle quelle au retour du réseau, dans l'ordre.
export interface TableOp extends Base {
  type: 'table'; table: string; action: 'insert' | 'update' | 'upsert' | 'delete'
  values?: Record<string, unknown>; match?: Record<string, unknown>; onConflict?: string; label: string
}
export interface RpcOp extends Base { type: 'rpc'; fn: string; args: Record<string, unknown>; label: string }
export type Op = PhotoOp | ItemOp | DocOp | TableOp | RpcOp

const listeners = new Set<() => void>()
export const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f) } }
const emit = () => listeners.forEach((f) => f())

let counter = 0
export const nextSeq = () => Date.now() * 1000 + (counter++ % 1000)

export async function listOps(): Promise<Op[]> {
  return ((await (await db()).getAll('outbox')) as Op[]).sort((a, b) => a.seq - b.seq)
}
export const currentUid = async () => (await supabase.auth.getSession()).data.session?.user.id ?? null

export async function enqueue(op: Op) {
  // chaque élément appartient à l'utilisateur qui l'a créé : jamais rejoué sous un autre compte
  const uid = op.uid ?? (await currentUid()) ?? undefined
  try { await (await db()).put('outbox', { ...op, uid }) }
  catch (e) {
    if ((e as { name?: string })?.name === 'QuotaExceededError') throw new Error("Espace de stockage de l'appareil insuffisant : libère de la place, ou connecte-toi pour envoyer les éléments en attente.")
    throw e
  }
  emit()
  void processOutbox()
}
export async function retryFailed() {
  const d = await db()
  for (const o of (await listOps()).filter((x) => x.failed)) await d.put('outbox', { ...o, failed: false, attempts: 0, lastError: undefined, nextAt: undefined, netFails: 0 })
  emit(); void processOutbox()
}

// Réseau faible : 4 s, 8 s, 16 s… plafonné à 5 min. Un retour du réseau (événement « online ») remet tout à zéro.
export const backoffMs = (fails: number) => Math.min(300_000, 4000 * 2 ** Math.max(0, fails - 1))
export async function resetBackoff() {
  const d = await db()
  for (const o of (await listOps()).filter((x) => x.nextAt || x.netFails)) await d.put('outbox', { ...o, nextAt: undefined, netFails: 0 })
}

// Réseau coupé OU session expirée : on met en pause sans compter d'échec (l'élément reste, il repartira après reconnexion)
const isNetwork = (e: unknown) => {
  const m = String((e as { message?: string })?.message ?? e) + String((e as { code?: string })?.code ?? '')
  return e instanceof TypeError || /fetch|network|load failed|timeout|offline|jwt|expired|PGRST301|PGRST303|not authenticated/i.test(m)
}

let current: Promise<void> | null = null
let again = false
let done = 0 // nb d'éléments synchronisés depuis le dernier affichage
export const takeSyncedCount = () => { const n = done; done = 0; return n }

async function pass() {
  const uid = await currentUid()
  if (!uid) return // pas de session : on n'envoie rien (et on ne marque rien en échec)
  const d = await db()
  // éléments anciens sans propriétaire : rattachés au premier utilisateur qui se connecte
  for (const o of (await listOps()).filter((x) => !x.uid)) await d.put('outbox', { ...o, uid })
  for (const op of (await listOps()).filter((o) => !o.failed && o.uid === uid)) {
    if (op.nextAt && op.nextAt > Date.now()) return   // l'ordre compte (une photo avant l'élément qui la cite) : on n'enjambe pas un élément en attente
    let cur = op
    try {
      // reprise : ce qui est déjà parti est noté au fur et à mesure, un nouvel essai ne refait pas tout
      await runOp(op, async (patch) => { cur = { ...cur, ...patch } as Op; await d.put('outbox', cur) })
      await d.delete('outbox', op.id); done++
      emit()
    } catch (e) {
      const lastError = String((e as { message?: string })?.message ?? e)
      if (isNetwork(e)) {   // réseau coupé ou trop faible : réessai différé, sans compter d'échec
        const netFails = (cur.netFails ?? 0) + 1
        await d.put('outbox', { ...cur, netFails, lastError, nextAt: Date.now() + backoffMs(netFails) })
        emit(); return
      }
      const attempts = cur.attempts + 1
      await d.put('outbox', { ...cur, attempts, lastError, failed: attempts >= 5 })
      emit()
    }
  }
}

// Un seul passage à la fois ; un élément ajouté pendant un passage déclenche un nouveau passage juste après.
export function processOutbox(): Promise<void> {
  if (!navigator.onLine) return Promise.resolve()
  if (current) { again = true; return current }
  current = (async () => {
    try { do { again = false; await pass() } while (again) } finally { current = null }
  })()
  return current
}

export function startSync() {
  const kick = () => void processOutbox()
  window.addEventListener('online', () => { emit(); void resetBackoff().then(kick) })
  window.addEventListener('offline', emit)
  document.addEventListener('visibilitychange', () => { if (!document.hidden) kick() })
  setInterval(kick, 30_000)
  kick()
  // évite l'éviction du stockage local par le navigateur
  void navigator.storage?.persist?.()
}
