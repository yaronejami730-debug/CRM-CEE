import { describe, expect, it } from 'vitest'
import { correspond } from './recherche'

const d = { numero: 'D-26-0035', client_prenom: 'Léa', client_nom: 'Durand-Hélène', client_telephone: '06 12 34 56 78', client_email: 'Lea.Durand@Exemple.fr',
  client_adresse: '12 rue de la Paix, 91130 Ris-Orangis', plaque: 'AB-123-CD', marque: 'Peugeot', modele: '308', assureur: 'MAIF', statut: 'Nouveau', etape_bureau: 'attente_verif_rg' }
const oui = (q: string) => expect(correspond(d, q), q).toBe(true)
const non = (q: string) => expect(correspond(d, q), q).toBe(false)

describe('recherche d’un dossier sur le lien /saisie', () => {
  it('recherche vide : tout le monde', () => { oui(''); oui('   ') })
  it('nom, prénom, dans les deux ordres, sans accents ni majuscules, début de mot', () => {
    oui('léa'); oui('LEA'); oui('durand'); oui('Durand Léa'); oui('lea dur'); oui('helene'); oui('durand helene')
    non('martin'); non('léa martin')
  })
  it('e-mail entier ou en partie', () => { oui('lea.durand@exemple.fr'); oui('exemple.fr'); oui('@exemple'); non('gmail') })
  it('téléphone : avec ou sans espaces, points, +33, 0033, morceau', () => {
    oui('0612345678'); oui('06 12 34 56 78'); oui('06.12.34'); oui('+33 6 12 34 56 78'); oui('0033612345678'); oui('5678'); oui('612')
    non('0799999999')
  })
  it('plaque avec ou sans tirets, numéro de dossier avec ou sans tirets', () => { oui('AB-123-CD'); oui('ab123cd'); oui('ab 123'); oui('D-26-0035'); oui('0035'); oui('d260035') })
  it('véhicule, assureur, ville, code postal, étape', () => { oui('peugeot'); oui('308'); oui('maif'); oui('ris orangis'); oui('91130'); oui('documents reçus'); oui('reçus'); non('renault') })
  it('plusieurs moyens mélangés : chaque mot doit se trouver quelque part', () => { oui('durand maif'); oui('léa peugeot 91130'); non('durand axa') })
  it('dossier presque vide : ne plante pas', () => { expect(correspond({}, 'léa')).toBe(false); expect(correspond({ client_nom: null, client_telephone: null }, '06')).toBe(false) })
})
