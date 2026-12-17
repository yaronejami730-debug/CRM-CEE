import { useEffect, useRef, useState } from 'react'

// Lecteur audio (25/11/2026) : à la place de la barre noire du navigateur. Bouton rond lecture/pause, barre de progression
// cliquable, temps, vitesse ×1 / ×1,5 / ×2. Appels Ringover, messages vocaux.
const temps = (s: number) => (Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '0:00')

export default function Lecteur({ src, autoPlay, label = 'Enregistrement' }: { src: string; autoPlay?: boolean; label?: string }) {
  const a = useRef<HTMLAudioElement>(null)
  const [joue, setJoue] = useState(false), [t, setT] = useState(0), [duree, setDuree] = useState(0), [vit, setVit] = useState(1), [charge, setCharge] = useState(false)
  useEffect(() => { if (a.current) a.current.playbackRate = vit }, [vit])
  const basculer = () => { const x = a.current; if (!x) return; if (x.paused) { setCharge(true); void x.play().catch(() => setCharge(false)) } else x.pause() }
  const p = duree > 0 ? (t / duree) * 100 : 0
  return (
    <div className={`lecteur${joue ? ' joue' : ''}`}>
      <audio ref={a} src={src} preload="metadata" autoPlay={autoPlay} aria-label={label}
        onPlay={() => setJoue(true)} onPlaying={() => setCharge(false)} onPause={() => setJoue(false)} onEnded={() => { setJoue(false); setT(0) }}
        onTimeUpdate={(e) => setT(e.currentTarget.currentTime)} onLoadedMetadata={(e) => setDuree(e.currentTarget.duration)} onDurationChange={(e) => setDuree(e.currentTarget.duration)} />
      <button type="button" className="lecteur-btn" onClick={basculer} aria-label={joue ? 'Pause' : 'Écouter'}>{charge ? <span className="lecteur-spin" /> : joue ? '❚❚' : '▶'}</button>
      <div className="lecteur-barre" role="slider" aria-label="Position" aria-valuemin={0} aria-valuemax={Math.round(duree)} aria-valuenow={Math.round(t)} tabIndex={0}
        onClick={(e) => { const x = a.current, r = e.currentTarget.getBoundingClientRect(); if (x && duree) x.currentTime = ((e.clientX - r.left) / r.width) * duree }}>
        <i style={{ width: `${p}%` }} /><b style={{ left: `${p}%` }} />
      </div>
      <span className="lecteur-t">{temps(t)} / {temps(duree)}</span>
      <button type="button" className="lecteur-vit" onClick={() => setVit(vit === 1 ? 1.5 : vit === 1.5 ? 2 : 1)} aria-label="Vitesse">×{String(vit).replace('.', ',')}</button>
    </div>
  )
}
