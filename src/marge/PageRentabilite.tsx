import { VITRAGES } from '../dossiers/types'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import ReglagesCadeauBloc from './ReglagesCadeauBloc'
import ReglagesTarifsTechniciens from './ReglagesTarifsTechniciens'
import ReglagesCadeauxBloc from '../cadeaux/ReglagesCadeauxBloc'
import { CHARGES_DEFAUT, MOIS_DEFAUT, ecrireReglagesMarge, lireReglagesMarge, moisDe, reglagesDuMois, type MoisMarge, type ReglagesMarge } from './reglagesMarge'

// Réglages › Rentabilité (30/11/2026) : objectif, associés, coûts par défaut, et pour chaque mois les dépenses d'acquisition
// (société de leads, Meta et Google par jour) et les charges fixes. Tout en HT. Administrateur.
const nb = (s: string) => { const n = Number(String(s).replace(/\s/g, '').replace(',', '.')); return Number.isFinite(n) ? n : 0 }
const nomMois = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })

export default function ReglagesMarge() {
  const [r, setR] = useState<ReglagesMarge | null>(null), [mois, setMois] = useState(moisDe()), [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)
  useEffect(() => { void lireReglagesMarge().then(setR) }, [])
  if (!r) return <div className="page"><p className="muted">Chargement…</p></div>
  const m: MoisMarge = r.mois[mois] ?? reglagesDuMois(r, mois)
  const majMois = (p: Partial<MoisMarge>) => { setMsg(null); setR({ ...r, mois: { ...r.mois, [mois]: { ...m, ...p } } }) }
  const champ = (label: string, v: number, set: (n: number) => void, unite = 'HT') => (
    <label className="mg-champ"><span>{label}</span><span className="mg-saisie"><input defaultValue={String(v).replace('.', ',')} key={`${mois}-${label}`} inputMode="decimal" onChange={(e) => set(nb(e.target.value))} onFocus={(e) => e.target.select()} /><b className="mg-u">{unite}</b></span></label>)
  // 11/12/2026 : champ facultatif (vide = non renseigné, jamais de valeur inventée)
  const champNul = (label: string, v: number | null, set: (n: number | null) => void, unite = 'HT') => (
    <label className="mg-champ"><span>{label}</span><span className="mg-saisie"><input defaultValue={v == null ? '' : String(v).replace('.', ',')} key={`${mois}-${label}`} inputMode="decimal"
      onChange={(e) => set(e.target.value.trim() === '' ? null : nb(e.target.value))} onFocus={(e) => e.target.select()} /><b className="mg-u">{unite}</b></span></label>)
  const totalCharges = m.chargesFixes.reduce((s, c) => s + c.montantHT, 0)
  const moisListe = Array.from({ length: 6 }, (_, i) => { const d = new Date(); d.setUTCDate(15); d.setUTCMonth(d.getUTCMonth() - i); return moisDe(d) })
  return (
    <div className="page">
      <header className="page-head"><div className="page-head-main"><h1>Rentabilité</h1><p className="sub">Montants HT. <Link className="link" to="/reglages">‹ Réglages</Link></p></div></header>
      <div className="mg">
        <section className="mg-bloc">
          <h3>Objectifs et coûts par défaut</h3>
          <div className="mg-grille">
            {champ('Objectif de marge par dossier', r.objectifMarge, (n) => setR({ ...r, objectifMarge: n }))}
            {champ('Nombre d’associés', r.nombreAssocies, (n) => setR({ ...r, nombreAssocies: Math.max(1, Math.round(n)) }), '')}
            {champ('Objectif de poses par jour', r.objectifPosesJour, (n) => setR({ ...r, objectifPosesJour: n }), '')}
            {champ('Technicien (sans TVA) si pas de contrat ni de prix figé', r.technicienDefaut, (n) => setR({ ...r, technicienDefaut: n }), 'sans TVA')}
            {champ('Gestion réseau (Réseau Glace)', r.reseauHT, (n) => setR({ ...r, reseauHT: n }))}
            {champ('Calibreur (par défaut, si calibrage)', r.calibrageCoutHT, (n) => setR({ ...r, calibrageCoutHT: n }))}
            {champ('Colle par pose (par défaut)', r.colleDefautHT ?? 15, (n) => setR({ ...r, colleDefautHT: n }))}
          </div>
        </section>
        {/* 11/12/2026 : moteur de chiffrage maison (sur les pièces, jamais sur Sidexa) et cadeau à proposer */}
        <section className="mg-bloc">
          <h3>Chiffrage maison et cadeau à proposer</h3>
          <p className="muted small">Chiffrage = pare-brise HT × coefficient (fourchette) + colle facturée + calibrage facturé. Cadeau à proposer = un pourcentage de la marge, avec un minimum.</p>
          <div className="mg-grille">
            {champ('Coefficient bas sur le pare-brise', r.chiffrage.coefMin, (n) => setR({ ...r, chiffrage: { ...r.chiffrage, coefMin: n } }), '×')}
            {champ('Coefficient haut sur le pare-brise', r.chiffrage.coefMax, (n) => setR({ ...r, chiffrage: { ...r.chiffrage, coefMax: n } }), '×')}
            {champ('Colle facturée', r.chiffrage.colleFactureHT, (n) => setR({ ...r, chiffrage: { ...r.chiffrage, colleFactureHT: n } }))}
            {champ('Calibrage facturé', r.calibrageFactureHT, (n) => setR({ ...r, calibrageFactureHT: n }))}
            {champ('Cadeau : part de la marge au-dessus du plancher', r.chiffrage.cadeauPct, (n) => setR({ ...r, chiffrage: { ...r.chiffrage, cadeauPct: n } }), '%')}
            {champ('Cadeau : plancher de marge protégé', r.chiffrage.cadeauPlancher, (n) => setR({ ...r, chiffrage: { ...r.chiffrage, cadeauPlancher: n } }))}
            {champ('Cadeau minimum', r.chiffrage.cadeauMin, (n) => setR({ ...r, chiffrage: { ...r.chiffrage, cadeauMin: n } }), 'TTC')}
            {champNul('Cadeau maximum (vide = sans)', r.chiffrage.cadeauMax, (n) => setR({ ...r, chiffrage: { ...r.chiffrage, cadeauMax: n } }), 'TTC')}
            {champNul('Coefficient sur les accessoires (vide = comme le vitrage)', r.chiffrage.coefAccessoires, (n) => setR({ ...r, chiffrage: { ...r.chiffrage, coefAccessoires: n } }), '×')}
          </div>
          <p className="muted small">Mode détaillé (facultatif) : remplissez votre taux horaire, le coefficient pièce et les temps de pose ; le devis montre alors la pièce et la main-d’œuvre séparément. Vide = « fourni et posé » au coefficient ci-dessus.</p>
          <div className="mg-grille">
            {champNul('Taux horaire main-d’œuvre', r.chiffrage.tauxHoraireHT, (n) => setR({ ...r, chiffrage: { ...r.chiffrage, tauxHoraireHT: n } }))}
            {champNul('Coefficient pièce (mode détaillé)', r.chiffrage.coefPiece, (n) => setR({ ...r, chiffrage: { ...r.chiffrage, coefPiece: n } }), '×')}
            {VITRAGES.map((v) => <span key={v.value}>{champNul(`Temps de pose : ${v.label.toLowerCase()}`, r.chiffrage.tempsPose[v.value] ?? null, (n) => setR({ ...r, chiffrage: { ...r.chiffrage, tempsPose: { ...r.chiffrage.tempsPose, [v.value]: n ?? undefined } } }), 'h')}</span>)}
          </div>
        </section>
        <section className="mg-bloc">
          <h3>Dépenses et charges du mois</h3>
          <span className="mg-seg large" role="group">{moisListe.map((x) => <button key={x} type="button" className={x === mois ? 'on' : ''} onClick={() => setMois(x)}>{nomMois(x)}</button>)}</span>
          {!r.mois[mois] && <p className="muted small">Pas encore réglé pour ce mois : valeurs reprises du mois précédent (ou par défaut). Enregistrez pour les garder.</p>}
          <div className="mg-grille">
            {champ('Société de leads (forfait du mois)', m.forfaitLeadsHT, (n) => majMois({ forfaitLeadsHT: n }))}
            {champ('Meta, par jour de diffusion', m.budgetsJourHT.meta, (n) => majMois({ budgetsJourHT: { ...m.budgetsJourHT, meta: n } }))}
            {champ('Google, par jour de diffusion', m.budgetsJourHT.google, (n) => majMois({ budgetsJourHT: { ...m.budgetsJourHT, google: n } }))}
          </div>
          <p className="muted small">Quand les dépenses réelles Meta / Google sont lues automatiquement, ce sont elles qui comptent ; ces budgets servent sinon.</p>
          <h3>Charges fixes du mois <span className="muted small">({totalCharges.toLocaleString('fr-FR')} € HT)</span></h3>
          <div className="mg-grille">
            {(m.chargesFixes.length ? m.chargesFixes : CHARGES_DEFAUT).map((c, i) => champ(c.libelle, c.montantHT, (n) => majMois({ chargesFixes: m.chargesFixes.map((x, k) => (k === i ? { ...x, montantHT: n } : x)) })))}
          </div>
        </section>
        <ReglagesCadeauBloc c={r.cadeau} setC={(x) => { setMsg(null); setR({ ...r, cadeau: x }) }} d={r.devis} setD={(x) => { setMsg(null); setR({ ...r, devis: x }) }} />
        <button type="button" className="btn primary mg-save" onClick={async () => {
          const ok = await ecrireReglagesMarge({ ...r, mois: { ...r.mois, [mois]: r.mois[mois] ?? m ?? MOIS_DEFAUT } })
          setMsg(ok ? { ok: true, t: 'Réglages enregistrés ✓' } : { ok: false, t: 'Enregistrement impossible. Réessayez.' })
        }}>Enregistrer</button>
        {msg && <p className={msg.ok ? 'tech-ok' : 'error'} role="status">{msg.t}</p>}
        {/* 10/12/2026 : contrat de chaque technicien, utilisé par la marge automatique du dossier (enregistrement séparé, par technicien) */}
        <ReglagesTarifsTechniciens />
        {/* 16/12/2026 : réglages des attestations de remise d'un avantage commercial (signataire, conditions de l'offre, seuil, exercice ; enregistrement séparé) */}
        <ReglagesCadeauxBloc />
      </div>
    </div>
  )
}
