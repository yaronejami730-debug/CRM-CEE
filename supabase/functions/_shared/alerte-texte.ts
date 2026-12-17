// Texte des alertes du lien /saisie (logique pure, testée par vitest).
export type TypeAlerte = 'message' | 'piece' | 'declaration' | 'relance' | 'rappel' | 'photos' | 'appel' | 'etape' | 'technicien' | 'suivi'
const TITRE: Record<TypeAlerte, string> = { message: 'Nouveau message', piece: 'Document reçu', declaration: 'Déclaration terminée', relance: 'Rappel envoyé au client', rappel: 'À rappeler dans 15 min', photos: 'Photos', appel: 'Appel', etape: 'Mise à jour du dossier', technicien: 'Technicien', suivi: 'À traiter' }

/** Titre et texte d'une alerte : le NOM du client en premier (ou le numéro du dossier s'il n'a pas de nom), ce qui s'est passé, puis le dossier
 *  et l'heure (Paris). « Le client a envoyé… » devient « Sophie Martin a envoyé… ». */
export function habiller(type: TypeAlerte, texte: string, client: string, numero: string, quand: Date): { titre: string; corps: string } {
  const qui = client.trim() || (numero ? `Dossier ${numero}` : 'Client')
  const phrase = texte.replace(/^Le client\b/, qui).replace(/\ble client\b/g, qui)
  const heure = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(quand).replace(/[\u202f\u00a0]/g, ' ').replace(/,?\s+(?=\d{2}:\d{2}$)/, ' à ')
  return { titre: `${qui} · ${TITRE[type]}`, corps: `${phrase}\n${client.trim() && numero ? `Dossier ${numero} · ` : ''}le ${heure}` }
}

