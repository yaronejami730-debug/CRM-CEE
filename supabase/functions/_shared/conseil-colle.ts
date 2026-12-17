// Conseil météo du technicien (09/12/2026, SQL 146) : la météo du lieu et du créneau de la pose → la colle et les précautions proposées.
// C'est un CONSEIL : rien ne bloque l'intervention, le technicien choisit la colle qu'il veut (« Pourquoi ? » facultatif).
// Catalogue des colles et seuils saisis par l'administrateur (valeurs des fiches techniques des fabricants), jamais codés en dur ici.
// Pur, sans dépendance : importé par la fonction technicien et par le front (aperçu, CRM). Testé par vitest.

export interface Colle {
  id: string; nom: string; marque?: string | null
  type: 'mono' | 'bi'
  temp_min: number; temp_max: number
  /** temps de libération annoncé par la fiche (minutes, conditions normales) */
  liberation_min: number
  application: 'chaud' | 'froid'
  prise_acceleree: boolean; vitrage_lourd: boolean
  /** la colle de tous les jours */
  standard: boolean
  remarque?: string | null; actif?: boolean
}
export interface Reglages {
  /** sous ce seuil : froid (°C) */ froid: number
  /** sous ce seuil : frais (°C) */ frais: number
  /** coefficient du délai pour une mono-composant par temps frais / froid */ coefFrais: number; coefFroid: number
  /** pluie : probabilité (%) ou cumul (mm) à partir desquels on propose l'abri */ probaPluie: number; mmPluie: number
  /** humidité forte (%) */ humidite: number
  /** vent fort (km/h) */ vent: number
  /** chaleur forte (°C) */ chaud: number
  /** maintien par adhésifs (heures) */ adhesifsH: number
  /** immobilisation minimale annoncée au client, quelle que soit la colle (minutes) : 3 h (demande du propriétaire, 09/12/2026) */ immobilisationMinimum: number
}
export const REGLAGES_DEFAUT: Reglages = { froid: 5, frais: 10, coefFrais: 1.5, coefFroid: 2, probaPluie: 40, mmPluie: 0.3, humidite: 85, vent: 40, chaud: 30, adhesifsH: 24, immobilisationMinimum: 180 }
export function reglagesDe(v: unknown): Reglages {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>, r = { ...REGLAGES_DEFAUT }
  for (const k of Object.keys(REGLAGES_DEFAUT) as (keyof Reglages)[]) {
    const n = Number(o[k]); if (o[k] !== null && o[k] !== '' && Number.isFinite(n)) r[k] = n
  }
  return r
}

export interface MeteoPose {
  /** température la plus basse du créneau (°C) : c'est elle qui compte pour la prise */ temp: number | null
  tempMax: number | null
  humidite: number | null
  probaPluie: number | null; pluieMm: number | null
  vent: number | null
}
export const meteoPoseUrl = (lat: number, lon: number, date: string) =>
  `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}&hourly=temperature_2m,relative_humidity_2m,precipitation_probability,precipitation,wind_speed_10m&timezone=Europe%2FParis&start_date=${date}&end_date=${date}`

/** Réponse Open-Meteo → météo du créneau [debut, fin[ (heures de Paris). null : pas de données. */
export function meteoDuCreneau(json: unknown, debut: number, fin: number): MeteoPose | null {
  type H = { time?: string[]; temperature_2m?: (number | null)[]; relative_humidity_2m?: (number | null)[]; precipitation_probability?: (number | null)[]; precipitation?: (number | null)[]; wind_speed_10m?: (number | null)[] }
  const h = (json as { hourly?: H } | null)?.hourly
  if (!h?.time?.length) return null
  const last = Math.max(fin, debut + 1)
  const idx = h.time.map((t, i) => [Number(t.slice(11, 13)), i] as const).filter(([x]) => x >= debut && x < last).map(([, i]) => i)
  if (!idx.length) return null
  const v = (a: (number | null)[] | undefined) => idx.map((i) => a?.[i]).filter((x): x is number => typeof x === 'number')
  const t = v(h.temperature_2m), hu = v(h.relative_humidity_2m), p = v(h.precipitation_probability), mm = v(h.precipitation), w = v(h.wind_speed_10m)
  const r1 = (x: number) => Math.round(x * 10) / 10
  return {
    temp: t.length ? r1(Math.min(...t)) : null, tempMax: t.length ? r1(Math.max(...t)) : null,
    humidite: hu.length ? Math.round(Math.max(...hu)) : null,
    probaPluie: p.length ? Math.round(Math.max(...p)) : null, pluieMm: mm.length ? r1(mm.reduce((s, x) => s + x, 0)) : null,
    vent: w.length ? Math.round(Math.max(...w)) : null,
  }
}

export type Niveau = 'normal' | 'frais' | 'froid' | 'inconnu'
export interface Conseil {
  niveau: Niveau
  pluie: boolean
  conseillee: Colle | null
  plutotQue: Colle | null
  /** « Vu la météo, il serait préférable d'utiliser … plutôt que … » */
  phrase: string
  explication: string
  /** temps d'immobilisation à annoncer au client (minutes) ; null : selon la fiche de la colle */
  immobilisationMin: number | null
  precautions: string[]
  /** colles du catalogue dont la plage de température n'est pas respectée */
  horsPlage: { nom: string; raison: string }[]
}

export const niveauDe = (m: MeteoPose | null, r: Reglages): Niveau =>
  m?.temp == null ? 'inconnu' : m.temp < r.froid ? 'froid' : m.temp < r.frais ? 'frais' : 'normal'
export const pluieDe = (m: MeteoPose | null, r: Reglages) =>
  !!m && ((m.probaPluie ?? 0) >= r.probaPluie || (m.pluieMm ?? 0) >= r.mmPluie)
const nomColle = (c: Colle) => (c.marque ? `${c.nom} (${c.marque})` : c.nom)

/** Délai d'immobilisation d'une colle selon la température (les mono-composant ralentissent au froid ; la bi-composant beaucoup moins) */
export function immobilisation(c: Colle, niveau: Niveau, r: Reglages): number {
  const coef = c.type === 'bi' ? 1 : niveau === 'froid' ? r.coefFroid : niveau === 'frais' ? r.coefFrais : 1
  // jamais moins que le minimum du bureau (3 h par défaut), même si la fiche de la colle annonce moins
  return Math.max(Math.round(c.liberation_min * coef), r.immobilisationMinimum)
}

export function conseiller(o: { meteo: MeteoPose | null; colles: Colle[]; reglages?: Reglages; grandVitrage?: boolean }): Conseil {
  const r = o.reglages ?? REGLAGES_DEFAUT, m = o.meteo
  const niveau = niveauDe(m, r), pluie = pluieDe(m, r)
  const actives = o.colles.filter((c) => c.actif !== false)
  const t = m?.temp, tMax = m?.tempMax ?? t
  const dansPlage = (c: Colle) => t == null || (c.temp_min <= t && (tMax == null || tMax <= c.temp_max))
  const horsPlage = t == null ? [] : actives.filter((c) => !dansPlage(c)).map((c) => ({ nom: nomColle(c),
    raison: t < c.temp_min ? `minimum ${c.temp_min} °C, il fera ${t} °C` : `maximum ${c.temp_max} °C, il fera ${tMax} °C` }))
  // classement : vitrage lourd d'abord si coché ; puis selon le temps ; puis la libération la plus courte
  const score = (c: Colle) => {
    let s = 0
    if (o.grandVitrage && c.vitrage_lourd) s += 100
    if (niveau === 'froid') s += (c.type === 'bi' ? 40 : 0) + (c.prise_acceleree ? 30 : 0)
    else if (niveau === 'frais') s += (c.prise_acceleree ? 40 : 0) + (c.type === 'bi' ? 30 : 0) + (c.standard ? 5 : 0)
    else s += c.standard ? 40 : 0
    return s - c.liberation_min / 1000
  }
  const possibles = actives.filter(dansPlage).sort((a, b) => score(b) - score(a))
  const conseillee = possibles[0] ?? null
  const standard = actives.find((c) => c.standard) ?? null
  const plutotQue = conseillee && standard && standard.id !== conseillee.id ? standard : null

  let phrase: string
  if (conseillee) phrase = plutotQue ? `Vu la météo, il serait préférable d’utiliser ${nomColle(conseillee)} plutôt que ${nomColle(plutotQue)}.`
    : niveau === 'normal' || niveau === 'inconnu' ? `Conditions normales : ${nomColle(conseillee)} fera très bien l’affaire.` : `Vu la météo, ${nomColle(conseillee)} est la plus adaptée.`
  else phrase = niveau === 'froid' ? 'Vu le froid, il serait préférable d’utiliser une colle bi-composant ou à prise accélérée plutôt qu’une mono-composant standard.'
    : niveau === 'frais' ? 'Vu la fraîcheur, une colle à prise accélérée serait préférable à la colle standard.'
    : o.grandVitrage ? 'Pour ce grand vitrage, une colle prévue pour les vitrages lourds serait préférable.'
    : 'Conditions normales : votre colle standard convient.'

  const explication = niveau === 'froid'
    ? `Par temps froid (${t} °C), les colles mono-composant durcissent bien plus lentement : le temps de libération de l’étiquette n’est plus fiable. Une bi-composant prend presque comme d’habitude.`
    : niveau === 'frais' ? `Il fera ${t} °C : une mono-composant prend plus lentement que sur l’étiquette. Une colle à prise accélérée garde un délai sûr.`
    : niveau === 'inconnu' ? 'Pas de météo pour ce créneau : fiez-vous à la fiche de la colle et au temps qu’il fait sur place.'
    : `Il fera ${t} °C : la colle prend normalement, le délai de la fiche s’applique.`

  const immobilisationMin = conseillee ? immobilisation(conseillee, niveau, r) : r.immobilisationMinimum
  const precautions: string[] = []
  if (pluie) precautions.push('Pluie prévue : posez à l’abri (parking couvert, garage) ou proposez un report. La baie et le vitrage doivent être bien secs avant d’encoller.')
  if (niveau === 'froid' || niveau === 'frais') precautions.push('Gardez les cartouches au chaud (dans la cabine, pas dans le coffre) jusqu’à la pose.')
  if (tMax != null && tMax >= r.chaud) precautions.push('Forte chaleur : cartouches à l’ombre, la colle prend plus vite, travaillez sans traîner.')
  if (m?.humidite != null && m.humidite >= r.humidite) precautions.push('Air très humide : séchez bien la baie, le primaire met plus longtemps à sécher.')
  if (m?.vent != null && m.vent >= r.vent) precautions.push('Vent fort : à l’abri de la poussière pendant l’encollage.')
  if (o.grandVitrage) precautions.push(`Grand vitrage : colle pour vitrage lourd et maintien par adhésifs pendant ${r.adhesifsH} h.`)
  else precautions.push(`Laissez les adhésifs ${r.adhesifsH} h.`)
  precautions.push('Prévenez le client : pas de Karcher (lavage haute pression) ni de station de lavage pendant 48 h.', 'Ne pas claquer les portes vitres fermées le premier jour (entrouvrir une vitre).', 'Éviter les dos d’âne et les nids-de-poule le premier jour.')
  return { niveau, pluie, conseillee, plutotQue, phrase, explication, immobilisationMin, precautions, horsPlage }
}

/** Heure à partir de laquelle le client peut reprendre la route */
export const heureLiberation = (finPose: Date, minutes: number) => new Date(finPose.getTime() + minutes * 60_000)
export const heureParis = (d: Date) => {
  const [h, m] = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hour12: false }).format(d).split(':')
  return `${Number(h)} h ${m}`
}
export const dureeTexte = (min: number) => min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${String(min % 60).padStart(2, '0')}` : ''}`

/** Consignes au client, envoyées par le technicien depuis son téléphone (SMS ou WhatsApp) à la fin de la pose */
export function messageClient(o: { prenom?: string | null; liberation: Date; adhesifsH?: number; aujourdhui?: Date; quoi?: string; feminin?: boolean }): string {
  const memeJour = (a: Date, b: Date) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'short' }).format(a) === new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'short' }).format(b)
  const quand = memeJour(o.liberation, o.aujourdhui ?? new Date()) ? `aujourd’hui à partir de ${heureParis(o.liberation)}` : `demain à partir de ${heureParis(o.liberation)}`
  return `Bonjour${o.prenom ? ` ${o.prenom}` : ''}, votre ${o.quoi ?? 'pare-brise'} est posé${o.feminin ? 'e' : ''}. Vous pouvez reprendre la route ${quand}. `
    + `Pendant 24 h : gardez les adhésifs ${o.adhesifsH ?? 24} h, ne claquez pas les portes vitres fermées (laissez une vitre entrouverte), évitez les dos d’âne, `
    + `pas de Karcher (lavage haute pression) ni de station de lavage pendant 48 h. Bonne route ! Eco Habitat`
}
