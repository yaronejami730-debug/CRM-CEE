import { lazy, Suspense, useEffect, useRef, useState } from 'react'
const PdfPages = lazy(() => import('./PdfPages'))

// Lecteur de documents intégré : PDF affiché page par page (pdf.js), image en plein écran. Ouvert dans l'application même,
// donc jamais bloqué par l'anti-popup (une fenêtre ouverte après un chargement asynchrone l'est souvent). Le contenu est chargé par
// `load` (URL signée ou déchiffrement via secure-docs) pendant qu'un message d'attente est affiché.
export interface ViewerRequest { title: string; /** 02/12/2026 : précision sous le titre (ex. « prise le 2 déc. à 14 h 01 ») */ sousTitre?: string; alerte?: boolean; load: () => Promise<{ url: string; mime: string; filename?: string }> }

let current: ((r: ViewerRequest | null) => void) | null = null
export function openViewer(r: ViewerRequest) { current?.(r) }

export function DocViewerHost() {
  const [req, setReq] = useState<ViewerRequest | null>(null)
  const [doc, setDoc] = useState<{ url: string; mime: string; filename?: string } | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => { current = setReq; return () => { current = null } }, [])
  useEffect(() => {
    if (!req) return
    let alive = true
    setDoc(null); setErr('')
    req.load().then((d) => { if (alive) setDoc(d); else URL.revokeObjectURL(d.url) }).catch((e: Error) => alive && setErr(e.message || 'Document indisponible.'))
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    window.addEventListener('keydown', onKey)
    return () => { alive = false; window.removeEventListener('keydown', onKey) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [req])
  function close() {
    if (doc?.url.startsWith('blob:')) setTimeout(() => URL.revokeObjectURL(doc.url), 1000)
    setReq(null); setDoc(null)
  }
  if (!req) return null
  const isPdf = doc?.mime === 'application/pdf', isImg = !!doc?.mime.startsWith('image/')
  return (
    <div className="viewer" role="dialog" aria-modal="true" aria-label={req.title}>
      <div className="viewer-bar">
        <div className="viewer-titres"><b className="viewer-title">{req.title}</b>{req.sousTitre && <span className={`viewer-sous${req.alerte ? ' alerte' : ''}`}>{req.sousTitre}</span>}</div>
        <div className="viewer-actions">
          {doc && <a className="btn small-btn" href={doc.url} target="_blank" rel="noreferrer">Nouvel onglet</a>}
          {doc && <a className="btn small-btn" href={doc.url} download={doc.filename ?? req.title}>Télécharger</a>}
          <button type="button" className="btn small-btn" onClick={close} aria-label="Fermer">✕ Fermer</button>
        </div>
      </div>
      <div className="viewer-body">
        {!doc && !err && <p className="viewer-msg">Ouverture du document…</p>}
        {err && <p className="viewer-msg error">{err}</p>}
        {/* PDF rendu page par page (pdf.js) : l'iframe restait blanche sur iPhone */}
        {doc && isPdf && <Suspense fallback={<p className="viewer-msg">Ouverture du document…</p>}><PdfPages url={doc.url} /></Suspense>}
        {doc && isImg && <ImageZoom src={doc.url} alt={req.title} />}
        {doc && !isPdf && !isImg && <p className="viewer-msg">Aperçu indisponible pour ce format : utilisez « Télécharger ».</p>}
      </div>
    </div>
  )
}

/** 02/12/2026 : zoom sur les photos, à l'ordinateur comme au téléphone.
 *  Molette ou pincement du pavé tactile (autour du curseur), double-clic, boutons − / + / Ajuster, touches + − 0 ;
 *  glisser pour se déplacer quand on a zoomé ; pincement à deux doigts sur téléphone et tablette. */
function ImageZoom({ src, alt }: { src: string; alt: string }) {
  const [z, setZ] = useState({ s: 1, x: 0, y: 0 })
  const boite = useRef<HTMLDivElement>(null)
  const doigts = useRef(new Map<number, { x: number; y: number }>())
  const geste = useRef<{ d0: number; s0: number; x0: number; y0: number; px: number; py: number } | null>(null)
  const MIN = 1, MAX = 8
  // zoom autour d'un point (coordonnées dans la boîte, centre = 0)
  const zoomer = (facteur: number, cx = 0, cy = 0) => setZ((v) => {
    const s = Math.min(MAX, Math.max(MIN, v.s * facteur))
    if (s === MIN) return { s: 1, x: 0, y: 0 }
    const k = s / v.s
    return { s, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k }
  })
  const centre = (e: { clientX: number; clientY: number }) => {
    const r = boite.current!.getBoundingClientRect()
    return [e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2] as const
  }
  useEffect(() => {
    const el = boite.current; if (!el) return
    const roue = (e: WheelEvent) => { e.preventDefault(); const [cx, cy] = centre(e); zoomer(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0025)), cx, cy) }
    el.addEventListener('wheel', roue, { passive: false })
    const touche = (e: KeyboardEvent) => { if (e.key === '+' || e.key === '=') zoomer(1.4); else if (e.key === '-') zoomer(1 / 1.4); else if (e.key === '0') setZ({ s: 1, x: 0, y: 0 }) }
    window.addEventListener('keydown', touche)
    return () => { el.removeEventListener('wheel', roue); window.removeEventListener('keydown', touche) }
  }, [])
  useEffect(() => { setZ({ s: 1, x: 0, y: 0 }) }, [src])
  const down = (e: React.PointerEvent) => {
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId)
    doigts.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const pts = [...doigts.current.values()]
    if (pts.length === 2) { const d0 = Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y); const [cx, cy] = centre({ clientX: (pts[0]!.x + pts[1]!.x) / 2, clientY: (pts[0]!.y + pts[1]!.y) / 2 }); geste.current = { d0, s0: z.s, x0: z.x, y0: z.y, px: cx, py: cy } }
    else geste.current = { d0: 0, s0: z.s, x0: z.x, y0: z.y, px: e.clientX, py: e.clientY }
  }
  const move = (e: React.PointerEvent) => {
    if (!doigts.current.has(e.pointerId) || !geste.current) return
    doigts.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const pts = [...doigts.current.values()], g = geste.current
    if (pts.length === 2 && g.d0) {
      const d = Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y)
      const s = Math.min(MAX, Math.max(MIN, g.s0 * d / g.d0)), k = s / g.s0
      setZ(s === 1 ? { s: 1, x: 0, y: 0 } : { s, x: g.px - (g.px - g.x0) * k, y: g.py - (g.py - g.y0) * k })
    } else if (pts.length === 1 && z.s > 1) setZ({ s: z.s, x: g.x0 + e.clientX - g.px, y: g.y0 + e.clientY - g.py })
  }
  const up = (e: React.PointerEvent) => { doigts.current.delete(e.pointerId); if (doigts.current.size === 0) geste.current = null; else { const [p0] = [...doigts.current.values()]; geste.current = { d0: 0, s0: z.s, x0: z.x, y0: z.y, px: p0!.x, py: p0!.y } } }
  return (
    <div className={`zoom-boite${z.s > 1 ? ' zoome' : ''}`} ref={boite} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      onDoubleClick={(e) => { const [cx, cy] = centre(e); if (z.s > 1) setZ({ s: 1, x: 0, y: 0 }); else zoomer(2.5, cx, cy) }}>
      <img src={src} alt={alt} draggable={false} style={{ transform: `translate(${z.x}px, ${z.y}px) scale(${z.s})` }} />
      <div className="zoom-barre" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
        <button type="button" aria-label="Dézoomer" disabled={z.s <= 1} onClick={() => zoomer(1 / 1.5)}>−</button>
        <span>{Math.round(z.s * 100)} %</span>
        <button type="button" aria-label="Zoomer" disabled={z.s >= MAX} onClick={() => zoomer(1.5)}>+</button>
        <button type="button" className="zoom-ajuster" disabled={z.s === 1} onClick={() => setZ({ s: 1, x: 0, y: 0 })}>Ajuster</button>
      </div>
      {z.s === 1 && <p className="zoom-aide">Molette, double-clic ou pincement pour zoomer</p>}
    </div>
  )
}
