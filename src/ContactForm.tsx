import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { STATUTS, TYPES, TYPE_HINT, type Contact, type ContactInput } from './types'
import { useAuth } from './lib/auth'
import { BASES, PERMS } from './lib/permissions'
import { rechercherSocietes, siretValide, type Societe } from './lib/siret'
import { DEPS_IDF } from './tarifs/grille'

const empty: ContactInput = {
  nom: '', prenom: '', entreprise: '', type: 'Technicien', telephone: '', whatsapp: '',
  email: '', ville: '', site_web: '', statut: 'Actif', notes: '',
}

/** Compte d'accès à créer en même temps que le contact : clé du rôle choisi */
export interface AccountRequest { role: string }
/** Fiche partenaire créée avec le contact : SIRET (facultatif), société et départements NON desservis (vide = toute l'Île-de-France) */
export interface PartnerRequest { siret: string | null; raison_sociale: string | null; deps_exclus: string[] }

// Rôle proposé selon le type de contact
const defaultRole = (type: string) => (type === 'Calibreur' ? 'calibreur' : 'technicien')

export default function ContactForm({ contact, preset, onSave, onCancel }: {
  contact?: Contact
  /** Nouveau contact préparé (ex. « Ajouter un partenaire » depuis Tarifs partenaires) : type choisi et compte d'accès coché */
  preset?: { type: string; withAccount?: boolean }
  onSave: (c: ContactInput, account?: AccountRequest, partner?: PartnerRequest) => Promise<void>
  onCancel: () => void
}) {
  const { can, roles } = useAuth()
  const canAccount = can('utilisateurs') && !contact
  const [withAccount, setWithAccount] = useState(!contact && !!preset?.withAccount)
  const [role, setRole] = useState<string | null>(null)
  const roleKey = role ?? defaultRole(contact?.type ?? preset?.type ?? 'Technicien')
  const [f, setF] = useState<ContactInput>(contact ? { ...empty, ...contact } : { ...empty, ...(preset ? { type: preset.type as ContactInput['type'] } : {}) })
  const [busy, setBusy] = useState(false)
  const partenaire = !contact && f.type === 'Partenaire technicien'
  const [siret, setSiret] = useState('')
  const [exclus, setExclus] = useState<string[]>([])   // aucune exclusion = toute l'Île-de-France desservie
  const [propositions, setPropositions] = useState<Societe[]>([])
  const [cherche, setCherche] = useState(false)
  const [erreurSiret, setErreurSiret] = useState('')
  // Autocomplétion de la société : nom ou SIRET, 3 caractères minimum, un peu de temps après la frappe
  useEffect(() => {
    if (!partenaire) return
    const q = (f.entreprise ?? '').trim()
    if (q.length < 3 || (siret && q === f.entreprise)) { setPropositions([]); return }
    const ac = new AbortController()
    const t = setTimeout(() => { setCherche(true); rechercherSocietes(q, ac.signal).then((r) => { setPropositions(r); setCherche(false) }).catch(() => setCherche(false)) }, 350)
    return () => { clearTimeout(t); ac.abort() }
  }, [f.entreprise, partenaire]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: keyof ContactInput) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    { setF({ ...f, [k]: e.target.value }); if (k === 'type') setRole(null) }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    const clean = (v: string | null) => (v && v.trim() ? v.trim() : null)
    if (partenaire && siret && !siretValide(siret)) { setErreurSiret('SIRET invalide (14 chiffres).'); setBusy(false); return }
    const { site_web, ...rest } = f
    const web = clean(site_web ?? null)
    await onSave({
      ...rest,
      ...(web || contact?.site_web ? { site_web: web } : {}),
      nom: f.nom.trim(), prenom: f.prenom.trim(),
      entreprise: clean(f.entreprise), telephone: clean(f.telephone), whatsapp: clean(f.whatsapp),
      email: clean(f.email), ville: clean(f.ville), notes: clean(f.notes),
    }, canAccount && withAccount ? { role: roleKey } : undefined, partenaire ? { siret: siret || null, raison_sociale: clean(f.entreprise), deps_exclus: exclus } : undefined)
    setBusy(false)
  }

  return (
    <div className="overlay" onClick={onCancel}>
      <form className="sheet" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <h2>{contact ? 'Modifier le contact' : 'Nouveau contact'}</h2>
        <label>Type
          <select value={f.type} onChange={set('type')}>
            {!(TYPES as readonly string[]).includes(f.type) && <option>{f.type}</option>}
            {TYPES.map((t) => <option key={t}>{t}</option>)}</select>
          <small>{TYPE_HINT[f.type] ?? ''}</small>
        </label>
        <div className="row2">
          <label>Prénom *<input required value={f.prenom} onChange={set('prenom')} /></label>
          <label>Nom *<input required value={f.nom} onChange={set('nom')} /></label>
        </div>
        <label>Email *<input type="email" required value={f.email ?? ''} onChange={set('email')} /></label>
        {f.type !== 'Technicien' && (partenaire ? (
          <label>Société <small>(tape le nom ou le SIRET : la société se complète toute seule)</small>
            <input value={f.entreprise ?? ''} autoComplete="off" onChange={(e) => { setSiret(''); setErreurSiret(''); setF({ ...f, entreprise: e.target.value }) }} />
            {cherche && <small>Recherche…</small>}
            {propositions.length > 0 && <ul className="suggest" role="listbox" style={{ listStyle: 'none', margin: '4px 0 0', padding: 0, border: '1px solid var(--line)', borderRadius: 8, background: '#fff' }}>
              {propositions.map((p) => <li key={p.siret} role="option"><button type="button" className="btn" style={{ width: '100%', textAlign: 'left', border: 0 }} onClick={() => { setSiret(p.siret); setPropositions([]); setF({ ...f, entreprise: p.societe, ville: f.ville || p.ville }) }}>
                <b>{p.societe}</b><br /><small>SIRET {p.siret} · {p.code_postal} {p.ville}</small></button></li>)}
            </ul>}
            {siret && <small>SIRET {siret} <button type="button" className="btn small-btn" onClick={() => setSiret('')}>Retirer</button></small>}
            {erreurSiret && <small className="bad">{erreurSiret}</small>}
          </label>
        ) : <label>Société<input value={f.entreprise ?? ''} onChange={set('entreprise')} /></label>)}
        <div className="row2">
          <label>Téléphone<input type="tel" inputMode="tel" value={f.telephone ?? ''} onChange={set('telephone')} /></label>
          <label>Statut
            <select value={f.statut} onChange={set('statut')}>{STATUTS.map((t) => <option key={t}>{t}</option>)}</select>
          </label>
        </div>
        <label>WhatsApp <small>(vide = utilise le téléphone)</small>
          <input type="tel" inputMode="tel" value={f.whatsapp ?? ''} onChange={set('whatsapp')} />
        </label>
        <label>Site web <small>(facultatif)</small><input type="text" inputMode="url" autoCapitalize="none" placeholder="www.exemple.fr" value={f.site_web ?? ''} onChange={set('site_web')} /></label>
        <label>Ville / zone d'intervention<input value={f.ville ?? ''} onChange={set('ville')} /></label>
        {partenaire && (
          <fieldset className="zones"><legend>Zones desservies : toute l’Île-de-France par défaut (décoche celles que le partenaire ne fait pas)</legend>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 16px' }}>{DEPS_IDF.map((d) => (
              <label key={d.dep} style={{ display: 'flex', alignItems: 'center', gap: 6 }}><input type="checkbox" checked={!exclus.includes(d.dep)} onChange={() => setExclus(exclus.includes(d.dep) ? exclus.filter((x) => x !== d.dep) : [...exclus, d.dep])} />{d.dep} · {d.nom}</label>))}</div>
            <small>Les rendez-vous ne sont proposés à un partenaire que dans les zones cochées.</small>
          </fieldset>)}
        <label>Notes<textarea rows={3} value={f.notes ?? ''} onChange={set('notes')} /></label>
        {canAccount && (() => {
          const def = roles.find((r) => r.key === roleKey)
          return (
            <fieldset className="account-box"><legend>Accès à l’application</legend>
              <label className="chk"><input type="checkbox" checked={withAccount} onChange={(e) => setWithAccount(e.target.checked)} /> Créer un compte pour cette personne</label>
              {withAccount && <>
                <label>Rôle<select value={roleKey} onChange={(e) => setRole(e.target.value)}>{roles.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}</select></label>
                {def && <div className="role-recap">
                  <p><b>{BASES.find((b) => b.key === def.base)?.desc}</b></p>
                  <p className="muted small">Écrans accessibles : {def.permissions.length ? PERMS.filter((p) => def.permissions.includes(p.key)).map((p) => p.label).join(', ') : 'aucun'}.</p></div>}
                <p className="muted small">Un mot de passe provisoire est envoyé à <b>{f.email || 'l’adresse e-mail ci-dessus'}</b> ; la personne choisit le sien à sa première connexion. Qui fait quoi se règle dans <Link className="link" to="/reglages/roles">Réglages › Rôles et droits</Link>.</p>
              </>}
            </fieldset>)
        })()}
        <div className="actions">
          <button type="button" className="btn" onClick={onCancel}>Annuler</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer'}</button>
        </div>
      </form>
    </div>
  )
}
