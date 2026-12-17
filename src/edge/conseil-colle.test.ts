import { describe, expect, it } from 'vitest'
import { conseiller, heureLiberation, meteoDuCreneau, messageClient, reglagesDe, type Colle } from '../../supabase/functions/_shared/conseil-colle'

const C = (o: Partial<Colle> & { id: string; nom: string }): Colle => ({ type: 'mono', temp_min: 5, temp_max: 35, liberation_min: 60, application: 'froid', prise_acceleree: false, vitrage_lourd: false, standard: false, ...o })
const std = C({ id: 's', nom: 'Standard', standard: true, temp_min: 5 })
const rapide = C({ id: 'r', nom: 'Rapide', prise_acceleree: true, temp_min: 0, liberation_min: 45 })
const bi = C({ id: 'b', nom: 'Bi', type: 'bi', temp_min: -10, liberation_min: 30 })
const lourd = C({ id: 'l', nom: 'Lourd', vitrage_lourd: true, temp_min: 5, liberation_min: 120 })
const meteo = (temp: number, o: Partial<{ probaPluie: number; pluieMm: number; humidite: number; vent: number }> = {}) => ({ temp, tempMax: temp + 2, humidite: 60, probaPluie: 0, pluieMm: 0, vent: 10, ...o })

describe('conseil météo du technicien', () => {
  it('10 °C et plus, sec : la colle standard, délai normal', () => {
    const c = conseiller({ meteo: meteo(14), colles: [std, rapide, bi] })
    expect(c.niveau).toBe('normal'); expect(c.conseillee?.id).toBe('s'); expect(c.plutotQue).toBeNull(); expect(c.immobilisationMin).toBe(180)   // jamais moins de 3 h
    expect(c.pluie).toBe(false)
  })
  it('entre 5 et 10 °C : prise accélérée plutôt que la standard, délai allongé pour une mono', () => {
    const c = conseiller({ meteo: meteo(7), colles: [std, rapide] })
    expect(c.conseillee?.id).toBe('r'); expect(c.plutotQue?.id).toBe('s')
    expect(c.phrase).toBe('Vu la météo, il serait préférable d’utiliser Rapide plutôt que Standard.')
    expect(c.immobilisationMin).toBe(180)   // 45 × 1,5 = 68 min, relevé au minimum de 3 h
    expect(conseiller({ meteo: meteo(7), colles: [std, C({ id: 'r2', nom: 'Lente', prise_acceleree: true, temp_min: 0, liberation_min: 150 })] }).immobilisationMin).toBe(225)   // 150 × 1,5
  })
  it('moins de 5 °C : bi-composant en priorité, colles hors plage signalées', () => {
    const c = conseiller({ meteo: meteo(2), colles: [std, rapide, bi] })
    expect(c.conseillee?.id).toBe('b'); expect(c.immobilisationMin).toBe(180)
    expect(c.horsPlage.map((x) => x.nom)).toEqual(['Standard'])
    expect(c.precautions.join(' ')).toMatch(/cartouches au chaud/)
  })
  it('pluie prévue : abri ou report, baie sèche', () => {
    const c = conseiller({ meteo: meteo(15, { probaPluie: 70 }), colles: [std] })
    expect(c.pluie).toBe(true); expect(c.precautions[0]).toMatch(/abri.*report.*secs/)
  })
  it('grand vitrage : colle vitrage lourd et adhésifs 24 h', () => {
    const c = conseiller({ meteo: meteo(15), colles: [std, lourd], grandVitrage: true })
    expect(c.conseillee?.id).toBe('l'); expect(c.precautions.join(' ')).toMatch(/adhésifs pendant 24 h/)
  })
  it('catalogue vide ou météo indisponible : un conseil quand même, jamais de blocage', () => {
    expect(conseiller({ meteo: meteo(2), colles: [] }).phrase).toMatch(/bi-composant/)
    expect(conseiller({ meteo: meteo(2), colles: [] }).immobilisationMin).toBe(180)
    expect(conseiller({ meteo: meteo(15), colles: [std] }).precautions.join(' ')).toMatch(/Karcher/)
    const c = conseiller({ meteo: null, colles: [std] })
    expect(c.niveau).toBe('inconnu'); expect(c.conseillee?.id).toBe('s')
  })
  it('seuils réglables par l’administrateur', () => {
    expect(conseiller({ meteo: meteo(11), colles: [std, rapide], reglages: reglagesDe({ frais: 12 }) }).niveau).toBe('frais')
  })
  it('lecture Open-Meteo du créneau', () => {
    const json = { hourly: { time: ['2026-12-10T08:00', '2026-12-10T09:00', '2026-12-10T10:00', '2026-12-10T11:00'], temperature_2m: [3, 4, 6, 8], relative_humidity_2m: [90, 85, 80, 70], precipitation_probability: [10, 50, 20, 0], precipitation: [0, 0.4, 0.1, 0], wind_speed_10m: [5, 12, 20, 8] } }
    expect(meteoDuCreneau(json, 9, 11)).toEqual({ temp: 4, tempMax: 6, humidite: 85, probaPluie: 50, pluieMm: 0.5, vent: 20 })
    expect(meteoDuCreneau({}, 9, 11)).toBeNull()
  })
  it('heure de libération et message au client', () => {
    const fin = new Date('2026-12-10T10:30:00+01:00'), lib = heureLiberation(fin, 180)
    const t = messageClient({ prenom: 'Ulrich', liberation: lib, aujourdhui: fin })
    expect(t).toMatch(/^Bonjour Ulrich, votre pare-brise est posé\. Vous pouvez reprendre la route aujourd’hui à partir de 13 h 30\./)
    expect(t).toMatch(/Karcher/)
  })
})
