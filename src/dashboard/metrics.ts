import { declarationTardive } from '../checklist/engine'
import { lines, totals } from '../documents/amounts'
import { STATUTS_VALIDES, type Dossier, type StatutDossier } from '../dossiers/types'

export type AlertKind = 'declaration' | 'bloque' | 'relance15' | 'impaye30' | 'calibrage' | 'non_ouvert' | 'non_calibre'
export interface Alert { kind: AlertKind; dossier: Dossier; text: string; severity: 'orange' | 'red'; days: number }
export interface Encours { dossier: Dossier; amount: number; sent: string; days: number }
export interface Metrics {
  byStatut: Record<StatutDossier, number>
  actifs: number
  encoursTotal: number
  encours: { assureur: string; total: number; items: Encours[] }[]
  alerts: Alert[]
}

const DAY = 86_400_000
const days = (from: string, now: Date) => Math.max(0, Math.floor((now.getTime() - new Date(from).getTime()) / DAY))
// Dossiers terminés : plus aucune alerte, plus comptés comme actifs (« Annulé » oublié avant le 21/11/2026)
const FINAL: StatutDossier[] = ['Payé', 'Clos', 'Annulé']
const jours = (n: number) => `${n} jour${n > 1 ? 's' : ''}`
const aujourdhui = (now: Date) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`

// Montant attendu de l'assureur : lignes ventilées − franchise, sinon le total saisi à la main
export const amountDue = (d: Dossier) => (lines(d).length ? totals(d).assureur : d.total_assureur ?? 0)

/** invoiceSent : date d'envoi de la facture à l'assureur par dossier (étape « Facture envoyée »). */
export function computeMetrics(rows: Dossier[], invoiceSent: Record<string, string>, now = new Date(), opts: { billing?: boolean } = {}): Metrics {
  const billing = opts.billing ?? true
  const byStatut = Object.fromEntries(STATUTS_VALIDES.map((s) => [s, 0])) as Record<StatutDossier, number>
  rows.forEach((d) => { if (d.statut in byStatut) byStatut[d.statut]++ })

  const items: Encours[] = []
  for (const d of rows) {
    if (FINAL.includes(d.statut)) continue
    // statut « Facturé » forcé à la main sans étape cochée : on date depuis le changement de statut
    const sent = invoiceSent[d.id] ?? (d.statut === 'Facturé' ? d.statut_change_at : undefined)
    if (sent) items.push({ dossier: d, amount: amountDue(d), sent, days: days(sent, now) })
  }
  const map = new Map<string, Encours[]>()
  items.forEach((i) => { const k = i.dossier.assureur?.trim() || 'Assureur non renseigné'; map.set(k, [...(map.get(k) ?? []), i]) })
  const encours = [...map].map(([assureur, its]) => ({ assureur, total: its.reduce((a, x) => a + x.amount, 0), items: its.sort((a, b) => b.days - a.days) }))
    .sort((a, b) => b.total - a.total)

  const alerts: Alert[] = []
  for (const d of rows) {
    if (!FINAL.includes(d.statut) && declarationTardive(d, now))
      alerts.push({ kind: 'declaration', dossier: d, severity: 'orange', days: 0, text: 'Déclaration tardive (plus de 5 jours ouvrés après le sinistre)' })
    // « Facturé » est exclu : l'attente du paiement a ses propres alertes J+15 / J+30
    // un rendez-vous à venir n'est pas un blocage : le dossier attend simplement sa date
    const rdvAVenir = !!d.date_intervention && d.date_intervention.slice(0, 10) >= aujourdhui(now)
    if (![...FINAL, 'Facturé'].includes(d.statut) && !rdvAVenir && days(d.statut_change_at, now) > 7)
      alerts.push({ kind: 'bloque', dossier: d, severity: 'orange', days: days(d.statut_change_at, now), text: `Sans mouvement depuis ${jours(days(d.statut_change_at, now))} en « ${d.statut} »` })
  }
  for (const d of rows) {
    if (FINAL.includes(d.statut)) continue
    const needsCal = d.calibrage_requis || d.equipements?.camera_adas === 'oui'
    if (needsCal && d.tech_done_at && !d.sent_to_calibreur_at)
      alerts.push({ kind: 'calibrage', dossier: d, severity: 'orange', days: days(d.tech_done_at, now), text: 'Intervention terminée : prêt à envoyer au calibreur' })
    // intervention déjà faite : peu importe que le technicien n'ait pas « ouvert » l'envoi
    if (d.sent_to_tech_at && !d.tech_seen_at && !d.tech_done_at && days(d.sent_to_tech_at, now) >= 1)
      alerts.push({ kind: 'non_ouvert', dossier: d, severity: 'orange', days: days(d.sent_to_tech_at, now), text: `Envoyé au technicien il y a ${jours(days(d.sent_to_tech_at, now))}, pas encore ouvert` })
  }
  for (const d of rows) {
    if (d.calibration_status === 'non_calibre' && !FINAL.includes(d.statut))
      alerts.push({ kind: 'non_calibre', dossier: d, severity: 'red', days: days(d.calibration_at ?? d.statut_change_at, now), text: `Non calibré${d.calibration_note ? ` : ${d.calibration_note}` : ''}` })
  }
  for (const i of billing ? items : []) {
    if (i.days >= 30) alerts.push({ kind: 'impaye30', dossier: i.dossier, severity: 'red', days: i.days, text: `Facture impayée depuis ${i.days} jours (J+30) — ${i.dossier.assureur ?? 'assureur ?'}` })
    else if (i.days >= 15) alerts.push({ kind: 'relance15', dossier: i.dossier, severity: 'orange', days: i.days, text: `Relance à faire : facture envoyée il y a ${i.days} jours (J+15) — ${i.dossier.assureur ?? 'assureur ?'}` })
  }
  alerts.sort((a, b) => (a.severity === b.severity ? b.days - a.days : a.severity === 'red' ? -1 : 1))

  return { byStatut, actifs: rows.filter((d) => !FINAL.includes(d.statut)).length, encoursTotal: billing ? items.reduce((a, x) => a + x.amount, 0) : 0, encours: billing ? encours : [], alerts }
}
