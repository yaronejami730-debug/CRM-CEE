// 15/12/2026 (latence) : sans pdf-lib, pour que pdf-lib (≈ 440 Ko) ne soit plus dans le paquet principal de l'app
export interface Societe {
  nom: string; forme: string; capital: string; siren: string; rcs: string; adresse: string
  tva: string; tel: string; email: string; rcpro: string
}
export const EMPTY_SOCIETE: Societe = { nom: '', forme: '', capital: '', siren: '', rcs: '', adresse: '', tva: '', tel: '', email: '', rcpro: '' }
