// 12/12/2026 (demande du propriétaire) : une case bien visible pour choisir, à chaque rappel, si le client est prévenu ou non.
// Prévenir : e-mail de confirmation tout de suite (et, pour un dossier, un e-mail 15 minutes avant). Ne pas prévenir : rappel interne,
// seul le bureau reçoit la notification à l'heure dite.
export default function PrevenirClient({ valeur, onChange, email, disabled, lead }: { valeur: boolean; onChange: (v: boolean) => void; /** undefined : e-mail inconnu ici (vérifié par le serveur) */ email?: string | null; disabled?: boolean; lead?: boolean }) {
  const inconnu = email === undefined, sansEmail = !inconnu && !(email ?? '').trim()
  return (
    <div className="prevenir" role="radiogroup" aria-label="Prévenir le client ?">
      <button type="button" role="radio" aria-checked={valeur && !sansEmail} className={`prevenir-c${valeur && !sansEmail ? ' on oui' : ''}`} disabled={disabled || sansEmail} onClick={() => onChange(true)}>
        <b>📣 Prévenir le client</b>
        <small>{inconnu ? 'Par e-mail, si son adresse est enregistrée' : sansEmail ? 'Pas d’e-mail enregistré : impossible' : lead ? `E-mail de confirmation à ${email}` : `Confirmation par e-mail, puis rappel 15 min avant`}</small>
      </button>
      <button type="button" role="radio" aria-checked={!valeur || sansEmail} className={`prevenir-c${!valeur || sansEmail ? ' on non' : ''}`} disabled={disabled} onClick={() => onChange(false)}>
        <b>🔕 Ne pas prévenir</b>
        <small>Rappel interne : seul le bureau est notifié</small>
      </button>
    </div>
  )
}
