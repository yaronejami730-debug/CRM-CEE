import { useEffect, useState } from 'react'

// 02/12/2026 : aperçu de l’avis d’impôt et de l'attestation dans la fiche de la saisie (photo, ou 1re page du PDF).
// Chargé une fois par page (mémoire), via le même chemin sécurisé que la visionneuse (déchiffré côté serveur).
const cache = new Map<string, Promise<string | null>>()

async function apercu(charger: () => Promise<Blob>): Promise<string | null> {
  const b = await charger()
  if (b.type.includes('pdf')) {
    const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.js?url')])
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await b.arrayBuffer()), isEvalSupported: false }).promise
    const page = await doc.getPage(1), vp0 = page.getViewport({ scale: 1 }), vp = page.getViewport({ scale: 480 / vp0.width })
    const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height)
    await page.render({ canvasContext: c.getContext('2d')!, viewport: vp }).promise
    void doc.destroy()
    return c.toDataURL('image/jpeg', 0.8)
  }
  return URL.createObjectURL(b)
}

export default function ApercuPiece({ cle, charger, alt, onClick }: { cle: string; charger: () => Promise<Blob>; alt: string; onClick: () => void }) {
  const [src, setSrc] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    let vivant = true
    if (!cache.has(cle)) cache.set(cle, apercu(charger).catch(() => null))
    void cache.get(cle)!.then((u) => { if (vivant) setSrc(u) })
    return () => { vivant = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cle])
  return (
    <button type="button" className="pc2-apercu" onClick={onClick} aria-label={`Voir : ${alt}`}>
      {src ? <img src={src} alt={alt} /> : <span className="pc2-apercu-vide">{src === null ? 'Aperçu indisponible' : 'Chargement…'}</span>}
      <span className="pc2-apercu-zoom" aria-hidden="true">🔍 Agrandir</span>
    </button>
  )
}

/** Icônes dessinées (plus nettes qu'un emoji) */
export function IconeCarteGrise() {
  return <svg viewBox="0 0 40 40" width="26" height="26" aria-hidden="true"><rect x="3" y="8" width="34" height="24" rx="4" fill="#E9EEF7" stroke="#5B6B8C" strokeWidth="1.6" /><rect x="3" y="8" width="34" height="6" rx="3" fill="#5B6B8C" /><path d="M9 25.5h2.2l1.6-3.6c.3-.7 1-1.1 1.7-1.1h5c.7 0 1.4.4 1.7 1.1l1.6 3.6H25v3h-2" fill="none" stroke="#24304A" strokeWidth="1.5" strokeLinejoin="round" /><circle cx="13" cy="28.5" r="1.6" fill="#24304A" /><circle cx="21" cy="28.5" r="1.6" fill="#24304A" /><path d="M27 20h6M27 24h6M27 28h4" stroke="#8C99B5" strokeWidth="1.5" strokeLinecap="round" /></svg>
}
export function IconeAttestation() {
  return <svg viewBox="0 0 40 40" width="26" height="26" aria-hidden="true"><path d="M10 4h15l7 7v23a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z" fill="#EAF6EE" stroke="#2F7D57" strokeWidth="1.6" /><path d="M25 4v7h7" fill="none" stroke="#2F7D57" strokeWidth="1.6" strokeLinejoin="round" /><path d="M20 15l6 2.4v4.3c0 4-2.6 6.6-6 7.8-3.4-1.2-6-3.8-6-7.8v-4.3z" fill="#2F7D57" /><path d="M17.4 22.2l1.9 1.9 3.6-3.8" fill="none" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>
}
export function IconePhotos() {
  return <svg viewBox="0 0 40 40" width="26" height="26" aria-hidden="true"><rect x="4" y="11" width="32" height="22" rx="4" fill="#FFF1E8" stroke="#CF3A12" strokeWidth="1.6" /><path d="M14 11l2.2-4h7.6l2.2 4" fill="none" stroke="#CF3A12" strokeWidth="1.6" strokeLinejoin="round" /><circle cx="20" cy="22" r="6" fill="#fff" stroke="#CF3A12" strokeWidth="1.6" /><circle cx="20" cy="22" r="2.4" fill="#CF3A12" /></svg>
}
