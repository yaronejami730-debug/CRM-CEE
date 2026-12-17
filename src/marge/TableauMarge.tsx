import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../supabase'
import type { Enregistre } from './MargeDossier'
import { modeActif, NOM_MODE } from './cadeau'
import { lireReglagesMarge, reglagesDuMois, type ReglagesMarge } from './reglagesMarge'
import { margeSansAcquisition } from './tarif-technicien'

// Tableau de bord de la rentabilité (30/11/2026, point I du cahier des charges), page Stats. Seulement les marges calculées par le moteur
// unique (onglet Marge enregistré, v2) ; les dossiers posés sans marge sont listés à part, exclus des moyennes. Tout en HT.
// Période : date d'intervention du dossier. Bénéfice = marges − charges fixes (au prorata des jours), avant impôt sur les sociétés.
interface Ligne { id: string; numero: string | null; client: string; date: string | null; statut: string; resume: NonNullable<Enregistre['resume']> | null }
type Periode = 'jour' | 'semaine' | 'mois' | 'mois_prec'
const POSES = ['Posé', 'Clos', 'Facturé', 'Payé']
const eur = (n: number) => `${Math.round(n).toLocaleString('fr-FR')} €`
const jour = (d: Date) => d.toISOString().slice(0, 10)

function bornes(p: Periode): { debut: string; fin: string; jours: number; mois: string } {
  const now = new Date(), auj = jour(now)
  if (p === 'jour') return { debut: auj, fin: auj, jours: 1, mois: auj.slice(0, 7) }
  if (p === 'semaine') { const d = new Date(now.getTime() - 6 * 86400_000); return { debut: jour(d), fin: auj, jours: 7, mois: auj.slice(0, 7) } }
  const base = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (p === 'mois_prec' ? 1 : 0), 1))
  const finM = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, 0))
  return { debut: jour(base), fin: jour(finM), jours: finM.getUTCDate(), mois: jour(base).slice(0, 7) }
}

export default function TableauMarge() {
  const [lignes, setLignes] = useState<Ligne[] | null>(null), [g, setG] = useState<ReglagesMarge | null>(null), [p, setP] = useState<Periode>('mois'), [err, setErr] = useState(''), [issus, setIssus] = useState<Set<string>>(new Set())
  useEffect(() => {
    const depuis = jour(new Date(Date.now() - 70 * 86400_000))
    void Promise.all([
      supabase.from('dossiers').select('id,numero,client_prenom,client_nom,date_intervention,statut').gte('date_intervention', depuis).is('purged_at', null).neq('statut', 'Annulé').limit(2000),
      supabase.from('dossier_marges').select('dossier_id,lignes'),
      lireReglagesMarge(),
      // 11/12/2026 : coût d'acquisition par client = pub ÷ clients venus des leads seulement (règle du propriétaire)
      supabase.from('leads').select('dossier_id').eq('kind', 'client').not('source', 'in', '("Rappel manuel","Retour terrain du technicien")').not('dossier_id', 'is', null).limit(5000),   // pub seulement (pas les « Rappel manuel »)
    ]).then(([d, m, reg, ld]) => {
      if (d.error || m.error) { setErr('Rentabilité indisponible.'); return }
      // 10/12/2026 : marge du dossier SANS acquisition (règle du propriétaire) ; les anciennes marges la comptaient, on la rajoute
      const res = new Map(((m.data ?? []) as { dossier_id: string; lignes: Enregistre[] }[]).map((x) => {
        const r = Array.isArray(x.lignes) && x.lignes[0]?.v === 2 ? x.lignes[0].resume ?? null : null
        return [x.dossier_id, r ? { ...r, margeHT: margeSansAcquisition(r) } : null]
      }))
      setLignes(((d.data ?? []) as { id: string; numero: string | null; client_prenom: string | null; client_nom: string | null; date_intervention: string | null; statut: string }[])
        .map((x) => ({ id: x.id, numero: x.numero, client: [x.client_prenom, x.client_nom].filter(Boolean).join(' ') || '—', date: x.date_intervention?.slice(0, 10) ?? null, statut: x.statut, resume: res.get(x.id) ?? null })))
      setG(reg)
      setIssus(new Set(((ld.data ?? []) as { dossier_id: string }[]).map((x) => x.dossier_id)))
    })
  }, [])

  const v = useMemo(() => {
    if (!lignes || !g) return null
    const b = bornes(p)
    const dans = lignes.filter((l) => l.date && l.date >= b.debut && l.date <= b.fin)
    const poses = dans.filter((l) => POSES.includes(l.statut))
    const chiffres = dans.filter((l) => l.resume)
    const total = chiffres.reduce((s, l) => s + l.resume!.margeHT, 0)
    const moy = chiffres.length ? total / chiffres.length : 0
    const charges = reglagesDuMois(g, b.mois).chargesFixes.reduce((s, c) => s + c.montantHT, 0) * (p === 'mois' || p === 'mois_prec' ? 1 : b.jours / 30)
    // 10/12/2026 : l'acquisition (société de leads + Meta + Google) n'est plus dans la marge des dossiers : elle se retire ici, une fois,
    // sur la période (budgets du mois au prorata des jours), comme les charges fixes
    const mm = reglagesDuMois(g, b.mois)
    const acquisition = mm.forfaitLeadsHT * (p === 'mois' || p === 'mois_prec' ? 1 : b.jours / 30) + (mm.budgetsJourHT.meta + mm.budgetsJourHT.google) * b.jours
    const benef = total - charges - acquisition
    // marge moyenne sur 30 jours glissants et 10 derniers dossiers chiffrés
    const il30 = jour(new Date(Date.now() - 30 * 86400_000)), auj = jour(new Date())
    const g30 = lignes.filter((l) => l.resume && l.date && l.date >= il30 && l.date <= auj)
    const moy30 = g30.length ? g30.reduce((s, l) => s + l.resume!.margeHT, 0) / g30.length : null
    const dix = lignes.filter((l) => l.resume && l.date && l.date <= auj).sort((a, c) => (c.date! > a.date! ? 1 : -1)).slice(0, 10)
    const moy10 = dix.length ? dix.reduce((s, l) => s + l.resume!.margeHT, 0) / dix.length : null
    // règle des 500 € : moyenne après cadeau sur les N derniers dossiers POSÉS chiffrés, mode actif, tranches, ce qu'il faut compenser
    const gc = g.cadeau
    const posesChiffres = lignes.filter((l) => l.resume && POSES.includes(l.statut)).sort((a, c) => String(c.date).localeCompare(String(a.date)))
    const fen = posesChiffres.slice(0, gc.fenetreMoyenne).map((l) => l.resume!.margeHT)
    const moyFen = fen.length ? fen.reduce((s, x) => s + x, 0) / fen.length : null
    const mode = modeActif(gc, moyFen)
    const periodeM = chiffres.map((l) => l.resume!.margeHT)
    const TRANCHES: [string, number, number][] = [['moins de 300 €', -Infinity, 300], ['300 à 499 €', 300, 500], ['500 à 699 €', 500, 700], ['700 à 999 €', 700, 1000], ['1 000 € et plus', 1000, Infinity]]
    const tranches = TRANCHES.map(([nom, a, z]) => ({ nom, n: periodeM.filter((m) => m >= a && m < z).length }))
    const sous = periodeM.filter((m) => m < gc.margeCible)
    const aCompenser = sous.reduce((s, m) => s + (gc.margeCible - m), 0)
    return {
      moyFen, nFen: fen.length, mode, tranches, sous: sous.length, aCompenser,
      b, acquis: dans.length, poses: poses.length, objectifPoses: g.objectifPosesJour * (p === 'jour' ? 1 : p === 'semaine' ? 6 : Math.round(b.jours * 6 / 7)),
      total, moy, n: chiffres.length, charges, benef, parAssocie: benef / g.nombreAssocies,
      acquisition, lead: (() => { const venus = dans.filter((l) => issus.has(l.id)).length; return venus ? acquisition / venus : null })(),
      avecCalib: chiffres.filter((l) => l.resume!.calibrage).length, tva: chiffres.reduce((s, l) => s + l.resume!.tvaAReverser, 0),
      sansMarge: poses.filter((l) => !l.resume), moy30, moy10, dix: dix.length,
    }
  }, [lignes, g, p, issus])

  if (err) return <p className="error">{err}</p>
  if (!v || !g) return <p className="muted">Chargement de la rentabilité…</p>
  const vert = v.moy30 != null && v.moy30 >= g.objectifMarge
  return (
    <section className="panel tm">
      <div className="tm-tete">
        <h2 className="ph">Rentabilité <span className="muted small">HT</span></h2>
        <span className="mg-seg large" role="group">{([['jour', 'Aujourd’hui'], ['semaine', '7 jours'], ['mois', 'Ce mois'], ['mois_prec', 'Mois dernier']] as [Periode, string][]).map(([k, l]) => <button key={k} type="button" className={p === k ? 'on' : ''} onClick={() => setP(k)}>{l}</button>)}</span>
      </div>
      <div className={`tm-indic ${v.moy30 == null ? '' : vert ? 'ok' : 'bas'}`}>
        <span>Marge moyenne sur 30 jours glissants</span><b>{v.moy30 == null ? '—' : eur(v.moy30)}</b><small>objectif {eur(g.objectifMarge)} par dossier</small>
      </div>
      <p className={`cad-mode ${v.mode.mode}`}><b>Cadeaux : mode {NOM_MODE[v.mode.mode]}</b>{v.moyFen == null ? ' (pas encore de dossier posé chiffré)' : ` : marge moyenne après cadeau à ${eur(v.moyFen)} sur les ${v.nFen} derniers dossiers posés${v.mode.mode !== 'normal' ? `, cadeaux réduits pour revenir à ${eur(g.cadeau.margeCible)}` : ''}.`}</p>
      {v.moy10 != null && v.dix >= 10 && v.moy10 < g.objectifMarge && <p className="mg-alerte">⚠ Les 10 derniers dossiers chiffrés font {eur(v.moy10)} de marge moyenne : sous l’objectif de {eur(g.objectifMarge)}.</p>}
      <div className="mg-chiffres">
        <div><span>Clients acquis</span><b>{v.acquis}</b><small>avec une date d’intervention</small></div>
        <div><span>Dossiers posés</span><b>{v.poses}</b><small>objectif {v.objectifPoses} ({g.objectifPosesJour} par jour)</small></div>
        <div><span>Marge totale</span><b>{eur(v.total)}</b><small>{v.n} dossier{v.n > 1 ? 's' : ''} chiffré{v.n > 1 ? 's' : ''}</small></div>
        <div><span>Marge moyenne</span><b className={v.moy >= g.objectifMarge ? 'pos' : 'neg'}>{v.n ? eur(v.moy) : '—'}</b><small>objectif {eur(g.objectifMarge)}</small></div>
        <div><span>Acquisition (leads, Meta, Google)</span><b>{eur(v.acquisition)}</b><small>{v.lead == null ? 'hors marge des dossiers' : `${eur(v.lead)} par client acquis, hors marge des dossiers`}</small></div>
        <div><span>Avec / sans calibrage</span><b>{v.avecCalib} / {v.n - v.avecCalib}</b></div>
        <div><span>Charges fixes</span><b>{eur(v.charges)}</b><small>{p === 'jour' || p === 'semaine' ? 'au prorata des jours' : 'du mois'}</small></div>
        <div><span>Bénéfice</span><b className={v.benef >= 0 ? 'pos' : 'neg'}>{eur(v.benef)}</b><small>marges − charges fixes − acquisition, avant impôt sur les sociétés et avant imposition des dividendes</small></div>
        <div><span>Par associé ({g.nombreAssocies})</span><b>{eur(v.parAssocie)}</b></div>
        <div><span>TVA à reverser</span><b>{eur(v.tva)}</b><small>dossiers chiffrés de la période</small></div>
      </div>
      <div className="tm-tranches">
        <b>Dossiers par tranche de marge (période)</b>
        <div className="tm-barres">{v.tranches.map((t) => <div key={t.nom}><span>{t.nom}</span><i style={{ width: `${v.n ? (t.n / v.n) * 100 : 0}%` }} /><b>{t.n}</b></div>)}</div>
        {v.sous > 0 && <p className="muted small">{v.sous} dossier{v.sous > 1 ? 's' : ''} sous {eur(g.cadeau.margeCible)} : les dossiers au-dessus doivent compenser {eur(v.aCompenser)} pour tenir la moyenne.</p>}
      </div>
      {v.sansMarge.length > 0 && <div className="tm-sans">
        <b>Posés sans rentabilité renseignée ({v.sansMarge.length}) : exclus des moyennes</b>
        <ul>{v.sansMarge.slice(0, 30).map((l) => <li key={l.id}><Link to={`/dossiers/${l.id}`}>{l.numero ?? 'Dossier'} · {l.client}</Link> <span className="muted small">{l.date ? new Date(`${l.date}T12:00:00`).toLocaleDateString('fr-FR') : ''}</span></li>)}</ul>
      </div>}
      <p className="muted small"><Link className="link" to="/reglages/marge">Réglages › Rentabilité</Link> : objectif, associés, dépenses du mois, charges fixes.</p>
    </section>
  )
}
