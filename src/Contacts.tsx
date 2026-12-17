import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from './supabase'
import { ecrire, EN_ATTENTE } from './offline/ecrire'
import ContactForm from './ContactForm'
import ContactDetail from './ContactDetail'
import { PhoneIcon, ChatIcon, SearchIcon } from './Icons'
import { TYPES, displayName, telHref, waHref, type Contact, type ContactInput } from './types'
import type { ContactLite } from './tarifs/TechnicienForm'
import { TARIFS_DEFAUT, peutCalculer, type Partenaire, type TarifReglages } from './tarifs/grille'
import { lireReglages, recalculerEtEnregistrer } from './tarifs/grilleApi'
import { chargerCommunes } from './tarifs/communes'
const TechnicienForm = lazy(() => import('./tarifs/TechnicienForm'))
const ApporteurForm = lazy(() => import('./tarifs/ApporteurForm'))

// Équipe (ex-« Contacts internes », simplifiée le 21/11/2026) : une liste par type, une fiche, et pour créer ou modifier
// les formulaires complets de Tarifs partenaires (identité + paramètres + zones + compte d'accès en une fois).
// Avant : un formulaire à part qui créait des fiches sans paramètres ni compte (inutilisables pour les rendez-vous).
type Onglet = 'Tous' | (typeof TYPES)[number] | 'Autres'
const ONGLETS: { key: Onglet; label: string }[] = [
  { key: 'Tous', label: 'Tous' }, { key: 'Technicien', label: 'Techniciens' }, { key: 'Partenaire technicien', label: 'Partenaires' },
  { key: 'Calibreur', label: 'Calibreurs' }, { key: "Apporteur d'affaires", label: 'Apporteurs' }, { key: 'Autres', label: 'Autres' },
]
const FORMULAIRE_COMPLET = ['Technicien', 'Partenaire technicien', 'Calibreur'] as const
const APPORTEUR = "Apporteur d'affaires"
const LIBELLE: Record<string, string> = { Technicien: 'Technicien interne', 'Partenaire technicien': 'Partenaire technicien', Calibreur: 'Calibreur', [APPORTEUR]: 'Apporteur d’affaires' }
/** Nom affiché partout pareil : « Société — Prénom Nom » */
const nom = (c: Contact) => [c.entreprise, `${c.prenom} ${c.nom}`.trim()].filter(Boolean).join(' — ') || displayName(c)
const ongletDe = (c: Contact): Onglet => ((TYPES as readonly string[]).includes(c.type) ? (c.type as Onglet) : 'Autres')

export default function Contacts() {
  const [contacts, setContacts] = useState<Contact[]>([])
  const [parts, setParts] = useState<Record<string, Partenaire>>({})
  const [comptes, setComptes] = useState<Set<string> | null>(null)   // null : pas encore lu (aucun avertissement affiché)
  const [reg, setReg] = useState<TarifReglages>(TARIFS_DEFAUT)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [tab, setTab] = useState<Onglet>('Tous')
  const [q, setQ] = useState('')
  const [selected, setSelected] = useState<Contact | null>(null)
  const [ajout, setAjout] = useState(false)
  const [form, setForm] = useState<null | { kind: 'tech' | 'apporteur' | 'ancien'; c?: Contact }>(null)
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null)

  // La liste s'affiche dès que les fiches sont lues ; paramètres et comptes (indicateurs) arrivent ensuite, sans bloquer.
  const load = useCallback(async () => {
    const c = await supabase.from('contacts').select('*').order('nom').order('prenom')
    if (c.error) setError('Impossible de charger l’équipe.')
    else { setContacts(c.data as Contact[]); setError('') }
    setLoading(false)
    const [p, pr] = await Promise.all([
      supabase.from('partenaires_tarif').select('*'),
      supabase.from('profiles').select('contact_id').not('contact_id', 'is', null),
    ])
    if (!p.error) setParts(Object.fromEntries(((p.data ?? []) as Partenaire[]).map((x) => [x.contact_id, x])))
    if (!pr.error) setComptes(new Set(((pr.data ?? []) as { contact_id: string }[]).map((x) => x.contact_id)))
  }, [])
  useEffect(() => { void load(); lireReglages().then((r) => setReg(r.tarifs)).catch(() => undefined) }, [load])

  const counts = useMemo(() => {
    const m: Record<string, number> = { Tous: contacts.length }
    contacts.forEach((c) => { const k = ongletDe(c); m[k] = (m[k] ?? 0) + 1 })
    return m
  }, [contacts])

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase(), digitsQ = s.replace(/\D/g, '')
    return contacts.filter((c) => {
      if (tab !== 'Tous' && ongletDe(c) !== tab) return false
      if (!s) return true
      const text = `${c.prenom} ${c.nom} ${c.entreprise ?? ''} ${c.ville ?? ''} ${c.email ?? ''}`.toLowerCase()
      return text.includes(s) || (digitsQ.length > 0 && (c.telephone ?? '').replace(/\D/g, '').includes(digitsQ))
    })
  }, [contacts, tab, q])

  // Modifier : le formulaire complet selon le type (les anciens types gardent l'ancien formulaire)
  const modifier = (c: Contact) => { setSelected(null); setForm({ kind: (FORMULAIRE_COMPLET as readonly string[]).includes(c.type) ? 'tech' : c.type === APPORTEUR ? 'apporteur' : 'ancien', c }) }
  const lite = (c?: Contact): ContactLite | undefined => (c ? { id: c.id, type: c.type, nom: c.nom, prenom: c.prenom, entreprise: c.entreprise, telephone: c.telephone, email: c.email } : undefined)
  const fini = (m: { ok: boolean; texte: string }) => { setForm(null); setNotice({ ok: m.ok, text: m.texte }); void load() }

  // Prix par commune d'un technicien : calculés tout de suite après l'enregistrement (avant : seulement en ouvrant Tarifs partenaires)
  async function recalculer(p: Partenaire) {
    if (!peutCalculer(p)) return
    try { const cs = await chargerCommunes(); await recalculerEtEnregistrer(p, reg, cs); void load() }
    catch { setNotice({ ok: false, text: 'Fiche enregistrée, mais les prix n’ont pas pu être calculés : ouvre Réglages › Tarifs partenaires pour relancer.' }) }
  }

  async function saveAncien(input: ContactInput) {
    if (!form?.c) return
    const r = await ecrire({ table: 'contacts', action: 'update', values: input as Record<string, unknown>, match: { id: form.c.id }, label: `Contact ${input.prenom ?? ''} ${input.nom ?? ''}`.trim(), dossierId: '' })
    if (!r.ok) { alert("Erreur lors de l'enregistrement."); return }
    if (r.enAttente) setNotice({ ok: true, text: EN_ATTENTE })
    setForm(null); await load()
  }

  async function remove(c: Contact) {
    if (!confirm(`Supprimer ${nom(c)} ? Cette action est définitive.`)) return
    if (!navigator.onLine) { alert('Pas de connexion : la suppression d’une personne demande le réseau.'); return }
    // La fiche d'abord : si elle ne peut pas partir (factures ou dossiers liés), le compte d'accès reste intact.
    const pf = await supabase.from('profiles').select('id').eq('contact_id', c.id)
    const del = await supabase.from('contacts').delete().eq('id', c.id)
    if (del.error) {
      alert(/foreign key|23503/i.test(del.error.message + (del.error.code ?? ''))
        ? `${nom(c)} ne peut pas être supprimé : des factures ou des dossiers y sont liés. Désactive plutôt son compte dans Réglages › Utilisateurs.`
        : 'Erreur lors de la suppression.')
      return
    }
    let echec = false
    for (const x of (pf.data ?? []) as { id: string }[]) { const r = await supabase.functions.invoke('admin-users', { body: { action: 'delete_user', id: x.id } }); if (r.error) echec = true }
    setNotice(echec ? { ok: false, text: 'Fiche supprimée, mais son compte d’accès n’a pas pu l’être : supprime-le dans Réglages › Utilisateurs.' } : { ok: true, text: `${nom(c)} supprimé.` })
    setSelected(null); await load()
  }

  return (
    <div className="page equipe">
      <header className="page-head">
        <div className="page-head-main"><h1>Équipe</h1><p className="sub">Techniciens, partenaires, calibreurs et apporteurs d’affaires</p></div>
        <div className="actions menu-plus">
          {/* 10/12/2026 (SQL 154) : factures des techniciens (dû, facture reçue, payée, décompte) */}
          <Link className="btn ghost" style={{ width: 'auto' }} to="/factures-techniciens">💶 Factures</Link>
          <button className="btn primary" aria-expanded={ajout} onClick={() => setAjout((a) => !a)}>+ Ajouter</button>
          {ajout && <><div className="menu-fond" onClick={() => setAjout(false)} aria-hidden="true" />
            <div className="menu-liste" role="menu">
              <button role="menuitem" onClick={() => { setAjout(false); setForm({ kind: 'tech' }) }}>Technicien, partenaire ou calibreur</button>
              <button role="menuitem" onClick={() => { setAjout(false); setForm({ kind: 'apporteur' }) }}>Apporteur d’affaires</button>
            </div></>}
        </div>
      </header>

      <div className="toolbar"><div className="toolbar-row">
        <div className="searchbox"><SearchIcon /><input className="search" type="search" placeholder="Nom, société, téléphone…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Rechercher" /></div>
      </div></div>
      <div className="choix choix-ligne eq-onglets" role="tablist">
        {ONGLETS.filter((o) => o.key !== 'Autres' || (counts.Autres ?? 0) > 0).map((o) => (
          <button key={o.key} type="button" role="tab" aria-selected={tab === o.key} className={tab === o.key ? 'on' : ''} onClick={() => setTab(o.key)}>{o.label} <span className="muted">{counts[o.key] ?? 0}</span></button>))}
      </div>

      {notice && <p className={notice.ok ? 'okmsg' : 'error'} role="status">{notice.text} <button className="link" onClick={() => setNotice(null)}>OK</button></p>}
      {error && <p className="error">{error}</p>}
      {loading ? <p className="muted">Chargement…</p> : shown.length === 0 ? (
        <div className="empty"><b>{contacts.length === 0 ? 'Personne pour l’instant' : 'Aucun résultat'}</b>{contacts.length === 0 ? 'Clique sur « Ajouter » : il reçoit son lien et son code par SMS.' : 'Essaie un autre nom ou un autre onglet.'}</div>
      ) : (
        <div className="panel eq-liste">
          {shown.map((c) => {
            const wa = c.whatsapp || c.telephone
            const p = parts[c.id]
            const manque = !['Technicien', 'Partenaire technicien'].includes(c.type) || !comptes ? null : !p || !peutCalculer(p) ? 'paramètres à compléter' : null
            return (
              <div key={c.id} className="eq-ligne" onClick={() => setSelected(c)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') setSelected(c) }}>
                <div className="eq-qui"><b>{nom(c)}</b>
                  <span className="muted small">{LIBELLE[c.type] ?? c.type}{c.telephone ? ` · ${c.telephone}` : ''}</span>
                  {manque ? <span className="eq-alerte">{manque}</span> : null}
                </div>
                <div className="eq-actions" onClick={(e) => e.stopPropagation()}>
                  {c.telephone && <a className="btn icone" href={telHref(c.telephone)} aria-label={`Appeler ${nom(c)}`} title="Appeler"><PhoneIcon /></a>}
                  {wa && <a className="btn icone" href={waHref(wa)} target="_blank" rel="noreferrer" aria-label={`WhatsApp ${nom(c)}`} title="WhatsApp"><ChatIcon /></a>}
                </div>
              </div>)
          })}
        </div>
      )}

      {selected && !form && <ContactDetail c={selected} onClose={() => setSelected(null)} onEdit={() => modifier(selected)} onDelete={() => remove(selected)} />}
      <Suspense fallback={null}>
        {form?.kind === 'tech' && <TechnicienForm contact={lite(form.c)} partenaire={form.c ? parts[form.c.id] ?? null : null} reglages={reg} onClose={() => setForm(null)}
          onDone={(m, p) => { fini(m); if (p) void recalculer(p) }} />}
        {form?.kind === 'apporteur' && <ApporteurForm contact={lite(form.c)} partenaire={form.c ? parts[form.c.id] ?? null : null} onClose={() => setForm(null)} onDone={(m) => fini(m)} />}
      </Suspense>
      {form?.kind === 'ancien' && form.c && <ContactForm contact={form.c} onSave={(c) => saveAncien(c)} onCancel={() => setForm(null)} />}
    </div>
  )
}
