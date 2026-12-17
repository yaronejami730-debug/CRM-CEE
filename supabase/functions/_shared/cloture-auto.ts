// 30/11/2026 (moteur de rentabilité, point I) : clôture automatique. Intervention passée depuis 3 jours, dossier toujours avant « Posé »
// (ni annulé, ni reporté : une date reportée est dans le futur) → statut « Posé ». Toutes les 30 min, rejouable sans effet.
import { jourParis, plusJours } from './rappel-temps.ts'

export const STATUTS_AVANT_POSE = ['Planifié', 'Avant pose', 'Pendant pose', 'Après pose'] as const

export async function clotureAuto(url: string, H: Record<string, string>, maintenant = new Date()): Promise<number> {
  if (maintenant.getUTCMinutes() % 30 !== 0) return 0
  const limite = plusJours(jourParis(maintenant), -3)
  const liste = STATUTS_AVANT_POSE.map((s) => `"${s}"`).join(',')
  const r = await fetch(`${url}/rest/v1/dossiers?date_intervention=lte.${limite}&statut=in.(${encodeURIComponent(liste)})&purged_at=is.null&select=id,statut&limit=200`, { headers: H })
  if (!r.ok) return 0
  const ds = (await r.json()) as { id: string; statut: string }[]
  let n = 0
  for (const d of ds) {
    const p = await fetch(`${url}/rest/v1/dossiers?id=eq.${d.id}&statut=eq.${encodeURIComponent(d.statut)}`, { method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ statut: 'Posé', statut_change_at: new Date().toISOString() }) })
    if (!p.ok) continue
    n++
    await fetch(`${url}/rest/v1/rpc/dossier_evenement`, { method: 'POST', headers: H, body: JSON.stringify({ p_dossier: d.id, p_quoi: 'statut', p_avant: d.statut, p_apres: 'Posé (automatique, intervention passée depuis 3 jours)', p_immediat: false }) }).catch(() => undefined)
  }
  return n
}
