import { useState } from 'react'
import { supabase } from '../supabase'
import type { Partenaire, ReglagesTechnicien } from './grille'
import type { ContactLite } from './TechnicienForm'

// Apporteur d'affaires (sans être technicien) : prénom, nom, téléphone, e-mail (pour recevoir la confirmation de chaque dossier apporté),
// et sa commission, entièrement paramétrable : échange de bons procédés (rien), montant fixe par client ramené, ou pourcentage sur une base.
// À l'enregistrement, son lien d'apporteur est généré et affiché (TarifsAdmin.lienApporteur).
export const TYPE_APPORTEUR = "Apporteur d'affaires"
export type Commission = NonNullable<ReglagesTechnicien['commission']>
const num = (s: string) => Number(s.replace(',', '.'))
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/

/** Texte lisible de la commission d'un apporteur (liste des techniciens, mails). */
export function commissionTexte(c: Commission | null | undefined): string {
  if (!c || c.mode === 'bons') return 'Échange de bons procédés (pas de commission)'
  if (c.mode === 'pourcentage') return `${c.taux ?? 0} % ${c.base === 'pose' ? 'du prix payé au technicien' : 'du montant facturé'} par client ramené`
  return `${c.client_ramene ?? 0} € par client ramené`
}

export default function ApporteurForm({ contact, partenaire, onClose, onDone }: {
  contact?: ContactLite; partenaire?: Partenaire | null; onClose: () => void
  /** `contact` : la fiche créée ou modifiée, pour générer / afficher son lien tout de suite */ onDone: (message: { ok: boolean; texte: string }, contact?: ContactLite) => void
}) {
  const edition = !!contact
  const c0 = partenaire?.reglages?.commission
  const [f, setF] = useState({ prenom: contact?.prenom ?? '', nom: contact?.nom ?? '', telephone: contact?.telephone ?? '', email: contact?.email ?? '', entreprise: contact?.entreprise ?? '' })
  const [mode, setMode] = useState<'bons' | 'fixe' | 'pourcentage'>(c0?.mode ?? (c0?.client_ramene != null ? 'fixe' : 'bons'))
  const [montant, setMontant] = useState(c0?.client_ramene != null ? String(c0.client_ramene) : '')
  const [taux, setTaux] = useState(c0?.taux != null ? String(c0.taux) : '')
  const [base, setBase] = useState<'facture' | 'pose'>(c0?.base ?? 'facture')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF((o) => ({ ...o, [k]: e.target.value }))

  async function enregistrer(e: React.FormEvent) {
    e.preventDefault(); setErr('')
    if (!f.prenom.trim() || !f.nom.trim()) return setErr('Prénom et nom obligatoires.')
    if (f.telephone.replace(/\D/g, '').length < 6) return setErr('Numéro de téléphone obligatoire.')
    if (f.email.trim() && !EMAIL.test(f.email.trim())) return setErr('Adresse e-mail invalide.')
    const commission: Commission = { mode }
    if (mode === 'fixe') { const m = num(montant); if (!montant.trim() || !Number.isFinite(m) || m < 0) return setErr('Indique le montant fixe par client ramené (en €).'); commission.client_ramene = m }
    if (mode === 'pourcentage') { const t = num(taux); if (!taux.trim() || !Number.isFinite(t) || t <= 0 || t > 100) return setErr('Indique le pourcentage (entre 0 et 100).'); commission.taux = t; commission.base = base }
    setBusy(true)
    const clean = (v: string) => (v.trim() ? v.trim() : null)
    const identite = { prenom: f.prenom.trim(), nom: f.nom.trim(), telephone: clean(f.telephone), email: clean(f.email), entreprise: clean(f.entreprise) }
    let id = contact?.id ?? ''
    if (edition) {
      const up = await supabase.from('contacts').update(identite).eq('id', id)
      if (up.error) { setBusy(false); return setErr('Enregistrement impossible. Réessaie.') }
    } else {
      const ins = await supabase.from('contacts').insert({ type: TYPE_APPORTEUR, statut: 'Actif', ...identite, whatsapp: null, site_web: null, ville: null, notes: null }).select('id').single()
      if (ins.error || !ins.data) { setBusy(false); return setErr(/contacts_type_check/.test(ins.error?.message ?? '') ? 'La base n’accepte pas encore le type « Apporteur d’affaires » : applique la migration 67.' : 'Enregistrement impossible. Réessaie.') }
      id = ins.data.id as string
    }
    // commission rangée avec les autres réglages de rémunération (partenaires_tarif.reglages.commission) ; les autres réglages éventuels sont conservés
    const reglages: ReglagesTechnicien = { ...(partenaire?.reglages ?? {}), commission }
    const pr = await supabase.from('partenaires_tarif').upsert({ contact_id: id, reglages }, { onConflict: 'contact_id' })
    setBusy(false)
    if (pr.error) return setErr(`Fiche enregistrée, mais pas la commission : ${pr.error.message.replace(/^.*?: /, '')}`)
    onDone({ ok: true, texte: edition ? `✓ ${f.prenom} ${f.nom} : commission enregistrée.` : `✓ ${f.prenom} ${f.nom} ajouté comme apporteur d’affaires : voici son lien.` }, { ...(contact ?? { id, apporteur_token: null }), id, type: TYPE_APPORTEUR, prenom: identite.prenom, nom: identite.nom, telephone: identite.telephone, email: identite.email, entreprise: identite.entreprise })
  }

  return (
    <div className="overlay" onClick={onClose}>
      <form className="sheet dform" onClick={(e) => e.stopPropagation()} onSubmit={enregistrer}>
        <button type="button" className="close" onClick={onClose} aria-label="Fermer">✕</button>
        <h2>{edition ? 'Modifier l’apporteur d’affaires' : 'Ajouter un apporteur d’affaires'}</h2>
        <p className="muted small" style={{ margin: 0 }}>Quelqu’un qui nous ramène des clients avec son lien, sans être technicien. Tout est paramétrable ; le lien est généré à la fin.</p>
        <div className="row2">
          <label>Prénom *<input required value={f.prenom} onChange={set('prenom')} /></label>
          <label>Nom *<input required value={f.nom} onChange={set('nom')} /></label>
        </div>
        <div className="row2">
          <label>Téléphone *<input required type="tel" inputMode="tel" value={f.telephone} onChange={set('telephone')} /></label>
          <label>E-mail <small>(reçoit la confirmation de chaque dossier apporté)</small><input type="email" value={f.email} onChange={set('email')} /></label>
        </div>
        <label>Société <small>(facultatif)</small><input value={f.entreprise} onChange={set('entreprise')} /></label>
        <fieldset className="zones"><legend>Commission</legend>
          <div className="choix choix-col">
            {([['bons', 'Échange de bons procédés', 'Aucune commission : on se renvoie des clients.'], ['fixe', 'Montant fixe', 'Un montant en € pour chaque client ramené.'], ['pourcentage', 'Pourcentage', 'Un pourcentage calculé sur une base, pour chaque client ramené.']] as const).map(([k, l, d]) => (
              <button type="button" key={k} className={mode === k ? 'on' : ''} onClick={() => setMode(k)}>{l}<small>{d}</small></button>))}
          </div>
          {mode === 'fixe' && <label>Montant par client ramené (€) *<input inputMode="decimal" value={montant} placeholder="ex. 50" onChange={(e) => setMontant(e.target.value)} /></label>}
          {mode === 'pourcentage' && <div className="row2">
            <label>Pourcentage (%) *<input inputMode="decimal" value={taux} placeholder="ex. 10" onChange={(e) => setTaux(e.target.value)} /></label>
            <label>Sur quelle base<select value={base} onChange={(e) => setBase(e.target.value as 'facture' | 'pose')}><option value="facture">Le montant facturé (assurance / client)</option><option value="pose">Le prix payé au technicien</option></select></label>
          </div>}
          <p className="hint">{commissionTexte({ mode, client_ramene: montant.trim() ? num(montant) : undefined, taux: taux.trim() ? num(taux) : undefined, base })}. La commission est due par dossier apporté, fixée au devis, réglée une fois le pare-brise posé.</p>
        </fieldset>
        {err && <p className="error" role="alert">{err}</p>}
        <div className="actions"><button type="button" className="btn" onClick={onClose}>Annuler</button><button className="btn primary" disabled={busy}>{busy ? 'Enregistrement…' : edition ? 'Enregistrer' : 'Enregistrer et générer son lien'}</button></div>
      </form>
    </div>)
}
