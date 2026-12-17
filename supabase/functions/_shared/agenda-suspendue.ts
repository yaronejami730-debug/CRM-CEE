// Agenda (02/12/2026, SQL 138) : une pose suspendue reste visible à la date où elle était prévue, marquée
// « Pose prévue mais suspendue : <raison> ». Sa date d'intervention, elle, est vidée : aucun message ne part au client.
// Logique pure partagée par le CRM (src/agenda/Agenda.tsx) et la fonction saisie-dossier.
export const RAISONS_SUSPENSION_AGENDA: Record<string, string> = {
  client_refuse: 'le client refuse', client_absent: 'client absent', rupture_piece: 'pièce en rupture / pas livrée', meteo: 'météo', autre: 'autre raison',
}
export const texteSuspendueAgenda = (raison: unknown, note: unknown): string => {
  const r = RAISONS_SUSPENSION_AGENDA[String(raison ?? '')] ?? (raison ? String(raison) : 'raison non précisée')
  return `Pose prévue mais suspendue : ${r}${note ? ` (${String(note)})` : ''}`
}
/** Ligne de l'agenda pour un dossier suspendu : à sa date et son heure d'origine, avec `suspendue` (le texte affiché) */
export function versLigneSuspendue<T extends Record<string, unknown>>(x: T): T & { date_intervention: unknown; heure_intervention: unknown; suspendue: string } {
  return { ...x, date_intervention: x.pose_suspendue_date ?? null, heure_intervention: x.pose_suspendue_heure ?? '08:00:00', suspendue: texteSuspendueAgenda(x.pose_suspendue_raison, x.pose_suspendue_note) }
}

// Alerte du bureau la veille / le matin même (alertesPosesSuspendues, alerte-saisie.ts)
export const raisonSuspendue = (raison: string | null, note: string | null) => `${RAISONS_SUSPENSION_AGENDA[raison ?? ''] ?? raison ?? 'raison non précisée'}${note ? ` (${note})` : ''}`
export function texteSuspendue(o: { client: string; numero: string | null; quand: 'demain' | 'aujourd’hui'; heure: string | null; raison: string | null; note: string | null }): { titre: string; corps: string } {
  return {
    titre: `⏸ Pose prévue ${o.quand} mais suspendue : ${o.client}`,
    corps: `Attention, la pose de ${o.client}${o.numero ? ` (${o.numero})` : ''} était prévue ${o.quand}${o.heure ? ` à ${o.heure.slice(0, 5).replace(':', ' h ')}` : ''}, mais elle est suspendue : ${raisonSuspendue(o.raison, o.note)}. Qu’est-ce qu’on fait ? Aucun message n’a été envoyé au client.`,
  }
}

/** 02/12/2026 : rendez-vous de calibrage dans l'agenda (date et heure fixées par le bureau, heure de Paris), 1 h */
export function versLigneCalibrage<T extends Record<string, unknown>>(d: T, prevuIso: string, calibreur: string, fait = false): T & { date_intervention: string; heure_intervention: string; heure_fin_intervention: string; calibrage: string; technicien_id: null; tech_contact_id: null; sent_to_tech_at: string } {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(prevuIso))
  const v = (t: string) => p.find((x) => x.type === t)?.value ?? '00'
  const h = Number(v('hour')) % 24, m = v('minute')
  return { ...d, date_intervention: `${v('year')}-${v('month')}-${v('day')}`, heure_intervention: `${String(h).padStart(2, '0')}:${m}:00`, heure_fin_intervention: `${String(Math.min(23, h + 1)).padStart(2, '0')}:${m}:00`,
    calibrage: `${calibreur}${fait ? ' · rapport reçu ✓' : ''}`, technicien_id: null, tech_contact_id: null, sent_to_tech_at: prevuIso }
}
