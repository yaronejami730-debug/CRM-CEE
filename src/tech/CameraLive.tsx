import { useEffect, useRef, useState } from 'react'

// Appareil photo DANS l'app (28/11/2026) : la photo est prise en direct par la caméra arrière du téléphone.
// Jamais la galerie, jamais un fichier : il n'y a aucun bouton pour en choisir un.
// `tampon` (phase 2) : imprime sur la photo l'heure du serveur, le dossier, la plaque, l'étape et la référence de signature.
export interface Tampon { lignes: string[] }

export default function CameraLive({ titre, aide, tampon, onPhoto, onFermer }: {
  titre: string; aide: string; tampon?: () => Tampon
  /** 10/12/2026 (audit) : prisPerf = performance.now() au déclenchement (l'heure de prise ne dépend pas de l'horloge du téléphone) */
  onPhoto: (jpeg: Blob, prisLe: Date, prisPerf: number) => Promise<void>; onFermer: () => void
}) {
  const video = useRef<HTMLVideoElement>(null), flux = useRef<MediaStream | null>(null)
  const [err, setErr] = useState(''), [apercu, setApercu] = useState<{ url: string; blob: Blob; pris: Date; perf: number } | null>(null), [busy, setBusy] = useState(false)

  useEffect(() => {
    let fini = false
    ;(async () => {
      if (!navigator.mediaDevices?.getUserMedia) { setErr('Ce téléphone ne permet pas d’ouvrir l’appareil photo ici. Mettez à jour iOS / Android ou ouvrez le lien dans Safari / Chrome.'); return }
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false })
        if (fini) { s.getTracks().forEach((t) => t.stop()); return }
        flux.current = s
        if (video.current) { video.current.srcObject = s; await video.current.play().catch(() => undefined) }
      } catch (e) {
        const n = (e as DOMException).name
        setErr(n === 'NotAllowedError' ? 'L’accès à l’appareil photo est refusé. Autorisez-le : Réglages du téléphone › Safari (ou l’app) › Appareil photo › Autoriser, puis rouvrez.' : 'Impossible d’ouvrir l’appareil photo. Fermez les autres apps qui l’utilisent et réessayez.')
      }
    })()
    return () => { fini = true; flux.current?.getTracks().forEach((t) => t.stop()) }
  }, [])
  useEffect(() => () => { if (apercu) URL.revokeObjectURL(apercu.url) }, [apercu])

  function declencher() {
    const v = video.current
    if (!v || !v.videoWidth) return
    const pris = new Date(), perf = performance.now()
    const max = 2000, k = Math.min(1, max / Math.max(v.videoWidth, v.videoHeight))
    const w = Math.round(v.videoWidth * k), h = Math.round(v.videoHeight * k)
    const c = document.createElement('canvas'); c.width = w; c.height = h
    const g = c.getContext('2d')!
    g.drawImage(v, 0, 0, w, h)
    const t = tampon?.()
    if (t) {
      const fs = Math.max(18, Math.round(w / 48)), pad = Math.round(fs * 0.7), lh = Math.round(fs * 1.3)
      const bh = pad * 2 + lh * t.lignes.length
      g.fillStyle = 'rgba(0,0,0,0.62)'; g.fillRect(0, h - bh, w, bh)
      g.fillStyle = '#ffffff'; g.font = `700 ${fs}px -apple-system, system-ui, sans-serif`; g.textBaseline = 'top'
      t.lignes.forEach((l, i) => g.fillText(l, pad, h - bh + pad + i * lh))
    }
    c.toBlob((b) => { if (b) setApercu({ url: URL.createObjectURL(b), blob: b, pris, perf }) }, 'image/jpeg', 0.86)
  }
  async function envoyer() {
    if (!apercu) return
    setBusy(true); setErr('')
    try { await onPhoto(apercu.blob, apercu.pris, apercu.perf); onFermer() } catch (e) { setErr((e as Error).message || 'Envoi impossible. Réessayez.') }
    setBusy(false)
  }

  return (
    <div className="cam" role="dialog" aria-modal="true" aria-label={titre}>
      <div className="cam-tete"><button type="button" className="cam-x" onClick={onFermer} aria-label="Fermer" disabled={busy}>✕</button><div><b>{titre}</b><small>{aide}</small></div></div>
      <div className="cam-vue">
        {apercu ? <img src={apercu.url} alt="Photo prise" /> : <video ref={video} playsInline muted autoPlay />}
      </div>
      {err && <p className="cam-err" role="alert">{err}</p>}
      <div className="cam-bas">
        {apercu ? <>
          <button type="button" className="cam-btn clair" disabled={busy} onClick={() => setApercu(null)}>Reprendre</button>
          <button type="button" className="cam-btn" disabled={busy} onClick={() => void envoyer()}>{busy ? 'Envoi…' : 'Envoyer la photo'}</button>
        </> : <button type="button" className="cam-declencheur" aria-label="Prendre la photo" disabled={!!err} onClick={declencher}><i /></button>}
      </div>
    </div>
  )
}
