import { useEffect, useRef, useState } from 'react'

// PDF affiché page par page en images (pdf.js) : l'iPhone, surtout dans une app installée, laisse un cadre blanc pour un PDF
// dans une iframe. Chargé seulement à l'ouverture d'un PDF. Aucun script du PDF n'est exécuté.
export default function PdfPages({ url }: { url: string }) {
  const boite = useRef<HTMLDivElement>(null)
  const [etat, setEtat] = useState<'charge' | 'ok' | 'erreur'>('charge')
  useEffect(() => {
    let fini = false
    ;(async () => {
      try {
        const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.js?url')])
        pdfjs.GlobalWorkerOptions.workerSrc = worker.default
        const octets = new Uint8Array(await (await fetch(url)).arrayBuffer())
        const doc = await pdfjs.getDocument({ data: octets, isEvalSupported: false }).promise
        const el = boite.current
        if (!el || fini) return
        el.replaceChildren()
        const largeur = Math.min(el.clientWidth || window.innerWidth, 1100)
        const dpr = Math.min(window.devicePixelRatio || 1, 2)
        for (let n = 1; n <= Math.min(doc.numPages, 30) && !fini; n++) {
          const page = await doc.getPage(n)
          const base = page.getViewport({ scale: 1 })
          const vp = page.getViewport({ scale: (largeur / base.width) * dpr })
          const c = document.createElement('canvas')
          c.width = Math.floor(vp.width); c.height = Math.floor(vp.height)
          c.style.width = `${Math.floor(vp.width / dpr)}px`
          c.setAttribute('aria-label', `Page ${n}`)
          el.appendChild(c)
          await page.render({ canvasContext: c.getContext('2d')!, viewport: vp }).promise
          if (n === 1) setEtat('ok')
        }
        void doc.destroy()
      } catch { if (!fini) setEtat('erreur') }
    })()
    return () => { fini = true }
  }, [url])
  return (
    <div className="pdf-pages">
      {etat === 'charge' && <p className="viewer-msg">Ouverture du document…</p>}
      {etat === 'erreur' && <p className="viewer-msg error">Aperçu impossible : utilisez « Télécharger ».</p>}
      <div ref={boite} className="pdf-pages-liste" />
    </div>
  )
}
