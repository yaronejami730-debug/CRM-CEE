import { useMemo, useRef, useState } from 'react'
import { RADAR_ZOOM_MAX } from '../rdv/meteoDirect'

// Carte de l'Île-de-France en SVG sur un fond de carte (Mapbox si un jeton est configuré, sinon CARTO / OpenStreetMap) : zones par commune, points, tracés d'itinéraire,
// repère déplaçable (glisser-déposer). Avec `fit`, la carte zoome automatiquement sur ce qu'elle contient.
export interface GeoPoint { id: string; lat: number; lon: number; color: string; r?: number; title?: string; /** texte court (numéro) écrit dans le point */ label?: string }
/** Zone (commune) à contour : `rings` = [polygones][anneaux][[lon, lat]] ; coloriée, survolable, cliquable. */
export interface GeoArea { id: string; color: string; title: string; sub?: string; rings: number[][][][] }
/** Tracé d'un itinéraire : suite de [lon, lat]. */
export interface GeoLine { id: string; coords: [number, number][]; color?: string; /** chemin non retenu : gris, en pointillés, sous le chemin principal */ alt?: boolean }
export interface GeoMarker { lat: number; lon: number; label?: string }

const BOX = { latMin: 48.05, latMax: 49.3, lonMin: 1.4, lonMax: 3.6 }
// Projection Web Mercator : identique à celle des tuiles, pour que les points tombent exactement sur le fond de carte.
const mx = (lon: number) => (lon + 180) / 360
const my = (lat: number) => { const r = lat * Math.PI / 180; return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 }
const W = 1000, S = W / (mx(BOX.lonMax) - mx(BOX.lonMin)), H = Math.round((my(BOX.latMin) - my(BOX.latMax)) * S)
const X0 = mx(BOX.lonMin), Y0 = my(BOX.latMax)

export const project = (lat: number, lon: number) => ({ x: (mx(lon) - X0) * S, y: (my(lat) - Y0) * S })
export const unproject = (x: number, y: number) => {
  const n = Math.PI * (1 - 2 * (y / S + Y0))
  return { lat: Math.atan(Math.sinh(n)) * 180 / Math.PI, lon: (x / S + X0) * 360 - 180 }
}
interface Vue { x: number; y: number; w: number; h: number }
const VUE_DEFAUT: Vue = { x: 0, y: 0, w: W, h: H }

/** Tuiles (niveau z) qui recouvrent la vue. */
function tuilesDe(v: Vue, z: number) {
  const N = 2 ** z, out: { x: number; y: number; px: number; py: number }[] = []
  for (let tx = Math.floor((v.x / S + X0) * N); tx <= Math.floor(((v.x + v.w) / S + X0) * N); tx++)
    for (let ty = Math.floor((v.y / S + Y0) * N); ty <= Math.floor(((v.y + v.h) / S + Y0) * N); ty++)
      out.push({ x: tx, y: ty, px: (tx / N - X0) * S, py: (ty / N - Y0) * S })
  return { liste: out, taille: S / N }
}
// Fond de carte : Mapbox « Streets » (routes, parcs, rivières, noms de communes) avec le jeton public VITE_MAPBOX_TOKEN ; sans jeton, OpenStreetMap standard.
// (Les tuiles CARTO exigent désormais une clé : elles affichent « API KEY REQUIRED ».)
const MB = import.meta.env.VITE_MAPBOX_TOKEN as string | undefined
const tuileUrl = (z: number, x: number, y: number) => MB
  ? `https://api.mapbox.com/styles/v1/mapbox/streets-v12/tiles/256/${z}/${x}/${y}@2x?access_token=${MB}`
  : `https://tile.openstreetmap.org/${z}/${x}/${y}.png`

/** Vert (peu cher) → orange → rouge (cher), t entre 0 et 1. */
export function couleurPrix(t: number): string {
  const c = Math.min(1, Math.max(0, t))
  const hue = 135 - 135 * c   // 135 = vert, 0 = rouge
  return `hsl(${Math.round(hue)} 62% ${c < 0.5 ? 40 : 45}%)`
}

const cheminDe = (rings: number[][][][]) => rings.map((poly) => poly.map((r) => 'M' + r.map(([lon, lat]) => { const q = project(lat, lon); return `${q.x.toFixed(1)} ${q.y.toFixed(1)}` }).join('L') + 'Z').join('')).join('')

/** Vue qui cadre tous les éléments (marge de 30 %, zoom minimal ≈ 25 km), au même rapport largeur/hauteur que la carte entière. */
function vueAjustee(pts: { x: number; y: number }[]): Vue {
  if (!pts.length) return VUE_DEFAUT
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y) }
  const ratio = W / H
  let w = Math.max((x1 - x0) * 1.3, ((y1 - y0) * 1.3) * ratio, 150)
  w = Math.min(w, W)
  const h = w / ratio, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2
  return { x: Math.min(Math.max(cx - w / 2, 0), W - w), y: Math.min(Math.max(cy - h / 2, 0), H - h), w, h }
}

export default function GeoMap({ points, areas, lines, overlay, marker, selectedId, onSelect, onMarkerMove, fit, label = 'Carte' }: {
  points: GeoPoint[]; areas?: GeoArea[]; lines?: GeoLine[]; overlay?: { url: (z: number, x: number, y: number) => string; opacity?: number } | null; marker?: GeoMarker | null; selectedId?: string | null; onSelect?: (id: string) => void; onMarkerMove?: (lat: number, lon: number) => void
  /** zoome sur les points, tracés et repère */ fit?: boolean; label?: string
}) {
  const svg = useRef<SVGSVGElement>(null)
  const [tip, setTip] = useState<{ id: string; x: number; y: number } | null>(null)
  const traces = useMemo(() => [...(lines ?? [])].sort((a, b) => Number(!!b.alt) - Number(!!a.alt)).map((l) => ({ id: l.id, alt: !!l.alt, color: l.color ?? '#1D58B5', d: 'M' + l.coords.map(([lon, lat]) => { const q = project(lat, lon); return `${q.x.toFixed(1)} ${q.y.toFixed(1)}` }).join('L') })), [lines])
  const chemins = useMemo(() => (areas ?? []).map((a) => ({ a, d: cheminDe(a.rings) })), [areas])
  const drag = useRef(false)
  const m = marker ? project(marker.lat, marker.lon) : null
  const sel = useMemo(() => points.find((p) => p.id === selectedId) ?? null, [points, selectedId])

  const vue = useMemo(() => {
    if (!fit) return VUE_DEFAUT
    const pts = [...points.map((p) => project(p.lat, p.lon)), ...(lines ?? []).flatMap((l) => l.coords.map(([lon, lat]) => project(lat, lon))), ...(marker ? [project(marker.lat, marker.lon)] : [])]
    return vueAjustee(pts)
  }, [fit, points, lines, marker])
  const f = vue.w / W   // facteur d'échelle : les tailles (points, textes) restent constantes à l'écran quand on zoome
  const z = Math.min(15, Math.max(9, Math.round(Math.log2((S * 700) / (vue.w * 256)) + 1.2)))
  const fond = useMemo(() => tuilesDe(vue, z), [vue, z])
  // le radar n'existe que jusqu'au zoom 7 (au-delà : image « zone not supported »)
  const zo = Math.min(z, RADAR_ZOOM_MAX), couche = useMemo(() => tuilesDe(vue, zo), [vue, zo])

  function move(e: React.PointerEvent) {
    if (!drag.current || !svg.current || !onMarkerMove) return
    const r = svg.current.getBoundingClientRect()
    const x = vue.x + Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * vue.w, y = vue.y + Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) * vue.h
    const g = unproject(x, y)
    onMarkerMove(Math.round(g.lat * 1e5) / 1e5, Math.round(g.lon * 1e5) / 1e5)
  }
  const tipArea = tip ? areas?.find((a) => a.id === tip.id) : null
  const place = (e: React.PointerEvent, id: string) => { const r = svg.current?.getBoundingClientRect(); if (r) setTip({ id, x: e.clientX - r.left, y: e.clientY - r.top }) }
  const clip = { x: vue.x, y: vue.y, width: vue.w, height: vue.h }
  return (
    <div className="geomap-wrap">
    <svg ref={svg} className="geomap" viewBox={`${vue.x} ${vue.y} ${vue.w} ${vue.h}`} role="img" aria-label={label} onPointerMove={move} onPointerUp={() => { drag.current = false }} onPointerLeave={() => { drag.current = false }}>
      <defs><clipPath id="geomap-clip"><rect {...clip} /></clipPath></defs>
      <rect {...clip} className="geomap-bg" onClick={() => setTip(null)} />
      <g clipPath="url(#geomap-clip)">
        {fond.liste.map((t) => <image key={`${z}/${t.x}/${t.y}`} href={tuileUrl(z, t.x, t.y)} x={t.px} y={t.py} width={fond.taille + 0.6 * f} height={fond.taille + 0.6 * f} preserveAspectRatio="none" />)}
      </g>
      {overlay && <g clipPath="url(#geomap-clip)" pointerEvents="none" opacity={overlay.opacity ?? 0.65}>{couche.liste.map((t) => <image key={`o${zo}/${t.x}/${t.y}`} href={overlay.url(zo, t.x, t.y)} x={t.px} y={t.py} width={couche.taille + 0.6 * f} height={couche.taille + 0.6 * f} preserveAspectRatio="none" />)}</g>}
      {chemins.map(({ a, d }) => <path key={a.id} d={d} fill={a.color} className={`geomap-area${a.id === selectedId ? ' on' : ''}`} fillRule="evenodd" vectorEffect="non-scaling-stroke"
        onPointerEnter={(e) => place(e, a.id)} onPointerMove={(e) => place(e, a.id)} onPointerLeave={() => setTip(null)} onClick={(e) => { setTip({ id: a.id, x: e.clientX - (svg.current?.getBoundingClientRect().left ?? 0), y: e.clientY - (svg.current?.getBoundingClientRect().top ?? 0) }); onSelect?.(a.id) }} />)}
      {traces.map((l) => l.alt
        ? <path key={l.id} d={l.d} className="geomap-route-alt" vectorEffect="non-scaling-stroke" pointerEvents="none" />
        : <g key={l.id} pointerEvents="none"><path d={l.d} className="geomap-route-casing" vectorEffect="non-scaling-stroke" /><path d={l.d} className="geomap-route" vectorEffect="non-scaling-stroke" style={{ stroke: l.color }} /></g>)}
      {points.map((p) => { const q = project(p.lat, p.lon), r = (p.r ?? 4.5) * f; return (
        <g key={p.id} onClick={() => onSelect?.(p.id)} className={onSelect ? 'geomap-pt sel' : 'geomap-pt'}>
          <circle cx={q.x} cy={q.y} r={p.label ? Math.max(r, 11 * f) : r} fill={p.color} stroke="#fff" strokeWidth={1.4 * f}>{p.title && <title>{p.title}</title>}</circle>
          {p.label && <text x={q.x} y={q.y} textAnchor="middle" dominantBaseline="central" fontSize={12 * f} fontWeight={800} fill="#fff" pointerEvents="none">{p.label}</text>}
        </g>) })}
      {sel && (() => { const q = project(sel.lat, sel.lon); return <circle cx={q.x} cy={q.y} r={((sel.r ?? 4.5) + 5) * f} className="geomap-ring" strokeWidth={2.5 * f} /> })()}
      {m && (
        <g className="geomap-marker" transform={`translate(${m.x} ${m.y}) scale(${f})`} onPointerDown={(e) => { drag.current = true; (e.target as Element).setPointerCapture?.(e.pointerId) }} style={{ cursor: onMarkerMove ? 'grab' : 'default', touchAction: 'none' }}>
          <path d="M0 0 C-14 -20 -14 -36 0 -36 C14 -36 14 -20 0 0Z" />
          <circle cy="-24" r="5" fill="#fff" />
          {marker?.label && <text y="-42" textAnchor="middle">{marker.label}</text>}
        </g>)}
    </svg>
    <span className="geomap-attr-html">{MB ? '© Mapbox · © OpenStreetMap' : '© OpenStreetMap'}</span>
    {tip && tipArea && <div className="geomap-tip" style={{ left: Math.min(tip.x + 12, (svg.current?.clientWidth ?? 300) - 150), top: Math.max(tip.y - 52, 4) }}><b>{tipArea.title}</b>{tipArea.sub && <span>{tipArea.sub}</span>}</div>}
    </div>
  )
}
