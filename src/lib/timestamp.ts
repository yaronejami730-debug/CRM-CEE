// Point d'extension : horodatage certifié RFC 3161 / eIDAS de l'empreinte SHA-256.
// Désactivé par défaut. Pour l'activer : VITE_TSA_ENABLED=true + brancher un prestataire
// (idéalement via une Edge Function pour ne pas exposer d'identifiants) et stocker le jeton dans photos.tsa_token.
export const TSA_ENABLED = import.meta.env.VITE_TSA_ENABLED === 'true'
export async function requestTimestampToken(_sha256Hex: string): Promise<string | null> {
  if (!TSA_ENABLED) return null
  return null // TODO : appel au prestataire TSA
}
