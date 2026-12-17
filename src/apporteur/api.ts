// Appels du lien d'apporteur d'affaires (Edge Function apporteur-lead, sans compte : le jeton du lien fait foi, jamais dans l'URL de l'appel).
export const FN_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/apporteur-lead`

export type Slot = 'cl_carte_grise' | 'cl_memo_assurance' | 'cl_bris_2' | 'cl_bris_1' | 'cl_bris_3'
export interface Client { prenom: string; nom: string; telephone: string; email: string; /** adresse postale d'intervention */ adresse: string; /** position de l'adresse (autocomplétion), devient le lieu d'intervention */ lat: number | null; lon: number | null; insee: string | null; commune: string | null }

export class ApporteurError extends Error { constructor(public status: number, message: string) { super(message) } }
const net = (e: unknown) => (e instanceof ApporteurError ? e : new ApporteurError(0, 'Connexion impossible. Vérifiez votre réseau puis réessayez.'))
async function parse<T>(r: Response): Promise<T> {
  const j = (await r.json().catch(() => ({}))) as T & { error?: string }
  if (!r.ok) throw new ApporteurError(r.status, j.error ?? 'Une erreur est survenue. Réessayez.')
  return j
}
const post = <T,>(body: Record<string, unknown>) =>
  fetch(FN_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store', referrerPolicy: 'no-referrer' }).then((r) => parse<T>(r))

/** Qui est l'apporteur de ce lien (affiché en tête de page). 404 : lien inconnu. */
export async function apporteurInfo(token: string): Promise<string> {
  try { return (await post<{ apporteur: string }>({ action: 'info', token })).apporteur } catch (e) { throw net(e) }
}
/** Crée le dossier client (statut « Nouveau », rattaché à l'apporteur). `website` : champ leurre, toujours vide pour un humain. */
export async function creerClient(token: string, c: Client, website = ''): Promise<{ id: string; numero: string }> {
  try { const r = await post<{ dossier_id: string; numero: string }>({ action: 'create', token, ...c, website }); return { id: r.dossier_id, numero: r.numero } } catch (e) { throw net(e) }
}
/** Envoi d'une pièce (JPEG ou PDF) sur le dossier qui vient d'être créé. Réessaie 3 fois en cas de réseau faible. */
export async function envoyerPiece(token: string, dossierId: string, slot: Slot, blob: Blob): Promise<void> {
  let last: ApporteurError = new ApporteurError(0, 'Connexion impossible.')
  const headers = { 'Content-Type': blob.type === 'application/pdf' ? 'application/pdf' : 'image/jpeg', 'x-apporteur-token': token, 'x-apporteur-dossier': dossierId, 'x-apporteur-slot': slot }
  for (let i = 0; i < 3; i++) {
    try { await parse<{ ok: true }>(await fetch(FN_URL, { method: 'POST', headers, body: blob, cache: 'no-store', referrerPolicy: 'no-referrer' })); return }
    catch (e) {
      last = net(e)
      if (last.status !== 0 && last.status < 500) throw last
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)))
    }
  }
  throw last
}
