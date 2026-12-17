// Petites illustrations animées de la page de suivi (SVG inline, sans image). L'animation ne tourne que sur l'étape en cours ; reduced-motion les coupe (theme.css).
export type ArtKind = 'creation' | 'declaration' | 'contact' | 'intervention' | 'calibrage' | 'cloture'
export type ArtState = 'fait' | 'en_cours' | 'a_venir'

const INK = '#CF3A12', SOFT = '#F6D5C9', OK = '#157A53'

export function StepArt({ kind, state }: { kind: ArtKind; state: ArtState }) {
  const c = state === 'a_venir' ? '#9AA7BB' : state === 'fait' ? OK : INK
  const soft = state === 'a_venir' ? '#E3E8F0' : state === 'fait' ? '#CBEBDD' : SOFT
  return (
    <svg className={`art art-${kind} ${state}`} viewBox="0 0 48 48" width="44" height="44" fill="none" stroke={c} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {kind === 'creation' && (
        <>
          <path d="M7 15a2 2 0 0 1 2-2h9l4 4h17a2 2 0 0 1 2 2v18a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2z" fill={soft} />
          <path d="M24 23v10M19 28h10" />
        </>
      )}
      {kind === 'declaration' && (
        <>
          <path d="M14 7h14l8 8v26a1 1 0 0 1-1 1H14a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1z" fill="#fff" />
          <path d="M28 7v8h8" fill={soft} />
          <path d="M18 24h12M18 30h12M18 36h7" />
          <circle className="pop" cx="35" cy="35" r="8" fill={OK} stroke="#fff" strokeWidth="2" />
          <path className="tick" d="M31.5 35l2.6 2.6 4.6-5" stroke="#fff" strokeWidth="2.4" />
        </>
      )}
      {kind === 'contact' && (
        <>
          <g className="ring">
            <rect x="15" y="7" width="18" height="34" rx="4" fill="#fff" />
            <path d="M21 11h6" />
            <circle cx="24" cy="36" r="1.6" fill={c} stroke="none" />
            <rect x="18" y="15" width="12" height="16" rx="2" fill={soft} stroke="none" />
          </g>
          <path className="wave w1" d="M37 17c2 2 2 6 0 8" />
          <path className="wave w2" d="M41 14c4 4 4 10 0 14" />
          <path className="wave w1" d="M11 17c-2 2-2 6 0 8" />
          <path className="wave w2" d="M7 14c-4 4-4 10 0 14" />
        </>
      )}
      {kind === 'intervention' && (
        <>
          <path d="M5 30l4-10a4 4 0 0 1 3.7-2.5h22.6A4 4 0 0 1 39 20l4 10v7a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1v-2H11v2a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1z" fill="#fff" />
          <path d="M13 20.5h22L38 29H10z" fill={soft} />
          <circle cx="12" cy="31" r="1.8" fill={c} stroke="none" /><circle cx="36" cy="31" r="1.8" fill={c} stroke="none" />
          <path className="spark" d="M30 10v5M27.5 12.5h5" strokeWidth="1.8" />
        </>
      )}
      {kind === 'calibrage' && (
        <>
          <circle cx="24" cy="24" r="16" fill="#fff" />
          <circle className="scan" cx="24" cy="24" r="10" strokeDasharray="4 4" />
          <circle cx="24" cy="24" r="3.5" fill={soft} />
          <path d="M24 5v6M24 37v6M5 24h6M37 24h6" />
        </>
      )}
      {kind === 'cloture' && (
        <>
          <path d="M24 5l15 5v12c0 10-6.5 17-15 21C15.5 39 9 32 9 22V10z" fill="#fff" />
          <path d="M24 9.5l11 3.6V22c0 7.5-4.6 12.9-11 16.4C17.600 34.900 13 29.500 13 22v-8.900z" fill={soft} stroke="none" />
          <path className="tick" d="M18 24l4.5 4.5L31 19" strokeWidth="2.6" />
        </>
      )}
    </svg>
  )
}
