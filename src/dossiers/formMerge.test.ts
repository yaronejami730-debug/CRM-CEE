import { describe, expect, it } from 'vitest'
import { dirtyKeys, mergeForm } from './formMerge'

const base = { plaque: 'AB-123-CD', marque: '', modele: '', client_nom: 'Durand' }

describe('fusion du formulaire avec un dossier rafraîchi', () => {
  it('remplit les champs non touchés, garde la saisie en cours', () => {
    const current = { ...base, modele: 'Clio' }                     // l'opérateur tape le modèle
    const next = { ...base, marque: 'Renault', modele: 'Mégane' }   // l'IA a lu l’avis d’impôt entre-temps
    expect(mergeForm(current, base, next)).toEqual({ plaque: 'AB-123-CD', marque: 'Renault', modele: 'Clio', client_nom: 'Durand' })
  })
  it('ne crée pas de nouvel objet quand rien ne change', () => {
    const current = { ...base, modele: 'Clio' }
    expect(mergeForm(current, base, base)).toBe(current)
    expect(mergeForm(base, base, { ...base })).toBe(base)
  })
  it('un champ modifié ailleurs écrase la valeur de départ seulement s’il est propre', () => {
    const next = { ...base, client_nom: 'Dupont' }
    expect(mergeForm(base, base, next).client_nom).toBe('Dupont')
    expect(mergeForm({ ...base, client_nom: 'Durant' }, base, next).client_nom).toBe('Durant')
  })
  it('un champ vidé par l’opérateur reste vide', () => {
    expect(mergeForm({ ...base, client_nom: '' }, base, { ...base, client_nom: 'Durand' }).client_nom).toBe('')
  })
  it('après enregistrement (base = saisie), les valeurs normalisées par le serveur sont reprises', () => {
    const typed = { ...base, marque: ' renault ' }
    const server = { ...base, marque: 'Renault' }
    expect(mergeForm(typed, typed, server)).toEqual(server)
  })
  it('liste les champs modifiés', () => {
    expect(dirtyKeys({ ...base, modele: 'Clio', marque: 'R' }, base)).toEqual(['marque', 'modele'])
    expect(dirtyKeys(base, base)).toEqual([])
  })
})
