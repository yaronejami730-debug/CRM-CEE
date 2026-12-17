import { useEffect, useState } from 'react'
import { ilYa } from '../lib/relTime'

// Une seule horloge pour tous les « il y a… » de la page : rafraîchis chaque seconde
const subs = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | undefined
function subscribe(fn: () => void) {
  subs.add(fn); if (!timer) timer = setInterval(() => subs.forEach((f) => f()), 1000)
  return () => { subs.delete(fn); if (subs.size === 0 && timer) { clearInterval(timer); timer = undefined } }
}

export default function RelTime({ iso }: { iso: string }) {
  const [, tick] = useState(0)
  useEffect(() => subscribe(() => tick((n) => n + 1)), [])
  return <time dateTime={iso} title={new Date(iso).toLocaleString('fr-FR')}>{ilYa(iso)}</time>
}
