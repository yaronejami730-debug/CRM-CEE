// Plaque d'immatriculation française (SIV) : bandeau bleu européen + immatriculation.
export default function Plate({ value, size = 'md' }: { value: string | null; size?: 'sm' | 'md' | 'lg' }) {
  return (
    <span className={`plate plate-${size}`} role="img" aria-label={`Plaque ${value || "non renseignée"}`}>
      <span className="plate-eu" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="100%" height="10"><g fill="#fc0">{Array.from({ length: 12 }, (_, i) => <circle key={i} cx={12 + 7.2 * Math.sin((i * Math.PI) / 6)} cy={12 - 7.2 * Math.cos((i * Math.PI) / 6)} r="1.15" />)}</g></svg>
        <b>F</b>
      </span>
      <span className="plate-no">{value || '—'}</span>
    </span>
  )
}
