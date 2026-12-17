import { useCallback, useState } from 'react'
import DossierMessages, { useNonLus } from './DossierMessages'

// Messages du dossier pour le technicien et le calibreur : repliés, ouverts d'office s'il y a du nouveau (pastille).
export default function MessagesRepli({ dossierId }: { dossierId: string }) {
  const [tick, setTick] = useState(0)
  const n = useNonLus(dossierId, tick)
  const [ouvert, setOuvert] = useState<boolean | null>(null)
  const onLu = useCallback(() => setTick((t) => t + 1), [])
  return (
    <details className="repli msgs-repli" open={ouvert ?? !!n} onToggle={(e) => setOuvert(e.currentTarget.open)}>
      <summary>Messages avec le bureau{n ? <span className="tab-n">{n} nouveau{n > 1 ? 'x' : ''}</span> : null}</summary>
      {(ouvert ?? !!n) && <DossierMessages dossierId={dossierId} onLu={onLu} />}
    </details>
  )
}
