// Contrôles qualité d'une photo du vitrage, sur le téléphone, avant l'envoi : flou, sombre, reflets, image trop petite.
// Jamais bloquants : un avertissement, « Reprendre » devient le bouton principal, « Envoyer quand même » reste. Le résultat part avec
// la photo (x-portal-meta → photos.qualite) pour que l'équipe voie un ⚠. Seuils « véhicule » : une vitre contre le ciel a peu de
// texture, les seuils papier du scanner donneraient de faux « flou ».
import { assessExposure, assessGlare, assessSharpness, cropGrey, downscaleGrey, rgbaToGrey } from './quality'
import type { ClientPhotoKey } from '../contracts'

export type Alerte = 'flou' | 'sombre' | 'reflets' | 'petite'
export interface Metrics { nettete: number; lumi: number; noirs: number; crames: number; sourceW: number; sourceH: number }
export interface Verdict { alertes: Alerte[]; message: string | null; metrics: Metrics }

export const MESSAGE: Record<Alerte, string> = {
  petite: 'Cette image est petite (capture d’écran ?). Prenez la photo directement avec l’appareil.',
  flou: 'La photo semble floue : touchez l’écran sur le sujet, puis reprenez.',
  sombre: 'La photo semble sombre : allumez la lampe du téléphone ou refaites-la à la lumière du jour.',
  reflets: 'Beaucoup de reflets : décalez-vous d’un pas ou faites de l’ombre avec la main.',
}
/** Seuils, calibrés à ajuster sur de vraies photos : le gros plan doit être net ; l'intérieur peut être plus sombre et plus ébloui (ciel). */
export const THRESHOLDS: Record<ClientPhotoKey, { nettete: number; lumi: number; crames: number }> = {
  gros_plan: { nettete: 0.15, lumi: 60, crames: 0.5 },
  plan_large: { nettete: 0.1, lumi: 60, crames: 0.2 },
  interieur: { nettete: 0.1, lumi: 45, crames: 0.35 },
}
export const MIN_SOURCE_PX = 1000

/** Verdict pur à partir des mesures (testé) : ordre de gravité petite > flou > sombre > reflets ; un seul message, le plus grave. */
export function judge(m: Metrics, key: ClientPhotoKey): Verdict {
  const t = THRESHOLDS[key], alertes: Alerte[] = []
  if (Math.max(m.sourceW, m.sourceH) < MIN_SOURCE_PX) alertes.push('petite')
  if (m.nettete < t.nettete) alertes.push('flou')
  if (m.lumi < t.lumi || m.noirs > 0.4) alertes.push('sombre')
  if (m.crames > t.crames) alertes.push('reflets')
  return { alertes, message: alertes[0] ? MESSAGE[alertes[0]] : null, metrics: m }
}

/** Mesures sur une copie grise ≈ 480 px : netteté sur la zone centrale (60 %), lumière sur tout, reflets au centre (moitié haute pour l'intérieur). */
export function measure(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number, key: ClientPhotoKey, source: { w: number; h: number }): Metrics {
  const g = downscaleGrey(rgbaToGrey(rgba, width * height), width, height, 480)
  const centre = cropGrey(g.grey, g.width, g.height, { x: 0.2, y: 0.2, width: 0.6, height: 0.6 })
  const nettete = assessSharpness(centre.grey, centre.width, centre.height).score
  const expo = assessExposure(g.grey)
  const zone = key === 'interieur' ? cropGrey(g.grey, g.width, g.height, { x: 0, y: 0, width: 1, height: 0.5 }) : centre
  const crames = assessGlare(zone.grey, zone.width, zone.height).share
  return { nettete, lumi: expo.mean, noirs: expo.clippedLow, crames, sourceW: source.w, sourceH: source.h }
}

/** Analyse d'un canvas déjà décodé (≤ 2400 px) : < 100 ms sur téléphone. Toute erreur → aucun avertissement (jamais bloquant). */
export function checkCanvas(c: HTMLCanvasElement, key: ClientPhotoKey, source: { w: number; h: number }): Verdict | null {
  try {
    const step = Math.max(1, Math.floor(Math.max(c.width, c.height) / 640))
    const w = Math.floor(c.width / step), h = Math.floor(c.height / step)
    const small = document.createElement('canvas'); small.width = w; small.height = h
    const g = small.getContext('2d', { willReadFrequently: true })
    if (!g) return null
    g.drawImage(c, 0, 0, w, h)
    return judge(measure(g.getImageData(0, 0, w, h).data, w, h, key, source), key)
  } catch { return null }
}

/** Ce qui part avec la photo (en-tête x-portal-meta, ≤ 2 Ko). */
export function toMeta(v: Verdict | null, o: { w: number; h: number; mode: 'camera' | 'galerie'; quandMeme: boolean; prise?: number }): Record<string, unknown> {
  const m: Record<string, unknown> = { w: o.w, h: o.h, mode: o.mode }
  // 02/12/2026 : quand la photo a été PRISE (date du fichier : appareil photo = maintenant, galerie = date de la photo)
  if (o.prise && Number.isFinite(o.prise)) m.prise = new Date(o.prise).toISOString()
  if (v) {
    m.nettete = Math.round(v.metrics.nettete * 1000) / 1000; m.lumi = Math.round(v.metrics.lumi); m.crames = Math.round(v.metrics.crames * 1000) / 1000
    m.source_px = [v.metrics.sourceW, v.metrics.sourceH]
    if (v.alertes.length) { m.alertes = v.alertes; m.quand_meme = o.quandMeme }
  }
  return m
}
