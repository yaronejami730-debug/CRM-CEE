// 15/12/2026 (demande du propriétaire) : « Télécharger les photos » de l'onglet Photos = un seul ZIP « PLAQUE - NOM Prénom »,
// avec DEUX sous-dossiers qui ne se mélangent jamais (voir photosFamilles.ts) :
//   « Photos de pose » : photos horodatées du technicien, date et heure imprimées dessus (jamais le lieu),
//      + « Défauts avant la pose » (défauts déjà présents, SQL 159) ;
//   « Photos redemandées par le bureau » : compteur, gros plan de l'impact, face avant, telles quelles (rien d'imprimé).
// Jamais l’avis d’impôt ni l'attestation, ni le rapport. Un sous-dossier vide n'est pas créé.
import { zipSync } from 'fflate'
import { supabase } from '../supabase'
import { NOM_PHASE, PHASE_DEFAUTS, type Phase } from '../../supabase/functions/technicien/lib'
import { SLOTS_BUREAU, classerPhotos, planZip, propre, type Familles, type PhotoClientF, type PhotoTechF } from './photosFamilles'

export type PhotoTech = PhotoTechF
export interface InfosDossier { numero: string | null; plaque: string | null; client_nom?: string | null; client_prenom?: string | null }

export const nomDossier = (d: InfosDossier) =>
  propre([d.plaque || d.numero || 'Dossier', [d.client_nom?.toUpperCase(), d.client_prenom].filter(Boolean).join(' ')].filter(Boolean).join(' - '))

const heure = (iso: string) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(iso))
const quandFichier = (iso: string) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)).replace(' ', '_').replace(':', 'h')

/** La photo du technicien avec, en bas, la date et l'heure (jamais le lieu : demande du propriétaire). */
export async function photoTamponnee(p: PhotoTech, brut: Blob, d: InfosDossier): Promise<Blob> {
  const bmp = await createImageBitmap(brut)
  // garde-fou Safari (surface de canevas limitée) : on réduit les très grandes photos
  const k = Math.min(1, Math.sqrt(16_000_000 / (bmp.width * bmp.height)))
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k)
  const g = c.getContext('2d')
  if (!g) { bmp.close(); return brut }
  g.drawImage(bmp, 0, 0, c.width, c.height); bmp.close()
  const lignes = [`${heure(p.horo_at ?? p.created_at)} (heure de Paris)`]
  lignes.push(`Dossier ${d.numero ?? ''}${d.plaque ? ` · ${d.plaque}` : ''} · ${NOM_PHASE[p.phase]}`)
  const fs = Math.max(18, Math.round(c.width / 46)), pad = Math.round(fs * 0.7), lh = Math.round(fs * 1.3), bh = pad * 2 + lh * lignes.length
  g.fillStyle = 'rgba(0,0,0,0.62)'; g.fillRect(0, c.height - bh, c.width, bh)
  g.fillStyle = '#fff'; g.font = `700 ${fs}px system-ui, -apple-system, sans-serif`; g.textBaseline = 'top'
  lignes.forEach((l, i) => g.fillText(l, pad, c.height - bh + pad + i * lh))
  return (await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.9))) ?? brut
}

/** Ordinateur : téléchargement direct. Téléphone : feuille de partage (Enregistrer dans Fichiers, Mail, WhatsApp…). */
export async function enregistrer(b: Blob, nom: string) {
  const f = new File([b], nom, { type: b.type || 'application/octet-stream' })
  const nav = navigator as Navigator & { canShare?: (x: { files: File[] }) => boolean }
  if (matchMedia('(pointer: coarse)').matches && nav.canShare?.({ files: [f] })) {
    try { await navigator.share({ files: [f], title: nom }); return } catch (e) { if ((e as Error).name === 'AbortError') return }
  }
  const u = URL.createObjectURL(f), a = document.createElement('a')
  a.href = u; a.download = nom; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(u), 60_000)
}

const lire = async (bucket: string, path: string) => {
  const { data, error } = await supabase.storage.from(bucket).download(path)
  if (error || !data) throw new Error('Une photo n’a pas pu être lue. Réessayez.')
  return data
}

const COLONNES_TECH = 'id,phase,path,created_at,horo_at,horo_ref,geo_lat,geo_lon,geo_precision'
/** Toutes les photos du dossier, rangées par famille (CRM et ZIP lisent la même chose : jamais de différence entre les deux) */
export async function lirePhotosFamilles(dossierId: string): Promise<{ dossier: InfosDossier | null; familles: Familles }> {
  const [dq, tq, cq, nq] = await Promise.all([
    supabase.from('dossiers').select('numero,plaque,client_nom,client_prenom').eq('id', dossierId).maybeSingle(),
    supabase.from('tech_photos').select(COLONNES_TECH).eq('dossier_id', dossierId).order('created_at'),
    // photos du client (portail) qui remplacent le constat : gros plan, compteur, face avant. Jamais l’avis d’impôt ni l'attestation.
    supabase.from('photos').select('id,step_key,path_original,server_time').eq('dossier_id', dossierId).eq('origine', 'client').in('step_key', SLOTS_BUREAU).order('server_time'),
    // note des défauts (SQL 159) : lue à part, une base sans la colonne ne casse rien
    supabase.from('tech_photos').select('id,note').eq('dossier_id', dossierId).eq('phase', PHASE_DEFAUTS),
  ])
  const notes = new Map(((nq.error ? [] : nq.data ?? []) as { id: string; note: string | null }[]).map((x) => [x.id, x.note]))
  const tech = ((tq.data ?? []) as PhotoTechF[]).map((p) => (notes.get(p.id) ? { ...p, note: notes.get(p.id) } : p))
  return { dossier: (dq.data as InfosDossier | null) ?? null, familles: classerPhotos(tech, (cq.data ?? []) as PhotoClientF[]) }
}

export async function zipPhotosDossier(dossierId: string, progress: (t: string) => void): Promise<{ nom: string; n: number }> {
  progress('Lecture du dossier…')
  const { dossier, familles } = await lirePhotosFamilles(dossierId)
  if (!dossier) throw new Error('Dossier introuvable.')
  const d = dossier, base = nomDossier(d)
  const plan = planZip(base, familles, (ph) => NOM_PHASE[ph] ?? ph, quandFichier)
  const photos = plan.filter((e) => e.quoi !== 'texte')
  const total = photos.length
  if (!total) throw new Error('Aucune photo dans ce dossier pour l’instant.')
  const fichiers: Record<string, Uint8Array> = {}
  let fait = 0
  const etape = () => progress(`Préparation… ${++fait}/${total}`)
  // quelques fichiers à la fois : rapide sans saturer le téléphone
  const parLots = async <T,>(xs: T[], fn: (x: T) => Promise<void>) => { for (let i = 0; i < xs.length; i += 4) await Promise.all(xs.slice(i, i + 4).map(fn)) }
  await parLots(plan, async (e) => {
    if (e.quoi === 'texte') { fichiers[e.chemin] = new TextEncoder().encode(e.texte); return }
    if (e.quoi === 'pose') {   // photo horodatée : date et heure imprimées dessus
      const b = await photoTamponnee(e.photo, await lire('photos', e.photo.path!), d)
      fichiers[e.chemin] = new Uint8Array(await b.arrayBuffer())
    } else {                    // photo redemandée par le bureau : telle quelle, rien d'imprimé
      fichiers[e.chemin] = new Uint8Array(await (await lire('photos', e.version.path!)).arrayBuffer())
    }
    etape()
  })
  progress('Création du fichier…')
  // photos déjà compressées : on les range sans recompresser (plus rapide)
  const zip = zipSync(fichiers, { level: 0 })
  await enregistrer(new Blob([zip as BlobPart], { type: 'application/zip' }), `${base}.zip`)
  return { nom: `${base}.zip`, n: total }
}
