// Appel « en deux temps » Ringover (28/11/2026) : POST https://public-api.ringover.com/v2/callback
// Ringover fait d'abord sonner le poste Ringover de l'utilisateur (navigateur, application, mobile : device ALL) ; dès qu'il décroche,
// Ringover compose le numéro du client. Clé RINGOVER_API_KEY avec le droit « Appels écriture » (Calls W).
import { e164 } from '../ringover/lib.ts'

export async function appelRingover(env: (k: string) => string, numero: string): Promise<{ status: number; body: Record<string, unknown> }> {
  const cle = env('RINGOVER_API_KEY'), to = e164(numero)
  if (!cle) return { status: 503, body: { error: 'Ringover n’est pas relié.', repli: true } }
  if (!to) return { status: 400, body: { error: 'Numéro invalide.' } }
  const r = await fetch('https://public-api.ringover.com/v2/callback', { method: 'POST', headers: { Authorization: cle, 'Content-Type': 'application/json' },
    body: JSON.stringify({ to_number: Number(to), device: 'ALL', timeout: 45 }), signal: AbortSignal.timeout(15_000) }).catch(() => null)
  if (!r) return { status: 502, body: { error: 'Ringover ne répond pas.', repli: true } }
  if (r.ok) return { status: 200, body: { ok: true } }
  const detail = (await r.text().catch(() => '')).slice(0, 200)
  console.log(JSON.stringify({ ringover_callback: r.status, detail }))
  if (r.status === 401 || r.status === 403) return { status: 403, body: { error: 'La clé Ringover n’a pas le droit « Appels écriture ».', repli: true, droit: true } }
  return { status: 502, body: { error: `Appel Ringover impossible (${r.status}).`, repli: true } }
}
