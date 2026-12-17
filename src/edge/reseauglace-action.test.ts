import { describe, expect, it } from 'vitest'
import { actionRG, etapeApres } from '../../supabase/functions/reseauglace-mail/lib'

describe('actions Réseau Glace', () => {
  const cle = (t: string) => actionRG(t)?.cle ?? null
  it('textes réels', () => {
    expect(cle("Tâche : Verif'BDG Statut : En attente de validation Action réalisée par SALMA F.")).toBe(null)
    expect(cle("C'est noté, Cdt")).toBe(null)
    expect(cle('Avez-vous pu faire le point avec la cliente ? Je vous remercie par avance de votre retour.')).toBe('retour')
    expect(cle('Merci de bien vouloir nous transmettre le devis des travaux')).toBe('document')
    expect(cle('J\'ai tenté de joindre la cliente, mais elle demeure injoignable pour le moment.')).toBe('injoignable')
    expect(cle('je procède à la mise en suspens temporaire du dossier')).toBe('suspens')
    expect(cle('Merci de faire signer la cession de créance au client')).toBe('signature')
    expect(cle("Accord de l'assurance obtenu, prise en charge validée")).toBe('accord')
  })
  it('étape seulement vers l’avant', () => {
    expect(etapeApres('attente_verif_rg', 'signature')).toBe('signature')
    expect(etapeApres('intervention_planifiee', 'signature')).toBe(null)
    expect(etapeApres('signature', 'acceptation')).toBe(null)
    expect(etapeApres('attente_verif_rg', 'complement')).toBe('complement')
    expect(etapeApres('attente_documents', 'complement')).toBe(null)
  })
})
