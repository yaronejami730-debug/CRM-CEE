// Notification dans l'app des dossiers pour TOUT événement d'un dossier (SQL 90-91). Les changements sont pris une seule
// fois dans la file (dossier_changements_prendre) ; ceux d'un même dossier partent en une seule notification.
import { alerterLienSaisie, envoyerPush } from './alerte-saisie.ts'
import { notifsSaisieChangements } from './notifs-saisie.ts'
import { resumeEvenements, type QuoiChangement } from './etapes.ts'

type Env = (k: string) => string
interface Changement { id: number; dossier_id: string; quoi: QuoiChangement; avant: string | null; apres: string | null }

export async function notifierChangements(env: Env, url: string, H: Record<string, string>): Promise<number> {
  const r = await fetch(`${url}/rest/v1/rpc/dossier_changements_prendre`, { method: 'POST', headers: H, body: JSON.stringify({ p_limit: 50 }) })
  if (!r.ok) return 0
  const liste = (await r.json()) as Changement[]
  const parDossier = new Map<string, Changement[]>()
  for (const c of liste) parDossier.set(c.dossier_id, [...(parDossier.get(c.dossier_id) ?? []), c])
  let n = 0
  for (const [dossier, cs] of parDossier) {
    const r = resumeEvenements(cs)
    await alerterLienSaisie(env, url, H, dossier, r.type, r.texte).catch(() => undefined)   // cloche de l'app (plus de notification d'ici)
    // 09/12/2026 : notifications de la saisie : lien ouvert, document reçu, nouveau message (notifs-saisie.ts)
    await notifsSaisieChangements(env, url, H, dossier, cs).catch(() => 0)
    // 09/12/2026 (demande du gérant) : le CRM reçoit une notification pour TOUT changement d'un dossier
    await notifierCrm(env, url, H, dossier, r.type, r.texte).catch(() => 0)
    n++
  }
  return n
}

const PASTILLE: Record<string, string> = { message: '💬', appel: '📞', declaration: '📝', piece: '📎', etape: '📁', technicien: '🔧' }

/** CRM (09/12/2026) : une notification par dossier et par passage de la file, titre = pastille + client + n° de dossier,
 *  texte = le résumé des changements ; l'appui ouvre le dossier dans le CRM. */
async function notifierCrm(env: Env, url: string, H: Record<string, string>, dossier: string, type: string, texte: string): Promise<number> {
  if (!texte.trim()) return 0
  const r = await fetch(`${url}/rest/v1/dossiers?id=eq.${dossier}&select=numero,client_prenom,client_nom,client_telephone,plaque&limit=1`, { headers: H })
  const d = r.ok ? ((await r.json()) as { numero: string | null; client_prenom: string | null; client_nom: string | null; client_telephone: string | null; plaque: string | null }[])[0] : undefined
  const qui = [d?.client_prenom, d?.client_nom].filter(Boolean).join(' ') || d?.client_telephone || d?.plaque || 'Dossier'
  const titre = `${PASTILLE[type] ?? '📁'} ${qui}${d?.numero ? ` · ${d.numero}` : ''}`
  return await envoyerPush(env, url, H, 'origine=eq.crm', { title: titre.slice(0, 120), body: texte.slice(0, 290), url: `/crm/dossiers/${dossier}`, tag: `crm-dossier-${dossier}-${Date.now()}` }, 86400)
}
