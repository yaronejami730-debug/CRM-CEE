// Statuts d'un lead (28/11/2026, SQL 124) : même liste que le serveur (supabase/functions/saisie-dossier/lib.ts ETATS_LEAD).
export const ETATS: { cle: string; nom: string; ic: string; groupe: 'traiter' | 'perdu' | 'gagne' }[] = [
  { cle: 'nouveau', nom: 'À appeler', ic: '🆕', groupe: 'traiter' },
  { cle: 'appele', nom: 'Appelé', ic: '📞', groupe: 'traiter' },   // 09/12/2026 (SQL 142) : appel passé, le lead est traité
  { cle: 'nrp1', nom: 'NRP 1', ic: '📵', groupe: 'traiter' },
  { cle: 'nrp2', nom: 'NRP 2', ic: '📵', groupe: 'traiter' },
  { cle: 'nrp3', nom: 'NRP 3', ic: '📵', groupe: 'traiter' },
  { cle: 'nrp4', nom: 'NRP 4', ic: '📵', groupe: 'traiter' },
  { cle: 'nrp5', nom: 'NRP 5', ic: '📵', groupe: 'traiter' },
  { cle: 'rappeler', nom: 'À rappeler', ic: '📅', groupe: 'traiter' },
  { cle: 'reflechit', nom: 'Réfléchit', ic: '🤔', groupe: 'traiter' },
  { cle: 'pas_assure', nom: 'Pas assuré bris de glace', ic: '🛡️', groupe: 'perdu' },
  { cle: 'deja_fait', nom: 'Déjà fait ailleurs', ic: '🔁', groupe: 'perdu' },
  { cle: 'hors_zone', nom: 'Hors zone', ic: '📍', groupe: 'perdu' },
  { cle: 'faux_numero', nom: 'Faux numéro', ic: '❌', groupe: 'perdu' },
  { cle: 'pas_interesse', nom: 'Pas intéressé', ic: '👎', groupe: 'perdu' },
  { cle: 'dossier', nom: 'Dossier créé', ic: '✅', groupe: 'gagne' },
]
export const ETAT: Record<string, (typeof ETATS)[number]> = Object.fromEntries(ETATS.map((e) => [e.cle, e]))
export const aTraiter = (e: string | null | undefined) => (ETAT[e ?? 'nouveau']?.groupe ?? 'traiter') === 'traiter'
/** À compter dans « À traiter » / « À appeler » : un lead « Appelé » reste dans la liste mais n'est plus compté (09/12/2026) */
export const aCompter = (e: string | null | undefined) => aTraiter(e) && e !== 'appele'
/** Niveau NRP affiché sur le bouton (0 = jamais NRP) */
export const niveauNrp = (e: string | null | undefined) => { const m = /^nrp(\d)$/.exec(e ?? ''); return m ? Number(m[1]) : 0 }
