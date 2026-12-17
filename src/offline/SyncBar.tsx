import { useEffect, useRef, useState } from 'react'
import { retryFailed, takeSyncedCount } from './outbox'
import { useOnline, useOutbox } from './hooks'

const plural = (n: number, s: string, p = s + 's') => `${n} ${n > 1 ? p : s}`

// Bandeau d'état : hors ligne, éléments en attente, réseau rétabli, tout enregistré, échecs à réessayer.
export default function SyncBar() {
  const ops = useOutbox(), online = useOnline()
  const [flash, setFlash] = useState('')
  const retabli = useRef(false)      // le réseau vient de revenir : le prochain « file vide » le dit explicitement
  const precedent = useRef(online)
  const pending = ops.filter((o) => !o.failed)
  const failed = ops.filter((o) => o.failed)
  const photos = pending.filter((o) => o.type === 'photo').length
  const docs = pending.filter((o) => o.type === 'doc').length
  const items = pending.filter((o) => o.type === 'item').length
  const modifs = pending.filter((o) => o.type === 'table' || o.type === 'rpc').length

  useEffect(() => {
    if (online && !precedent.current) { retabli.current = true; setFlash('📶 Réseau rétabli · envoi des modifications…') }
    if (!online) setFlash('')
    precedent.current = online
  }, [online])

  useEffect(() => {
    if (pending.length > 0 || !online) return
    const n = takeSyncedCount()
    if (n > 0 || retabli.current) {
      const r = retabli.current; retabli.current = false
      setFlash(r ? `✅ Réseau rétabli · toutes les modifications ont été enregistrées${n ? ` (${plural(n, 'élément')})` : ''}` : `✅ Synchronisé (${plural(n, 'élément')})`)
      const t = setTimeout(() => setFlash(''), r ? 8000 : 3500); return () => clearTimeout(t)
    }
  }, [pending.length, online])

  const parts = [photos && `${plural(photos, 'photo')} en attente d'envoi`, docs && `${plural(docs, 'document')} à envoyer`, items && `${plural(items, 'étape')} à envoyer`, modifs && `${plural(modifs, 'modification')} à envoyer`].filter(Boolean)
  if (online && parts.length === 0 && failed.length === 0 && !flash) return null
  const cls = failed.length ? 'syncbar err' : !online || parts.length ? 'syncbar warn' : 'syncbar ok'
  return (
    <div className={cls} role="status">
      <span>{!online ? '📴 Hors ligne · tout ce que tu fais est enregistré sur cet appareil' : ''}{!online && parts.length ? ' · ' : ''}{parts.join(' · ')}{flash && !parts.length && online ? flash : ''}</span>
      {failed.length > 0 && <span>⚠️ {plural(failed.length, 'élément')} en échec <button onClick={() => retryFailed()}>Réessayer</button></span>}
    </div>
  )
}
