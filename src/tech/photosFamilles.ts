// 15/12/2026 (demande du propriétaire, « très, très, très important ») : DEUX familles de photos, jamais mélangées,
// mêmes titres dans l'onglet Photos du CRM et dans le ZIP :
//  1. « Photos de pose » : les photos HORODATÉES du technicien (avant / pendant / après la pose, date et heure imprimées dessus),
//     avec le sous-dossier « Défauts avant la pose » (défauts déjà présents sur le véhicule, SQL 159).
//  2. « Photos redemandées par le bureau » : compteur, gros plan de l'impact, face avant. Photos du client (portail) ou photos du
//     constat prises par le technicien quand le bureau les a redemandées. JAMAIS horodatées : rien n'est imprimé dessus.
// Logique pure (testée par vitest) : le chargement et le ZIP sont dans zipPhotos.ts.
import { PHASE_DEFAUTS, PHASES_POSE, PHASES_REPERE, SLOT_CLIENT, type Phase, type PHASES_CONSTAT } from '../../supabase/functions/technicien/lib'

export const FAMILLE_POSE = 'Photos de pose'
export const FAMILLE_BUREAU = 'Photos redemandées par le bureau'
export const SOUS_DEFAUTS = 'Défauts avant la pose'

export type Constat = (typeof PHASES_CONSTAT)[number]
/** Ordre d'affichage et du ZIP : compteur, gros plan de l'impact, face avant */
export const ORDRE_BUREAU: readonly Constat[] = ['constat_compteur', 'constat_impact', 'constat_plaque']
/** Noms affichés (CRM) */
export const NOM_BUREAU: Record<Constat, string> = { constat_compteur: 'Compteur', constat_impact: 'Gros plan de l’impact', constat_plaque: 'Face avant' }
/** Noms des fichiers du ZIP (apostrophe simple : lisible partout) */
export const FICHIER_BUREAU: Record<Constat, string> = { constat_compteur: 'Compteur', constat_impact: 'Gros plan de l\'impact', constat_plaque: 'Face avant' }
/** Photo du client (portail) → photo du constat qu'elle remplace */
const CONSTAT_DU_SLOT: Record<string, Constat> = Object.fromEntries(Object.entries(SLOT_CLIENT).map(([p, s]) => [s, p as Constat]))
export const SLOTS_BUREAU = Object.values(SLOT_CLIENT)

export interface PhotoTechF { id: string; phase: Phase; path?: string | null; created_at: string; horo_at?: string | null; horo_ref?: string | null; geo_lat?: number | null; geo_lon?: number | null; geo_precision?: number | null; note?: string | null }
export interface PhotoClientF { id: string; step_key: string; path_original: string | null; server_time: string }
/** Une version d'une photo redemandée par le bureau */
export interface VersionBureau { id: string; type: Constat; source: 'client' | 'technicien'; quand: string; path: string | null; tech?: PhotoTechF }
export interface Familles {
  /** avant / pendant / après (et anciens repères), dans l'ordre de prise */
  pose: PhotoTechF[]
  /** défauts déjà présents, dans l'ordre de prise */
  defauts: PhotoTechF[]
  /** compteur, gros plan, face avant : pour chacun, les versions de la plus récente à la plus ancienne */
  bureau: { type: Constat; versions: VersionBureau[] }[]
  /** le reste (photo des pièces reçues) : ni pose ni constat */
  autres: PhotoTechF[]
}

const t = (iso: string | null | undefined) => (iso ? Date.parse(iso) || 0 : 0)
const quandTech = (p: PhotoTechF) => p.horo_at ?? p.created_at
const POSE = new Set<string>([...PHASES_POSE, ...PHASES_REPERE])
const CONSTAT = new Set<string>(ORDRE_BUREAU)

export function classerPhotos(tech: PhotoTechF[], client: PhotoClientF[]): Familles {
  const parDate = (a: PhotoTechF, b: PhotoTechF) => t(quandTech(a)) - t(quandTech(b))
  const pose = tech.filter((p) => POSE.has(p.phase)).sort(parDate)
  const defauts = tech.filter((p) => p.phase === PHASE_DEFAUTS).sort(parDate)
  const autres = tech.filter((p) => !POSE.has(p.phase) && p.phase !== PHASE_DEFAUTS && !CONSTAT.has(p.phase))
  const versions: VersionBureau[] = [
    ...tech.filter((p) => CONSTAT.has(p.phase)).map((p): VersionBureau => ({ id: p.id, type: p.phase as Constat, source: 'technicien', quand: quandTech(p), path: p.path ?? null, tech: p })),
    ...client.filter((c) => CONSTAT_DU_SLOT[c.step_key]).map((c): VersionBureau => ({ id: c.id, type: CONSTAT_DU_SLOT[c.step_key]!, source: 'client', quand: c.server_time, path: c.path_original })),
  ]
  const bureau = ORDRE_BUREAU.map((type) => ({ type, versions: versions.filter((v) => v.type === type).sort((a, b) => t(b.quand) - t(a.quand)) }))
  return { pose, defauts, bureau, autres }
}

/** Nom d'une version : la plus récente « Compteur », les autres « Compteur (2) », « Compteur (3) »… */
export const nomVersion = (nom: string, i: number) => (i === 0 ? nom : `${nom} (${i + 1})`)

export const propre = (s: string) => s.normalize('NFC').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim()
const extension = (path: string | null | undefined) => { const m = /\.(jpe?g|png|webp|heic)$/i.exec(path ?? ''); return m ? m[1]!.toLowerCase().replace('jpeg', 'jpg') : 'jpg' }

export type EntreeZip =
  | { chemin: string; quoi: 'pose'; photo: PhotoTechF }          // date et heure imprimées dessus
  | { chemin: string; quoi: 'bureau'; version: VersionBureau }   // telle quelle, rien d'imprimé
  | { chemin: string; quoi: 'texte'; texte: string }

/** Arborescence du ZIP « PLAQUE - NOM Prénom » : un sous-dossier par famille, jamais de sous-dossier vide.
 *  Photos de pose : seulement les HORODATÉES (prises dans l'app, heure du serveur). nomPhase : nom imprimé / du fichier. */
export function planZip(base: string, f: Familles, nomPhase: (p: Phase) => string, quandFichier: (iso: string) => string): EntreeZip[] {
  const out: EntreeZip[] = [], pris = new Set<string>()
  const unique = (dossier: string, nom: string, ext: string) => {
    let n = `${dossier}/${propre(nom)}.${ext}`, i = 2
    while (pris.has(n)) n = `${dossier}/${propre(nom)} (${i++}).${ext}`
    pris.add(n); return n
  }
  const rPose = `${base}/${FAMILLE_POSE}`, rDef = `${rPose}/${SOUS_DEFAUTS}`, rBur = `${base}/${FAMILLE_BUREAU}`
  for (const p of f.pose) if (p.horo_at && p.path) out.push({ chemin: unique(rPose, `${nomPhase(p.phase)} - ${quandFichier(p.horo_at)}`, 'jpg'), quoi: 'pose', photo: p })
  const defauts = f.defauts.filter((p) => p.horo_at && p.path)
  defauts.forEach((p, i) => out.push({ chemin: unique(rDef, `Défaut ${i + 1} - ${quandFichier(p.horo_at!)}`, 'jpg'), quoi: 'pose', photo: p }))
  const notes = [...new Set(defauts.map((p) => p.note?.trim()).filter((x): x is string => !!x))]
  if (defauts.length && notes.length) out.push({ chemin: unique(rDef, 'Note du technicien', 'txt'), quoi: 'texte', texte: `${notes.join('\n')}\n` })
  for (const b of f.bureau) b.versions.filter((v) => v.path).forEach((v, i) =>
    out.push({ chemin: unique(rBur, nomVersion(FICHIER_BUREAU[b.type], i), extension(v.path)), quoi: 'bureau', version: v }))
  return out
}
