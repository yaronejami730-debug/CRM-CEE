// Adresses ouvertes par les notifications de la saisie (09/12/2026). Même schéma que supabase/functions/_shared/notifs-saisie-texte.ts :
//   ?v=leads&id=<lead>                       → la fenêtre « Créer le dossier » de ce lead (ou son dossier s'il en a déjà un)
//   ?v=leads&ids=a,b&sel=nuit                → Leads filtrés sur ces leads, bandeau « 3 leads reçus cette nuit · Tout afficher »
//   ?v=dossiers&ids=a,b&sel=docs             → Dossiers filtrés, bandeau « 3 clients : documents pas reçus · Tout afficher »
//   ?v=fiche&id=<dossier>&onglet=messages|pieces → la fiche, partie Messages ou Pièces mise en avant
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const MAX_IDS = 60

export interface Selection { v: 'leads' | 'dossiers'; ids: string[]; sel: string }
/** La sélection d'identifiants demandée par l'adresse (null : aucune) */
export function selectionDeLUrl(search: string): Selection | null {
  const q = new URLSearchParams(search), v = q.get('v') ?? 'dossiers'
  const ids = [...new Set((q.get('ids') ?? '').split(',').map((x) => x.trim()).filter((x) => UUID.test(x)))].slice(0, MAX_IDS)
  if (!ids.length || (v !== 'leads' && v !== 'dossiers')) return null
  return { v, ids, sel: q.get('sel') ?? '' }
}
const s = (n: number) => (n > 1 ? 's' : '')
/** Texte du bandeau de la sélection */
export function texteSelection(x: Selection, n = x.ids.length): string {
  if (x.sel === 'nuit') return `${n} lead${s(n)} reçu${s(n)} cette nuit`
  if (x.sel === 'docs') return `${n} client${s(n)} : documents pas reçus`
  return x.v === 'leads' ? `${n} lead${s(n)} sélectionné${s(n)}` : `${n} dossier${s(n)} sélectionné${s(n)}`
}
/** Partie de la fiche à mettre en avant (zone-<nom> dans la fiche) */
export function ongletDeLUrl(search: string): '' | 'messages' | 'pieces' | 'rg' {
  const o = new URLSearchParams(search).get('onglet')
  return o === 'messages' || o === 'pieces' || o === 'rg' ? o : ''
}
