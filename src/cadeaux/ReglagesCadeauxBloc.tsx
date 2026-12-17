import { useEffect, useState } from 'react'
import DateChamp from '../ui/DateChamp'
import { MAX_SIGNATURE_SOCIETE, deposerSignatureSociete, enregistrerReglagesCadeaux, formatImage, lireReglagesCadeauxBase, lireSignatureSociete, retirerSignatureSociete } from './service'
import { REGLAGES_CADEAUX_DEFAUT, type ReglagesCadeaux } from './types'
import './page-cadeaux.css'

// Réglages › Rentabilité (16/12/2026, demande du propriétaire) : réglages des attestations de remise d'un avantage commercial
// (app_settings, clé « cadeaux », administrateur seulement), enregistrés à part du reste de la page (bouton propre, comme les contrats
// des techniciens) : signataire et qualité, conditions de l'offre (version, date, lien https, historique des versions conservé),
// mention de l'avantage sur le devis et la facture (éteinte par défaut), seuil d'alerte et début de l'exercice de la page « Cadeaux »,
// image « signature + cachet » de la société (bucket privé « cadeaux »).

const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']
const nb = (s: string) => { const n = Number(String(s).replace(/\s/g, '').replace(',', '.')); return Number.isFinite(n) ? n : NaN }
const dateFr = (j: string) => (/^\d{4}-\d{2}-\d{2}/.test(j) ? `${j.slice(8, 10)}/${j.slice(5, 7)}/${j.slice(0, 4)}` : '')
const heureFr = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', year: 'numeric' }).format(d) }
const HTTPS = /^https:\/\/[^\s/]+\.[^\s]+$/

export default function ReglagesCadeauxBloc() {
  const [r, setR] = useState<ReglagesCadeaux | null>(null), [seuil, setSeuil] = useState('')
  const [lecture, setLecture] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null), [occupe, setOccupe] = useState(false)
  const [sig, setSig] = useState<string | null>(null), [sigPret, setSigPret] = useState(false), [sigOccupe, setSigOccupe] = useState(false)
  const [sigMsg, setSigMsg] = useState<{ ok: boolean; t: string } | null>(null)

  useEffect(() => {
    let vivant = true
    lireReglagesCadeauxBase().then((x: ReglagesCadeaux) => { if (vivant) { setR(x); setSeuil(String(x.seuilAlerte).replace('.', ',')) } })
      .catch(() => { if (vivant) { setLecture('Réglages des attestations illisibles (le fichier SQL 169 est-il appliqué ?). Valeurs par défaut affichées.'); setR(REGLAGES_CADEAUX_DEFAUT); setSeuil(String(REGLAGES_CADEAUX_DEFAUT.seuilAlerte)) } })
    lireSignatureSociete().then((o: Uint8Array | null) => { if (vivant && o?.length) setSig(URL.createObjectURL(new Blob([o as BlobPart], { type: formatImage(o) ?? 'image/png' }))) })
      .catch(() => { /* pas d'image : cadre vide imprimé */ }).finally(() => { if (vivant) setSigPret(true) })
    return () => { vivant = false }
  }, [])
  // l'adresse d'aperçu est libérée quand l'image change ou quand le bloc se ferme
  useEffect(() => () => { if (sig) URL.revokeObjectURL(sig) }, [sig])

  if (!r) return <section className="mg-bloc cx-reglages"><h3>Attestation de remise d’un avantage commercial</h3><p className="muted small">Chargement…</p></section>
  const maj = (p: Partial<ReglagesCadeaux>) => { setMsg(null); setR({ ...r, ...p }) }
  const historique = [...(r.conditionsHistorique ?? [])].reverse()

  async function enregistrer() {
    if (!r) return
    const s = nb(seuil), url = r.conditionsUrl.trim(), version = r.conditionsVersion.trim()
    if (!(s > 0)) { setMsg({ ok: false, t: 'Seuil d’alerte : un montant supérieur à 0 €.' }); return }
    if (url && !HTTPS.test(url)) { setMsg({ ok: false, t: 'Lien des conditions de l’offre : une adresse complète qui commence par https://' }); return }
    const net: ReglagesCadeaux = { ...r, signataireNom: r.signataireNom.trim(), signataireQualite: r.signataireQualite.trim() || 'Président', conditionsVersion: version, conditionsUrl: url, seuilAlerte: Math.round(s * 100) / 100 }
    // l'historique des conditions de l'offre est tenu par le service (enregistrerReglagesCadeaux, à partir de la base) : relu après l'enregistrement
    const avant = r.conditionsHistorique?.length ?? 0
    setOccupe(true); setMsg(null)
    try {
      await enregistrerReglagesCadeaux(net)
      const relu = await lireReglagesCadeauxBase().catch(() => net)
      setR(relu); setSeuil(String(relu.seuilAlerte).replace('.', ','))
      setMsg({ ok: true, t: (relu.conditionsHistorique?.length ?? 0) > avant ? `Réglages enregistrés ✓ (conditions version ${version || '—'} archivées)` : 'Réglages enregistrés ✓' })
    } catch (e) {
      setMsg({ ok: false, t: e instanceof Error && e.message ? e.message : 'Réglages non enregistrés. Réessayez.' })
    } finally { setOccupe(false) }
  }

  async function deposer(f: File | undefined) {
    setSigMsg(null)
    if (!f) return
    // type parfois absent (le service vérifie les premiers octets)
    if (f.type && f.type !== 'image/png' && f.type !== 'image/jpeg') { setSigMsg({ ok: false, t: 'Image PNG ou JPEG seulement.' }); return }
    if (f.size > MAX_SIGNATURE_SOCIETE) { setSigMsg({ ok: false, t: `Image trop lourde (${Math.round(MAX_SIGNATURE_SOCIETE / 1048576)} Mo au plus).` }); return }
    setSigOccupe(true)
    try {
      await deposerSignatureSociete(f)
      setSig(URL.createObjectURL(f))
      setSigMsg({ ok: true, t: 'Signature et cachet enregistrés ✓ : imprimés sur les prochaines attestations générées.' })
    } catch (e) {
      setSigMsg({ ok: false, t: e instanceof Error && e.message ? e.message : 'Image non enregistrée. Réessayez.' })
    } finally { setSigOccupe(false) }
  }
  async function retirer() {
    if (!window.confirm('Retirer l’image signature + cachet ? Les prochaines attestations auront un cadre vide « Signature et cachet ». Les attestations déjà générées ne changent pas.')) return
    setSigOccupe(true); setSigMsg(null)
    try { await retirerSignatureSociete(); setSig(null); setSigMsg({ ok: true, t: 'Image retirée.' }) }
    catch (e) { setSigMsg({ ok: false, t: e instanceof Error && e.message ? e.message : 'Image non retirée. Réessayez.' }) }
    finally { setSigOccupe(false) }
  }

  return (
    <section className="mg-bloc cx-reglages">
      <h3>Attestation de remise d’un avantage commercial</h3>
      <p className="muted small">Imprimé sur chaque nouvelle version de l’attestation (onglet Marge du dossier). Une attestation déjà générée ne change jamais : modifiez ici, puis « Régénérer » dans le dossier.</p>
      {lecture && <p className="mg-info">{lecture}</p>}

      <div className="mg-grille">
        <label className="mg-champ"><span>Nom du signataire</span><input type="text" value={r.signataireNom} maxLength={120} autoComplete="off" placeholder="Prénom Nom" onChange={(e) => maj({ signataireNom: e.target.value })} /></label>
        <label className="mg-champ"><span>Qualité du signataire</span><input type="text" value={r.signataireQualite} maxLength={80} placeholder="Président" onChange={(e) => maj({ signataireQualite: e.target.value })} /></label>
      </div>

      <h3>Conditions de l’offre</h3>
      <p className="muted small">Version en vigueur, imprimée sur l’attestation : « conditions version … du … ». Sans version, la mention n’est pas imprimée. Chaque attestation garde la version en vigueur à sa date.</p>
      <div className="mg-grille">
        <label className="mg-champ"><span>Version</span><input type="text" value={r.conditionsVersion} maxLength={40} placeholder="ex. 1" onChange={(e) => maj({ conditionsVersion: e.target.value })} /></label>
        <div className="mg-champ"><span>Date de la version</span><DateChamp value={r.conditionsDate} onChange={(x) => maj({ conditionsDate: x })} aria-label="Date de la version des conditions" /></div>
        <label className="mg-champ"><span>Lien vers la page des conditions</span><input type="url" inputMode="url" value={r.conditionsUrl} maxLength={300} placeholder="https://…" onChange={(e) => maj({ conditionsUrl: e.target.value })} /></label>
      </div>
      {historique.length > 0 && <div>
        <b className="small">Historique des versions</b>
        <ul className="cx-histo">{historique.map((x, i) => <li key={`${x.version}-${x.enregistreLe}-${i}`}>
          <b>Version {x.version}</b>{x.date && <span>du {dateFr(x.date)}</span>}
          {x.url && <a href={x.url} target="_blank" rel="noopener noreferrer">{x.url}</a>}
          <span className="muted small">{i === 0 ? 'en vigueur · ' : ''}enregistrée le {heureFr(x.enregistreLe) || '—'}</span>
        </li>)}</ul>
      </div>}

      <h3>Devis et facture</h3>
      <label className="mg-case"><input type="checkbox" checked={r.mentionDevis} onChange={(e) => maj({ mentionDevis: e.target.checked })} /> Mentionner l’avantage sur le devis et la facture</label>
      <p className="cx-aide">Éteinte par défaut : le devis et la facture ne parlent pas de l’avantage, l’attestation reste un document à part. Allumée : l’avantage remis au client est mentionné sur le devis et la facture.</p>

      <h3>Suivi comptable (page Cadeaux)</h3>
      <div className="mg-grille">
        <label className="mg-champ"><span>Seuil d’alerte du total de l’exercice</span>
          <span className="mg-saisie"><input value={seuil} inputMode="decimal" onChange={(e) => { setMsg(null); setSeuil(e.target.value) }} onFocus={(e) => e.target.select()} /><b className="mg-u">€ TTC</b></span></label>
        <label className="mg-champ"><span>Début de l’exercice comptable</span>
          <select value={r.debutExercice} onChange={(e) => maj({ debutExercice: Number(e.target.value) })}>{MOIS.map((m, i) => <option key={m} value={i + 1}>1er {m}</option>)}</select></label>
      </div>

      <h3>Signature et cachet de la société</h3>
      <p className="muted small">Image PNG (fond transparent conseillé) ou JPEG, {Math.round(MAX_SIGNATURE_SOCIETE / 1048576)} Mo au plus. Sans image, un cadre vide « Signature et cachet » est imprimé.</p>
      <div className="cx-signature">
        <div className="cx-signature-apercu">{!sigPret ? 'Chargement…' : sig ? <img src={sig} alt="Signature et cachet de la société" /> : 'Aucune image'}</div>
        <div className="cx-actions">
          <label className={`btn cx-fichier${sigOccupe ? ' disabled' : ''}`} aria-disabled={sigOccupe}>
            {sigOccupe ? 'Envoi…' : sig ? 'Remplacer l’image' : 'Déposer l’image'}
            <input type="file" accept="image/png,image/jpeg" disabled={sigOccupe} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void deposer(f) }} />
          </label>
          {sig && <button type="button" className="btn danger" disabled={sigOccupe} onClick={() => void retirer()}>Retirer</button>}
        </div>
      </div>
      {sigMsg && <p className={sigMsg.ok ? 'tech-ok' : 'error'} role="status">{sigMsg.t}</p>}

      <button type="button" className="btn primary mg-save" disabled={occupe} onClick={() => void enregistrer()}>{occupe ? 'Enregistrement…' : 'Enregistrer les réglages des attestations'}</button>
      {msg && <p className={msg.ok ? 'tech-ok' : 'error'} role="status">{msg.t}</p>}
    </section>
  )
}
