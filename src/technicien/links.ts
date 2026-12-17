// Liens de navigation vers l'adresse d'intervention (ouverts dans l'application de cartes / Waze du téléphone)
const clean = (a: string | null | undefined) => (a ?? '').replace(/\s+/g, ' ').trim()
export const mapsUrl = (adresse: string | null | undefined) => {
  const a = clean(adresse)
  return a ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(a)}&travelmode=driving` : null
}
export const wazeUrl = (adresse: string | null | undefined) => {
  const a = clean(adresse)
  return a ? `https://waze.com/ul?q=${encodeURIComponent(a)}&navigate=yes` : null
}
/**
 * Destination du technicien : le parking couvert choisi pour ce rendez-vous (pluie), sinon l'adresse du rendez-vous,
 * sinon l'adresse du client. Avant le 21/11/2026 l'itinéraire allait toujours à l'adresse du client.
 */
export const destination = (d: { rdv_parking_nom?: string | null; rdv_commune?: string | null; rdv_adresse?: string | null; client_adresse?: string | null }) =>
  d.rdv_parking_nom ? [d.rdv_parking_nom, d.rdv_commune].filter(Boolean).join(', ') : (d.rdv_adresse || d.client_adresse || null)
