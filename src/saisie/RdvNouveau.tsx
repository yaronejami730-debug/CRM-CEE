import { useMemo, useState } from 'react'
import PrevenirClient from '../rappel/PrevenirClient'
import { quandRappel, raccourcis, versLocal } from './RappelLead'
import type { DossierPrincipe } from './RdvPrincipe'
import { DateHeureChamp } from '../ui/DateChamp'

// « Nouveau rendez-vous » de l'agenda de la saisie (12/12/2026, demande du propriétaire). Trois sortes :
//   📞 rappel     : rappeler un client (dossier) ou un lead, rangé dans l'agenda ; une grande case dit si le client est prévenu ou non
//   🤝 principe   : jour et heure convenus, interne (fenêtre RdvPrincipe existante)
//   🔧 pose       : le vrai rendez-vous d'intervention (moteur de rendez-vous de la fiche, d'habitude fait depuis le CRM)
// La recherche porte sur les dossiers déjà créés et sur les leads pas encore transformés en dossier ; 12/12/2026 : ou une personne
// qui n'est ni client ni lead (saisie libre : nom, téléphone, e-mail facultatif).

export type DossierRdv = DossierPrincipe & { client_email?: string | null }
export interface LeadRdv { id: string; contact_prenom: string | null; contact_nom: string | null; telephone: string | null; email: string | null; plaque: string | null; vehicule?: string | null; dossier_id?: string | null; next_callback_at?: string | null }
export interface ContactLibre { prenom: string; nom: string; telephone: string; email: string; note: string }
type Trouve = { type: 'dossier'; d: DossierRdv } | { type: 'lead'; l: LeadRdv }
type Cible = Trouve | { type: 'libre' }
type Sorte = 'rappel' | 'pose'

const nomD = (d: DossierRdv) => [d.client_prenom, d.client_nom].filter(Boolean).join(' ') || d.client_telephone || d.numero || 'Client'
const nomL = (l: LeadRdv) => [l.contact_prenom, l.contact_nom].filter(Boolean).join(' ') || l.telephone || 'Lead'
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[\s.-]/g, '')

export default function RdvNouveau({ quandInitial, dossiers, leads, onPrincipe, onRappelDossier, onRappelLead, onRappelLibre, onPose, onFermer }: {
  /** 12/12/2026 : clic dans la grille de l'agenda → ce jour et cette heure */ quandInitial?: Date
  dossiers: DossierRdv[] | null; leads: LeadRdv[] | null
  onPrincipe: () => void
  onRappelDossier: (id: string, iso: string, prevenir: boolean) => Promise<{ email: boolean; sansEmail: boolean; silencieux?: boolean }>
  onRappelLead: (l: LeadRdv, iso: string, prevenir: boolean) => Promise<void>
  onRappelLibre: (c: ContactLibre, iso: string, prevenir: boolean) => Promise<{ email: boolean; dossier?: string }>
  onPose: (id: string) => void
  onFermer: () => void
}) {
  const [sorte, setSorte] = useState<Sorte | null>(null)
  const [q, setQ] = useState('')
  const [cible, setCible] = useState<Cible | null>(null)
  const [v, setV] = useState(() => versLocal(quandInitial && quandInitial.getTime() > Date.now() ? quandInitial : raccourcis()[0]!.quand))
  const [prevenir, setPrevenir] = useState(false)
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [ok, setOk] = useState('')
  const [libre, setLibre] = useState<ContactLibre>({ prenom: '', nom: '', telephone: '', email: '', note: '' })

  const resultats = useMemo(() => {
    const t = norm(q.trim())
    const ds: Trouve[] = (dossiers ?? []).filter((d) => !t || norm([d.client_prenom, d.client_nom, d.client_telephone, d.numero, d.plaque].join(' ')).includes(t)).slice(0, 25).map((d) => ({ type: 'dossier', d }))
    // un lead déjà transformé en dossier apparaît par son dossier ; leads seulement pour un rappel (une pose demande un dossier)
    const ls: Trouve[] = sorte === 'rappel' ? (leads ?? []).filter((l) => !l.dossier_id && (!t || norm([l.contact_prenom, l.contact_nom, l.telephone, l.plaque, l.email].join(' ')).includes(t))).slice(0, 25).map((l) => ({ type: 'lead', l })) : []
    return t ? [...ds, ...ls].slice(0, 40) : [...ls.slice(0, 10), ...ds.slice(0, 20)]
  }, [dossiers, leads, q, sorte])

  const email = cible ? (cible.type === 'dossier' ? cible.d.client_email ?? null : cible.type === 'lead' ? cible.l.email : libre.email.trim() || null) : null
  const nomLibre = [libre.prenom, libre.nom].map((x) => x.trim()).filter(Boolean).join(' ')

  async function valider() {
    if (!cible) return
    const d = new Date(v)
    if (!v || Number.isNaN(d.getTime())) { setErr('Choisissez la date et l’heure.'); return }
    if (d.getTime() < Date.now() + 60_000) { setErr('Choisissez une date et une heure à venir.'); return }
    const p = prevenir && !!(email ?? '').trim()
    setBusy(true); setErr('')
    try {
      if (cible.type === 'dossier') {
        const r = await onRappelDossier(cible.d.id, d.toISOString(), p)
        setOk(`Rappel de ${nomD(cible.d)} rangé dans l’agenda (${quandRappel(d.toISOString())}). ${!p || r.silencieux ? 'Client non prévenu.' : r.email ? 'Confirmation envoyée au client par e-mail ✓' : 'L’e-mail de confirmation n’a pas pu partir.'}`)
      } else if (cible.type === 'libre') {
        if (libre.telephone.replace(/\D/g, '').length < 6) { setErr('Indiquez le numéro de téléphone à rappeler.'); setBusy(false); return }
        if (!nomLibre) { setErr('Indiquez le nom de la personne à rappeler.'); setBusy(false); return }
        const r = await onRappelLibre(libre, d.toISOString(), p)
        setOk(`Rappel de ${nomLibre} rangé dans l’agenda (${quandRappel(d.toISOString())}). ${r.dossier ? 'Ce numéro correspond à un dossier : le rappel y est rattaché. ' : ''}${p ? (r.email ? 'Confirmation envoyée par e-mail ✓' : 'L’e-mail de confirmation n’a pas pu partir.') : 'Personne non prévenue.'}`)
      } else {
        await onRappelLead(cible.l, d.toISOString(), p)
        setOk(`Rappel de ${nomL(cible.l)} rangé dans l’agenda (${quandRappel(d.toISOString())}). ${p ? 'Confirmation envoyée par e-mail.' : 'Client non prévenu.'}`)
      }
    } catch (e) { setErr((e as Error).message || 'Enregistrement impossible.') }
    setBusy(false)
  }

  const titre = sorte === 'rappel' ? '📞 Rendez-vous de rappel' : sorte === 'pose' ? '🔧 Rendez-vous de pose' : '➕ Nouveau rendez-vous'
  return (
    <div className="ld-rp-fond" role="presentation" onClick={() => { if (!busy) onFermer() }}>
      <div className="ld-rp rdvp" role="dialog" aria-modal="true" aria-label={titre} onClick={(e) => e.stopPropagation()}>
        <h3>{titre}</h3>
        {quandInitial && !ok && <p className="rdvp-resume">🗓 {quandInitial.toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}</p>}
        {ok ? <>
          <p className="okmsg" role="status">{ok}</p>
          <div className="ld-rp-act"><button type="button" className="btn primary" onClick={onFermer}>Fermer</button></div>
        </> : !sorte ? <>
          <p className="muted">Quelle sorte de rendez-vous ?</p>
          <div className="rdvn-choix">
            <button type="button" onClick={() => setSorte('rappel')}><b>📞 Rendez-vous de rappel</b><small>Rappeler un client ou un lead. Rangé dans l’agenda ; vous choisissez s’il est prévenu ou non.</small></button>
            <button type="button" onClick={() => { onFermer(); onPrincipe() }}><b>🤝 Rendez-vous de principe</b><small>Jour et heure convenus avec le client, même sans ses documents. Interne : rien n’est envoyé.</small></button>
            <button type="button" onClick={() => setSorte('pose')}><b>🔧 Rendez-vous de pose</b><small>La vraie date d’intervention avec le technicien (d’habitude prise depuis le CRM). Ouvre la fiche du dossier.</small></button>
          </div>
          <div className="ld-rp-act"><button type="button" className="btn ghost" onClick={onFermer}>Annuler</button></div>
        </> : !cible ? <>
          <input type="search" className="rdvp-q" autoFocus value={q} placeholder={sorte === 'rappel' ? '🔎 Client ou lead : nom, téléphone, plaque, n° de dossier…' : '🔎 Dossier : nom, téléphone, plaque, n° de dossier…'} aria-label="Chercher" onChange={(e) => setQ(e.target.value)} />
          {sorte === 'rappel' && <button type="button" className="btn ghost rdvn-libre" onClick={() => { setCible({ type: 'libre' }); setLibre((x) => ({ ...x, telephone: /\d{6,}/.test(q.replace(/\D/g, '')) ? q.trim() : x.telephone, nom: /\d/.test(q) ? x.nom : q.trim() })); setPrevenir(false) }}>➕ Quelqu’un qui n’est ni client ni lead</button>}
          <div className="rdvp-liste" role="listbox" aria-label="Résultats">
            {(dossiers === null || (sorte === 'rappel' && leads === null)) && <p className="muted">Chargement…</p>}
            {dossiers !== null && resultats.length === 0 && <p className="muted">Aucun résultat.{sorte === 'rappel' ? ' Utilisez « Quelqu’un qui n’est ni client ni lead ».' : ''}</p>}
            {resultats.map((c) => c.type === 'dossier'
              ? <button type="button" role="option" aria-selected={false} key={`d${c.d.id}`} className="rdvp-l" onClick={() => { if (sorte === 'pose') { onFermer(); onPose(c.d.id) } else { setCible(c); setPrevenir(!!(c.d.client_email ?? '').trim()) } }}>
                  <b>{nomD(c.d)}<span className="rdvn-tag">Client</span></b><small>{[c.d.numero, c.d.plaque, [c.d.marque, c.d.modele].filter(Boolean).join(' ')].filter(Boolean).join(' · ')}</small>
                </button>
              : <button type="button" role="option" aria-selected={false} key={`l${c.l.id}`} className="rdvp-l" onClick={() => { setCible(c); setPrevenir(!!(c.l.email ?? '').trim()) }}>
                  <b>{nomL(c.l)}<span className="rdvn-tag">Lead</span></b><small>{[c.l.telephone, c.l.plaque, c.l.vehicule].filter(Boolean).join(' · ')}</small>
                  {c.l.next_callback_at && <em>📅 {quandRappel(c.l.next_callback_at)}</em>}
                </button>)}
          </div>
          <div className="ld-rp-act"><button type="button" className="btn ghost" onClick={() => { setSorte(null); setQ('') }}>Retour</button></div>
        </> : <>
          {cible.type === 'libre' ? <div className="rdvn-form">
            <div className="rdvn-2"><label className="ld-rp-champ">Prénom<input value={libre.prenom} maxLength={120} autoFocus onChange={(e) => setLibre({ ...libre, prenom: e.target.value })} /></label>
              <label className="ld-rp-champ">Nom<input value={libre.nom} maxLength={200} onChange={(e) => setLibre({ ...libre, nom: e.target.value })} /></label></div>
            <label className="ld-rp-champ">Téléphone à rappeler *<input type="tel" inputMode="tel" value={libre.telephone} maxLength={30} onChange={(e) => setLibre({ ...libre, telephone: e.target.value })} /></label>
            <label className="ld-rp-champ">E-mail (facultatif, pour le prévenir)<input type="email" value={libre.email} maxLength={200} onChange={(e) => { setLibre({ ...libre, email: e.target.value }); if (!e.target.value.trim()) setPrevenir(false) }} /></label>
            <label className="ld-rp-champ">Note (facultatif)<input value={libre.note} maxLength={2000} placeholder="Ex. : devis lunette arrière, rappeler après 18 h" onChange={(e) => setLibre({ ...libre, note: e.target.value })} /></label>
            <button type="button" className="btn ghost small" disabled={busy} onClick={() => setCible(null)}>Retour à la recherche</button>
          </div> : <div className="rdvp-choisi"><span><b>{cible.type === 'dossier' ? nomD(cible.d) : nomL(cible.l)}<span className="rdvn-tag">{cible.type === 'dossier' ? 'Client' : 'Lead'}</span></b>
            <small>{cible.type === 'dossier' ? [cible.d.numero, cible.d.plaque].filter(Boolean).join(' · ') : [cible.l.telephone, cible.l.plaque].filter(Boolean).join(' · ')}</small></span>
            <button type="button" className="btn ghost" disabled={busy} onClick={() => setCible(null)}>Changer</button></div>}
          <div className="ld-rp-vite">{raccourcis().map((r) => <button type="button" key={r.nom} className={versLocal(r.quand) === v ? 'on' : ''} onClick={() => setV(versLocal(r.quand))}>{r.nom}</button>)}</div>
          <label className="ld-rp-champ">Date et heure du rappel<DateHeureChamp value={v} min={versLocal(new Date())} step={300} onChange={(v) => setV(v)} /></label>
          <PrevenirClient valeur={prevenir} onChange={setPrevenir} email={email} disabled={busy} lead={cible.type !== 'dossier'} />
          {err && <p className="error" role="alert">{err}</p>}
          <div className="ld-rp-act">
            <button type="button" className="btn ghost" disabled={busy} onClick={onFermer}>Annuler</button>
            <button type="button" className="btn primary" disabled={busy} onClick={() => void valider()}>{busy ? 'Enregistrement…' : 'Ranger dans l’agenda'}</button>
          </div>
        </>}
      </div>
    </div>
  )
}
