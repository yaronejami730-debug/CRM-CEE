import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../supabase'
import { isTestContact, MAX_DOSSIERS_CLIENT } from '../lib/contactTest'

// Parcours simple : nouveau client → dossier ouvert → le bureau envoie le lien du portail (SMS + e-mail) d'un clic depuis la fiche (22/11/2026 : plus d'envoi automatique).
// Même client, plusieurs voitures : jusqu'à 4 dossiers en cours avec le même téléphone ou le même e-mail (23/11/2026), sauf le contact de test (illimité).
const vide = { prenom: '', nom: '', telephone: '', email: '', adresse: '' }
const chiffres = (t: string) => t.replace(/\D/g, '')
const mobileOk = (t: string) => /^0[1-9]\d{8}$/.test(chiffres(t)) || /^33[1-9]\d{8}$/.test(chiffres(t).replace(/^00/, ''))
const mailOk = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e.trim())

export default function NewClientSheet({ onClose }: { onClose: () => void }) {
  const [f, setF] = useState(vide)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const nav = useNavigate()
  const set = (k: keyof typeof vide, v: string) => setF((x) => ({ ...x, [k]: v }))
  // Obligatoires : téléphone et e-mail (le portail part par là). Nom, prénom, adresse : facultatifs, complétés ensuite.
  const pret = mobileOk(f.telephone) && mailOk(f.email)

  async function creer() {
    if (!navigator.onLine) return setErr('Pas de connexion : le client n’a pas été créé.')
    setBusy(true); setErr('')
    const email = f.email.trim(), tel = f.telephone.trim()
    if (!isTestContact(tel, email)) {
      // Doublon = même e-mail (comparé exactement, caractères spéciaux échappés) ou même numéro (9 derniers chiffres, comparés après lecture).
      // Un dossier clos ou annulé ne bloque pas : un client peut revenir pour un nouveau sinistre.
      const neuf = chiffres(tel).slice(-9)
      const ouverts = <T,>(q: T) => (q as unknown as { not: (c: string, o: string, v: string) => T }).not('statut', 'in', '("Clos","Annulé")')
      const [parMail, parTel] = await Promise.all([
        ouverts(supabase.from('dossiers').select('id').ilike('client_email', email.replace(/[\\%_]/g, '\\$&'))).limit(50),
        ouverts(supabase.from('dossiers').select('id,client_telephone').ilike('client_telephone', `%${neuf.slice(-2)}`)).limit(2000),
      ])
      if (parMail.error || parTel.error) { setBusy(false); return setErr('Vérification des doublons impossible (connexion ?). Réessaie.') }
      // Même client, plusieurs voitures : jusqu'à MAX_DOSSIERS_CLIENT dossiers en cours ; au-delà, erreur de saisie probable
      const memes = new Set<string>((parMail.data ?? []).map((x: { id: string }) => x.id))
      for (const x of (parTel.data ?? []) as { id: string; client_telephone: string | null }[]) if (chiffres(x.client_telephone ?? '').slice(-9) === neuf) memes.add(x.id)
      if (memes.size >= MAX_DOSSIERS_CLIENT) { setBusy(false); return setErr(`Ce client a déjà ${memes.size} dossiers en cours (${MAX_DOSSIERS_CLIENT} au maximum). Ouvre-les depuis la liste.`) }
    }
    const { data, error } = await supabase.from('dossiers').insert({
      client_prenom: f.prenom.trim() || null, client_nom: f.nom.trim() || null, client_telephone: tel, client_email: email, client_adresse: f.adresse.trim() || null,
    }).select('id').single()
    setBusy(false)
    if (error) return setErr(/row-level security|42501/i.test(error.message + (error.code ?? '')) ? 'Création refusée : reconnecte-toi puis réessaie.' : error.message.replace(/^.*?: /, ''))
    nav(`/dossiers/${data.id}`)
  }

  return (
    <div className="overlay"><div className="sheet dform" role="dialog" aria-modal="true" aria-label="Nouveau client">
      <button className="close" onClick={onClose} aria-label="Fermer">✕</button>
      <h2>Nouveau client</h2>
      <p className="muted">Le dossier s’ouvre ; tu envoies ensuite le lien du portail au client (SMS + e-mail) d’un clic.</p>
      <label>Prénom<input value={f.prenom} autoComplete="off" onChange={(e) => set('prenom', e.target.value)} /></label>
      <label>Nom<input value={f.nom} autoComplete="off" onChange={(e) => set('nom', e.target.value)} /></label>
      <label>Téléphone portable *<input value={f.telephone} inputMode="tel" placeholder="06 12 34 56 78" onChange={(e) => set('telephone', e.target.value)} /></label>
      {f.telephone && !mobileOk(f.telephone) && <p className="hint warn">Numéro à 10 chiffres (06, 07…).</p>}
      <label>E-mail *<input value={f.email} type="email" inputMode="email" autoCapitalize="none" placeholder="client@exemple.fr" onChange={(e) => set('email', e.target.value)} /></label>
      {f.email && !mailOk(f.email) && <p className="hint warn">Adresse e-mail incomplète.</p>}
      <label>Adresse<input value={f.adresse} placeholder="12 rue des Lilas, 75011 Paris" onChange={(e) => set('adresse', e.target.value)} /></label>
      {err && <p className="error" role="alert">{err}</p>}
      <div className="actions">
        <button className="btn" disabled={busy} onClick={onClose}>Annuler</button>
        <button className="btn primary" disabled={busy || !pret} onClick={creer}>{busy ? 'Création…' : 'Créer le dossier'}</button>
      </div>
    </div></div>
  )
}
