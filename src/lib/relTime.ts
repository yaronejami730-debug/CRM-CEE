/** « il y a 30 secondes », « il y a 1 minute », « il y a 5 minutes »… (jusqu'à l'heure, le jour, puis la date) */
export function ilYa(iso: string, now: number = Date.now()): string {
  const s = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 1000))
  if (s < 5) return 'à l’instant'
  if (s < 60) return `il y a ${s} seconde${s > 1 ? 's' : ''}`
  const m = Math.floor(s / 60)
  if (m < 60) return `il y a ${m} minute${m > 1 ? 's' : ''}`
  const h = Math.floor(m / 60)
  if (h < 24) return `il y a ${h} heure${h > 1 ? 's' : ''}`
  const j = Math.floor(h / 24)
  if (j < 7) return `il y a ${j} jour${j > 1 ? 's' : ''}`
  return new Date(iso).toLocaleDateString('fr-FR')
}
