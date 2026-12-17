import { describe, expect, it, vi } from 'vitest'
import { alerteChangement, creneauHeures, dateLongue, distanceKm, heuresDuCreneau, joursAvant, jugerMeteo, lireMeteo, messageAlerte, parisMaintenant, parkingsUtilisables, plusProches, prevuUrl, seuilsDe,
  smsLieu, SEUILS_DEFAUT, type HeureMeteo, type ParkingLite } from '../../supabase/functions/_shared/meteo'

const h = (heure: number, proba: number, mm = 0, temp: number | null = 12): HeureMeteo => ({ heure, proba, mm, temp, code: null })
const prevision = (heures: [number, number, number, number][]) => ({ hourly: { time: heures.map(([hh]) => `2026-11-03T${String(hh).padStart(2, '0')}:00`), precipitation_probability: heures.map((x) => x[1]), precipitation: heures.map((x) => x[2]), temperature_2m: heures.map((x) => x[3]), weather_code: heures.map(() => 3) } })

describe('seuils et dates', () => {
  it('valeurs par défaut quand le réglage manque ou est absurde', () => {
    expect(seuilsDe(null)).toEqual(SEUILS_DEFAUT)
    expect(seuilsDe({ seuilProba: 150, seuilMm: 'x', tempMin: 3 })).toEqual({ seuilProba: 40, seuilMm: 0.3, tempMin: 3 })
    expect(seuilsDe({ seuilProba: 20, seuilMm: 1, tempMin: 0 })).toEqual({ seuilProba: 20, seuilMm: 1, tempMin: 0 })
  })
  it('jours avant le rendez-vous (changement d’heure compris)', () => {
    expect(joursAvant('2026-11-03', '2026-11-03')).toBe(0)
    expect(joursAvant('2026-11-04', '2026-11-03')).toBe(1)
    expect(joursAvant('2026-11-18', '2026-11-03')).toBe(15)
    expect(joursAvant('2026-10-26', '2026-10-24')).toBe(2)   // nuit du 25 au 26 octobre : 25 h
    expect(joursAvant('2026-11-01', '2026-11-03')).toBe(-2)
  })
  it('heure de Paris : la tâche de 7 h et de 18 h suit l’heure d’été comme d’hiver', () => {
    expect(parisMaintenant(new Date('2026-10-27T05:30:00Z'))).toEqual({ date: '2026-10-27', heure: 6 })   // hiver : UTC+1
    expect(parisMaintenant(new Date('2026-07-14T05:30:00Z'))).toEqual({ date: '2026-07-14', heure: 7 })   // été : UTC+2
    expect(parisMaintenant(new Date('2026-07-14T22:30:00Z'))).toEqual({ date: '2026-07-15', heure: 0 })
  })
  it('créneau : heures saisies, sinon demi-journée', () => {
    expect(creneauHeures(null, '09:00:00', '12:00:00')).toEqual([9, 12])
    expect(creneauHeures(null, '09:30', '12:30')).toEqual([9, 13])
    expect(creneauHeures(null, '09:00', null)).toEqual([9, 12])
    expect(creneauHeures('Matin', null, null)).toEqual([8, 12])
    expect(creneauHeures('Après-midi', null, null)).toEqual([13, 18])
    expect(creneauHeures(null, null, null)).toEqual([8, 18])
  })
  it('date longue', () => expect(dateLongue('2026-11-03')).toBe('mardi 03/11'))
})

describe('verdict météo', () => {
  it('favorable : pluie max sous 40 % ET cumul sous 0,3 mm', () => {
    const r = jugerMeteo([h(9, 10), h(10, 39, 0.1), h(11, 5, 0.1)], SEUILS_DEFAUT, 2)
    expect(r).toMatchObject({ verdict: 'favorable', probaMax: 39, pluieMm: 0.2, froid: false })
  })
  it('pluie dès que l’un des deux seuils est atteint', () => {
    expect(jugerMeteo([h(9, 40)], SEUILS_DEFAUT, 2).verdict).toBe('pluie')
    expect(jugerMeteo([h(9, 10, 0.2), h(10, 10, 0.1)], SEUILS_DEFAUT, 2).verdict).toBe('pluie')   // 0,3 mm cumulés
    expect(jugerMeteo([h(9, 55, 0)], { ...SEUILS_DEFAUT, seuilProba: 60 }, 2).verdict).toBe('favorable')   // seuil réglable
  })
  it('trop tôt au-delà de 15 jours ou sans donnée', () => {
    expect(jugerMeteo([h(9, 90)], SEUILS_DEFAUT, 16).verdict).toBe('trop_tot')
    expect(jugerMeteo([h(9, 90)], SEUILS_DEFAUT, 15).verdict).toBe('pluie')
    expect(jugerMeteo([], SEUILS_DEFAUT, 2).verdict).toBe('trop_tot')
  })
  it('avertissement de froid sur la température minimale du créneau', () => {
    expect(jugerMeteo([h(9, 0, 0, 7), h(10, 0, 0, 4.5)], SEUILS_DEFAUT, 1)).toMatchObject({ froid: true, tempMin: 4.5, verdict: 'favorable' })
    expect(jugerMeteo([h(9, 0, 0, 5)], SEUILS_DEFAUT, 1).froid).toBe(false)
  })
  it('heures du créneau : début inclus, fin exclue, une heure au moins', () => {
    const j = prevision([[8, 0, 0, 10], [9, 50, 0, 10], [10, 0, 0, 10], [11, 0, 0, 10], [12, 90, 2, 10]])
    expect(heuresDuCreneau(j, 9, 12).map((x) => x.heure)).toEqual([9, 10, 11])
    expect(heuresDuCreneau(j, 9, 9).map((x) => x.heure)).toEqual([9])
    expect(heuresDuCreneau({}, 9, 12)).toEqual([])
  })
  it('alerte seulement quand le verdict bascule', () => {
    expect(alerteChangement('favorable', 'pluie')).toBe('pluie')
    expect(alerteChangement('pluie', 'favorable')).toBe('favorable')
    expect(alerteChangement(null, 'pluie')).toBe('pluie')
    expect(alerteChangement(null, 'favorable')).toBeNull()
    expect(alerteChangement('pluie', 'pluie')).toBeNull()
    expect(alerteChangement('trop_tot', 'favorable')).toBeNull()
    expect(alerteChangement('favorable', 'trop_tot')).toBeNull()
  })
})

describe('appel Open-Meteo et cache d’une heure', () => {
  it('une seule requête pour le même lieu (arrondi à 0,01°) et la même date, URL conforme', async () => {
    const f = vi.fn(async () => ({ ok: true, status: 200, json: async () => prevision([[9, 10, 0, 8], [10, 20, 0, 9]]) }) as unknown as Response)
    const cache = new Map<string, { t: number; json: unknown }>()
    const a = await lireMeteo(48.8566, 2.3522, '2026-11-03', 9, 11, SEUILS_DEFAUT, '2026-11-01', cache, f)
    const b = await lireMeteo(48.8571, 2.3524, '2026-11-03', 9, 11, SEUILS_DEFAUT, '2026-11-01', cache, f)
    expect(f).toHaveBeenCalledTimes(1)
    expect(a.verdict).toBe('favorable'); expect(b.probaMax).toBe(20)
    const url = (f.mock.calls[0] as unknown as [string])[0]
    expect(url).toBe(prevuUrl(48.86, 2.35, '2026-11-03'))
    expect(url).toContain('hourly=precipitation_probability,precipitation,temperature_2m,weather_code')
    expect(url).toContain('timezone=Europe%2FParis')
  })
  it('au-delà de 15 jours : aucune requête', async () => {
    const f = vi.fn()
    const r = await lireMeteo(48.8, 2.3, '2026-12-01', 9, 12, SEUILS_DEFAUT, '2026-11-03', undefined, f as unknown as typeof fetch)
    expect(r.verdict).toBe('trop_tot'); expect(f).not.toHaveBeenCalled()
  })
  it('une réponse en erreur remonte', async () => {
    const f = async () => ({ ok: false, status: 500, json: async () => ({}) }) as unknown as Response
    await expect(lireMeteo(48.8, 2.3, '2026-11-03', 9, 12, SEUILS_DEFAUT, '2026-11-03', undefined, f)).rejects.toThrow(/indisponible/)
  })
})

const P = (nom: string, lat: number, lon: number, statut = 'osm', hauteur_cm: number | null = null): ParkingLite => ({ nom, lat, lon, statut, hauteur_cm })
describe('parkings', () => {
  const liste = [P('Loin', 48.9, 2.5), P('Proche', 48.857, 2.353, 'confirme', 210), P('Bas', 48.8575, 2.3525, 'confirme', 180), P('KO', 48.8566, 2.3522, 'ko'), P('Inconnu', 48.86, 2.36, 'a_verifier', null), P('Terrain', 48.87, 2.34, 'terrain', 250)]
  it('jamais les « ko » ; hauteur connue inférieure au véhicule exclue, hauteur inconnue gardée', () => {
    expect(parkingsUtilisables(liste).map((p) => p.nom)).not.toContain('KO')
    const ok = parkingsUtilisables(liste, { hauteurM: 2.0 }).map((p) => p.nom)
    expect(ok).not.toContain('Bas'); expect(ok).toContain('Inconnu'); expect(ok).toContain('Proche')
  })
  it('option « confirmés seulement » : confirmé ou validé sur place', () => {
    expect(parkingsUtilisables(liste, { confirmesSeulement: true }).map((p) => p.nom).sort()).toEqual(['Bas', 'Proche', 'Terrain'])
  })
  it('les plus proches d’abord, distance routière estimée (× 1,3)', () => {
    const r = plusProches(48.8566, 2.3522, parkingsUtilisables(liste), 3)
    expect(r.map((p) => p.nom)).toEqual(['Proche', 'Bas', 'Inconnu'])
    expect(r[0]!.km).toBeLessThan(r[2]!.km)
    expect(distanceKm(48.8566, 2.3522, 48.8566, 2.3522)).toBe(0)
    expect(distanceKm(48.8566, 2.3522, 48.9, 2.5)).toBeGreaterThan(10)
  })
})

describe('messages', () => {
  it('SMS du lieu : date, heures, lieu ; version parking couvert', () => {
    const m = smsLieu({ prenom: 'Jean', date: '2026-11-03', debut: '09:00', fin: '12:00', lieu: 'Parking Indigo République, Paris', parking: true })
    expect(m).toContain('Jean'); expect(m).toContain('mardi 03/11'); expect(m).toContain('9h'); expect(m).toContain('12h'); expect(m).toContain('Parking Indigo République'); expect(m).toContain('abri de la pluie')
    expect(m.length).toBeLessThanOrEqual(300)
    expect(smsLieu({ date: '2026-11-03', lieu: '12 rue X', parking: false })).toContain('Lieu : 12 rue X')
  })
  it('alerte : pluie avec parkings proposés, retour à l’adresse du client quand le temps redevient favorable', () => {
    const a = messageAlerte({ numero: 'EPB-1', plaque: null, date: '2026-11-03', sens: 'pluie', probaMax: 70, pluieMm: 1.2, parkings: ['A (Paris, 1 km)', 'B (Paris, 2 km)'] })
    expect(a).toContain('pluie probable'); expect(a).toContain('A (Paris, 1 km) ; B (Paris, 2 km)')
    const b = messageAlerte({ numero: 'EPB-1', plaque: null, date: '2026-11-03', sens: 'favorable', probaMax: 10, pluieMm: 0, parkings: [], parkingActuel: 'Parking X' })
    expect(b).toContain('redevenu favorable'); expect(b).toContain('revenir à l\'adresse du client')
  })
})
