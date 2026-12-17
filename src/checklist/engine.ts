import { STATUTS_DOSSIER, statutIndex, type Dossier, type StatutDossier } from '../dossiers/types'
import { apercuPhases } from './apercu'
import { PHOTO_STEPS, stepsFor, type GalerieMode, type PhotoStep } from '../dossiers/photoSteps'

// ctl = contrôle OK / KO / N.A. (+ commentaire + photo) · ultrason = attestation ou photo de l'écran · calibrage = non requis / réalisé / sous-traité / à planifier
export type StepType = 'check' | 'photo' | 'sign' | 'file' | 'input' | 'info' | 'ctl' | 'ultrason' | 'calibrage'
export interface CStep {
  key: string; label: string; type: StepType; required?: boolean
  when?: 'camera'; photoKeys?: string[]; photoGroup?: 'Avant' | 'Pendant' | 'Après'
  autoField?: keyof Dossier; noteOk?: boolean; input?: 'payment'; alert?: 'declaration_tardive'; docKind?: string
  /** Consigne au technicien (à faire / pourquoi) ; sinon celle de consignes.tsx */
  help?: string; why?: string
  /** « ouinon » : la question appelle Oui / Non (Non = défaut, photo obligatoire) au lieu de Fonctionne / Défaillant / Absent */
  answers?: 'ouinon' | 'okko'
  /** Présentée avec les autres contrôles « compacts » de la phase, en une seule liste (OK / KO sur chaque ligne) */
  compact?: boolean
  afterTech?: boolean // étape faite APRÈS le départ du technicien (ex. rapport du calibreur)
}
export interface CPhase { key: string; title: string; steps: CStep[] }
export interface StatusRule { statut: StatutDossier; steps?: string[]; phases?: string[]; fields?: (keyof Dossier)[] }
export type { GalerieMode }
/** `galerie` : import depuis la galerie du téléphone. Jamais pour les photos obligatoires sauf réglage « toutes ». */
export interface TemplateOptions { galerie?: GalerieMode }
export interface Template { phases: CPhase[]; statusRules: StatusRule[]; options?: TemplateOptions; version?: number; mode?: 'technicien' }

export interface Item {
  step_key: string; step_label: string; done: boolean; value: Record<string, unknown> | null; note: string | null
  done_by: string | null; done_at: string; lat: number | null; lng: number | null; accuracy: number | null
  /** ok / ko / na ; null + done = validé avant le lot 0 (équivaut à ok). Le commentaire est la colonne `note`. */
  resultat?: 'ok' | 'ko' | 'na' | null; photo_id?: string | null
}

/** Une prise de vue demandée par une étape « photos » : ce qu'on attend, et si elle est faite */
export interface PhotoLine { key: string; n?: number; label: string; guide: string; frame: PhotoStep['frame']; required: boolean; done: boolean; phase: 'avant' | 'pendant' | 'apres' }
export interface StepState { step: CStep; applicable: boolean; done: boolean; item?: Item; auto: boolean; missing?: string; photos?: PhotoLine[] }
export interface PhaseState { phase: CPhase; unlocked: boolean; complete: boolean; steps: StepState[]; done: number; total: number }

// Si le modèle de la base n'a pas de docKind, on déduit du key de l'étape
const DEFAULT_DOC: Record<string, string> = { p1_garantie: 'attestation_garantie', p1_accord: 'accord', p2_cession: 'cession', p2_ordre: 'ordre', p2_devis: 'devis', p4_calibrage: 'rapport_calibrage', p5_notif: 'preuve_notif' }
const AFTER_TECH = new Set(['p4_calibrage'])
// Un contrôle est fait quand le technicien a répondu. KO (défaut préexistant) exige sa photo ; il ne bloque pas la suite du chantier.
export const ctlDone = (i?: Pick<Item, 'resultat' | 'photo_id'>) => i?.resultat === 'ok' || i?.resultat === 'na' || (i?.resultat === 'ko' && !!i.photo_id)
// Ultrason : photo de l'écran de mesure OU attestation (case cochée + nom ; l'heure est celle du serveur)
export const ultrasonDone = (i: Pick<Item, 'value'> | undefined, photoKeys: Set<string>) =>
  photoKeys.has('ap_ultrason') || (i?.value?.attestation === true && String(i.value.nom ?? '').trim().length >= 2)
export const CALIBRAGE_CHOIX = ['non_requis', 'realise', 'sous_traite', 'a_planifier'] as const
export const calibrageDone = (i?: Pick<Item, 'value'>) => (CALIBRAGE_CHOIX as readonly unknown[]).includes(i?.value?.statut)
const filled = (v: unknown) => v !== null && v !== undefined && v !== ''
// Contrôles d'équipement masqués quand la fiche dossier dit « Non » (le modèle de la base n'a pas de `when` : on déduit de la clé de l'étape)
const EQUIP_DE_L_ETAPE: Record<string, string> = {
  av_adas: 'camera_adas', av_pluie: 'capteur_pluie', ap_retest_capteurs: 'capteur_pluie',
  av_chauffant: 'chauffant', ap_retest_degivrage: 'chauffant', av_hud: 'hud', ap_retest_hud: 'hud',
}
const applicable = (s: CStep, d: Dossier) => {
  const equip = EQUIP_DE_L_ETAPE[s.key]
  if (equip && d.equipements?.[equip] === 'non') return false
  return !s.when || (s.when === 'camera' && d.equipements?.camera_adas === 'oui')
}

export function evaluate(tpl: Template, d: Dossier, items: Item[], photoKeys: Set<string>, docKinds: Set<string> = new Set()) {
  const byKey = new Map(items.map((i) => [i.step_key, i]))
  const phases: PhaseState[] = []
  let prevComplete = true
  for (const phase of tpl.phases) {
    const steps: StepState[] = phase.steps.map((step) => {
      const item = byKey.get(step.key)
      const ok = applicable(step, d)
      let done = false, auto = false, missing: string | undefined
      if (step.type === 'info') done = true
      else if (step.type === 'ctl') done = ctlDone(item)
      else if (step.type === 'ultrason') done = ultrasonDone(item, photoKeys)
      else if (step.type === 'calibrage') done = calibrageDone(item)
      else if (step.key === 'p4_calibrage') done = d.calibration_status === 'calibre'
      else if (step.photoGroup) {
        const need = stepsFor(d).filter((p) => p.phase === step.photoGroup && p.required)
        const lack = need.filter((p) => !photoKeys.has(p.key))
        done = lack.length === 0; auto = true
        missing = lack[0] ? `Prendre la photo : ${lack[0].label}` : undefined
      } else if (step.autoField && filled(d[step.autoField])) { done = true; auto = true }
      else if (step.photoKeys && step.photoKeys.every((k) => photoKeys.has(k))) { done = true; auto = true }
      else if ((step.docKind ?? DEFAULT_DOC[step.key]) && docKinds.has((step.docKind ?? DEFAULT_DOC[step.key])!)) { done = true; auto = true }
      else if (step.type === 'file' && step.noteOk && filled(item?.note)) done = true
      else done = !!item?.done
      if (!missing && step.photoKeys && !done) {
        const k = step.photoKeys.find((x) => !photoKeys.has(x))
        const ps = PHOTO_STEPS.find((p) => p.key === k)
        if (ps) missing = `Prendre la photo : ${ps.label}`
      }
      // Photos à prendre directement depuis l'étape (le technicien ne quitte pas la checklist)
      const lines = (list: PhotoStep[]): PhotoLine[] => list.filter((p) => !p.who).map((p) => ({ key: p.key, n: p.n || undefined, label: p.label, guide: p.guide, frame: p.frame, required: p.required, done: photoKeys.has(p.key),
        phase: p.phase === 'Avant' ? 'avant' : p.phase === 'Pendant' ? 'pendant' : 'apres' }))
      const photos = step.photoGroup ? lines(stepsFor(d, photoKeys).filter((p) => p.phase === step.photoGroup))
        : step.photoKeys && step.type === 'photo' ? lines(step.photoKeys.map((k) => PHOTO_STEPS.find((p) => p.key === k)).filter((p): p is PhotoStep => !!p)) : undefined
      return { step, applicable: ok, done: ok ? done : true, item, auto, missing, photos }
    })
    const req = steps.filter((s) => s.applicable && s.step.required)
    const unlocked: boolean = prevComplete || apercuPhases()
    const complete: boolean = unlocked && req.every((s) => s.done)
    phases.push({ phase, unlocked, complete, steps,
      done: steps.filter((s) => s.applicable && s.done && s.step.type !== 'info').length,
      total: steps.filter((s) => s.applicable && s.step.type !== 'info').length })
    prevComplete = complete
  }
  return phases
}

export function targetStatut(tpl: Template, d: Dossier, phases: PhaseState[]): StatutDossier {
  const doneStep = (k: string) => phases.flatMap((p) => p.steps).some((s) => s.step.key === k && s.done && s.applicable)
  const phaseDone = (k: string) => phases.find((p) => p.phase.key === k)?.complete ?? false
  if (d.statut === 'Annulé') return d.statut   // un dossier annulé n'avance plus
  let best = 0
  for (const r of tpl.statusRules) {
    const ok = (r.steps ?? []).every(doneStep) && (r.phases ?? []).every(phaseDone) && (r.fields ?? []).every((f) => filled(d[f]))
    // les modèles enregistrés avant le lot 0 parlent encore de « En cours » : c'est « Avant pose »
    if (ok) best = Math.max(best, statutIndex(r.statut))
  }
  return STATUTS_DOSSIER[Math.max(best, statutIndex(d.statut))]
}

export function nextAction(phases: PhaseState[]): { text: string; tab: 'Checklist' | 'Photos' | 'Documents' } | null {
  for (const p of phases) {
    if (!p.unlocked) return null
    // les étapes qui dépendent d'un tiers après le technicien (rapport du calibreur) ne sont pas « à faire » pour lui
    const s = p.steps.find((x) => x.applicable && !x.done && x.step.required && !x.step.afterTech && !AFTER_TECH.has(x.step.key))
    if (s) {
      if (s.missing) return { text: s.missing, tab: 'Checklist' }   // la photo se prend dans la checklist : pas de changement d'onglet
      if (s.step.type === 'sign' || s.step.type === 'file') return { text: s.step.label, tab: 'Documents' }
      return { text: s.step.label, tab: 'Checklist' }
    }
    if (!p.complete) return null
  }
  return null
}

// Jours ouvrés (lun-ven, jours fériés non pris en compte) entre deux dates
export function businessDaysBetween(from: string, to: Date): number {
  const a = new Date(from); a.setHours(0, 0, 0, 0)
  const b = new Date(to); b.setHours(0, 0, 0, 0)
  let n = 0
  for (const c = new Date(a); c < b; c.setDate(c.getDate() + 1)) { const w = c.getDay(); if (w !== 0 && w !== 6) n++ }
  return n
}
export function declarationTardive(d: Dossier, now = new Date()): boolean {
  if (!d.date_sinistre) return false
  return businessDaysBetween(d.date_sinistre, d.date_declaration ? new Date(d.date_declaration) : now) > 5
}

/** Le technicien a terminé son travail : toutes les étapes obligatoires des phases 1 à 4 sont faites,
 *  sauf celles qui dépendent d'un tiers après lui (rapport de calibrage). La phase 5 (facturation) est celle de l'admin. */
export function techDone(phases: PhaseState[]): boolean {
  return phases.filter((p) => p.phase.key !== 'p5')
    .every((p) => p.steps.every((s) => !s.applicable || !s.step.required || s.step.afterTech || AFTER_TECH.has(s.step.key) || s.done))
}
export function techProgress(phases: PhaseState[]): { done: number; total: number } {
  const req = phases.filter((p) => p.phase.key !== 'p5').flatMap((p) => p.steps).filter((s) => s.applicable && s.step.required && !s.step.afterTech && !AFTER_TECH.has(s.step.key))
  return { done: req.filter((s) => s.done).length, total: req.length }
}
