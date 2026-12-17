import { describe, expect, it } from 'vitest'
import tech from './tech.json'
import { calibrageDone, ctlDone, evaluate, nextAction, targetStatut, techDone, ultrasonDone, type Item, type Template } from './engine'
import { PHOTO_STEPS, galerieAutorisee, requiredKeys, stepsFor } from '../dossiers/photoSteps'
import type { Dossier } from '../dossiers/types'

const tpl = tech as unknown as Template
const dossier = (cam: 'oui' | 'non' = 'non') => ({ statut: 'Avant pose', equipements: { camera_adas: cam }, sent_to_tech_at: 'x' }) as unknown as Dossier
const item = (step_key: string, o: Partial<Item> = {}): Item => ({ step_key, step_label: step_key, done: true, value: null, note: null, done_by: 'u', done_at: '', lat: null, lng: null, accuracy: null, ...o })
const steps = (phase: string) => tpl.phases.find((p) => p.key === phase)!.steps
const photosOf = (d: Dossier, ...phases: ('avant' | 'pendant' | 'apres')[]) => new Set(phases.flatMap((p) => requiredKeys(d.equipements ? d : dossier(), p)))
// réponses OK à tous les contrôles d'une phase
const answered = (phase: string, extra: Item[] = []): Item[] => [
  ...steps(phase).filter((s) => s.type === 'ctl').map((s) => item(s.key, { resultat: 'ok' })),
  ...steps(phase).filter((s) => s.type === 'check').map((s) => item(s.key)),
  ...extra]

describe('contrôle OK / KO / N.A.', () => {
  it('OK et N.A. valident ; KO exige sa photo ; sans réponse, rien', () => {
    expect(ctlDone(item('x', { resultat: 'ok' }))).toBe(true)
    expect(ctlDone(item('x', { resultat: 'na' }))).toBe(true)
    expect(ctlDone(item('x', { resultat: 'ko' }))).toBe(false)
    expect(ctlDone(item('x', { resultat: 'ko', photo_id: 'p1' }))).toBe(true)
    expect(ctlDone(undefined)).toBe(false)
    expect(ctlDone(item('x', { resultat: null }))).toBe(false)
  })
})

describe('modèle technicien AVANT / PENDANT / APRÈS', () => {
  it('trois phases dans l\'ordre, toutes les étapes ont un type connu', () => {
    expect(tpl.phases.map((p) => p.key)).toEqual(['av', 'pe', 'ap'])
    for (const p of tpl.phases) for (const s of p.steps) expect(['ctl', 'photo', 'ultrason', 'calibrage', 'check']).toContain(s.type)
  })
  it('rien du côté administration : ni garantie, ni accord, ni facture, ni paiement, ni cession', () => {
    const txt = JSON.stringify(tpl).toLowerCase()
    for (const mot of ['garantie', 'accord', 'factur', 'paiement', 'cession', 'devis', '€']) expect(txt).not.toContain(mot)
  })
  it('une phase ne s\'ouvre que quand la précédente est complète : les photos obligatoires bloquent', () => {
    const d = dossier()
    const sansPhotos = evaluate(tpl, d, answered('av'), new Set())
    expect(sansPhotos[0].complete).toBe(false); expect(sansPhotos[1].unlocked).toBe(false)
    expect(nextAction(sansPhotos)?.tab).toBe('Checklist')   // la photo se prend depuis la checklist
    const sansReponses = evaluate(tpl, d, [], photosOf(d, 'avant'))
    expect(sansReponses[0].complete).toBe(false); expect(sansReponses[1].unlocked).toBe(false)
    const ok = evaluate(tpl, d, answered('av'), photosOf(d, 'avant'))
    expect(ok[0].complete).toBe(true); expect(ok[1].unlocked).toBe(true); expect(ok[2].unlocked).toBe(false)
  })
  it('un KO sans photo bloque la phase ; avec photo il n\'empêche pas la suite', () => {
    const d = dossier(), ph = photosOf(d, 'avant')
    const base = answered('av').filter((i) => i.step_key !== 'av_fonctionne')
    expect(evaluate(tpl, d, [...base, item('av_fonctionne', { resultat: 'ko' })], ph)[0].complete).toBe(false)
    expect(evaluate(tpl, d, [...base, item('av_fonctionne', { resultat: 'ko', photo_id: 'p1' })], ph)[0].complete).toBe(true)
  })
  it('simplicité : 3 photos obligatoires au total (1 par phase) et 3 questions (1 par phase), caméra ADAS ou non', () => {
    for (const cam of ['non', 'oui'] as const) {
      const d = dossier(cam)
      expect(requiredKeys(d, 'avant')).toEqual(['av_dommage_zoom']); expect(requiredKeys(d, 'pendant')).toEqual(['pe_baie'])
      expect(requiredKeys(d, 'apres')).toEqual(['pe_baie', 'ap_finale'])   // « apres » comprend « pendant » (miroir du serveur)
    }
    expect(tpl.phases.map((p) => p.steps.filter((s) => s.type === 'photo' && s.required).length)).toEqual([1, 1, 1])
    expect(tpl.phases.map((p) => p.steps.filter((s) => s.type !== 'photo').length)).toEqual([1, 1, 1])
  })
  it('statut : la fin d\'une phase fait avancer vers « Pendant pose », « Après pose » puis « Posé »', () => {
    const d = dossier()
    const cible = (items: Item[], ph: Set<string>) => targetStatut(tpl, d, evaluate(tpl, d, items, ph))
    expect(cible([], new Set())).toBe('Avant pose')
    expect(cible(answered('av'), photosOf(d, 'avant'))).toBe('Pendant pose')
    expect(cible([...answered('av'), ...answered('pe')], photosOf(d, 'avant', 'pendant'))).toBe('Après pose')
  })
  it('l\'intervention est terminée quand AVANT, PENDANT et APRÈS sont complets (plus de calibrage ni de re-test séparé)', () => {
    const d = dossier('oui'), ph = photosOf(d, 'avant', 'apres')
    const all = [...answered('av'), ...answered('pe'), ...answered('ap')]
    expect(techDone(evaluate(tpl, d, all, ph))).toBe(true)
    expect(techDone(evaluate(tpl, d, all.filter((i) => i.step_key !== 'ap_tout_ok'), ph))).toBe(false)   // la question de la pose se répond OK ou KO
    expect(evaluate(tpl, d, [], new Set())[2].steps.some((s) => s.step.key === 'ap_calibrage_adas')).toBe(false)
  })
})

describe('ultrason et calibrage', () => {
  it('ultrason : photo de l\'écran OU attestation (case + nom)', () => {
    expect(ultrasonDone(undefined, new Set())).toBe(false)
    expect(ultrasonDone(undefined, new Set(['ap_ultrason']))).toBe(true)
    expect(ultrasonDone(item('ap_ultrason', { value: { attestation: true, nom: 'Karim' } }), new Set())).toBe(true)
    expect(ultrasonDone(item('ap_ultrason', { value: { attestation: true, nom: ' ' } }), new Set())).toBe(false)
    expect(ultrasonDone(item('ap_ultrason', { value: { attestation: false, nom: 'Karim' } }), new Set())).toBe(false)
  })
  it('calibrage ADAS : un des quatre choix', () => {
    for (const c of ['non_requis', 'realise', 'sous_traite', 'a_planifier']) expect(calibrageDone(item('c', { value: { statut: c } }))).toBe(true)
    expect(calibrageDone(item('c', { value: { statut: 'peut-etre' } }))).toBe(false); expect(calibrageDone(undefined)).toBe(false)
  })
})

describe('photos : une seule liste, des règles de capture', () => {
  it('chaque photo obligatoire a un numéro et un préfixe de phase cohérent (le serveur en déduit la phase)', () => {
    for (const s of PHOTO_STEPS.filter((x) => x.required && !x.who)) {
      expect(s.n, s.key).toBeGreaterThan(0)
      expect({ Avant: 'av_', Pendant: 'pe_', Après: 'ap_' }[s.phase as 'Avant']).toBe(s.key.slice(0, 3))
    }
    expect(new Set(PHOTO_STEPS.map((s) => s.key)).size).toBe(PHOTO_STEPS.length)
  })
  it('6 photos au maximum par intervention : 2 proposées par phase, une seule obligatoire', () => {
    for (const cam of ['non', 'oui'] as const) {
      const proposees = stepsFor(dossier(cam)).filter((s) => !s.who && ['Avant', 'Pendant', 'Après'].includes(s.phase))
      expect(proposees.length).toBeLessThanOrEqual(6)
      for (const ph of ['Avant', 'Pendant', 'Après']) { const l = proposees.filter((s) => s.phase === ph); expect(l.length, ph).toBe(2); expect(l.filter((s) => s.required).length, ph).toBe(1) }
    }
  })
  it('les anciennes prises de vue ne sont plus demandées mais restent visibles si une photo existe', () => {
    const d = dossier()
    expect(stepsFor(d).some((s) => s.key === 'av_carrosserie')).toBe(false)
    expect(stepsFor(d, ['av_carrosserie']).some((s) => s.key === 'av_carrosserie')).toBe(true)
  })
  it('galerie : jamais pour une photo obligatoire par défaut ; réglable dans le modèle', () => {
    expect((tpl.options?.galerie)).toBe('facultatives')
    expect(galerieAutorisee('facultatives', true)).toBe(false); expect(galerieAutorisee('facultatives', false)).toBe(true)
    expect(galerieAutorisee(undefined, true)).toBe(false)
    expect(galerieAutorisee('aucune', false)).toBe(false); expect(galerieAutorisee('toutes', true)).toBe(true)
  })
})
