import type { ClientPhotoKey } from '../contracts'
import { photoFamily } from './steps'

// Aide au cadrage de chaque photo. Pare-brise : vraies photos d'exemple (public/exemples). Portière et lunette arrière : dessin SVG inline. Trait marine, zone à photographier en bleu clair.
const STROKE = 'var(--marine)', FILL = 'var(--blue-bg)', HI = 'var(--blue)'

export function Illustration({ photo, vitrage }: { photo: ClientPhotoKey; vitrage: string | null | undefined }) {
  const fam = photoFamily(vitrage)
  // Pare-brise : vraies photos d'exemple (même voiture, même impact sur les trois). Autres vitrages : dessin ci-dessous.
  if (fam === 'pare_brise') return <img className="illus photo" src={`/exemples/pare-brise-${photo}.jpg`} width={240} height={320} alt="Exemple de photo attendue" />
  const side = vitrage?.includes('droite') ? 'droite' : 'gauche', rear = vitrage?.includes('arriere')
  return (
    <svg className="illus" viewBox="0 0 200 120" role="img" aria-hidden fill="none" stroke={STROKE} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      {photo === 'gros_plan' && (
        <>
          <circle cx="100" cy="60" r="44" fill={FILL} />
          <Impact x={100} y={58} s={1.6} />
          {fam === 'lunette' ? <g><circle cx="126" cy="80" r="9" fill="#fff" stroke={HI} /><text x="126" y="84" fontSize="9" fill={HI} stroke="none" textAnchor="middle" fontWeight="700">2€</text></g> : null}
          <path d="M66 28 l-10 -10 M134 28 l10 -10 M66 92 l-10 10 M134 92 l10 10" stroke={HI} />
        </>
      )}
      {photo === 'plan_large' && fam === 'portiere' && (
        <>
          <path d="M22 86 L22 66 Q22 58 36 54 L58 34 Q64 28 74 28 L130 28 Q140 28 146 34 L166 54 Q178 58 178 66 L178 86 Z" fill="#fff" />
          <path d="M60 54 L68 34 L98 34 L98 54 Z" fill={rear ? '#fff' : FILL} stroke={rear ? STROKE : HI} />
          <path d="M104 54 L104 34 L132 34 L142 54 Z" fill={rear ? FILL : '#fff'} stroke={rear ? HI : STROKE} />
          <Impact x={rear ? 122 : 80} y={44} s={0.6} />
          <circle cx="52" cy="88" r="9" fill="#fff" /><circle cx="148" cy="88" r="9" fill="#fff" />
          <text x="100" y="112" fontSize="9" fill={STROKE} stroke="none" textAnchor="middle">{`Côté ${side}, de trois quarts`}</text>
        </>
      )}
      {photo === 'plan_large' && fam === 'lunette' && (
        <>
          <path d="M30 96 L30 78 Q30 62 48 56 L64 36 Q70 28 82 28 L118 28 Q130 28 136 36 L152 56 Q170 62 170 78 L170 96 Z" fill="#fff" />
          <path d="M70 56 L78 36 L122 36 L130 56 Z" fill={FILL} stroke={HI} />
          <Impact x={108} y={47} s={0.7} />
          <rect x="84" y="80" width="32" height="10" rx="2" fill="#fff" />
          <rect x="40" y="66" width="16" height="7" rx="2" fill="#F2C2CA" /><rect x="144" y="66" width="16" height="7" rx="2" fill="#F2C2CA" />
        </>
      )}
      {photo === 'interieur' && fam === 'portiere' && (
        <>
          <path d="M28 104 L28 60 Q28 50 40 46 L74 22 L172 22 L172 104 Z" fill="#fff" />
          <path d="M44 50 L78 30 L162 30 L162 56 L44 56 Z" fill={FILL} stroke={HI} />
          <rect x="40" y="56" width="124" height="4" fill={STROKE} stroke="none" />
          <rect x="112" y="78" width="40" height="12" rx="3" fill="#fff" stroke={HI} /><circle cx="122" cy="84" r="2.5" fill={HI} stroke="none" /><circle cx="134" cy="84" r="2.5" fill={HI} stroke="none" />
        </>
      )}
      {photo === 'interieur' && fam === 'lunette' && (
        <>
          <path d="M24 100 L42 26 L158 26 L176 100 Z" fill={FILL} />
          {[40, 50, 60, 70, 80].map((y) => <path key={y} d={`M${34 + (y - 26) * 0.1} ${y} L${166 - (y - 26) * 0.1} ${y}`} stroke="#B35A00" strokeWidth="1.2" />)}
          <rect x="88" y="30" width="24" height="6" rx="2" fill="#F2C2CA" stroke={HI} />
          <path d="M24 100 L176 100" />
        </>
      )}
    </svg>
  )
}

const Impact = ({ x, y, s }: { x: number; y: number; s: number }) => (
  <g transform={`translate(${x} ${y}) scale(${s})`} stroke="var(--red)" strokeWidth="1.8">
    <circle r="3.5" fill="#fff" />
    <path d="M0 -4 L2 -14 M3 2 L13 7 M-3 2 L-12 9 M2.5 -3 L9 -9 M-3 -2 L-10 -7" />
  </g>
)
