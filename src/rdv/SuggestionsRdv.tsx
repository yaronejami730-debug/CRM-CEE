import { useEffect, useMemo, useState } from 'react'
import { hhmm } from '../tarifs/trajetHoraire'
import { TarifTechnicien } from '../vendor'
import { degres, pluiePrevue, temperatureRdv, type TempRdv } from './meteoDirect'
import type { Planning } from './planning'
import { secteurDuJour, suggerer, type Pt, type RdvPris, type Secteur, type Suggestion } from './suggestions'
import { travelAuto } from './travel'

// Suggestions de rendez-vous pour un client : les créneaux qui s'insèrent le mieux dans la tournée du technicien (le moins de détour), avec la météo
// à l'adresse du client à l'heure de chaque créneau. La pluie et le grand froid pèsent dans le classement ; l'opérateur reste libre de choisir autre chose.
const PENALITE_PLUIE = 25, PENALITE_FROID = 40   // minutes de détour « équivalentes »

/** Un technicien (ou partenaire) candidat : son dépôt, sa tournée déjà planifiée et son maximum de rendez-vous par jour. */
export type Fenetre = 'matin' | 'apres-midi' | 'soir'
export interface Candidat {
  id: string | null; nom: string | null; depot: Pt | null; rdvsParJour: Record<string, RdvPris[]>; maxParJour: number
  /** consommation (L/100 km) ; tarif du modèle pour la commune du client : `ok` (prix de la grille), `grille` (à calculer), `salarie` (pas de prix à l'intervention) */
  /** planning propre au technicien (sinon le planning général) */ planning?: Planning
  conso?: number; tarif?: { etat: 'ok' | 'grille' | 'salarie'; prix: number | null }
}
const eur = (n: number) => `${n.toFixed(2).replace('.', ',')} €`
/** Argent d'un créneau : ce qu'il nous coûte, ce que le partenaire reçoit, ce que le trajet lui coûte (carburant du détour) et ce qui lui reste. */
export interface Argent { prix: number | null; etat: 'ok' | 'grille' | 'salarie'; essence: number; km: number; net: number | null; netHeure: number | null }
export interface Proposition extends Suggestion { secteur: Secteur; meteo: TempRdv | null | undefined; score: number; tech: { id: string | null; nom: string | null }; argent: Argent }
const dureeTxt = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${String(m % 60).padStart(2, '0')}` : ''}` : `${m} min`)
const jourLong = (d: string) => new Date(`${d}T12:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
const dur = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h ${String(Math.round(m % 60)).padStart(2, '0')}` : `${Math.round(m)} min`)

export default function SuggestionsRdv({ clientDep = null, client, depot, rdvsParJour, planning, maxParJour, candidats, tempMin = 5, prixLitre = 1.75, actuel = null, fenetre = null, onChoisir, titre = 'Créneaux suggérés' }: {
  /** département du client : sert à garder chaque technicien dans son secteur de la journée */ clientDep?: string | null
  client: Pt | null; depot?: Pt | null; rdvsParJour?: Record<string, RdvPris[]>; planning: Planning; maxParJour?: number
  /** plusieurs techniciens : le système compare leurs tournées et propose les meilleurs créneaux, tous techniciens confondus */
  candidats?: Candidat[]; tempMin?: number
  /** prix du litre de carburant (réglage), et rendez-vous actuellement retenu sur le dossier */
  prixLitre?: number; actuel?: { date: string; debut: number } | null
  /** préférence du client : seuls les créneaux de cette plage sont proposés */ fenetre?: Fenetre | null
  onChoisir?: (s: Proposition) => void; titre?: string
}) {
  const [liste, setListe] = useState<Proposition[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [tout, setTout] = useState(false)
  const [horsSecteur, setHorsSecteur] = useState(0)   // créneaux écartés : trop loin du secteur du jour du technicien
  const [detail, setDetail] = useState<string | null>(null)   // créneau dont le détail (argent, trajets) est déplié
  const liste_c: Candidat[] = useMemo(() => candidats ?? [{ id: null, nom: null, depot: depot ?? null, rdvsParJour: rdvsParJour ?? {}, maxParJour: maxParJour ?? planning.maxParJour }], [candidats, depot, rdvsParJour, maxParJour, planning.maxParJour])
  const cle = useMemo(() => JSON.stringify([client, clientDep, liste_c, planning, fenetre]), [client, clientDep, liste_c, planning, fenetre])

  useEffect(() => {
    if (!client) { setListe(null); return }
    let vivant = true; setBusy(true); setListe(null)
    ;(async () => {
      const parTech = await Promise.all(liste_c.map(async (c) => {
        const pl = c.planning ?? planning   // horaires, jours et durées de CE technicien
        // carburant du détour : kilomètres ≈ minutes de détour × vitesse moyenne du trajet dépôt → client (moteur de tarif), prix du litre du réglage Carburant
        const direct = c.depot ? TarifTechnicien.estimerTrajet(c.depot.lat, c.depot.lon, client.lat, client.lon, { creneau: 'journee', conso: c.conso ?? 9, prixCarburant: prixLitre }) : null
        const kmParMin = direct && direct.minTrafic > 0 ? direct.km / direct.minTrafic : 0.8, eurParKm = direct && direct.km > 0 ? direct.essence / direct.km : (c.conso ?? 9) / 100 * prixLitre
        const brut = await suggerer({ now: new Date(), client, depot: c.depot, rdvsParJour: c.rdvsParJour, planning: pl, maxParJour: c.maxParJour, travel: travelAuto, max: 10 })
        // secteur de la journée de ce technicien, mesuré en temps de ROUTE (une fois par jour, trafic de midi)
        const secteurs: Record<string, Secteur> = {}
        await Promise.all([...new Set(brut.map((x) => x.date))].map(async (date) => {
          secteurs[date] = await secteurDuJour({ depot: c.depot, client, clientDep, sesRdvs: c.rdvsParJour[date] ?? [], collegues: liste_c.filter((o) => o !== c).map((o) => ({ rdvs: o.rdvsParJour[date] ?? [], max: o.maxParJour })), travel: (a, b) => travelAuto(a, b, date, 12 * 60) })
        }))
        return brut.flatMap((x0) => {
          // plage préférée : le départ est décalé dans la plage si le créneau le permet, sinon il est écarté
          const W: Record<Fenetre, [number, number]> = { matin: [pl.debutJour, 720], 'apres-midi': [720, 1020], soir: [1020, pl.finJour] }
          let x = x0
          if (fenetre) { const [w0, w1] = W[fenetre]; const d = Math.ceil(Math.max(x0.debut, w0) / 15) * 15; if (d >= w1 || d > x0.debutMax) return []; x = { ...x0, debut: d, fin: d + pl.dureeMaxMin } }
          const km = x.detourMin * kmParMin, essence = km * eurParKm, prix = c.tarif?.etat === 'ok' ? c.tarif.prix : null
          const net = prix != null ? prix - essence : null
          const secteur = secteurs[x.date]!
          return [{ ...x, secteur, tech: { id: c.id, nom: c.nom }, argent: { prix, etat: c.tarif?.etat ?? 'salarie', essence, km, net, netHeure: net != null ? net / (((pl.dureeMin + pl.dureeMaxMin) / 2 + x.detourMin) / 60) : null } as Argent }]
        })
      }))
      // hors secteur : un technicien qui a déjà ses rendez-vous d'un côté de l'Île-de-France ne reçoit pas de proposition à l'autre bout (l'opérateur choisit à la main)
      const tous = parTech.flat(), horsSecteurN = tous.filter((s) => s.secteur.etat === 'autre').length
      const base = tous.filter((s) => s.secteur.etat !== 'autre').sort((a, b) => (a.detourMin + a.secteur.penalite + (a.complet ? 90 : 0)) - (b.detourMin + b.secteur.penalite + (b.complet ? 90 : 0))).slice(0, 8)
      // météo à l'adresse du client, à l'heure de chaque créneau
      const avecMeteo = await Promise.all(base.map(async (s) => {
        const meteo = await temperatureRdv(client.lat, client.lon, s.date, s.debut / 60).catch(() => null)
        const froid = meteo?.prevue != null && meteo.prevue < tempMin
        return { ...s, meteo, tech: s.tech, argent: s.argent, score: s.detourMin + s.secteur.penalite + (pluiePrevue(meteo) ? PENALITE_PLUIE : 0) + (froid ? PENALITE_FROID : 0) } as Proposition
      }))
      if (vivant) { setHorsSecteur(horsSecteurN); setListe(avecMeteo.sort((a, b) => a.score - b.score || a.date.localeCompare(b.date) || a.debut - b.debut).slice(0, 5)); setBusy(false) }
    })().catch(() => { if (vivant) { setListe([]); setBusy(false) } })
    return () => { vivant = false }
  }, [cle, prixLitre]) // eslint-disable-line react-hooks/exhaustive-deps

  const jourCourt = (d: string) => new Date(`${d}T12:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'short' })
  const aff = liste ? liste.slice(0, tout ? liste.length : 3) : []
  return (
    <section className="sugg-rdv" aria-label="Suggestions de rendez-vous">
      {titre && <h4 className="sugg-titre">{titre}</h4>}
      {!client && <p className="hint">Localise l’adresse du client pour obtenir des suggestions.</p>}
      {busy && <p className="sugg-calcul"><span className="spin" aria-hidden /> Je cherche les meilleurs créneaux : trajets, météo, prix…</p>}
      {liste && liste.length === 0 && horsSecteur > 0 && <p className="alert-o">📍 Ce client est trop loin du secteur de la journée du technicien (trop loin par la route de ses autres rendez-vous ou de son point de départ) : choisis le technicien et le créneau à la main.</p>}
      {liste && liste.length === 0 && horsSecteur === 0 && <p className="alert-o">{planning.horizonH < 12 ? 'Aucun créneau possible aujourd’hui (journée pleine, trop tard ou jour non travaillé) : désactive « Urgent » ou choisis à la main.' : <>Aucun créneau {fenetre ? `le ${fenetre === 'matin' ? 'matin' : fenetre === 'soir' ? 'soir' : 'l’après-midi'} ` : ''}dans les {planning.horizonH} prochaines heures : essaie une autre plage ou choisis à la main.</>}</p>}
      <div className="sugg-grid">
        {aff.map((s, i) => {
          const pluie = pluiePrevue(s.meteo), froid = s.meteo?.prevue != null && s.meteo.prevue < tempMin, retenu = !!actuel && actuel.date === s.date && actuel.debut === s.debut
          return (
            <div key={`${s.date}${s.debut}${s.tech.id}`} className={`sugg-tile${i === 0 ? ' best' : ''}${retenu ? ' on' : ''}`}>
              {i === 0 && <span className="sugg-ribbon">Recommandé</span>}
              <div className="sugg-day">{jourCourt(s.date)}</div>
              <div className="sugg-hour">{hhmm(s.debut / 60)}</div>
              {s.tech.nom && <div className="sugg-tech">{s.tech.nom}</div>}
              <div className="sugg-lines">
                {s.complet && <div>⚠ journée déjà complète</div>}
                {s.secteur.etat === 'meme' && s.secteur.minProche != null && <div>📍 Dans son secteur du jour{s.secteur.deps.length ? ` (${s.secteur.deps.join(', ')})` : ''} · à {dur(s.secteur.minProche)} de route de son rendez-vous le plus proche</div>}
                                {s.secteur.etat === 'doublon' && <div>ℹ Un collègue travaille déjà ce secteur ce jour-là</div>}
                <div>{s.detourMin <= planning.detourBonMin ? '🟢 Sur le trajet' : s.detourMin <= planning.detourMaxMin ? `🟠 +${dur(s.detourMin)} de trajet` : `🔴 +${dur(s.detourMin)} de trajet`}</div>
                <div>{s.meteo === undefined ? '…' : s.meteo === null ? 'Météo indisponible' : `${pluie ? '🌧' : '☀️'} ${degres(s.meteo.prevue)}, ${pluie ? 'pluie prévue' : 'pas de pluie'}${froid ? ' · ❄ froid' : ''}`}</div>
                <div>{s.argent.etat === 'ok' && s.argent.prix != null ? <>💶 <b>{eur(s.argent.prix)}</b> <span className="muted">· il garde {eur(s.argent.net ?? 0)}</span></>
                  : s.argent.etat === 'grille' ? '💶 tarif : grille à calculer' : `⛽ carburant ≈ ${eur(s.argent.essence)}`}</div>
              </div>
              <button type="button" className="sugg-more" aria-expanded={detail === `${s.date}${s.debut}${s.tech.id}`} onClick={() => setDetail(detail === `${s.date}${s.debut}${s.tech.id}` ? null : `${s.date}${s.debut}${s.tech.id}`)}>{detail === `${s.date}${s.debut}${s.tech.id}` ? 'Masquer le détail' : 'Détail'}</button>
              {detail === `${s.date}${s.debut}${s.tech.id}` && (
                <dl className="sugg-detail" style={{ margin: '8px 0', fontSize: 13, display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '4px 12px', textAlign: 'left' }}>
                  <dt>Technicien</dt><dd>{s.tech.nom ?? 'Non affecté'}</dd>
                  <dt>Horaire</dt><dd>{hhmm(s.debut / 60)} → {hhmm(s.fin / 60)} (départ possible jusqu’à {hhmm(s.debutMax / 60)})</dd>
                  <dt>Enchaînement</dt><dd>{s.isole ? 'Seul rendez-vous de la journée' : `${s.rdvsDuJour} rendez-vous ce jour-là`}{s.avant ? ` · après ${s.avant.label} (${dur(s.avant.trajetMin)} de route)` : s.depuisDepotMin != null ? ` · ${dur(s.depuisDepotMin)} de route depuis son départ` : ''}{s.apres ? ` · avant ${s.apres.label} (${dur(s.apres.trajetMin)} de route)` : ''}</dd>
                  <dt>Détour</dt><dd>+{dur(s.detourMin)} · ≈ {Math.round(s.argent.km)} km en plus</dd>
                  <dt>Payé au partenaire</dt><dd>{s.argent.etat === 'ok' && s.argent.prix != null ? <b>{eur(s.argent.prix)}</b> : s.argent.etat === 'grille' ? 'grille à calculer' : 'pas de tarif (salarié)'}</dd>
                  <dt>Carburant du détour</dt><dd>≈ {eur(s.argent.essence)}</dd>
                  {s.argent.net != null && <><dt>Il garde</dt><dd><b>{eur(s.argent.net)}</b>{s.argent.netHeure != null ? ` · ≈ ${eur(s.argent.netHeure)} de l’heure` : ''}</dd></>}
                  <dt>Météo</dt><dd>{s.meteo ? `${degres(s.meteo.prevue)}${pluie ? ', pluie prévue' : ', pas de pluie'}${froid ? ', froid (colle)' : ''}` : '—'}</dd>
                </dl>)}
              {onChoisir && (retenu
                ? <button type="button" className="btn sugg-btn" disabled>✔ Retenu</button>
                : <button type="button" className={`btn sugg-btn${i === 0 ? ' primary' : ''}`} onClick={() => onChoisir(s)}>Choisir</button>)}
            </div>)
        })}
      </div>
      {liste && liste.length > 3 && <button type="button" className="sugg-more" onClick={() => setTout((t) => !t)}>{tout ? 'Voir moins' : `Voir ${liste.length - 3} autre${liste.length - 3 > 1 ? 's' : ''} créneau${liste.length - 3 > 1 ? 'x' : ''}`}</button>}
      <p className="sugg-note">Intervention de {dureeTxt(planning.dureeMin)} à {dureeTxt(planning.dureeMaxMin)} · tarif = prix payé au partenaire, carburant compris</p>
    </section>)
}
