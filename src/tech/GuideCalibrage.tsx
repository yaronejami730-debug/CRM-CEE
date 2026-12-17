import { useId, useState } from 'react'

// Guide « Repérage du support caméra » (28/11/2026), dans l'app du technicien, quand le bureau a répondu « Oui » à « Un calibrage
// est-il nécessaire ? ». Le calque fixé au toit garde la position exacte du support caméra : le calibreur qui passe derrière trouve
// la caméra au bon endroit. 4 étapes illustrées + bon / pas bon. Les 2 photos (tracé, calque reposé) se prennent dans l'app, horodatées.

type Etape = 'scotch' | 'trace' | 'rabattu' | 'pose'

/** Une vraie voiture vue de face (berline), dessinée à plat : carrosserie, pare-brise, rétroviseurs, phares, calandre, plaque, roues. */
function Voiture({ etape }: { etape: Etape }) {
  const u = useId().replace(/:/g, '')
  const casse = etape === 'scotch' || etape === 'trace'
  const vide = etape === 'rabattu'
  const calqueBas = etape !== 'rabattu'
  return (
    <svg viewBox="0 -34 360 284" className="gc-svg" role="img" aria-label={{ scotch: 'Calque scotché sur le toit, il retombe devant le support caméra', trace: 'Le technicien trace le triangle au marqueur sur le calque', rabattu: 'Ancien pare-brise déposé, calque rabattu sur le toit', pose: 'Nouveau pare-brise posé, calque reposé : le triangle épouse le tracé' }[etape]}>
      <defs>
        <linearGradient id={`car${u}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#E9EEF7" /><stop offset="1" stopColor="#C9D3E3" /></linearGradient>
        <linearGradient id={`vitre${u}`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#CFE3F7" /><stop offset="1" stopColor="#9EC3E8" /></linearGradient>
        <linearGradient id={`baie${u}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#2A3550" /><stop offset="1" stopColor="#1A2238" /></linearGradient>
      </defs>
      {/* ombre au sol */}
      <ellipse cx="180" cy="232" rx="150" ry="10" fill="#0F172A" opacity=".12" />
      {/* roues */}
      <rect x="44" y="196" width="40" height="30" rx="8" fill="#1F2937" />
      <rect x="276" y="196" width="40" height="30" rx="8" fill="#1F2937" />
      {/* habitacle : montants + toit */}
      <path d="M86 128 L118 62 Q180 44 242 62 L274 128 Z" fill={`url(#car${u})`} stroke="#1E293B" strokeWidth="3" strokeLinejoin="round" />
      {/* pare-brise (ou baie vide) */}
      {vide
        ? <path d="M100 124 L126 70 Q180 55 234 70 L260 124 Z" fill={`url(#baie${u})`} stroke="#1E293B" strokeWidth="2.5" strokeLinejoin="round" />
        : <path d="M100 124 L126 70 Q180 55 234 70 L260 124 Z" fill={`url(#vitre${u})`} stroke="#1E293B" strokeWidth="2.5" strokeLinejoin="round" />}
      {!vide && <g opacity=".55" stroke="#FFFFFF" strokeWidth="5" strokeLinecap="round"><line x1="214" y1="80" x2="196" y2="114" /><line x1="230" y1="84" x2="218" y2="108" /></g>}
      {/* impact / fissure sur l'ancien pare-brise */}
      {casse && <g stroke="#1E293B" strokeWidth="1.8" strokeLinecap="round"><path d="M138 104 l-10 -8 M138 104 l12 -6 M138 104 l-4 12 M138 104 l10 9 M138 104 l-13 4" /><circle cx="138" cy="104" r="2.6" fill="#1E293B" /></g>}
      {/* support caméra (derrière le pare-brise, haut centre) */}
      <rect x="167" y="64" width="26" height="14" rx="3" fill="#EA580C" stroke="#9A3412" strokeWidth="1.5" />
      <circle cx="180" cy="71" r="3" fill="#1E293B" />
      {/* rétroviseurs extérieurs */}
      <path d="M92 118 L74 112 Q66 112 66 120 L68 126 Q70 130 78 129 L96 127 Z" fill={`url(#car${u})`} stroke="#1E293B" strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M268 118 L286 112 Q294 112 294 120 L292 126 Q290 130 282 129 L264 127 Z" fill={`url(#car${u})`} stroke="#1E293B" strokeWidth="2.5" strokeLinejoin="round" />
      {/* capot + pare-chocs */}
      <path d="M40 160 Q42 134 86 126 L274 126 Q318 134 320 160 L320 198 Q320 206 312 206 L48 206 Q40 206 40 198 Z" fill={`url(#car${u})`} stroke="#1E293B" strokeWidth="3" strokeLinejoin="round" />
      <path d="M96 140 Q180 132 264 140" fill="none" stroke="#94A3B8" strokeWidth="2" />
      {/* phares */}
      <path d="M56 150 L104 146 Q110 146 108 152 L104 160 Q102 164 96 164 L60 164 Q54 164 54 158 Z" fill="#F8FAFC" stroke="#1E293B" strokeWidth="2.5" />
      <path d="M304 150 L256 146 Q250 146 252 152 L256 160 Q258 164 264 164 L300 164 Q306 164 306 158 Z" fill="#F8FAFC" stroke="#1E293B" strokeWidth="2.5" />
      <path d="M62 156 L98 153" stroke="#93C5FD" strokeWidth="3" strokeLinecap="round" /><path d="M298 156 L262 153" stroke="#93C5FD" strokeWidth="3" strokeLinecap="round" />
      {/* calandre */}
      <rect x="132" y="150" width="96" height="22" rx="8" fill="#1E293B" />
      <g stroke="#475569" strokeWidth="2"><line x1="140" y1="157" x2="220" y2="157" /><line x1="140" y1="165" x2="220" y2="165" /></g>
      {/* plaque */}
      <rect x="146" y="180" width="68" height="16" rx="3" fill="#FFFFFF" stroke="#1E293B" strokeWidth="2" />
      <rect x="146" y="180" width="8" height="16" rx="2" fill="#1D4ED8" />
      <text x="184" y="192" textAnchor="middle" fontSize="10" fontWeight="800" fill="#1E293B" fontFamily="system-ui, sans-serif">AB-123-CD</text>

      {/* scotch sur le toit */}
      <rect x="160" y="47" width="14" height="9" rx="1.5" fill="#FACC15" stroke="#A16207" strokeWidth="1" transform="rotate(-6 167 51)" />
      <rect x="186" y="47" width="14" height="9" rx="1.5" fill="#FACC15" stroke="#A16207" strokeWidth="1" transform="rotate(6 193 51)" />

      {/* calque transparent : en bas (devant le support) ou rabattu sur le toit */}
      {calqueBas
        ? <g>
          <rect x="150" y="54" width="60" height="58" rx="3" fill="#60A5FA" fillOpacity=".28" stroke="#2563EB" strokeWidth="2" strokeDasharray="5 4" />
          {etape !== 'scotch' && <path d="M166 82 L194 82 L180 100 Z" fill="none" stroke="#EA580C" strokeWidth="3" strokeLinejoin="round" />}
          {etape !== 'trace' && <path d="M168 83 L192 83 L180 98 Z" fill="#1E3A8A" opacity={etape === 'scotch' ? 0.85 : 0.9} />}
        </g>
        : <g>
          <rect x="150" y="-6" width="60" height="58" rx="3" fill="#60A5FA" fillOpacity=".28" stroke="#2563EB" strokeWidth="2" strokeDasharray="5 4" transform="translate(0 -2)" />
          <path d="M166 30 L194 30 L180 12 Z" fill="none" stroke="#EA580C" strokeWidth="3" strokeLinejoin="round" />
          <path d="M224 30 Q252 60 232 96" fill="none" stroke="#EA580C" strokeWidth="3" strokeLinecap="round" />
          <path d="M226 26 L222 36 L232 34 Z" fill="#EA580C" />
        </g>}

      {/* marqueur (étape 2) */}
      {etape === 'trace' && <g transform="rotate(38 214 70)"><rect x="206" y="30" width="12" height="52" rx="4" fill="#1E293B" /><path d="M206 82 L218 82 L212 94 Z" fill="#1E293B" /><rect x="206" y="30" width="12" height="10" rx="3" fill="#EA580C" /></g>}
      {/* validé (étape 4) */}
      {etape === 'pose' && <g><circle cx="248" cy="44" r="16" fill="#16A34A" /><path d="M240 44 L246 50 L257 38" fill="none" stroke="#FFFFFF" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" /></g>}
    </svg>
  )
}

/** Triangles « bon » / « pas bon » */
function Comparaison({ bon }: { bon: boolean }) {
  return (
    <svg viewBox="0 0 80 64" className="gc-tri" aria-hidden="true">
      <path d="M12 10 L68 10 L40 56 Z" fill="#1E3A8A" transform={bon ? undefined : 'translate(-6 0)'} />
      <path d="M12 10 L68 10 L40 56 Z" fill="none" stroke="#EA580C" strokeWidth="5" strokeLinejoin="round" transform={bon ? undefined : 'translate(7 3)'} />
    </svg>
  )
}

const ETAPES: { e: Etape; titre: string; texte: string[]; photo?: string }[] = [
  { e: 'scotch', titre: 'Scotcher le calque sur le toit', texte: ['L’ancien pare-brise est encore en place : ne rien déposer avant cette étape.', 'Fixez le calque transparent sur le toit avec 2 morceaux de scotch bien tendus.', 'Le calque retombe à plat, juste devant le support caméra (en haut, au centre).'] },
  { e: 'trace', titre: 'Tracer le triangle', texte: ['Calque bien à plat, regardez-le bien de face (jamais de biais).', 'Tracez au marqueur le contour exact du triangle / support caméra.'], photo: 'Prenez la photo « Repère : triangle tracé » dans l’app.' },
  { e: 'rabattu', titre: 'Rabattre sur le toit', texte: ['Soulevez le calque et rabattez-le sur le toit, sans décoller le scotch.', 'Le calque ne bouge plus jusqu’à la fin : déposez l’ancien pare-brise, posez le nouveau.'] },
  { e: 'pose', titre: 'Poser sur le tracé', texte: ['Faites retomber le calque devant le nouveau pare-brise.', 'Le triangle du nouveau pare-brise doit épouser exactement le tracé, avant de presser le pare-brise.'], photo: 'Prenez la photo « Repère : calque reposé » dans l’app.' },
]

export default function GuideCalibrage({ ouvertParDefaut = true }: { ouvertParDefaut?: boolean }) {
  const [ouvert, setOuvert] = useState(ouvertParDefaut)
  return (
    <section className="gc">
      <button type="button" className="gc-tete" aria-expanded={ouvert} onClick={() => setOuvert((o) => !o)}>
        <span className="gc-badge">Calibrage</span>
        <span><b>Repérage du support caméra</b><small>À faire avant de déposer l’ancien pare-brise. Le calibreur passera derrière : la caméra doit être exactement au même endroit.</small></span>
        <span className="gc-fleche" aria-hidden="true">{ouvert ? '▴' : '▾'}</span>
      </button>
      {ouvert && <>
        <ol className="gc-etapes">
          {ETAPES.map((x, i) => (
            <li key={x.e} className="gc-etape">
              <div className="gc-dessin"><Voiture etape={x.e} /></div>
              <div className="gc-txt">
                <h4><span className="gc-num">{i + 1}</span>{x.titre}</h4>
                <ul>{x.texte.map((t) => <li key={t}>{t}</li>)}</ul>
                {x.photo && <p className="gc-photo">📸 {x.photo}</p>}
              </div>
            </li>))}
        </ol>
        <div className="gc-verif">
          <h4>Avant de presser le pare-brise</h4>
          <div className="gc-bp">
            <div className="gc-cas bon"><Comparaison bon /><span><b>Bon</b><small>Le tracé et le triangle sont superposés.</small></span></div>
            <div className="gc-cas pasbon"><Comparaison bon={false} /><span><b>Pas bon</b><small>Décalé : on réajuste avant de presser.</small></span></div>
          </div>
        </div>
        <p className="gc-alerte">Scotch décollé ou calque déplacé : le repère n’est plus fiable. Écrivez-le tout de suite au bureau dans la messagerie du dossier.</p>
      </>}
    </section>
  )
}
