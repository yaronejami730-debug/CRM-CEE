// 09/12/2026 (SQL 143) : la saisie a noté un rendez-vous de principe avec le client (interne). Quand le bureau fixe le rendez-vous
// ou envoie au technicien, on le rappelle : on prend le même ou un autre. Ça ne bloque rien (3 dates au technicien ou date ferme, pareil).
export default function BandeauPrincipe({ quand, par }: { quand?: string | null; par?: string | null }) {
  if (!quand) return null
  const d = new Date(quand)
  if (Number.isNaN(d.getTime())) return null
  const jour = d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
  const h = `${d.getHours()} h ${String(d.getMinutes()).padStart(2, '0')}`
  return (
    <div className="bandeau-principe" role="note">
      <span aria-hidden="true">🤝</span>
      <span><b>Attention, un rendez-vous de principe a déjà été pris avec le client :</b> {jour} à {h}{par ? ` (noté par ${par})` : ''}. On prend le même ou un autre ?</span>
    </div>
  )
}
