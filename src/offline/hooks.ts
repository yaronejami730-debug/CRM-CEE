import { useEffect, useState } from 'react'
import { listOps, subscribe, type Op } from './outbox'

export function useOutbox(): Op[] {
  const [ops, setOps] = useState<Op[]>([])
  useEffect(() => {
    let alive = true
    const load = () => listOps().then((o) => { if (alive) setOps(o) })
    load(); const un = subscribe(load)
    return () => { alive = false; un() }
  }, [])
  return ops
}

export function useOnline() {
  const [on, setOn] = useState(navigator.onLine)
  useEffect(() => {
    const u = () => setOn(true), d = () => setOn(false)
    window.addEventListener('online', u); window.addEventListener('offline', d)
    return () => { window.removeEventListener('online', u); window.removeEventListener('offline', d) }
  }, [])
  return on
}

// Incrémente quand la file change (envoi terminé, nouvel élément) : sert à recharger les écrans
export function useOutboxVersion(): number {
  const [v, setV] = useState(0)
  useEffect(() => subscribe(() => setV((x) => x + 1)), [])
  return v
}
