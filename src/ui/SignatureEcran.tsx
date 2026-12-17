import { useEffect, useRef, useState } from 'react'

/** 16/12/2026 : signature du client au doigt ou à la souris (preuve de remise d'un cadeau, CRM).
 *  Trait noir sur fond blanc, PNG rendu à la validation. Rien n'est envoyé tant que « Valider la signature » n'est pas touché.
 *  `touch-action: none` sur la zone : sur téléphone, signer ne fait pas défiler la page.
 *  17/12/2026 : quand le cadre change vraiment de taille (téléphone tourné, fenêtre redimensionnée, passage sous ou au-dessus de 900 px),
 *  le canvas est réinitialisé (taille, échelle, fond, style du trait) : sinon le trait s'affiche loin du doigt et le PNG est rogné.
 *  La trace en cours est effacée et le client signe à nouveau. */

/** Taille du cadre (pixels CSS) et densité de l'écran utilisées pour le canvas */
export interface TailleZone { w: number; h: number; d: number }

/** 17/12/2026 : le cadre a-t-il vraiment changé de taille ? (moins d'un demi-pixel d'écart = même taille ; la densité compte aussi, zoom du navigateur) */
export function tailleChangee(avant: TailleZone | null, apres: TailleZone): boolean {
  if (!avant) return true
  return Math.abs(avant.w - apres.w) >= 0.5 || Math.abs(avant.h - apres.h) >= 0.5 || avant.d !== apres.d
}

export default function SignatureEcran({ titre, onValider, onAnnuler, occupe = false }: {
  titre: string
  onValider: (png: Uint8Array) => void | Promise<void>
  onAnnuler?: () => void
  occupe?: boolean
}) {
  const zone = useRef<HTMLCanvasElement>(null)
  const trace = useRef<{ x: number; y: number } | null>(null)
  const [vide, setVide] = useState(true)
  // 17/12/2026 : une signature était commencée quand la zone a changé de taille : on le dit (elle a été effacée)
  const [redimensionnee, setRedimensionnee] = useState(false)
  const dessin = useRef(false)

  // taille réelle × densité de l'écran : trait net sur iPhone comme sur ordinateur
  useEffect(() => {
    const c = zone.current; if (!c) return
    let taille: TailleZone | null = null
    const mesurer = (): TailleZone => { const r = c.getBoundingClientRect(); return { w: r.width, h: r.height, d: Math.min(3, window.devicePixelRatio || 1) } }
    // 17/12/2026 : initialisation complète, au montage puis à chaque vrai changement de taille du cadre
    const init = (t: TailleZone) => {
      taille = t
      // changer width/height vide l'image ET remet le contexte à zéro (échelle, couleurs) : tout est reposé ci-dessous
      c.width = Math.round(t.w * t.d); c.height = Math.round(t.h * t.d)
      trace.current = null
      const g = c.getContext('2d'); if (!g) return
      g.setTransform(1, 0, 0, 1, 0, 0)
      g.scale(t.d, t.d); g.fillStyle = '#fff'; g.fillRect(0, 0, t.w, t.h)
      g.lineCap = 'round'; g.lineJoin = 'round'; g.lineWidth = 2.4; g.strokeStyle = '#17171A'
    }
    init(mesurer())
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      const t = mesurer()
      if (!tailleChangee(taille, t)) return
      init(t)
      if (dessin.current) setRedimensionnee(true)
      dessin.current = false
      setVide(true)
    })
    ro.observe(c)
    return () => ro.disconnect()
  }, [])

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => { const r = e.currentTarget.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top } }
  const debut = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (occupe) return
    e.currentTarget.setPointerCapture?.(e.pointerId); trace.current = point(e)
    const g = e.currentTarget.getContext('2d'); if (!g) return
    const p = trace.current; g.beginPath(); g.arc(p.x, p.y, 1.2, 0, Math.PI * 2); g.fillStyle = '#17171A'; g.fill()
  }
  const suite = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const a = trace.current; if (!a) return
    const b = point(e), g = e.currentTarget.getContext('2d'); if (!g) return
    g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke(); trace.current = b; setVide(false); dessin.current = true; setRedimensionnee(false)
  }
  const fin = () => { trace.current = null }
  const effacer = () => {
    const c = zone.current, g = c?.getContext('2d'); if (!c || !g) return
    const r = c.getBoundingClientRect(); g.fillStyle = '#fff'; g.fillRect(0, 0, r.width, r.height); setVide(true); dessin.current = false
  }
  const valider = async () => {
    const c = zone.current; if (!c || vide) return
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/png'))
    if (blob) await onValider(new Uint8Array(await blob.arrayBuffer()))
  }

  return (
    <div className="sig-ecran">
      <p className="sig-ecran-titre">{titre}</p>
      <canvas ref={zone} className="sig-ecran-zone" aria-label="Zone de signature : signez avec le doigt ou la souris"
        onPointerDown={debut} onPointerMove={suite} onPointerUp={fin} onPointerCancel={fin} onPointerLeave={fin} />
      {redimensionnee && <p className="sig-ecran-avis" role="status">La zone a changé de taille : la signature a été effacée, signez à nouveau.</p>}
      <div className="sig-ecran-act">
        <button type="button" className="btn ghost small" disabled={occupe || vide} onClick={effacer}>Effacer</button>
        {onAnnuler && <button type="button" className="btn ghost small" disabled={occupe} onClick={onAnnuler}>Annuler</button>}
        <button type="button" className="btn primary small" disabled={occupe || vide} onClick={() => void valider()}>{occupe ? 'Enregistrement…' : 'Valider la signature'}</button>
      </div>
    </div>
  )
}
