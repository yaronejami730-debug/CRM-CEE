import { describe, expect, it } from 'vitest'
import { ligneMailPhoto, photosTech, titreGrosPlan, titrePlanLarge, zoneDossier, zoneElement } from '../../supabase/functions/_shared/photos-vitrage'
import { photosDemandables } from '../../supabase/functions/saisie-dossier/lib'

describe('photos selon ce que la saisie a coché (09/12/2026)', () => {
  it('pare-brise : textes historiques inchangés', () => {
    const z = zoneDossier({ elements_endommages: ['Pare-brise'] })
    expect(titrePlanLarge(z)).toBe('La voiture de face, plaque visible')
    expect(titreGrosPlan(z)).toBe('Le gros plan de l’impact')
    expect(ligneMailPhoto(z)).toBe('Une photo du pare-brise en entier')
    expect(photosTech(z).pendant).toBe('De face, plaque visible, pare-brise déposé')
  })
  it('vitre latérale gauche : plus de « voiture de face »', () => {
    const z = zoneDossier({ elements_endommages: ['Vitre porte latérale avant - [Gauche]'] })
    expect(z.nom).toBe('la vitre avant gauche')
    expect(titrePlanLarge(z)).toBe('Le côté gauche de la voiture, la vitre avant gauche en entier')
    expect(titrePlanLarge(z)).not.toMatch(/de face/)
    expect(ligneMailPhoto(z)).toBe('Une photo de la vitre avant gauche en entier')
    expect(photosTech(z).apres).toBe('Côté gauche, de trois quarts avant, plaque visible, nouvelle vitre avant gauche posée')
  })
  it('custode : côté et arrière (avant, tombait sur « pare-brise »)', () => {
    const z = zoneDossier({ vitrage: 'pare_brise', elements_endommages: ['Vitre custode arrière - [Droite]'] })
    expect(z.court).toBe('custode arrière droite')
    expect(z.vue).toBe('droite'); expect(z.bout).toBe('arriere')
    expect(photosTech(z).avant).toMatch(/^Côté droit, de trois quarts arrière/)
  })
  it('lunette arrière et toit', () => {
    expect(titrePlanLarge(zoneDossier({ elements_endommages: ['Lunette arrière'] }))).toBe('La voiture de l’arrière, plaque visible, la lunette arrière en entier')
    expect(zoneElement('Pavillon panoramique')!.vue).toBe('toit')
  })
  it('un vitrage passe avant un rétroviseur coché en plus ; sans élément, la colonne vitrage', () => {
    expect(zoneDossier({ elements_endommages: ['Rétroviseur extérieur (complet) - [Gauche]', 'Vitre porte latérale arrière - [Droite]'] }).court).toBe('vitre arrière droite')
    expect(zoneDossier({ vitrage: 'lunette_arriere', elements_endommages: [] }).court).toBe('lunette arrière')
    expect(zoneDossier({}).court).toBe('pare-brise')
    // le CRM a changé le vitrage après la saisie : le dernier choix gagne
    expect(zoneDossier({ vitrage: 'vitre_avant_gauche', elements_endommages: ['Pare-brise'] }).court).toBe('vitre avant gauche')
  })
  it('redemande par la saisie : 3 documents + 3 photos d’équipement (17/12/2026)', () => {
    const n = photosDemandables(zoneDossier({ elements_endommages: ['Vitre porte latérale avant - [Gauche]'] }))
    expect(Object.keys(n).sort()).toEqual(['cl_bris_1', 'cl_bris_2', 'cl_bris_3', 'cl_carte_grise', 'cl_identite', 'cl_memo_assurance'])
    expect(n.cl_identite).toBe('la carte d’identité')
  })
})
