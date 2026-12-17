import { nomEtape } from '../../supabase/functions/_shared/etapes'

// Recherche d'un dossier sur le lien /saisie : par n'importe quel moyen (nom, prénom, e-mail, téléphone, plaque, n° de dossier, véhicule,
// assureur, adresse, étape). Sans accents ni majuscules, mots dans n'importe quel ordre, téléphone avec ou sans espaces, +33 ou 0.
export interface LigneRecherche {
  numero?: string | null; client_prenom?: string | null; client_nom?: string | null; client_telephone?: string | null; client_email?: string | null
  client_adresse?: string | null; plaque?: string | null; marque?: string | null; modele?: string | null; assureur?: string | null; statut?: string | null; etape_bureau?: string | null
}
export const sansAccent = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const colle = (s: string) => s.replace(/[^a-z0-9]/g, '')   // « AB-123-CD » = « ab123cd », « D-26-0035 » = « d260035 »
/** Numéro français ramené à ses 9 chiffres utiles : 06 12…, +33 6 12… et 0033 6 12… donnent la même chose */
const tel = (s: string) => s.replace(/\D/g, '').replace(/^(0033|33)(?=\d{9}$)/, '').replace(/^0(?=\d{9}$)/, '')

export function correspond(d: LigneRecherche, q: string): boolean {
  const mots = sansAccent(q).split(/[\s,;]+/).filter(Boolean)
  if (!mots.length) return true
  const texte = sansAccent([d.client_prenom, d.client_nom, d.client_email, d.numero, d.plaque, d.marque, d.modele, d.assureur, d.client_adresse, d.statut, nomEtape(d.etape_bureau)].filter(Boolean).join(' '))
  const serre = colle(texte), numero = (d.client_telephone ?? '').replace(/\D/g, ''), utile = tel(d.client_telephone ?? '')
  // Tout le texte tapé est un numéro (« 06 12 34 », « +33 6 12 ») : comparé au téléphone, chiffres seuls
  const chiffres = q.replace(/\D/g, '')
  if (chiffres.length >= 3 && !/[a-z]/i.test(q) && (numero.includes(chiffres) || (utile && utile.includes(tel(q) || chiffres)) || serre.includes(chiffres))) return true
  return mots.every((m) => { const c = colle(m); return texte.includes(m) || (c.length >= 2 && serre.includes(c)) || (/^\d{3,}$/.test(c) && numero.includes(c)) })
}
