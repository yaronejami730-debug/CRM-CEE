import { useEffect, useRef, useState } from 'react'
import { useRetourFerme } from './retourFerme'

// 29/11/2026 : guide d'intervention du technicien, protégé.
// - Pas de PDF ni d'URL : chaque page arrive de la fonction « technicien » (après le code) et est dessinée dans un <canvas>
//   (pas d'appui long « Enregistrer l'image », pas de clic droit, pas de glisser, pas d'impression).
// - Le guide se masque dès que l'app perd la main (changement d'app, centre de contrôle, aperçu des apps, impression,
//   raccourcis de capture sur ordinateur). Un navigateur ne peut PAS bloquer la capture d'écran du téléphone.
// - 29/11/2026 : pas de filigrane ni de mention « confidentiel » (demande du propriétaire).

export interface GuideProps {
  /** une page du guide (1, 2…) en image, et le nombre total de pages */
  chargerPage: (page: number) => Promise<{ blob: Blob; total: number }>
  nom?: string
  compact?: boolean
}


function Page({ bitmap }: { bitmap: ImageBitmap }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current; if (!c) return
    c.width = bitmap.width; c.height = bitmap.height
    const ctx = c.getContext('2d'); if (!ctx) return
    ctx.drawImage(bitmap, 0, 0)
    return () => { ctx.clearRect(0, 0, c.width, c.height) }
  }, [bitmap])
  return <canvas ref={ref} className="tgi-page" aria-label="Page du guide" />
}

export default function GuideIntervention({ chargerPage, compact }: GuideProps) {
  const [ouvert, setOuvert] = useState(false)
  useRetourFerme(ouvert, () => setOuvert(false))   // « retour » du téléphone : ferme le guide, pas l'app
  const [pages, setPages] = useState<ImageBitmap[] | null>(null)
  const [err, setErr] = useState('')
  const [masque, setMasque] = useState(false)

  // chargement à l'ouverture, oubli à la fermeture (rien ne reste en mémoire ni en cache)
  useEffect(() => {
    if (!ouvert) return
    let fini = false
    const bm: ImageBitmap[] = []
    setErr(''); setPages(null)
    ;(async () => {
      const p1 = await chargerPage(1)
      bm.push(await createImageBitmap(p1.blob))
      for (let i = 2; i <= p1.total; i++) bm.push(await createImageBitmap((await chargerPage(i)).blob))
      if (!fini) setPages([...bm])
    })().catch((e: Error) => { if (!fini) setErr(e.message || 'Guide indisponible. Réessayez.') })
    return () => { fini = true; bm.forEach((b) => b.close()); setPages(null) }
  }, [ouvert, chargerPage])

  // masquer dès que l'app perd la main ; bloquer clic droit, glisser, sélection, impression, raccourcis de capture (ordinateur)
  useEffect(() => {
    if (!ouvert) return
    document.body.style.overflow = 'hidden'
    document.documentElement.classList.add('tgi-actif')
    let t: number | undefined
    const cacher = () => setMasque(true)
    const montrer = () => { if (!document.hidden && document.hasFocus()) setMasque(false) }
    const vis = () => (document.hidden ? cacher() : montrer())
    const bloque = (e: Event) => e.preventDefault()
    const touche = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setOuvert(false); return }
      const capture = e.key === 'PrintScreen' || (e.metaKey && e.shiftKey) || (e.ctrlKey && (e.key === 'p' || e.key === 's')) || (e.metaKey && (e.key === 'p' || e.key === 's'))
      if (capture) {
        e.preventDefault(); cacher(); window.clearTimeout(t); t = window.setTimeout(montrer, 2500)
        navigator.clipboard?.writeText('').catch(() => undefined)
      }
    }
    document.addEventListener('visibilitychange', vis)
    window.addEventListener('blur', cacher); window.addEventListener('focus', montrer)
    window.addEventListener('pagehide', cacher); window.addEventListener('beforeprint', cacher); window.addEventListener('afterprint', montrer)
    document.addEventListener('contextmenu', bloque); document.addEventListener('dragstart', bloque); document.addEventListener('selectstart', bloque); document.addEventListener('copy', bloque)
    document.addEventListener('keydown', touche); document.addEventListener('keyup', touche)
    return () => {
      window.clearTimeout(t)
      document.body.style.overflow = ''
      document.documentElement.classList.remove('tgi-actif')
      document.removeEventListener('visibilitychange', vis)
      window.removeEventListener('blur', cacher); window.removeEventListener('focus', montrer)
      window.removeEventListener('pagehide', cacher); window.removeEventListener('beforeprint', cacher); window.removeEventListener('afterprint', montrer)
      document.removeEventListener('contextmenu', bloque); document.removeEventListener('dragstart', bloque); document.removeEventListener('selectstart', bloque); document.removeEventListener('copy', bloque)
      document.removeEventListener('keydown', touche); document.removeEventListener('keyup', touche)
    }
  }, [ouvert])

  return (
    <>
      <div className={`tech-guide-carte tgi-carte${compact ? ' compact' : ''}`}>
        <span className="tech-calib-ic tgi-ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 4h11l5 5v11H4z" /><path d="M15 4v5h5M8 13h8M8 17h6" /></svg></span>
        <span className="tech-guide-carte-txt"><b>Guide d’intervention</b><small>Photos, calibrage et suivi du dossier : les règles à suivre sur chaque intervention.</small></span>
        <button type="button" className="tech-calib-btn" onClick={() => setOuvert(true)}>Lire</button>
      </div>
      {ouvert && <div className="tech-guide tgi" role="dialog" aria-modal="true" aria-label="Guide d’intervention">
        <div className="tech-guide-tete">
          <button type="button" className="cam-x" onClick={() => setOuvert(false)} aria-label="Fermer le guide">✕</button>
          <div><b>Guide d’intervention</b><small>Photos, calibrage et suivi du dossier</small></div>
        </div>
        <div className="tech-guide-corps tgi-corps">
          {err && <p className="error" role="alert">{err}</p>}
          {!pages && !err && <p className="muted">Chargement du guide…</p>}
          {pages && !masque && pages.map((b, i) => <Page key={i} bitmap={b} />)}
          {masque && <div className="tgi-masque"><b>Guide masqué</b><span>Revenez dans l’application pour continuer la lecture.</span></div>}
        </div>
        <div className="tech-guide-bas"><button type="button" className="cam-btn" onClick={() => setOuvert(false)}>J’ai lu le guide</button></div>
      </div>}
    </>
  )
}
