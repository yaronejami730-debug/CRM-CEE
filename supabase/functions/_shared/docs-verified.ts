// « Tous les documents sont validés » : règle commune au portail (message au client) et à la fonction docs-verified-sms (SMS).
// Les 5 pièces attendues sont reçues (aucune à refaire), la date du sinistre est connue, et chaque pièce reçue (y compris les photos
// supplémentaires) porte la validation de l'équipe.
export interface Completude { recus: number; attendus: number; date_ok?: boolean; slots: { slot: string; photos: number; statut: 'manquante' | 'recue' | 'validee' | 'a_refaire' }[] }

export function documentsAllValidated(c: Completude | null | undefined): boolean {
  if (!c || c.attendus <= 0 || c.recus < c.attendus || c.date_ok === false) return false
  const received = c.slots.filter((s) => s.photos > 0)
  return received.length > 0 && received.every((s) => s.statut === 'validee')
}
