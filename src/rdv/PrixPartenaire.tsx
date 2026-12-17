import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../supabase'
import { useAuth } from '../lib/auth'
import { TarifTechnicien } from '../vendor'
import { qProfiles } from '../offline/queries'
import { chargerCommunes, trouverCommune, type Commune } from '../tarifs/communes'
import { detailPrix, grillePerimee, horsZone, type DetailPrix, type Partenaire } from '../tarifs/grille'
import type { Dossier } from '../dossiers/types'
import { dateTimeFR } from '../dossiers/types'
import { reglages } from './data'
import type { TarifReglages } from '../tarifs/grille'

const eur = (n: number | null | undefined) => (n == null ? '—' : `${n.toFixed(2).replace('.', ',')} €`)
const min = (n: number | null | undefined) => (n == null ? '—' : `${Math.round(n)} min`)

/** Partenaire technicien assigné au dossier (profil → fiche contact → fiche tarif), sinon null : un salarié n'a pas de prix à l'intervention. */
export function usePartenaireDuDossier(dossier: Dossier): { partenaire: Partenaire | null; pret: boolean } {
  const [partenaire, setP] = useState<Partenaire | null>(null)
  const [pret, setPret] = useState(false)
  useEffect(() => {
    let mort = false
    ;(async () => {
      const prof = dossier.technicien_id ? (await qProfiles().catch(() => [])).find((p) => p.id === dossier.technicien_id) : null
      const cid = prof?.contact_id ?? null
      const { data } = cid ? await supabase.from('partenaires_tarif').select('*').eq('contact_id', cid).maybeSingle() : { data: null }
      if (!mort) { setP((data as Partenaire | null) ?? null); setPret(true) }
    })().catch(() => { if (!mort) setPret(true) })
    return () => { mort = true }
  }, [dossier.technicien_id])
  return { partenaire, pret }
}

// Prix de l'intervention d'un partenaire technicien : lu dans sa grille pour la commune du client, figé à la validation (jamais recalculé ensuite).
export default function PrixPartenaire({ dossier, partenaire, onChange }: { dossier: Dossier; partenaire: Partenaire; onChange: () => void }) {
  const { isAdmin } = useAuth()
  const [communes, setCommunes] = useState<Commune[] | null>(null)
  const [reg, setReg] = useState<TarifReglages | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => { chargerCommunes().then(setCommunes).catch(() => setErr('Liste des communes indisponible.')); reglages().then((r) => setReg(r.tarifs)).catch(() => undefined) }, [])

  const fige = dossier.prix_fige_at ? (dossier.prix_detail as DetailPrix | null) : null
  const commune = useMemo(() => (communes && dossier.rdv_lat != null ? trouverCommune(communes, { insee: dossier.rdv_code_insee, lat: dossier.rdv_lat, lon: dossier.rdv_lon }) : null), [communes, dossier.rdv_code_insee, dossier.rdv_lat, dossier.rdv_lon])
  const direct = useMemo(() => (partenaire.depart_lat != null && partenaire.depart_lon != null && dossier.rdv_lat != null && dossier.rdv_lon != null && reg
    ? TarifTechnicien.estimerTrajet(partenaire.depart_lat, partenaire.depart_lon, dossier.rdv_lat, dossier.rdv_lon, { creneau: reg.creneau, conso: Number(partenaire.conso), prixCarburant: reg.gazole }) : null), [partenaire, dossier.rdv_lat, dossier.rdv_lon, reg])
  const hz = !fige && !!commune && horsZone(partenaire, commune.dep)
  const calcule = useMemo(() => (!fige && !hz && partenaire.grille && commune && reg ? detailPrix(partenaire.grille, partenaire, commune.code_insee, commune.nom, reg.pas, direct) : null), [fige, hz, partenaire, commune, reg, direct])
  const d = fige ?? calcule
  const perimee = !!reg && grillePerimee(partenaire, reg)
  const nom = partenaire.raison_sociale || 'Partenaire'

  async function figer() {
    if (!calcule) return
    setBusy(true); setErr('')
    const { error } = await supabase.from('dossiers').update({ prix_partenaire: calcule.prix, prix_detail: calcule, prix_partner_id: partenaire.contact_id }).eq('id', dossier.id)
    setBusy(false)
    if (error) return setErr(error.message.replace(/^.*?: /, ''))
    onChange()
  }
  async function degeler() {
    if (!confirm('Dégeler le prix ? Il sera recalculé à la prochaine validation.')) return
    setBusy(true)
    const { error } = await supabase.from('dossiers').update({ prix_partenaire: null }).eq('id', dossier.id)
    setBusy(false)
    if (error) setErr(error.message.replace(/^.*?: /, '')); else onChange()
  }

  return (
    <div className="rdv-prix">
      <h4>Prix de l’intervention · {nom}</h4>
      {!partenaire.grille && <p className="alert-o">La grille de ce partenaire n’est pas encore calculée (Réglages › Tarifs partenaires › Calculer la grille).</p>}
      {partenaire.grille && perimee && !fige && <p className="alert-o">La grille est périmée (réglages modifiés) : elle se recalcule en ouvrant Réglages › Tarifs partenaires.</p>}
      {hz && commune && <p className="alert-o">Hors zone : {nom} ne dessert pas le département {commune.dep} ({commune.nom}). Choisis un autre partenaire.</p>}
      {dossier.rdv_lat == null && !fige && <p className="muted small">Choisis une adresse localisée pour calculer le prix.</p>}
      {d ? (
        <>
          <div className="rdv-prix-big"><b>{eur(d.prix)}</b><span>{fige ? `figé le ${dateTimeFR(dossier.prix_fige_at!)}` : 'à valider'} · {d.commune}</span></div>
          <table className="mini rdv-table"><tbody>
            <tr><td>Prix de base</td><td>{eur(d.prixMin)}</td></tr>
            <tr><td>Détour de la commune (tournée)</td><td>{d.detourKm.toFixed(1).replace('.', ',')} km · {min(d.detourMinFluide)} sans trafic · {min(d.detourMinTrafic)} avec bouchons · {d.detourLitres.toFixed(2).replace('.', ',')} L</td></tr>
            <tr><td>Part trajet</td><td>+ {eur(d.partTrajet)}</td></tr>
            <tr><td>Prix arrondi{d.pas > 1 ? ` (paliers de ${d.pas} €)` : ''}</td><td><b>{eur(d.prix)}</b></td></tr>
            <tr><td>Carburant estimé (détour moyen)</td><td>{eur(d.detourEssence)}</td></tr>
            <tr><td>Trajet direct départ → client</td><td>{d.directKm == null ? '—' : `${d.directKm.toFixed(1).replace('.', ',')} km · ${min(d.directMinFluide)} sans trafic · ${min(d.directMinTrafic)} avec bouchons · ${eur(d.directEssence)} de carburant`}</td></tr>
            <tr className="total"><td>Coût total de l’intervention</td><td><b>{eur(d.coutTotal)}</b> <span className="muted small">(prix payé au partenaire, carburant compris)</span></td></tr>
          </tbody></table>
          <p className="hint">Distances, durées et carburant : estimations (bouchons simulés), pas du trafic en temps réel.</p>
        </>) : partenaire.grille && commune === null && dossier.rdv_lat != null ? <p className="muted">Commune introuvable dans la grille.</p> : null}
      {err && <p className="error" role="alert">{err}</p>}
      <div className="actions">
        {!fige && calcule && <button className="btn primary" disabled={busy} onClick={figer}>{busy ? '…' : 'Valider et figer le prix'}</button>}
        {fige && isAdmin && <button className="btn" disabled={busy} onClick={degeler}>Dégeler (super administrateur)</button>}
      </div>
      {fige && dossier.prix_partner_id && dossier.prix_partner_id !== partenaire.contact_id && <p className="alert-o">Le prix a été figé pour un autre partenaire que celui assigné aujourd’hui.</p>}
    </div>)
}
