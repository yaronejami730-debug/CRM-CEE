import { describe, expect, it } from 'vitest'
import { champsRdvConfirme, classer, colle, debutCalibrage, debutPosePourCalib, enTeteRdv, etatCreneau, heureSouhait, libelle, pourCalibreur, pourTechnicien, questions, RAZ_CALIB, RAZ_TECH, relancesDues, type Creneau } from '../../supabase/functions/_shared/moteur-rdv'

const now = new Date('2026-12-10T08:00:00+01:00')
const C = (o: Partial<Creneau> & { id: string; debut_pose: string }): Creneau => {
  const calibrage = o.calibrage ?? true, duree = o.duree_pose_min ?? 90
  return { calibrage, duree_pose_min: duree, debut_calib: calibrage ? debutCalibrage(new Date(o.debut_pose), duree).toISOString() : null, source: 'client', client_ok: true, tech_ok: null, calib_ok: null, ...o }
}

describe('moteur de rendez-vous : pose puis calibrage collés', () => {
  it('le calibrage commence à la minute où la pose finit', () => {
    const c = C({ id: 'a', debut_pose: '2026-12-15T09:00:00+01:00' })
    expect(c.debut_calib).toBe(new Date('2026-12-15T10:30:00+01:00').toISOString())
    expect(colle(c)).toBe(true)
    expect(colle({ ...c, debut_calib: new Date('2026-12-15T10:00:00+01:00').toISOString() })).toBe(false)   // avant la fin de la pose
    expect(colle({ ...c, debut_calib: new Date('2026-12-15T11:31:00+01:00').toISOString() })).toBe(false)   // plus d'une heure après
  })
  it('15/12/2026 : tampon entre la fin de la pose et le calibrage (calibreur saisi à la main)', () => {
    const d = new Date('2026-12-15T09:00:00+01:00')
    expect(debutCalibrage(d, 90, 20).toISOString()).toBe(new Date('2026-12-15T10:50:00+01:00').toISOString())
    expect(debutPosePourCalib(new Date('2026-12-15T10:50:00+01:00'), 90, 20).toISOString()).toBe(d.toISOString())
    const c = C({ id: 't', debut_pose: d.toISOString(), debut_calib: debutCalibrage(d, 90, 20).toISOString() })
    expect(colle(c)).toBe(true)
    expect(libelle(c)).toContain('pose 09 h 00 → 10 h 30 · calibrage 10 h 50')
    expect(champsRdvConfirme(c).heure_fin_intervention).toBe('10:30:00')
  })
  it('accord seulement si les trois ont dit oui ET que c’est collé', () => {
    const c = C({ id: 'a', debut_pose: '2026-12-15T09:00:00+01:00', tech_ok: true, calib_ok: true })
    expect(etatCreneau(c).accord).toBe(true)
    expect(etatCreneau({ ...c, debut_calib: new Date('2026-12-15T13:00:00+01:00').toISOString() }).accord).toBe(false)
    expect(etatCreneau({ ...c, calib_ok: null }).manquent).toEqual(['calib'])
    expect(etatCreneau({ ...c, client_ok: null, calibrage: false }).requis).toBe(2)
  })
  it('avec calibrage : le calibreur d’abord, puis le technicien sur ce que le calibreur a accepté', () => {
    const a = C({ id: 'a', debut_pose: '2026-12-15T09:00:00+01:00' })
    const b = C({ id: 'b', debut_pose: '2026-12-16T14:00:00+01:00', calib_ok: true })
    const x = C({ id: 'x', debut_pose: '2026-12-17T09:00:00+01:00', calib_ok: false })
    expect(questions([a, b, x], now)).toEqual([{ creneau: 'b', partie: 'tech' }, { creneau: 'a', partie: 'calib' }])
    expect(pourTechnicien([a, b, x], now).map((c) => [c.id, c.recommande])).toEqual([['b', true]])
    expect(pourCalibreur([a, b, x], now).map((c) => c.id)).toEqual(['b', 'a'])
  })
  it('créneau proposé par le technicien : on interroge le calibreur ; sans calibrage, le technicien seul', () => {
    const t = C({ id: 't', debut_pose: '2026-12-18T09:00:00+01:00', source: 'technicien', tech_ok: true, client_ok: null })
    expect(questions([t], now)).toEqual([{ creneau: 't', partie: 'calib' }])
    const s = C({ id: 's', debut_pose: '2026-12-18T09:00:00+01:00', calibrage: false })
    expect(questions([s], now)).toEqual([{ creneau: 's', partie: 'tech' }])
  })
  it('les plus proches de l’accord d’abord ; refusés, passés, annulés écartés ; jamais deux fois la même question', () => {
    const p = C({ id: 'p', debut_pose: '2026-12-09T09:00:00+01:00' })
    const r = C({ id: 'r', debut_pose: '2026-12-20T09:00:00+01:00', tech_ok: true, calib_ok: true })
    const q = C({ id: 'q', debut_pose: '2026-12-15T09:00:00+01:00', calib_demande_at: '2026-12-10T07:00:00Z' })
    expect(classer([p, q, r], now).map((c) => c.id)).toEqual(['r', 'q'])
    expect(questions([q], now)).toEqual([])
  })
  it('souhaits de la cliente et libellé', () => {
    expect(heureSouhait('matin')).toBe('09:00'); expect(heureSouhait('apres_midi')).toBe('14:00'); expect(heureSouhait('10:15')).toBe('10:15'); expect(heureSouhait('25:00')).toBeNull()
    expect(libelle(C({ id: 'a', debut_pose: '2026-12-15T09:00:00+01:00' }))).toBe('mardi 15 décembre · pose 09 h 00 → 10 h 30 · calibrage 10 h 30')
  })
})

// 10/12/2026 : rendez-vous confirmé écrit en heure de Paris et affiché en haut du dossier
describe('rendez-vous confirmé : dossier et haut du dossier', () => {
  it('Confirmer écrit la date et les heures de Paris (pas la date UTC)', () => {
    expect(champsRdvConfirme({ debut_pose: '2026-12-15T10:00:00+01:00', duree_pose_min: 90 }))
      .toEqual({ date_intervention: '2026-12-15', heure_intervention: '10:00:00', heure_fin_intervention: '11:30:00', tech_rdv_notifie: '2026-12-15 10:00' })
    // 00 h 30 à Paris = 23 h 30 UTC la veille : la date reste celle de Paris
    expect(champsRdvConfirme({ debut_pose: '2026-12-14T23:30:00Z', duree_pose_min: 60 })).toMatchObject({ date_intervention: '2026-12-15', heure_intervention: '00:30:00', heure_fin_intervention: '01:30:00' })
    // heure d'été : 9 h à Paris = 7 h UTC
    expect(champsRdvConfirme({ debut_pose: '2026-07-01T07:00:00Z', duree_pose_min: 90 })).toMatchObject({ date_intervention: '2026-07-01', heure_intervention: '09:00:00', heure_fin_intervention: '10:30:00' })
  })
  it('haut du dossier : pose, calibrage collé, confirmé par la saisie ou le bureau', () => {
    const conf = { ...C({ id: 'a', debut_pose: '2026-12-15T10:00:00+01:00' }), confirme_par: 'Saisie' }
    expect(enTeteRdv({ date_intervention: '2026-12-15', heure_intervention: '10:00:00', heure_fin_intervention: '11:30:00' }, conf, { nom: 'Speed Adas', requis: true }, now))
      .toEqual({ type: 'rdv', pose: 'mardi 15 décembre, 10 h 00 → 11 h 30', calib: '11 h 30 (Speed Adas)', par: 'Confirmé par la saisie', passe: false, quand: null })
    expect(enTeteRdv({ date_intervention: '2026-12-15', heure_intervention: '10:00:00' }, { ...conf, confirme_par: 'Bureau' }, null, now))
      .toMatchObject({ pose: 'mardi 15 décembre, 10 h 00 → 11 h 30', calib: '11 h 30', par: 'Confirmé par le bureau' })
  })
  it('pose de demain : marquée « demain », même tard le soir (heure de Paris)', () => {
    const tard = new Date('2026-12-10T23:30:00+01:00')   // = 22 h 30 UTC
    expect(enTeteRdv({ date_intervention: '2026-12-11', heure_intervention: '09:00:00' }, null, null, tard)).toMatchObject({ quand: 'demain', calib: null, par: null })
    const nuit = new Date('2026-12-11T00:30:00+01:00')   // = 23 h 30 UTC le 10 : c'est déjà le 11 à Paris
    expect(enTeteRdv({ date_intervention: '2026-12-11', heure_intervention: '09:00:00' }, null, null, nuit)).toMatchObject({ quand: 'aujourd’hui', passe: false })
    expect(enTeteRdv({ date_intervention: '2026-12-09' }, null, null, now)).toMatchObject({ pose: 'mercredi 9 décembre', passe: true })
  })
  it('date fixée autrement ensuite : l’ancien créneau confirmé n’est plus cité', () => {
    const conf = { ...C({ id: 'a', debut_pose: '2026-12-15T10:00:00+01:00' }), confirme_par: 'Bureau' }
    expect(enTeteRdv({ date_intervention: '2026-12-16', heure_intervention: '14:00:00' }, conf, null, now)).toMatchObject({ pose: 'mercredi 16 décembre, 14 h 00', calib: null, par: null })
    expect(enTeteRdv({ date_intervention: '2026-12-16', heure_intervention: '14:00:00' }, conf, { prevu_at: '2026-12-16T15:30:00+01:00', nom: 'Speed Adas' }, now)).toMatchObject({ calib: '15 h 30 (Speed Adas)' })
  })
  it('« en cours de recherche » tant que rien n’est confirmé', () => {
    expect(enTeteRdv({ date_intervention: null, rdv_moteur_at: '2026-12-10T08:00:00Z' })).toEqual({ type: 'recherche' })
    expect(enTeteRdv({ date_intervention: null, rdv_moteur_at: '2026-12-10T08:00:00Z', pose_suspendue_at: '2026-12-10T09:00:00Z' })).toBeNull()
    expect(enTeteRdv({ date_intervention: null })).toBeNull()
  })
})

// 10/12/2026 (audit) : calibrage un autre jour que la pose, changement de personne, une seule relance
describe('audit du 10/12/2026', () => {
  it('calibrage fixé un autre jour : ce jour et cette heure, jamais la fin de la pose', () => {
    const d = { date_intervention: '2026-12-15', heure_intervention: '10:00:00', heure_fin_intervention: '11:30:00' }
    expect(enTeteRdv(d, null, { prevu_at: '2026-12-16T09:00:00+01:00', nom: 'Speed Adas', requis: true }, now)).toMatchObject({ calib: 'mercredi 16 décembre, 9 h 00 (Speed Adas)' })
    expect(enTeteRdv({ date_intervention: '2026-12-15', heure_intervention: '10:00:00' }, null, { prevu_at: '2026-12-16T09:00:00+01:00', requis: true }, now)).toMatchObject({ calib: 'mercredi 16 décembre, 9 h 00' })
    // sans date du calibreur : la fin de la pose, comme avant
    expect(enTeteRdv(d, null, { requis: true }, now)).toMatchObject({ calib: '11 h 30' })
  })
  it('changement de technicien / calibreur : toutes ses réponses sont effacées', () => {
    expect(RAZ_TECH).toEqual({ tech_ok: null, tech_rep_at: null, tech_demande_at: null, relance_at: null, accord_notifie_at: null })
    expect(Object.keys(RAZ_CALIB)).toEqual(expect.arrayContaining(['calib_ok', 'calib_demande_at', 'calib_jeton', 'calib_rep_par', 'relance_at']))
    // après remise à zéro, le nouveau technicien est interrogé tout de suite
    const c = C({ id: 'a', debut_pose: '2026-12-15T09:00:00+01:00', calibrage: false, tech_ok: true, tech_demande_at: '2026-12-09T08:00:00Z' })
    expect(questions([c], now)).toEqual([])
    expect(questions([{ ...c, ...RAZ_TECH }], now)).toEqual([{ creneau: 'a', partie: 'tech' }])
  })
  it('relance : seulement les créneaux dus et jamais deux fois', () => {
    const lim = new Date('2026-12-10T05:00:00+01:00')
    const x = { ...C({ id: 'x', debut_pose: '2026-12-15T09:00:00+01:00', calib_demande_at: '2026-12-10T01:00:00Z' }), relance_at: null }
    const dejaRelance = { ...C({ id: 'y', debut_pose: '2026-12-16T09:00:00+01:00', calib_demande_at: '2026-12-10T01:00:00Z' }), relance_at: '2026-12-10T03:00:00Z' }
    const tropRecent = { ...C({ id: 'z', debut_pose: '2026-12-17T09:00:00+01:00', calib_demande_at: '2026-12-10T06:30:00Z' }), relance_at: null }
    // refusé par la cliente : dû quand même (il reçoit relance_at et sort de la tâche), mais jamais redemandé
    const refuse = { ...C({ id: 'r', debut_pose: '2026-12-18T09:00:00+01:00', client_ok: false, calib_ok: true, tech_demande_at: '2026-12-10T01:00:00Z' }), relance_at: null }
    const r = relancesDues([x, dejaRelance, tropRecent, refuse], lim)
    expect(r.dus).toEqual(['x', 'r'])
    expect(questions(r.creneaux, now)).toEqual([{ creneau: 'x', partie: 'calib' }])
    // « Relancer » du bureau : relance_at ignoré, mais toujours rien de trop récent
    expect(relancesDues([x, dejaRelance, tropRecent], lim, true).dus).toEqual(['x', 'y'])
  })
})
