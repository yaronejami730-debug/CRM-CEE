import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../supabase'
import { uuid } from '../lib/uuid'
import { appelerTech } from '../tech/api'
import { COLLE_MAX_HT, LIBELLE_ETAT, decompte, echeanceFacture, etatPose, euros, totalDecompte, type EtatPoseFact, type FactureDec, type PoseDec } from '../../supabase/functions/_shared/factures-tech'
import DateChamp from '../ui/DateChamp'

// Factures des techniciens (10/12/2026, SQL 154). Demande du propriétaire : « je vais envoyer les factures des techniciens (payées ou non) ».
// Pour chaque pose : montant dû (contrat), facture reçue ou non (PDF), payée ou non (date, montant) ; décompte par technicien au fil de l'eau
// (dû, facturé, payé, reste à payer, retard, prochaine échéance d'après l'art. 10 du contrat) ; l'appel à facturation envoyé (auto ou bureau).

interface Contact { id: string; prenom: string | null; nom: string | null; entreprise: string | null; type: string }
interface Pose extends PoseDec {
  pose_le: string | null; appel_par: string | null; appel_canaux: string | null; note: string | null
  dossiers: { numero: string | null; plaque: string | null; client_prenom: string | null; client_nom: string | null; statut: string | null } | null
}
interface Facture extends FactureDec { numero: string | null; pdf_path: string | null; pdf_nom: string | null; paiement_note: string | null; note: string | null; created_at: string }

const TYPES_TECH = ['Technicien', 'Partenaire technicien']
const nomDe = (c: Contact | undefined) => c ? (c.entreprise || [c.prenom, c.nom].filter(Boolean).join(' ') || 'Technicien') : 'Technicien retiré'
const jourParis = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date())
const dateFr = (j: string | null | undefined) => (j ? new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${j.slice(0, 10)}T00:00:00Z`)) : '—')
const heureFr = (iso: string | null | undefined) => (iso ? new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)) : '')
const num = (v: string) => { const n = Number(v.replace(',', '.')); return Number.isFinite(n) ? n : NaN }
const COULEUR: Record<EtatPoseFact, string> = { en_attente_photos: 'var(--muted, #888)', a_appeler: '#b26b00', appel_envoye: '#2c6db5', facture_recue: '#7a4fc4', en_retard: '#c0392b', payee: '#1e8a4c' }
const ERR = (m: string) => (m.includes('row-level') || m.includes('permission') ? 'Réservé au bureau.' : m.includes('tech_factures') || m.includes('tech_poses') ? 'Le fichier SQL 154 n’est pas encore appliqué.' : m)

export default function FacturesTech() {
  const [contacts, setContacts] = useState<Contact[]>([]), [poses, setPoses] = useState<Pose[] | null>(null), [factures, setFactures] = useState<Facture[]>([])
  const [tech, setTech] = useState(''), [filtre, setFiltre] = useState<'' | EtatPoseFact>('')
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null), [nouvelle, setNouvelle] = useState(false)
  const auj = jourParis()

  const lire = async () => {
    const [c, p, f] = await Promise.all([
      supabase.from('contacts').select('id,prenom,nom,entreprise,type').in('type', TYPES_TECH).order('entreprise').order('nom'),
      supabase.from('tech_poses').select('dossier_id,contact_id,montant_du,colle,avec_expert,pose_le,payable_at,appel_at,appel_par,appel_canaux,facture_id,note,dossiers(numero,plaque,client_prenom,client_nom,statut)').order('pose_le', { ascending: false }).limit(2000),
      supabase.from('tech_factures').select('id,contact_id,numero,date_emission,montant,pdf_path,pdf_nom,payee_le,paye_montant,paiement_note,note,created_at').order('date_emission', { ascending: false }).limit(2000),
    ])
    setContacts((c.data as Contact[] | null) ?? [])
    setPoses(((p.data as unknown as Pose[] | null) ?? []).map((x) => ({ ...x, montant_du: Number(x.montant_du), colle: x.colle == null ? null : Number(x.colle) })))
    setFactures(((f.data as Facture[] | null) ?? []).map((x) => ({ ...x, montant: Number(x.montant), paye_montant: x.paye_montant == null ? null : Number(x.paye_montant) })))
    const e = p.error ?? f.error
    if (e) setMsg({ ok: false, t: ERR(e.message) })
  }
  useEffect(() => { void lire() }, [])

  const parId = useMemo(() => new Map(contacts.map((c) => [c.id, c])), [contacts])
  const factureDe = useMemo(() => new Map(factures.map((f) => [f.id, f])), [factures])
  const lignes = useMemo(() => decompte(poses ?? [], factures, auj).sort((a, b) => b.reste + b.nonFacture - (a.reste + a.nonFacture)), [poses, factures, auj])
  const total = useMemo(() => totalDecompte(lignes), [lignes])
  const visibles = (poses ?? []).filter((p) => (!tech || p.contact_id === tech) && (!filtre || etatPose(p, p.facture_id ? factureDe.get(p.facture_id) : undefined, poses ?? [], auj) === filtre))
  const facturesVisibles = factures.filter((f) => !tech || f.contact_id === tech)

  async function majPose(id: string, champs: Partial<Pick<Pose, 'montant_du' | 'colle' | 'avec_expert' | 'facture_id' | 'note'>>) {
    const { error } = await supabase.from('tech_poses').update(champs).eq('dossier_id', id)
    if (error) { setMsg({ ok: false, t: ERR(error.message) }); return }
    setPoses((l) => l?.map((p) => (p.dossier_id === id ? { ...p, ...champs } : p)) ?? l)
  }
  async function voirPdf(f: Facture) {
    if (!f.pdf_path) return
    const { data, error } = await supabase.storage.from('factures-tech').createSignedUrl(f.pdf_path, 120)
    if (error || !data) { setMsg({ ok: false, t: 'PDF introuvable.' }); return }
    window.open(data.signedUrl, '_blank', 'noopener')
  }
  async function supprimer(f: Facture) {
    if (!window.confirm(`Supprimer la facture ${f.numero ?? ''} de ${nomDe(parId.get(f.contact_id))} ? Les poses redeviennent « facture attendue ».`)) return
    const { error } = await supabase.from('tech_factures').delete().eq('id', f.id)
    if (error) { setMsg({ ok: false, t: ERR(error.message) }); return }
    if (f.pdf_path) await supabase.storage.from('factures-tech').remove([f.pdf_path])
    setMsg({ ok: true, t: 'Facture supprimée.' }); void lire()
  }

  return (
    <div className="page">
      <header className="page-head"><div className="page-head-main"><h1>Factures des techniciens</h1>
        <p className="sub">Ce qu’on doit à chaque technicien, pose par pose : facture reçue ou non, payée ou non. L’appel à facturation part tout seul (notification + e-mail) dès que la pose est terminée avec toutes ses photos, une seule fois.
          Délais du contrat (art. 10) : sans expert, payée entre 15 et 30 jours après la facture (14 jours à partir du 1er mars 2027) ; avec expert, 60 jours au plus.</p></div></header>
      <main style={{ display: 'grid', gap: 16 }}>
        {msg && <p className={msg.ok ? 'okmsg' : 'error'} role="status">{msg.t}</p>}

        <section className="panel">
          <h2 className="ph">Décompte par technicien</h2>
          {poses === null ? <p className="muted">Chargement…</p> : !lignes.length ? <p className="muted">Aucune pose terminée pour l’instant.</p>
            : <div className="table-wrap"><table className="table"><thead><tr><th>Technicien</th><th>Poses</th><th>Dû (contrat)</th><th>Facture pas reçue</th><th>Facturé</th><th>Payé</th><th>Reste à payer</th><th>Prochaine échéance</th></tr></thead><tbody>
              {lignes.map((l) => <tr key={l.contact_id} style={{ cursor: 'pointer', fontWeight: tech === l.contact_id ? 700 : undefined }} onClick={() => setTech(tech === l.contact_id ? '' : l.contact_id)}>
                <td><b>{nomDe(parId.get(l.contact_id))}</b></td><td>{l.poses}</td><td>{euros(l.du)}</td><td>{euros(l.nonFacture)}</td><td>{euros(l.facture)}</td><td>{euros(l.paye)}</td>
                <td><b>{euros(l.reste)}</b>{l.enRetard > 0 && <div className="small" style={{ color: COULEUR.en_retard }}>dont {euros(l.enRetard)} en retard</div>}</td>
                <td>{l.prochaineEcheance ? `au plus tard le ${dateFr(l.prochaineEcheance)}` : '—'}</td>
              </tr>)}
              <tr style={{ borderTop: '2px solid currentColor' }}><td><b>Total</b></td><td>{total.poses}</td><td>{euros(total.du)}</td><td>{euros(total.nonFacture)}</td><td>{euros(total.facture)}</td><td>{euros(total.paye)}</td>
                <td><b>{euros(total.reste)}</b>{total.enRetard > 0 && <div className="small" style={{ color: COULEUR.en_retard }}>dont {euros(total.enRetard)} en retard</div>}</td><td>{total.prochaineEcheance ? dateFr(total.prochaineEcheance) : '—'}</td></tr>
            </tbody></table></div>}
          <p className="muted small" style={{ marginTop: 8 }}>Dû = prix de la pose (prix figé du rendez-vous, sinon le montant par défaut) + colle déclarée ({COLLE_MAX_HT} € HT max par pose). Cliquez sur un technicien pour ne voir que ses poses.</p>
        </section>

        <section className="panel">
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'end' }}>
            <h2 className="ph" style={{ marginRight: 'auto' }}>Poses</h2>
            <label className="small">Technicien <select value={tech} onChange={(e) => setTech(e.target.value)}><option value="">Tous</option>{contacts.map((c) => <option key={c.id} value={c.id}>{nomDe(c)}</option>)}</select></label>
            <label className="small">État <select value={filtre} onChange={(e) => setFiltre(e.target.value as EtatPoseFact | '')}><option value="">Tous</option>{(Object.keys(LIBELLE_ETAT) as EtatPoseFact[]).map((k) => <option key={k} value={k}>{LIBELLE_ETAT[k]}</option>)}</select></label>
          </div>
          {poses !== null && !visibles.length ? <p className="muted">Aucune pose.</p> : poses !== null &&
            <div className="table-wrap"><table className="table"><thead><tr><th>Pose</th><th>Dossier</th><th>Technicien</th><th>Montant dû</th><th>Colle</th><th>Expert</th><th>Appel à facturation</th><th>Facture</th><th>État</th></tr></thead><tbody>
              {visibles.map((p) => {
                const f = p.facture_id ? factureDe.get(p.facture_id) : undefined, et = etatPose(p, f, poses, auj), ech = f ? echeanceFacture(f, poses) : null
                const d = p.dossiers
                return <tr key={p.dossier_id}>
                  <td>{dateFr(p.pose_le)}</td>
                  <td><Link to={`/dossiers/${p.dossier_id}`}>{d?.numero ?? 'Dossier'}</Link>{d?.plaque && <div className="small">{d.plaque}</div>}<div className="muted small">{[d?.client_prenom, d?.client_nom].filter(Boolean).join(' ')}</div></td>
                  <td className="small">{nomDe(parId.get(p.contact_id ?? ''))}</td>
                  <td><input aria-label="Montant dû" inputMode="decimal" style={{ width: 80 }} defaultValue={String(p.montant_du)} disabled={!!f}
                    onBlur={(e) => { const n = num(e.target.value); if (Number.isFinite(n) && n >= 0 && n <= 2000 && n !== p.montant_du) void majPose(p.dossier_id, { montant_du: n }) }} /> €</td>
                  <td><input aria-label="Colle" inputMode="decimal" style={{ width: 60 }} defaultValue={p.colle == null ? '' : String(p.colle)} placeholder="—"
                    onBlur={(e) => { const v = e.target.value.trim(), n = v === '' ? null : num(v); if (n === null || (Number.isFinite(n) && n >= 0 && n <= COLLE_MAX_HT)) { if (n !== p.colle) void majPose(p.dossier_id, { colle: n }) } else setMsg({ ok: false, t: `Colle : ${COLLE_MAX_HT} € HT maximum par pose (contrat).` }) }} /> €</td>
                  <td><input type="checkbox" aria-label="Dossier avec expert" checked={!!p.avec_expert} onChange={(e) => void majPose(p.dossier_id, { avec_expert: e.target.checked })} /></td>
                  <td className="small">{p.appel_at ? <>{heureFr(p.appel_at)}<div className="muted">{p.appel_par === 'auto' ? 'automatique' : 'par le bureau'}{p.appel_canaux ? ` · ${p.appel_canaux}` : ''}</div></> : <span className="muted">pas encore</span>}</td>
                  <td className="small">{f ? <><button type="button" className="btn ghost small" onClick={() => void voirPdf(f)} disabled={!f.pdf_path}>{f.numero ? `N° ${f.numero}` : 'Facture'}</button><div className="muted">du {dateFr(f.date_emission)} · {euros(f.montant)}</div></> : <span className="muted">pas reçue</span>}</td>
                  <td className="small"><b style={{ color: COULEUR[et] }}>{LIBELLE_ETAT[et]}</b>
                    {f?.payee_le ? <div>le {dateFr(f.payee_le)} ({euros(f.paye_montant)})</div> : ech ? <div>{ech.auPlusTot ? `entre le ${dateFr(ech.auPlusTot)} et le ${dateFr(ech.auPlusTard)}` : `au plus tard le ${dateFr(ech.auPlusTard)}`}</div> : null}</td>
                </tr>
              })}
            </tbody></table></div>}
        </section>

        <section className="panel">
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}><h2 className="ph" style={{ marginRight: 'auto' }}>Factures reçues</h2>
            {!nouvelle && <button type="button" className="btn primary" style={{ width: 'auto' }} onClick={() => setNouvelle(true)}>＋ Enregistrer une facture</button>}</div>
          {nouvelle && <NouvelleFacture contacts={contacts} poses={poses ?? []} techInitial={tech} onFin={(m) => { setNouvelle(false); if (m) { setMsg(m); void lire() } }} />}
          {!facturesVisibles.length ? <p className="muted">Aucune facture enregistrée.</p>
            : <div style={{ display: 'grid', gap: 10, marginTop: 10 }}>{facturesVisibles.map((f) => <LigneFacture key={f.id} f={f} poses={(poses ?? []).filter((p) => p.facture_id === f.id)} toutes={poses ?? []} nom={nomDe(parId.get(f.contact_id))} auj={auj}
              onPdf={() => void voirPdf(f)} onSupprimer={() => void supprimer(f)} onFait={(m) => { setMsg(m); void lire() }} />)}</div>}
        </section>
      </main>
    </div>
  )
}

function LigneFacture({ f, poses, toutes, nom, auj, onPdf, onSupprimer, onFait }: { f: Facture; poses: Pose[]; toutes: Pose[]; nom: string; auj: string; onPdf: () => void; onSupprimer: () => void; onFait: (m: { ok: boolean; t: string }) => void }) {
  const [payer, setPayer] = useState(false), [le, setLe] = useState(auj), [montant, setMontant] = useState(String(f.montant)), [busy, setBusy] = useState(false)
  const ech = echeanceFacture(f, toutes), retard = !f.payee_le && ech && ech.auPlusTard < auj
  async function enregistrer(paye: boolean) {
    const m = num(montant)
    if (paye && (!/^\d{4}-\d{2}-\d{2}$/.test(le) || !Number.isFinite(m) || m < 0)) { onFait({ ok: false, t: 'Indiquez la date et le montant payé.' }); return }
    setBusy(true)
    const { error } = await supabase.from('tech_factures').update(paye ? { payee_le: le, paye_montant: m } : { payee_le: null, paye_montant: null }).eq('id', f.id)
    // 15/12/2026 : le technicien est prévenu que sa facture est payée (une seule fois par facture)
    const r = !error && paye ? await appelerTech<{ deja?: boolean }>({ action: 'crm_facture_payee', facture: f.id }).catch(() => null) : null
    setBusy(false); setPayer(false)
    onFait(error ? { ok: false, t: ERR(error.message) } : { ok: true, t: paye ? `Facture de ${nom} marquée payée le ${dateFr(le)}.${r && !r.deja ? ' Technicien prévenu.' : ''}` : 'Paiement annulé.' })
  }
  return (
    <div className="calib-q" style={{ display: 'grid', gap: 6 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'baseline' }}>
        <b>{nom}</b><span>{f.numero ? `N° ${f.numero}` : 'Sans numéro'} · du {dateFr(f.date_emission)} · <b>{euros(f.montant)}</b></span>
        <span style={{ marginLeft: 'auto', color: f.payee_le ? COULEUR.payee : retard ? COULEUR.en_retard : COULEUR.facture_recue, fontWeight: 600 }}>
          {f.payee_le ? `Payée le ${dateFr(f.payee_le)} (${euros(f.paye_montant)})` : retard ? `En retard (échéance ${dateFr(ech!.auPlusTard)})` : ech ? `À payer ${ech.auPlusTot ? `entre le ${dateFr(ech.auPlusTot)} et le ${dateFr(ech.auPlusTard)}` : `au plus tard le ${dateFr(ech.auPlusTard)}`}` : 'À payer'}</span>
      </div>
      <small className="muted">{poses.length ? `Pose${poses.length > 1 ? 's' : ''} : ${poses.map((p) => [p.dossiers?.plaque, p.dossiers?.numero].filter(Boolean).join(' / ') || 'dossier').join(', ')} · dû ${euros(poses.reduce((s, p) => s + p.montant_du + (p.colle ?? 0), 0))}` : 'Aucune pose rattachée.'}{ech ? ` · ${ech.texte}` : ''}{f.note ? ` · ${f.note}` : ''}</small>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {f.pdf_path && <button type="button" className="btn ghost small" onClick={onPdf}>Voir le PDF</button>}
        {!f.payee_le && !payer && <button type="button" className="btn primary small" style={{ width: 'auto' }} onClick={() => setPayer(true)}>Marquer payée</button>}
        {f.payee_le && <button type="button" className="btn ghost small" disabled={busy} onClick={() => void enregistrer(false)}>Annuler le paiement</button>}
        <button type="button" className="btn ghost small" onClick={onSupprimer}>Supprimer</button>
      </div>
      {payer && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'end' }}>
        <label className="small">Payée le <DateChamp value={le} onChange={(v) => setLe(v)} /></label>
        <label className="small">Montant <input inputMode="decimal" style={{ width: 90 }} value={montant} onChange={(e) => setMontant(e.target.value)} /> €</label>
        <button type="button" className="btn primary small" style={{ width: 'auto' }} disabled={busy} onClick={() => void enregistrer(true)}>{busy ? '…' : 'Enregistrer'}</button>
        <button type="button" className="btn ghost small" onClick={() => setPayer(false)}>Annuler</button>
      </div>}
    </div>
  )
}

/** Enregistrer une facture reçue : technicien, n°, date d'émission, montant, PDF, poses couvertes, payée ou non */
function NouvelleFacture({ contacts, poses, techInitial, onFin }: { contacts: Contact[]; poses: Pose[]; techInitial: string; onFin: (m: { ok: boolean; t: string } | null) => void }) {
  const [tech, setTech] = useState(techInitial), [numero, setNumero] = useState(''), [date, setDate] = useState(jourParis()), [montant, setMontant] = useState('')
  const [choix, setChoix] = useState<string[]>([]), [pdf, setPdf] = useState<File | null>(null), [payee, setPayee] = useState(false), [payeeLe, setPayeeLe] = useState(jourParis())
  const [note, setNote] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const libres = poses.filter((p) => p.contact_id === tech && !p.facture_id)
  const suggere = poses.filter((p) => choix.includes(p.dossier_id)).reduce((s, p) => s + p.montant_du + (p.colle ?? 0), 0)

  async function enregistrer() {
    const m = num(montant || String(suggere))
    if (!tech) { setErr('Choisissez le technicien.'); return }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { setErr('Indiquez la date de la facture.'); return }
    if (!Number.isFinite(m) || m < 0 || m > 100000) { setErr('Indiquez le montant de la facture.'); return }
    if (pdf && pdf.size > 10 * 1024 * 1024) { setErr('PDF trop lourd (10 Mo maximum).'); return }
    if (pdf && !['application/pdf', 'image/jpeg', 'image/png'].includes(pdf.type)) { setErr('Envoyez un PDF (ou une photo JPEG/PNG).'); return }
    setBusy(true); setErr('')
    const id = uuid()
    let chemin: string | null = null
    if (pdf) {
      chemin = `${tech}/${id}.${pdf.type === 'application/pdf' ? 'pdf' : pdf.type === 'image/png' ? 'png' : 'jpg'}`
      const up = await supabase.storage.from('factures-tech').upload(chemin, pdf, { contentType: pdf.type, upsert: false })
      if (up.error) { setBusy(false); setErr(ERR(up.error.message)); return }
    }
    const ins = await supabase.from('tech_factures').insert({ id, contact_id: tech, numero: numero.trim() || null, date_emission: date, montant: m, pdf_path: chemin, pdf_nom: pdf?.name.slice(0, 200) ?? null,
      note: note.trim() || null, ...(payee ? { payee_le: payeeLe, paye_montant: m } : {}) })
    if (ins.error) { if (chemin) await supabase.storage.from('factures-tech').remove([chemin]); setBusy(false); setErr(ERR(ins.error.message)); return }
    if (choix.length) {
      const up = await supabase.from('tech_poses').update({ facture_id: id }).in('dossier_id', choix)
      if (up.error) { setBusy(false); onFin({ ok: false, t: `Facture enregistrée, mais les poses n’ont pas été rattachées : ${ERR(up.error.message)}` }); return }
    }
    setBusy(false)
    onFin({ ok: true, t: `Facture enregistrée${choix.length ? ` (${choix.length} pose${choix.length > 1 ? 's' : ''})` : ''}${payee ? ', payée' : ''}.` })
  }

  return (
    <div className="form" style={{ display: 'grid', gap: 10, marginTop: 12, maxWidth: 640 }}>
      <h3 style={{ margin: 0 }}>Nouvelle facture d’un technicien</h3>
      <label>Technicien<select value={tech} onChange={(e) => { setTech(e.target.value); setChoix([]) }}><option value="">Choisir…</option>{contacts.map((c) => <option key={c.id} value={c.id}>{nomDe(c)}</option>)}</select></label>
      {tech && <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'grid', gap: 4 }}>
        <legend className="small"><b>Poses couvertes par cette facture</b></legend>
        {!libres.length ? <small className="muted">Aucune pose de ce technicien sans facture.</small> : libres.map((p) => <label key={p.dossier_id} className="small" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input type="checkbox" checked={choix.includes(p.dossier_id)} onChange={(e) => setChoix((l) => (e.target.checked ? [...l, p.dossier_id] : l.filter((x) => x !== p.dossier_id)))} />
          {dateFr(p.pose_le)} · {[p.dossiers?.plaque, p.dossiers?.numero].filter(Boolean).join(' / ') || 'dossier'} · {[p.dossiers?.client_prenom, p.dossiers?.client_nom].filter(Boolean).join(' ')} · dû {euros(p.montant_du + (p.colle ?? 0))}
        </label>)}
      </fieldset>}
      <label>N° de la facture<input value={numero} maxLength={60} onChange={(e) => setNumero(e.target.value)} /></label>
      <label>Date de la facture (émission)<DateChamp value={date} onChange={(v) => setDate(v)} /></label>
      <label>Montant total de la facture (colle comprise)<input inputMode="decimal" value={montant} placeholder={suggere ? String(suggere) : ''} onChange={(e) => setMontant(e.target.value)} /></label>
      {suggere > 0 && <small className="muted">Montant dû d’après le contrat pour les poses cochées : {euros(suggere)}.</small>}
      <label>Facture (PDF)<input type="file" accept="application/pdf,image/jpeg,image/png" onChange={(e) => setPdf(e.target.files?.[0] ?? null)} /></label>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="checkbox" checked={payee} onChange={(e) => setPayee(e.target.checked)} /> Déjà payée</label>
      {payee && <label>Payée le<DateChamp value={payeeLe} onChange={(v) => setPayeeLe(v)} /></label>}
      <label>Note (facultatif)<input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></label>
      {err && <p className="error" role="alert">{err}</p>}
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" className="btn primary" style={{ width: 'auto' }} disabled={busy} onClick={() => void enregistrer()}>{busy ? 'Enregistrement…' : 'Enregistrer la facture'}</button>
        <button type="button" className="btn ghost" style={{ width: 'auto' }} disabled={busy} onClick={() => onFin(null)}>Annuler</button>
      </div>
    </div>
  )
}
