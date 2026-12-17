import { lireDocumentIA, uploadReceivedDoc } from '../documents/docService'
import { useCallback, useEffect, useRef, useState } from 'react'
import MoteurRdv from '../dossiers/MoteurRdv'
import RdvEnTete from '../dossiers/RdvEnTete'
import { Link } from 'react-router-dom'
import { supabase } from '../supabase'
import { openViewer } from '../lib/docViewer'
import { NOM_PHASE, PHASES, PHASES_CONSTAT, RAISONS_SUSPENSION, SLOT_CLIENT, blocageTech, phasesRequises, type Phase, type RaisonSuspension } from '../../supabase/functions/technicien/lib'
import { signedThumbs, signedUrls, srcRepli } from '../dossiers/photoService'
import { enregistrer, lirePhotosFamilles, nomDossier, photoTamponnee, zipPhotosDossier, type InfosDossier } from './zipPhotos'
import { FAMILLE_BUREAU, FAMILLE_POSE, NOM_BUREAU, SOUS_DEFAUTS, nomVersion, type Familles, type VersionBureau } from './photosFamilles'
import './photos-familles.css'
import CadeauChoix from '../ui/CadeauChoix'
import type { InfosEtiquette } from './etiquetteQr'
import { Choix, OuiNon } from '../ui/Choix'
import { APPEL_AUTO_JOURS, echeancePaiement, euros, referenceVirement } from '../../supabase/functions/_shared/factures-tech'

// Fiche du dossier (CRM), 25/11/2026 : envoyer le client à un technicien par son app (/tech/<jeton>), voir les créneaux qu'il propose,
// valider celui choisi avec le client, voir ses 4 photos pour l'expert. Lecture : tables (personnel, RLS). Actions : fonction « technicien ».
export { appelerTech } from './api'
import { appelerTech } from './api'
import DateChamp from '../ui/DateChamp'

interface Tech { id: string; prenom: string | null; nom: string | null; entreprise: string | null; type: string }
interface Creneau { id: string; debut: string; choisi_at: string | null; contact_id: string }
interface Photo { id: string; phase: Phase; path?: string | null; created_at: string; horo_at?: string | null; horo_ref?: string | null; geo_lat?: number | null; geo_lon?: number | null; geo_precision?: number | null }
const nomTech = (t: Tech) => t.entreprise ? `${t.entreprise}${t.prenom || t.nom ? ` (${[t.prenom, t.nom].filter(Boolean).join(' ')})` : ''}` : [t.prenom, t.nom].filter(Boolean).join(' ')
const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', ...o })
/** Temps réel : relit quand le technicien propose des dates ou envoie une photo (SQL 93, publication supabase_realtime) */
function useTempsReel(cle: string, filtre: string | undefined, f: () => void) {
  useEffect(() => {
    const opt = (table: string) => ({ event: '*' as const, schema: 'public', table, ...(filtre ? { filter: filtre } : {}) })
    const ch = supabase.channel(cle).on('postgres_changes', opt('tech_creneaux'), () => f()).on('postgres_changes', opt('tech_photos'), () => f()).subscribe()
    return () => { void supabase.removeChannel(ch) }
  }, [cle, filtre, f])
}

/** Créer un technicien sans quitter le dossier : prénom, nom, portable (pour le SMS du lien), e-mail facultatif */
function NouveauTech({ onCree, onAnnuler }: { onCree: (id: string) => void; onAnnuler: () => void }) {
  const [f, setF] = useState({ prenom: '', nom: '', telephone: '', email: '' }), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const champ = (k: keyof typeof f, label: string, type = 'text') => <label className="tc-nt-champ"><span>{label}</span><input type={type} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>
  return (
    <div className="tc-redemande">
      <b>Nouveau technicien</b>
      <div className="tc-nt">{champ('prenom', 'Prénom')}{champ('nom', 'Nom')}{champ('telephone', 'Portable', 'tel')}{champ('email', 'E-mail (facultatif)', 'email')}</div>
      <div className="tech-crm-ligne">
        <button type="button" className="btn primary small" disabled={busy} onClick={async () => {
          if (!f.prenom.trim() || !f.nom.trim()) return setErr('Prénom et nom.')
          if (f.telephone.replace(/\D/g, '').length < 9) return setErr('Portable : il reçoit son lien par SMS.')
          setBusy(true); setErr('')
          const { data, error } = await supabase.from('contacts').insert({ type: 'Technicien', statut: 'Actif', prenom: f.prenom.trim(), nom: f.nom.trim(), telephone: f.telephone.trim(), email: f.email.trim() || null }).select('id').single()
          setBusy(false)
          if (error || !data) return setErr('Création impossible. Réessayez.')
          onCree(data.id as string)
        }}>{busy ? '…' : 'Créer le technicien'}</button>
        <button type="button" className="btn ghost small" disabled={busy} onClick={onAnnuler}>Annuler</button>
      </div>
      {err && <p className="error small">{err}</p>}
    </div>
  )
}

/** Aucune date ne convient au client : le technicien est prévenu (notification, sinon SMS) et en propose d'autres */
function Redemander({ dossierId, onFait }: { dossierId: string; onFait: (t: string) => void }) {
  const [ouvert, setOuvert] = useState(false), [note, setNote] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  if (!ouvert) return <button type="button" className="btn ghost small tc-redemander" onClick={() => setOuvert(true)}>↻ Aucune date ne convient au client</button>
  return (
    <div className="tc-redemande">
      <textarea rows={2} maxLength={250} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Facultatif : quand le client est disponible (ex. : plutôt samedi matin)" />
      <div className="tech-crm-ligne">
        <button type="button" className="btn primary small" disabled={busy} onClick={async () => {
          setBusy(true); setErr('')
          try {
            const r = await appelerTech<Record<string, unknown>>({ action: 'crm_redemander', dossier: dossierId, note })
            setOuvert(false); setNote('')
            onFait(`Autres dates demandées au technicien : ${Number(r.push) > 0 ? 'notification envoyée sur son téléphone' : r.sms ? 'prévenu par SMS' : 'pas de notification ni de SMS possible : appelez-le'}.`)
          } catch (e) { setErr((e as Error).message) }
          setBusy(false)
        }}>{busy ? 'Envoi…' : 'Demander d’autres dates au technicien'}</button>
        <button type="button" className="btn ghost small" disabled={busy} onClick={() => setOuvert(false)}>Annuler</button>
      </div>
      {err && <p className="error small">{err}</p>}
    </div>
  )
}

/** 26/11/2026 : le bureau fixe lui-même la date, d'après le planning du technicien (Google Agenda…) → confirmée d'office,
 *  le technicien est prévenu (notification + e-mail). Les 3 dates proposées par le technicien restent possibles à côté. */
function FixerDate({ dossierId, dejaFixee, onFait }: { dossierId: string; dejaFixee: boolean; onFait: (t: string) => void }) {
  const [ouvert, setOuvert] = useState(false), [jour, setJour] = useState(''), [heure, setHeure] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const auj = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date())
  if (!ouvert) return <button type="button" className="btn ghost small tc-redemander" onClick={() => setOuvert(true)}>📅 {dejaFixee ? 'Changer la date nous-mêmes' : 'Fixer la date nous-mêmes (planning du technicien)'}</button>
  return (
    <div className="tc-redemande">
      <b>Date choisie par le bureau</b>
      <p className="muted small" style={{ margin: 0 }}>D’après le planning du technicien : elle est confirmée tout de suite et le technicien est prévenu (notification + e-mail).</p>
      <div className="rappel-simple">
        <label>Jour<DateChamp min={auj} value={jour} onChange={(v) => setJour(v)} /></label>
        <label>Heure<input type="time" step={900} value={heure} onChange={(e) => setHeure(e.target.value)} /></label>
        <button type="button" className="btn primary" disabled={busy || !jour || !heure} onClick={async () => {
          setBusy(true); setErr('')
          try {
            const r = await appelerTech<Record<string, unknown>>({ action: 'crm_fixer', dossier: dossierId, date: jour, heure })
            setOuvert(false)
            onFait(`Intervention confirmée le ${r.quand} : ${Number(r.push) > 0 ? 'notification envoyée au technicien' : 'pas de notification possible'}${r.email ? ' + e-mail' : ''}.${r.statut === 'Planifié' ? ' Statut : Planifié.' : ''}`)
          } catch (e) { setErr((e as Error).message) }
          setBusy(false)
        }}>{busy ? '…' : 'Confirmer cette date'}</button>
      </div>
      <button type="button" className="btn ghost small" disabled={busy} onClick={() => setOuvert(false)}>Annuler</button>
      {err && <p className="error small">{err}</p>}
    </div>
  )
}

/** 01/12/2026 (SQL 133) : « Pose suspendue » avec la raison (le technicien est prévenu, le rendez-vous est libéré) et « Pose terminée »
 *  (l'app du technicien passe à « Terminée », statut Posé). Une nouvelle date (validée ou fixée) lève la suspension. */
function Pose({ dossier, onFait, seulementTerminer }: { seulementTerminer?: boolean; dossier: { id: string; tech_contact_id?: string | null; date_intervention?: string | null; pose_suspendue_at?: string | null; pose_suspendue_raison?: string | null; pose_suspendue_note?: string | null; pose_suspendue_rdv?: string | null }; onFait: (m: { ok: boolean; t: string }) => void }) {
  const [ouvert, setOuvert] = useState<'' | 'suspendre' | 'terminer'>(''), [raison, setRaison] = useState<RaisonSuspension | ''>(''), [note, setNote] = useState('')
  const [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const suspendue = !!dossier.pose_suspendue_at
  async function go(body: Record<string, unknown>, ok: (r: Record<string, unknown>) => string) {
    setBusy(true); setErr('')
    try { const r = await appelerTech<Record<string, unknown>>(body); setOuvert(''); setRaison(''); setNote(''); onFait({ ok: true, t: ok(r) }) } catch (e) { setErr((e as Error).message) }
    setBusy(false)
  }
  return (
    <div className="tc-pose">
      {suspendue && <div className="tc-suspendue" role="status">
        <b>⏸ Pose suspendue</b>{dossier.pose_suspendue_at && <span className="muted small"> le {fmt({ day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(dossier.pose_suspendue_at))}</span>}
        <div>{RAISONS_SUSPENSION[dossier.pose_suspendue_raison as RaisonSuspension] ?? dossier.pose_suspendue_raison}{dossier.pose_suspendue_note ? ` : ${dossier.pose_suspendue_note}` : ''}</div>
        {dossier.pose_suspendue_rdv && <div className="muted small">Rendez-vous annulé : {dossier.pose_suspendue_rdv}</div>}
        <div className="muted small">Pour reprendre : fixez une nouvelle date (ci-dessous) ou levez la suspension.</div>
        <button type="button" className="btn ghost small" disabled={busy} onClick={() => void go({ action: 'crm_reprendre', dossier: dossier.id }, (r) => `Suspension levée${r.remise ? ` : pose remise au ${String(r.remise)}, de nouveau dans le planning` : ' : fixez une nouvelle date'}${r.tech ? ` · technicien prévenu (${[Number(r.push) ? 'notification' : '', r.email ? 'e-mail' : ''].filter(Boolean).join(' + ') || 'aucun canal'})` : ''}.`)}>{dossier.pose_suspendue_rdv ? `Lever la suspension (remettre au ${dossier.pose_suspendue_rdv})` : 'Lever la suspension'}</button>
      </div>}
      {!ouvert && <div className="tech-crm-ligne">
        {!suspendue && !seulementTerminer && <button type="button" className="btn ghost small" disabled={busy} onClick={() => setOuvert('suspendre')}>⏸ Pose suspendue…</button>}
        <button type="button" className={`btn small${seulementTerminer ? ' primary' : ''}`} disabled={busy} onClick={() => setOuvert('terminer')}>{seulementTerminer ? '✉️ Envoyer le remerciement au client' : '✓ Pose terminée'}</button>
      </div>}
      {ouvert === 'suspendre' && <div className="tc-redemande">
        <b>Pourquoi la pose est-elle suspendue ?</b>
        <div className="calib-choix">{(Object.keys(RAISONS_SUSPENSION) as RaisonSuspension[]).map((k) =>
          <button key={k} type="button" className={`chip${raison === k ? ' on' : ''}`} aria-pressed={raison === k} onClick={() => { setRaison(k); setErr('') }}>{RAISONS_SUSPENSION[k]}</button>)}</div>
        <textarea rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder={raison === 'autre' ? 'Précisez la raison (obligatoire)' : 'Facultatif : précision (ex. : pare-brise livré mardi)'} />
        <p className="muted small" style={{ margin: 0 }}>{dossier.date_intervention ? 'Le rendez-vous prévu est annulé et ' : ''}{dossier.tech_contact_id ? 'le technicien est prévenu tout de suite (notification + e-mail).' : 'aucun technicien sur ce dossier : personne à prévenir.'}</p>
        <div className="tech-crm-ligne">
          <button type="button" className="btn primary small" disabled={busy || !raison || (raison === 'autre' && !note.trim())} onClick={() => void go({ action: 'crm_suspendre', dossier: dossier.id, raison, note },
            (r) => `Pose suspendue.${r.tech ? ` Technicien : ${Number(r.push) > 0 ? 'notification envoyée' : 'pas de notification possible'}${r.email ? ' + e-mail' : ''}.` : ''}`)}>{busy ? '…' : 'Suspendre la pose'}</button>
          <button type="button" className="btn ghost small" disabled={busy} onClick={() => setOuvert('')}>Annuler</button>
        </div>
      </div>}
      {ouvert === 'terminer' && <div className="tc-redemande">
        <b>{seulementTerminer ? 'Envoyer le remerciement au client ?' : 'La pose est-elle bien terminée ?'}</b>
        <p className="muted small" style={{ margin: 0 }}>Le client compte comme <b>acquis</b> (conversion, coût d’acquisition). L’intervention passe à « Terminée » dans l’app du technicien, statut Posé (si la plaque est renseignée), étape « Intervention terminée ». Le client reçoit un e-mail + SMS de remerciement (son cadeau, lien pour laisser un avis Google).</p>
        <div className="tech-crm-ligne">
          <button type="button" className="btn primary small" disabled={busy} onClick={() => void go({ action: 'crm_terminer', dossier: dossier.id, par: 'Bureau' }, (r) => { const m = r.merci as { sms?: boolean; email?: boolean } | null; return `Pose terminée : client acquis.${r.statut === 'Posé' ? ' Statut : Posé.' : ' Statut inchangé (plaque manquante ?).'}${m ? ` Remerciement : ${[m.sms ? 'SMS' : '', m.email ? 'e-mail' : ''].filter(Boolean).join(' + ') || 'non envoyé'}.` : ''}` })}>{busy ? '…' : seulementTerminer ? 'Oui, envoyer' : 'Oui, pose terminée'}</button>
          <button type="button" className="btn ghost small" disabled={busy} onClick={() => setOuvert('')}>Annuler</button>
        </div>
      </div>}
      {err && <p className="error small">{err}</p>}
    </div>
  )
}

/** 09/12/2026 (SQL 147) : commande des pièces (VSF ou Distrib/Breeze ; valeur « normale » en base) ; le technicien confirme « J'ai bien reçu les pièces » (relancé le matin, 8 h - 11 h) */
/** 15/12/2026 (propriétaire) : facture d'achat de la commande (VSF, Distrib/Breeze), FACULTATIVE. Rangée dans les documents du dossier
 *  (facture fournisseur, comptée aussi dans la Marge) et lue par l'IA : fournisseur, n°, total, références des pièces. */
type DocAchat = { id: string; label: string; created_at: string; lecture_ia: { fournisseur?: string | null; numero?: string | null; totalHT?: number | null; totalTTC?: number | null; lignes?: { libelle: string; reference: string | null; quantite: number | null; montantHT: number | null; rattachement: string | null }[] } | null }
function FactureAchat({ dossierId, quel }: { dossierId: string; quel: string }) {
  const [docs, setDocs] = useState<DocAchat[]>([]), [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)
  const lire = useCallback(async () => {
    const { data } = await supabase.from('dossier_documents').select('id,label,created_at,lecture_ia').eq('dossier_id', dossierId).eq('kind', 'facture_fournisseur').order('created_at', { ascending: false })
    setDocs((data ?? []) as DocAchat[])
  }, [dossierId])
  useEffect(() => { void lire() }, [lire])
  async function deposer(f: File | undefined) {
    if (!f) return
    setBusy(true); setMsg(null)
    try {
      const id = await uploadReceivedDoc({ dossierId, file: f, kind: 'facture_fournisseur', source: 'autre', name: `Facture d’achat (${quel})` })
      setMsg({ ok: true, t: 'Facture d’achat enregistrée. Lecture par l’IA…' }); await lire()
      const r = await lireDocumentIA(id)
      setMsg(r.ok ? { ok: true, t: 'Facture d’achat lue par l’IA.' } : { ok: false, t: r.message })
      await lire()
    } catch (e) { setMsg({ ok: false, t: (e as Error).message }) }
    setBusy(false)
  }
  const eu = (n: number | null | undefined) => (n == null ? '' : euros(n))
  return (
    <div className="achat">
      {docs.map((d) => { const l = d.lecture_ia; return (
        <div key={d.id} className="achat-doc">
          <small><b>🧾 {d.label}</b>{l ? ` · ${[l.fournisseur, l.numero ? `n° ${l.numero}` : '', l.totalHT != null ? `${eu(l.totalHT)} HT` : '', l.totalTTC != null ? `${eu(l.totalTTC)} TTC` : ''].filter(Boolean).join(' · ')}` : ' · pas encore lue'}</small>
          {l?.lignes?.length ? <ul className="achat-lignes">{l.lignes.slice(0, 8).map((x, i) => <li key={i} className={x.rattachement === 'ce_dossier' ? 'ok' : undefined}>{x.reference ? <b>{x.reference}</b> : null} {x.libelle}{x.quantite ? ` ×${x.quantite}` : ''}{x.montantHT != null ? ` · ${eu(x.montantHT)} HT` : ''}{x.rattachement === 'ce_dossier' ? ' · ce dossier' : ''}</li>)}</ul> : null}
        </div>) })}
      <label className="btn ghost small" style={{ justifySelf: 'start' }}>{busy ? 'Envoi…' : `📎 ${docs.length ? 'Ajouter une' : 'Joindre la'} facture d’achat (facultatif)`}
        <input type="file" accept="application/pdf,image/jpeg,image/png" hidden disabled={busy} onChange={(e) => { void deposer(e.target.files?.[0]); e.target.value = '' }} /></label>
      {msg && <small className={msg.ok ? 'tech-ok' : 'error'} role="status">{msg.t}</small>}
    </div>
  )
}

function CommandeCrm({ dossier, onChange }: { dossier: { id: string; tech_contact_id?: string | null; commande_type?: string | null; commande_at?: string | null; pieces_recues_at?: string | null }; onChange: () => void }) {
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null), [enCours, setEnCours] = useState<'vsf' | 'normale' | null>(null)
  const le = (iso: string) => fmt({ day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
  async function go(type: 'vsf' | 'normale' | null) {
    setBusy(true); setMsg(null)
    try {
      const r = await appelerTech<{ push: number; email: boolean }>({ action: 'crm_commande', dossier: dossier.id, type })
      setMsg({ ok: true, t: type ? `Commande enregistrée.${dossier.tech_contact_id ? ` Technicien prévenu (${[r.push > 0 ? 'notification' : '', r.email ? 'e-mail' : ''].filter(Boolean).join(' + ') || 'aucun canal'}).` : ' Pas encore de technicien : il le verra à l’envoi.'}` : 'Commande annulée.' })
      onChange()
    } catch (e) { setMsg({ ok: false, t: (e as Error).message }) }
    setBusy(false)
  }
  const quel = dossier.commande_type === 'vsf' ? 'Commande VSF' : dossier.commande_type === 'normale' ? 'Commande Distrib/Breeze' : null
  return (
    <div className="calib-q" role="group" aria-label="Commande des pièces">
      <b>📦 Commande des pièces</b>
      {/* 10/12/2026 (demande du propriétaire) : « Commande VSF / Commande normale » en beaux boutons (src/ui/Choix.tsx) ; la commande passée reste colorée. */}
      <Choix<'vsf' | 'normale'> label="Type de commande" disabled={busy || !!(quel && dossier.commande_at)}
        valeur={quel && dossier.commande_at ? (dossier.commande_type as 'vsf' | 'normale') : busy ? enCours : null}
        onChange={(t) => { setEnCours(t); void go(t) }}
        options={[{ v: 'vsf', l: 'Commande VSF', icone: '📦' }, { v: 'normale', l: 'Commande Distrib/Breeze', icone: '🛒' }]} />
      {quel && dossier.commande_at && <>
        <small><b>{quel}</b> passée le {le(dossier.commande_at)} · {dossier.pieces_recues_at ? <span className="ok">✅ pièces reçues par le technicien le {le(dossier.pieces_recues_at)}</span> : <span className="muted">⏳ le technicien n’a pas encore confirmé la réception (relancé chaque matin)</span>}</small>
        <button type="button" className="btn ghost small" style={{ width: 'auto', justifySelf: 'start' }} disabled={busy} onClick={() => void go(null)}>Annuler la commande</button>
      </>}
      {quel && dossier.commande_at && <FactureAchat dossierId={dossier.id} quel={quel} />}
      {msg && <small className={msg.ok ? 'tech-ok' : 'error'} role="status">{msg.t}</small>}
    </div>
  )
}

/** 09/12/2026 (SQL 146) : conseil météo du technicien. Case « grand vitrage » (colle pour vitrage lourd, adhésifs 24 h) et traçabilité
 *  (météo relevée, colle conseillée, colle utilisée, fin de pose, heure de libération annoncée), utile en cas de réclamation. */
type ColleConseil = { le?: string; meteo?: { temp: number | null; humidite: number | null; probaPluie: number | null; pluieMm: number | null; vent: number | null } | null; conseillee?: { nom: string } | null; immobilisation_min?: number | null; pluie?: boolean; phrase?: string }
// 15/12/2026 : conseil météo retiré de l'écran (gardé ici si on le remet).
export function ConseilColleCrm({ dossier, onChange }: { dossier: { id: string; grand_vitrage?: boolean | null; colle_conseil?: ColleConseil | null; colle_utilisee_nom?: string | null; colle_pourquoi?: string | null; fin_pose_at?: string | null; liberation_at?: string | null }; onChange: () => void }) {
  const [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const c = dossier.colle_conseil, m = c?.meteo
  const h = (iso: string) => fmt({ day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
  return (
    <div className="calib-q" role="group" aria-label="Conseil météo et colle">
      <b>🌤️ Conseil météo et colle</b>
      <label className="check" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <input type="checkbox" checked={!!dossier.grand_vitrage} disabled={busy} onChange={async (e) => {
          setBusy(true); setErr('')
          const { error } = await supabase.from('dossiers').update({ grand_vitrage: e.target.checked }).eq('id', dossier.id)
          setBusy(false); if (error) setErr(error.message); else onChange()
        }} /> Grand vitrage ou pare-brise panoramique
      </label>
      {err && <small className="error">{err}</small>}
      {c ? <small className="muted">
        {m ? `Météo relevée${c.le ? ` le ${h(c.le)}` : ''} : ${[m.temp != null ? `${Math.round(m.temp)} °C` : '', m.humidite != null ? `humidité ${m.humidite} %` : '', m.probaPluie != null ? `pluie ${m.probaPluie} %` : '', m.vent != null ? `vent ${m.vent} km/h` : ''].filter(Boolean).join(', ')}. ` : 'Météo indisponible. '}
        {c.conseillee ? `Colle conseillée : ${c.conseillee.nom}${c.immobilisation_min != null ? ` (immobilisation ${c.immobilisation_min} min)` : ''}.` : c.phrase ?? ''}
      </small> : <small className="muted">Le conseil s’affiche quand le technicien ouvre l’intervention.</small>}
      {dossier.colle_utilisee_nom && <small><b>Colle utilisée :</b> {dossier.colle_utilisee_nom}{dossier.colle_pourquoi ? ` (pourquoi : ${dossier.colle_pourquoi})` : ''}
        {dossier.fin_pose_at ? ` · fin de pose ${h(dossier.fin_pose_at)}` : ''}{dossier.liberation_at ? ` · client libéré à partir de ${h(dossier.liberation_at)}` : ''}</small>}
    </div>
  )
}

/** 01/12/2026 (SQL 135) : appel à facturation → le technicien reçoit « Vous pouvez nous facturer ce client » (notification + e-mail).
 *  10/12/2026 (SQL 154) : il part TOUT SEUL dès que la pose est terminée avec toutes ses photos, une seule fois ; le bouton sert seulement
 *  si l'envoi automatique n'a pas eu lieu (photos incomplètes, pose terminée par le bureau).
 *  15/12/2026 (demande du propriétaire) : tout se fait ici, en 4 états clairs :
 *  1. Facture pas encore demandée → 2. Appel à facturation envoyé (on attend sa facture) → on DÉPOSE sa facture ici (PDF ou photo)
 *  → 3. Facture reçue · en attente de paiement → bouton « Payée » → 4. Payée (bouton « En attente de paiement » pour revenir en arrière).
 *  La référence (plaque · n° de dossier · NOM Prénom) est la même sur la facture et sur le virement. Le technicien voit les mêmes états dans son app. */
/** 15/12/2026 (propriétaire) : ce que l'IA a lu sur la facture du technicien (n°, total), comparé au montant attendu */
function LectureFactureTech({ f, du, busy, relire }: { f: { numero: string | null; montant: number; lecture_ia?: { numero?: string | null; totalHT?: number | null; totalTTC?: number | null } | null }; du: number | null; busy: boolean; relire: () => Promise<void> }) {
  const l = f.lecture_ia
  if (!l) return <small className="muted">🤖 Facture pas encore lue par l’IA. <button type="button" className="btn ghost small" style={{ width: 'auto', padding: '2px 8px' }} disabled={busy} onClick={() => void relire()}>Lire avec l’IA</button></small>
  const total = l.totalTTC ?? l.totalHT ?? null
  const ecart = total != null && du != null && Math.abs(total - du) > 0.5
  return <small className={ecart ? 'error' : undefined}>🤖 <b>Lu par l’IA :</b> {l.numero ? `facture n° ${l.numero}` : 'n° illisible'}{l.totalTTC != null ? ` · total TTC ${euros(l.totalTTC)}` : ''}{l.totalHT != null ? ` · HT ${euros(l.totalHT)}` : ''}
    {ecart ? ` · ⚠️ différent du montant attendu (${euros(du!)})` : ''}{f.numero && l.numero && f.numero.replace(/\s/g, '') !== l.numero.replace(/\s/g, '') ? ` · ⚠️ n° saisi : ${f.numero}` : ''}
    {' '}<button type="button" className="btn ghost small" style={{ width: 'auto', padding: '2px 8px' }} disabled={busy} onClick={() => void relire()}>Relire</button></small>
}

function Facturation({ dossierId, enAttente, envoyeLe, onFait }: { dossierId: string; enAttente: boolean; envoyeLe: string | null; onFait: (m: { ok: boolean; t: string }) => void }) {
  const [busy, setBusy] = useState(false)
  type PoseF = { contact_id: string | null; montant_du: number; colle: number | null; avec_expert: boolean; appel_par: string | null; appel_canaux: string | null; facture_id: string | null
    tech_factures: { id: string; numero: string | null; date_emission: string; montant: number; pdf_path: string | null; payee_le: string | null; paye_montant: number | null
      /** 15/12/2026 (SQL 158) : lecture IA (n°, total) */ lecture_ia?: { numero?: string | null; totalHT?: number | null; totalTTC?: number | null; fournisseur?: string | null } | null } | null }
  const [pose, setPose] = useState<PoseF | null>(null)
  const [ref, setRef] = useState('')
  const [tour, setTour] = useState(0)
  const auj = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date())
  const [depot, setDepot] = useState(false)
  const [pdf, setPdf] = useState<File | null>(null), [numero, setNumero] = useState(''), [date, setDate] = useState(auj()), [montant, setMontant] = useState('')
  useEffect(() => {
    let vivant = true
    void Promise.all([
      supabase.from('tech_poses').select('contact_id,montant_du,colle,avec_expert,appel_par,appel_canaux,facture_id,tech_factures(id,numero,date_emission,montant,pdf_path,payee_le,paye_montant,lecture_ia)').eq('dossier_id', dossierId).maybeSingle(),
      supabase.from('dossiers').select('numero,plaque,client_nom,client_prenom').eq('id', dossierId).maybeSingle(),
    ]).then(([p, d]) => {
      if (!vivant) return
      setPose((p.data as unknown as PoseF | null) ?? null)
      const x = d.data as { numero: string | null; plaque: string | null; client_nom: string | null; client_prenom: string | null } | null
      const fa = (p.data as unknown as PoseF | null)?.tech_factures
      // 15/12/2026 (propriétaire) : la référence du virement commence par le n° de SA facture (lu par l'IA ou saisi)
      if (x) setRef(referenceVirement({ facture: fa?.numero ?? fa?.lecture_ia?.numero ?? null, plaque: x.plaque, numero: x.numero, client: [x.client_nom?.toUpperCase(), x.client_prenom].filter(Boolean).join(' ') }))
    })
    return () => { vivant = false }
  }, [dossierId, envoyeLe, tour])
  const f = pose?.tech_factures ?? null
  const du = pose ? Number(pose.montant_du) + Number(pose.colle ?? 0) : null
  const ech = f ? echeancePaiement(f.date_emission, !!pose?.avec_expert) : null
  const jour = (j: string) => new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${j.slice(0, 10)}T00:00:00Z`))
  const etat = f?.payee_le ? { t: `✅ Payée le ${jour(f.payee_le)}`, c: 'ok' } : f ? { t: '🧾 Facture reçue · en attente de paiement', c: 'attente' }
    : envoyeLe ? { t: '💶 À facturer · on attend la facture du technicien', c: 'appel' } : { t: '⏳ Facture pas encore demandée', c: 'rien' }
  const fini = (m: { ok: boolean; t: string }) => { onFait(m); setTour((n) => n + 1) }

  async function deposer() {
    if (!pose?.contact_id) { fini({ ok: false, t: 'Aucun technicien sur cette pose.' }); return }
    if (!pdf) { fini({ ok: false, t: 'Choisissez le fichier de la facture (PDF ou photo).' }); return }
    if (pdf.size > 10 * 1024 * 1024) { fini({ ok: false, t: 'Fichier trop lourd (10 Mo maximum).' }); return }
    if (!['application/pdf', 'image/jpeg', 'image/png'].includes(pdf.type)) { fini({ ok: false, t: 'Envoyez un PDF ou une photo (JPEG/PNG).' }); return }
    const m = Number((montant || String(du ?? '')).replace(',', '.'))
    if (!Number.isFinite(m) || m < 0 || m > 100000) { fini({ ok: false, t: 'Indiquez le montant de la facture.' }); return }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { fini({ ok: false, t: 'Indiquez la date de la facture.' }); return }
    setBusy(true)
    const id = crypto.randomUUID()
    const chemin = `${pose.contact_id}/${id}.${pdf.type === 'application/pdf' ? 'pdf' : pdf.type === 'image/png' ? 'png' : 'jpg'}`
    const up = await supabase.storage.from('factures-tech').upload(chemin, pdf, { contentType: pdf.type, upsert: false })
    if (up.error) { setBusy(false); fini({ ok: false, t: `Fichier non envoyé : ${up.error.message}` }); return }
    const ins = await supabase.from('tech_factures').insert({ id, contact_id: pose.contact_id, numero: numero.trim() || null, date_emission: date, montant: m, pdf_path: chemin, pdf_nom: pdf.name.slice(0, 200), note: ref ? `Réf. ${ref}`.slice(0, 500) : null })
    if (ins.error) { await supabase.storage.from('factures-tech').remove([chemin]); setBusy(false); fini({ ok: false, t: `Facture non enregistrée : ${ins.error.message}` }); return }
    const li = await supabase.from('tech_poses').update({ facture_id: id }).eq('dossier_id', dossierId)
    if (!li.error) { setBusy(false); fini({ ok: true, t: 'Facture enregistrée : en attente de paiement. Lecture par l’IA (n°, total)…' }); const r = await appelerTech<{ ok: boolean; message?: string }>({ action: 'crm_facture_lire', facture: id }).catch(() => null); fini(r?.ok ? { ok: true, t: 'Facture lue par l’IA : n° et total affichés.' } : { ok: false, t: r?.message ?? 'Lecture IA impossible : contrôlez la facture à la main.' }) }
    setBusy(false); setPdf(null); setNumero(''); setMontant('')
    fini(li.error ? { ok: false, t: `Facture enregistrée, mais pas rattachée au dossier : ${li.error.message}` } : { ok: true, t: 'Facture enregistrée : en attente de paiement.' })
  }
  async function payer(oui: boolean) {
    if (!f) return
    setBusy(true)
    const { error } = await supabase.from('tech_factures').update(oui ? { payee_le: auj(), paye_montant: Number(f.montant) } : { payee_le: null, paye_montant: null }).eq('id', f.id)
    if (error) { setBusy(false); fini({ ok: false, t: error.message }); return }
    // 15/12/2026 : le technicien est prévenu que sa facture est payée (une seule fois par facture)
    const r = oui ? await appelerTech<{ push?: number; email?: boolean; deja?: boolean }>({ action: 'crm_facture_payee', facture: f.id }).catch(() => null) : null
    setBusy(false)
    fini({ ok: true, t: oui ? `Facture marquée payée.${r ? (r.deja ? '' : ` Technicien prévenu${r.email ? ' (notification + e-mail)' : ''}.`) : ' Technicien non prévenu (réessayez plus tard).'}` : 'Facture remise en attente de paiement.' })
  }
  async function voirFacture() {
    if (!f?.pdf_path) return
    const { data, error } = await supabase.storage.from('factures-tech').createSignedUrl(f.pdf_path, 300)
    if (error || !data) { onFait({ ok: false, t: 'Fichier introuvable.' }); return }
    window.open(data.signedUrl, '_blank', 'noopener')
  }

  return (
    <div className={`calib-q tf-crm tf-${etat.c}${enAttente && !envoyeLe ? ' a-repondre' : ''}`} role="group" aria-label="Facturation du technicien">
      <b>💶 Facturation du technicien</b>
      <span className={`tf-etat tf-${etat.c}`} role="status">{etat.t}</span>
      {ref && <small><b>Référence du virement (et de sa facture) :</b> <span className="tf-ref">{ref}</span> <button type="button" className="btn ghost small" style={{ width: 'auto', padding: '2px 8px' }} onClick={() => { void navigator.clipboard?.writeText(ref).then(() => onFait({ ok: true, t: 'Référence copiée.' }), () => undefined) }}>Copier</button></small>}
      {pose && <small><b>Montant dû :</b> {euros(Number(pose.montant_du))}{pose.colle != null ? ` + colle ${euros(Number(pose.colle))}` : ' (+ colle)'}{pose.avec_expert ? ' · dossier avec expert' : ''}</small>}
      {/* 15/12/2026 (contrat RIDE GLASS, art. 10) : sans expert, payée entre 15 et 30 jours après la facture (14 jours à partir du 1er mars 2027) ; avec expert, au plus tard 60 jours */}
      {pose && <label className="small tf-expert"><input type="checkbox" checked={!!pose.avec_expert} disabled={busy} onChange={async (e) => { setBusy(true); const { error } = await supabase.from('tech_poses').update({ avec_expert: e.target.checked }).eq('dossier_id', dossierId); setBusy(false); fini(error ? { ok: false, t: error.message } : { ok: true, t: e.target.checked ? 'Dossier avec expert : paiement au plus tard 60 jours après la facture.' : 'Dossier sans expert : paiement entre 15 et 30 jours après la facture.' }) }} /> Dossier avec expert <span className="muted">(contrat : {pose.avec_expert ? 'paiement au plus tard 60 jours après la facture' : 'paiement entre 15 et 30 jours après la facture'})</span></label>}
      {envoyeLe && <small className="muted">Facture demandée le {fmt({ day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(envoyeLe))}{pose?.appel_par === 'auto' ? ' automatiquement' : pose?.appel_par === 'bureau' ? ' par le bureau' : ''}{pose?.appel_canaux ? ` (${pose.appel_canaux})` : ''}.</small>}
      {!envoyeLe && <small className="muted">La demande part toute seule {APPEL_AUTO_JOURS} jours après la pose. Pour la faire avant, cliquez ci-dessous.</small>}
      {envoyeLe && !f && <small className="muted">Le technicien dépose sa facture dans son app : elle apparaîtra ici, en attente de paiement.</small>}
      {f && <small>Facture {f.numero ? `n° ${f.numero} ` : ''}du {jour(f.date_emission)} · <b>{euros(Number(f.montant))}</b>{!f.payee_le && ech ? ` · à payer ${ech.auPlusTot ? `entre le ${jour(ech.auPlusTot)} et le ${jour(ech.auPlusTard)}` : `au plus tard le ${jour(ech.auPlusTard)}`}` : ''}</small>}
      {f && <LectureFactureTech f={f} du={du} busy={busy} relire={async () => { setBusy(true); const r = await appelerTech<{ ok: boolean; message?: string }>({ action: 'crm_facture_lire', facture: f.id }).catch((e: Error) => ({ ok: false, message: e.message })); setBusy(false); fini(r.ok ? { ok: true, t: 'Facture relue par l’IA.' } : { ok: false, t: r.message ?? 'Lecture impossible.' }) }} />}

      {!f && pose?.contact_id && depot && <div className="tf-depot">
        <small><b>📎 Déposer la facture du technicien</b> (PDF ou photo)</small>
        <input type="file" accept="application/pdf,image/jpeg,image/png" onChange={(e) => setPdf(e.target.files?.[0] ?? null)} />
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <label className="small">N° de facture <input value={numero} maxLength={60} style={{ width: 110 }} onChange={(e) => setNumero(e.target.value)} /></label>
          <label className="small">Date <DateChamp value={date} onChange={(v) => setDate(v)} /></label>
          <label className="small">Montant <input inputMode="decimal" style={{ width: 80 }} value={montant} placeholder={du != null ? String(du) : ''} onChange={(e) => setMontant(e.target.value)} /> €</label>
        </div>
      </div>}

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {!envoyeLe && !f && <button type="button" className="btn small primary" style={{ width: 'auto' }} disabled={busy} onClick={async () => {
          setBusy(true)
          try { const r = await appelerTech<Record<string, unknown>>({ action: 'crm_facturer', dossier: dossierId }); fini({ ok: true, t: `Appel à facturation envoyé au technicien : ${[Number(r.push) > 0 ? 'notification' : '', r.email ? 'e-mail' : ''].filter(Boolean).join(' + ')}.` }) }
          catch (e) { fini({ ok: false, t: (e as Error).message }) }
          setBusy(false)
        }}>{busy ? 'Envoi…' : '💶 Demander sa facture au technicien'}</button>}
        {!f && pose?.contact_id && !depot && envoyeLe && <button type="button" className="btn small ghost" style={{ width: 'auto' }} onClick={() => setDepot(true)}>📎 Facture reçue par e-mail ? La déposer ici</button>}
        {!f && pose?.contact_id && depot && <button type="button" className="btn small primary" style={{ width: 'auto' }} disabled={busy || !pdf} onClick={() => void deposer()}>{busy ? 'Enregistrement…' : 'Enregistrer la facture'}</button>}
        {f?.pdf_path && <button type="button" className="btn small ghost" style={{ width: 'auto' }} onClick={() => void voirFacture()}>Voir la facture</button>}
        {f && !f.payee_le && <button type="button" className="btn small primary" style={{ width: 'auto' }} disabled={busy} onClick={() => void payer(true)}>✅ Payée</button>}
        {f?.payee_le && <button type="button" className="btn small ghost" style={{ width: 'auto' }} disabled={busy} onClick={() => void payer(false)}>⏳ En attente de paiement</button>}
        <Link className="btn small ghost" style={{ width: 'auto' }} to="/factures-techniciens">Toutes les factures</Link>
      </div>
    </div>
  )
}

const quand = (iso: string) => `${fmt({ weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(iso))} à ${fmt({ hour: '2-digit', minute: '2-digit' }).format(new Date(iso)).replace(':', ' h ')}`

export default function TechCrm({ dossier, onChange }: { dossier: { id: string; tech_contact_id?: string | null; tech_envoye_at?: string | null; tech_demande?: string | null; date_intervention?: string | null; plaque?: string | null; calibrage_reponse?: string | null; photos_client?: string | null; tech_photos_demandees?: string[] | null; statut?: string | null; etape_bureau?: string | null; tech_done_at?: string | null; heure_intervention?: string | null; pose_suspendue_at?: string | null; pose_suspendue_raison?: string | null; pose_suspendue_note?: string | null; pose_suspendue_rdv?: string | null; cadeau_id?: string | null; cadeau_annonce_at?: string | null; cadeau_remis_at?: string | null; cadeau_remis_par?: string | null; acquis_at?: string | null; merci_envoye_at?: string | null; merci_a_envoyer?: boolean | null; tech_facturation_at?: string | null; grand_vitrage?: boolean | null; colle_conseil?: ColleConseil | null; colle_utilisee_nom?: string | null; colle_pourquoi?: string | null; fin_pose_at?: string | null; liberation_at?: string | null; commande_type?: string | null; commande_at?: string | null; pieces_recues_at?: string | null; rdv_moteur_at?: string | null }; onChange: () => void }) {
  // 30/11/2026 : après la pose (ou annulé) : plus d'envoi, de retrait, de créneau, de date ni de photos du constat (le serveur refuse aussi)
  const bloque = blocageTech(dossier)
  // 28/11/2026 : « Un calibrage est-il nécessaire ? » obligatoire avant l'envoi au technicien (SQL 129)
  const [calib, setCalib] = useState<'' | 'oui' | 'non'>((dossier.calibrage_reponse as 'oui' | 'non' | null) ?? '')
  useEffect(() => { setCalib((dossier.calibrage_reponse as 'oui' | 'non' | null) ?? '') }, [dossier.calibrage_reponse])
  // 09/12/2026 : « calibrage oui/non » enregistré au clic, dès le début du dossier (avant, seulement à l'envoi au technicien)
  async function choisirCalib(v: 'oui' | 'non') {
    const avant = calib; setCalib(v)
    const { error } = await supabase.from('dossiers').update({ calibrage_reponse: v, calibrage_requis: v === 'oui' }).eq('id', dossier.id)
    if (error) { setCalib(avant); setMsg({ ok: false, t: `Calibrage non enregistré : ${error.message}` }) } else onChange()
  }
  const phc = (dossier.photos_client as 'oui' | 'non' | null) ?? null
  // 29/11/2026 (SQL 132) : photos du constat choisies une par une ; null = automatique (le technicien prend celles qui manquent)
  const [dem, setDem] = useState<string[] | null>(Array.isArray(dossier.tech_photos_demandees) ? dossier.tech_photos_demandees : null)
  useEffect(() => { setDem(Array.isArray(dossier.tech_photos_demandees) ? dossier.tech_photos_demandees : null) }, [dossier.tech_photos_demandees])
  const [clientPh, setClientPh] = useState<{ slot: string; url?: string }[]>([])
  const [techs, setTechs] = useState<Tech[]>([])
  const [choix, setChoix] = useState(dossier.tech_contact_id ?? '')
  const [creneaux, setCreneaux] = useState<Creneau[]>([]), [photos, setPhotos] = useState<Photo[]>([])
  const [busy, setBusy] = useState(''), [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null), [creer, setCreer] = useState(false)
  const lire = useCallback(async () => {
    const [t, c, p, cl] = await Promise.all([
      supabase.from('contacts').select('id,prenom,nom,entreprise,type').in('type', ['Technicien', 'Partenaire technicien']).neq('statut', 'Inactif').order('entreprise').order('nom'),
      supabase.from('tech_creneaux').select('id,debut,choisi_at,contact_id').eq('dossier_id', dossier.id).is('annule_at', null).order('debut'),
      supabase.from('tech_photos').select('id,phase,path,created_at,horo_at,horo_ref,geo_lat,geo_lon,geo_precision').eq('dossier_id', dossier.id).order('created_at', { ascending: false }),
      supabase.from('photos').select('step_key,path_original,server_time').eq('dossier_id', dossier.id).eq('origine', 'client').in('step_key', Object.values(SLOT_CLIENT)).order('server_time'),
    ])
    setTechs((t.data ?? []) as Tech[]); setCreneaux((c.data ?? []) as Creneau[]); setPhotos((p.data ?? []) as Photo[])
    const rows = (cl.data ?? []) as { step_key: string; path_original: string }[]
    const derniere = Object.values(SLOT_CLIENT).map((slot) => rows.filter((r) => r.step_key === slot).slice(-1)[0]).filter(Boolean) as { step_key: string; path_original: string }[]
    const urls = await signedUrls(derniere.map((r) => r.path_original))
    setClientPh(derniere.map((r) => ({ slot: r.step_key, url: urls[r.path_original] })))
  }, [dossier.id])
  useEffect(() => { void lire() }, [lire])
  const direct = useCallback(() => { void lire(); onChange() }, [lire, onChange])
  useTempsReel(`tech-crm-${dossier.id}`, `dossier_id=eq.${dossier.id}`, direct)
  useEffect(() => { setChoix(dossier.tech_contact_id ?? '') }, [dossier.tech_contact_id])

  async function faire(cle: string, body: Record<string, unknown>, ok: (r: Record<string, unknown>) => string) {
    setBusy(cle); setMsg(null)
    try { const r = await appelerTech<Record<string, unknown>>(body); setMsg({ ok: true, t: ok(r) }); await lire(); onChange() } catch (e) { setMsg({ ok: false, t: (e as Error).message }) }
    setBusy('')
  }
  const actuel = techs.find((t) => t.id === dossier.tech_contact_id)
  // 01/12/2026 : un créneau « validé » qui ne correspond plus au rendez-vous du dossier (date changée ensuite) n'est plus affiché comme validé
  const rdvDossier = dossier.date_intervention && dossier.heure_intervention ? `${dossier.date_intervention.slice(0, 10)} ${dossier.heure_intervention.slice(0, 5)}` : ''
  const locParis = (iso: string) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)).slice(0, 16)
  const creneauxVus = creneaux.filter((c) => !c.choisi_at || locParis(c.debut) === rdvDossier)
  // 15/12/2026 : photos pour l'expert : lien signé direct (en cache 50 min, préchargé à l'affichage) au lieu de repasser par la fonction
  // « technicien » (démarrage à froid + copie de la photo entière) ; la fonction ne sert plus qu'en secours
  useEffect(() => {
    const paths = photos.map((p) => p.path).filter((x): x is string => !!x)
    if (!paths.length) return
    void signedUrls(paths).then((u) => { for (const p of paths) if (u[p]) { const i = new Image(); i.decoding = 'async'; i.src = u[p] } }).catch(() => undefined)
  }, [photos])
  const voir = (ph: Photo) => openViewer({ title: NOM_PHASE[ph.phase], load: async () => {
    if (ph.path) { const u = (await signedUrls([ph.path]).catch(() => ({} as Record<string, string>)))[ph.path]; if (u) return { url: u, mime: 'image/jpeg', filename: `${ph.phase}.jpg` } }
    const b = await appelerTech<Blob>({ action: 'crm_photo', photo: ph.id }, true)
    return { url: URL.createObjectURL(b), mime: 'image/jpeg', filename: `${ph.phase}.jpg` }
  } })
  const prevenu = (r: Record<string, unknown>) => (Number(r.push) > 0 ? `notification envoyée sur son téléphone${r.email ? ' et e-mail' : ''}`
    : r.email ? 'prévenu par e-mail (aucune notification possible sur son téléphone : app pas installée, notifications refusées ou téléphone Huawei)'
    : r.sms ? 'prévenu par SMS' : 'pas de notification ni d’e-mail possible : appelez-le')

  return (
    <div className="tech-crm">
      {/* 10/12/2026 : le rendez-vous de pose en tête de l'onglet Technicien (avant : une ligne perdue au milieu, après les créneaux) */}
      {!bloque && <RdvEnTete dossier={dossier} compact />}
      {techs.length === 0 && !creer && <p className="muted small">Aucun technicien pour l’instant : choisissez « ＋ Nouveau technicien… ».</p>}
      {bloque && <p className="tech-fini" role="status">✓ {bloque}{dossier.acquis_at ? ` Client acquis le ${fmt({ day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(dossier.acquis_at))}.` : ''}{dossier.merci_envoye_at ? ` Remerciement envoyé le ${fmt({ day: '2-digit', month: '2-digit' }).format(new Date(dossier.merci_envoye_at))}.` : ''}</p>}
      {bloque && !dossier.merci_envoye_at && dossier.statut !== 'Annulé' && <p className="tc-merci" role="status">⚠️ Pose terminée : le remerciement n’a pas encore été envoyé au client. Rien ne part tout seul : cliquez ci-dessous.</p>}
      {bloque && !dossier.merci_envoye_at && dossier.statut !== 'Annulé' && <Pose seulementTerminer dossier={dossier} onFait={(m) => { setMsg(m); void lire(); onChange() }} />}
      {bloque && dossier.tech_contact_id && dossier.statut !== 'Annulé' && <Facturation dossierId={dossier.id} enAttente={dossier.etape_bureau === 'attente_facturation' || dossier.etape_bureau === 'termine_paye'} envoyeLe={dossier.tech_facturation_at ?? null} onFait={(m) => { setMsg(m); onChange() }} />}
      {!bloque && <MoteurRdv dossier={dossier} onChange={onChange} />}
      <CommandeCrm dossier={dossier} onChange={onChange} />
      <div className="tech-crm-ligne">
        {/* 15/12/2026 : étiquette QR du pare-brise (le technicien a la même dans son app) */}
        <button type="button" className="btn ghost small" onClick={async () => { const { telechargerEtiquette } = await import('./etiquetteQr'); await telechargerEtiquette(dossier as InfosEtiquette).catch(() => setMsg({ ok: false, t: 'PDF impossible. Réessayez.' })) }}>🏷️ Étiquette QR du pare-brise (PDF)</button>
      </div>
      <div className="calib-q" role="group" aria-label="Cadeau du client">
        <b>🎁 Cadeau du client</b>
        <CadeauChoix actuel={dossier.cadeau_id ?? null} annonceAt={dossier.cadeau_annonce_at} suggestion={!!dossier.acquis_at || !!bloque || (!!dossier.date_intervention && dossier.date_intervention.slice(0, 10) < new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date()))} onChoisir={async (c, fait) => { const r = await appelerTech<{ sms?: boolean; email?: boolean }>({ action: 'crm_cadeau', dossier: dossier.id, cadeau: c, par: 'Bureau', fait }); onChange(); return r }}
          suivi={dossier.cadeau_annonce_at ? { le: dossier.cadeau_remis_at ?? null, par: dossier.cadeau_remis_par,
            onRegle: async (fait) => { const { error } = await supabase.from('dossiers').update({ cadeau_remis_at: fait ? new Date().toISOString() : null, cadeau_remis_par: fait ? 'Bureau' : null }).eq('id', dossier.id); if (error) throw new Error('Non enregistré (SQL 158 appliqué ?).'); onChange() },
            deposerFacture: (f) => uploadReceivedDoc({ dossierId: dossier.id, file: f, kind: 'autre', source: 'autre', name: 'Facture du cadeau' }) } : undefined} />
      </div>
      {!bloque && <>
      <div className={`calib-q${calib ? '' : ' a-repondre'}`} role="group" aria-label="Calibrage">
        <b>Un calibrage caméra est-il nécessaire ?</b>
        {/* 10/12/2026 (demande du propriétaire) : beaux boutons Oui / Non, les mêmes partout (src/ui/Choix.tsx) */}
        <OuiNon label="Calibrage nécessaire ?" valeur={calib || null} onChange={(x) => void choisirCalib(x)} />
        <small className="muted">{calib === 'oui' ? 'Enregistré : calibrage à prévoir. Le technicien aura le bouton « Guide » (repérage du support caméra).' : calib === 'non' ? 'Enregistré : pas de calibrage.' : 'À répondre dès que l’avis d’impôt, l’assurance et les photos sont reçues.'}</small>
      </div>
      <PhotosConstat clientPh={clientPh} techPh={photos} dem={dem} setDem={setDem} envoye={!!dossier.tech_envoye_at} busy={!!busy}
        onRedemander={(liste) => void faire('photos', { action: 'crm_photos', dossier: dossier.id, photos_demandees: liste }, (r) => liste.length
          ? (r.prevenu ? `Photos redemandées au technicien : ${prevenu(r)}.` : 'Enregistré : le technicien les verra quand vous lui enverrez le dossier.')
          : 'Enregistré : aucune photo du constat demandée au technicien.')} />
      <div className="tech-crm-ligne">
        <select value={choix} onChange={(e) => { if (e.target.value === '+') { setCreer(true); return } setChoix(e.target.value) }} aria-label="Technicien">
          <option value="">Choisir un technicien…</option>
          {techs.map((t) => <option key={t.id} value={t.id}>{nomTech(t)}{t.type === 'Partenaire technicien' ? ' · partenaire' : ''}</option>)}
          <option value="+">＋ Nouveau technicien…</option>
        </select>
        <button type="button" className="btn primary" disabled={!!busy} onClick={() => {
          if (!choix) { setMsg({ ok: false, t: 'Choisissez un technicien.' }); return }
          if (!calib) { setMsg({ ok: false, t: 'Répondez d’abord : un calibrage est-il nécessaire ?' }); return }
          void faire('envoyer', { action: 'crm_envoyer', dossier: dossier.id, contact: choix, calibrage: calib, ...(dem ? { photos_demandees: dem } : {}) }, (r) => {
            const l = r.lien as { code?: string } | null
            return `Envoyé au technicien : ${prevenu(r)}.${l?.code ? ` Premier envoi : il a reçu son lien et son code (${l.code}).` : ''}`
          })
        }}>{busy === 'envoyer' ? 'Envoi…' : dossier.tech_contact_id && choix === dossier.tech_contact_id ? 'Renvoyer au technicien' : 'Envoyer au technicien'}</button>
        {dossier.tech_contact_id && <button type="button" className="btn danger" disabled={!!busy} onClick={() => void faire('retirer', { action: 'crm_retirer', dossier: dossier.id }, () => 'Dossier retiré au technicien.')}>Retirer</button>}
      </div>
      </>}
      {creer && <NouveauTech onAnnuler={() => setCreer(false)} onCree={(id) => { setCreer(false); setChoix(id); void lire(); setMsg({ ok: true, t: 'Technicien créé. Cliquez sur « Envoyer au technicien » : il reçoit son lien et son code par SMS, puis l’intervention.' }) }} />}
      {!dossier.tech_envoye_at && !creer && <p className="muted small">Au premier envoi, le technicien reçoit par SMS (et e-mail) son lien et son code d’accès, puis la notification de l’intervention.</p>}
      {actuel && dossier.tech_envoye_at && <p className="muted small">Envoyé à {nomTech(actuel)} le {fmt({ day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(dossier.tech_envoye_at))}.</p>}

      {creneauxVus.length > 0 && <>
        <b>Créneaux proposés par le technicien</b>
        <ul>{creneauxVus.map((c) => (
          <li key={c.id}>
            <span>{c.choisi_at ? '✅' : '🕒'} {quand(c.debut)}</span>
            {c.choisi_at ? <span className="muted small">validé</span>
              : bloque ? <span className="muted small">non retenu</span> : <button type="button" className="btn primary small-btn" disabled={!!busy} onClick={() => void faire(c.id, { action: 'crm_valider', creneau: c.id }, (r) => `Intervention fixée le ${r.quand} : ${prevenu(r)}.${r.statut === 'Planifié' ? ' Statut : Planifié.' : dossier.plaque ? '' : ' Statut inchangé : plaque manquante.'}`)}>{busy === c.id ? '…' : 'Valider ce créneau'}</button>}
          </li>))}</ul>
        {!bloque && !creneauxVus.some((c) => c.choisi_at) && !dossier.date_intervention && <Redemander dossierId={dossier.id} onFait={(t) => { setMsg({ ok: true, t }); void lire(); onChange() }} />}
      </>}
      {!bloque && dossier.tech_contact_id && <FixerDate dossierId={dossier.id} dejaFixee={!!dossier.date_intervention} onFait={(t) => { setMsg({ ok: true, t }); void lire(); onChange() }} />}
      {(!bloque || !dossier.acquis_at) && (dossier.tech_contact_id || dossier.date_intervention || dossier.pose_suspendue_at) && <Pose dossier={dossier} onFait={(m) => { setMsg(m); void lire(); onChange() }} />}
      {dossier.tech_envoye_at && creneauxVus.length === 0 && !dossier.date_intervention && <p className="muted small">{dossier.tech_demande ? `Autres dates demandées au technicien (« ${dossier.tech_demande} »). En attente de sa réponse.` : 'En attente des disponibilités du technicien.'}</p>}

      {dossier.tech_envoye_at && <>
        {/* 15/12/2026 : deux familles séparées, comme l'onglet Photos et le ZIP */}
        {([[FAMILLE_BUREAU, phasesRequises(phc, dem).filter((ph) => (PHASES_CONSTAT as readonly string[]).includes(ph))], [FAMILLE_POSE, phasesRequises(phc, dem).filter((ph) => !(PHASES_CONSTAT as readonly string[]).includes(ph))]] as const)
          .filter(([, liste]) => liste.length > 0).map(([titre, liste]) => <div key={titre} className="pf-expert">
            <b>{titre} ({liste.filter((ph) => photos.some((p) => p.phase === ph)).length}/{liste.length})</b>
            <div className="tech-crm-photos">{liste.map((ph) => {
              const p = photos.find((x) => x.phase === ph)
              return p ? <button key={ph} type="button" className="saisie-piece ok" onClick={() => voir(p)}><span>✓ {NOM_PHASE[ph]}</span><span className="oeil" aria-hidden="true">👁</span></button>
                : <div key={ph} className="saisie-piece"><span>… {NOM_PHASE[ph]}</span><span className="muted small">pas encore</span></div>
            })}</div>
          </div>)}
      </>}
      {msg && <p className={msg.ok ? 'tech-ok' : 'error'} role="status">{msg.t}</p>}
    </div>
  )
}

/** 29/11/2026 (SQL 132) : aperçu des 3 photos du client et, pour chacune, « Redemander » au technicien.
 *  Par défaut (automatique) : le technicien prend seulement celles qui manquent. */
function PhotosConstat({ clientPh, techPh, dem, setDem, envoye, busy, onRedemander }: {
  clientPh: { slot: string; url?: string }[]; techPh: Photo[]; dem: string[] | null; setDem: (v: string[] | null) => void
  envoye: boolean; busy: boolean; onRedemander: (liste: string[]) => void
}) {
  const recue = (p: (typeof PHASES_CONSTAT)[number]) => clientPh.find((c) => c.slot === SLOT_CLIENT[p])
  const auto = PHASES_CONSTAT.filter((p) => !recue(p))   // ce que le mode automatique demande
  const liste: string[] = dem ?? auto
  const [modifie, setModifie] = useState(false)
  const basculer = (p: string) => { setModifie(true); setDem(PHASES_CONSTAT.filter((x) => (x === p ? !liste.includes(p) : liste.includes(x)))) }
  return (
    <div className="calib-q pc" role="group" aria-label="Photos du client">
      <b>Photos du client</b>
      <small className="muted">{dem ? 'Vous avez choisi les photos à demander au technicien.' : 'Automatique : le technicien prend seulement celles qui manquent. Touchez « Redemander » pour en ajouter une (floue, mauvais angle…).'}</small>
      <div className="pc-grille">{PHASES_CONSTAT.map((p) => {
        const c = recue(p), t = techPh.find((x) => x.phase === p), demande = liste.includes(p)
        return (
          <div key={p} className={`pc-item${demande ? ' demande' : c ? ' ok' : ''}`}>
            {c?.url ? <button type="button" className="pc-img" onClick={() => openViewer({ title: NOM_PHASE[p], load: async () => ({ url: c.url!, mime: 'image/jpeg', filename: `${p}.jpg` }) })}><img src={c.url} alt={NOM_PHASE[p]} /></button>
              : <span className="pc-img vide">{c ? '📷' : '—'}</span>}
            <span className="pc-nom">{NOM_PHASE[p]}</span>
            <span className="muted small">{demande ? (t ? 'Prise par le technicien ✓' : 'Demandée au technicien') : c ? 'Envoyée par le client ✓' : 'Manquante'}</span>
            <button type="button" className={`pc-btn${demande ? ' on' : ''}`} aria-pressed={demande} onClick={() => basculer(p)}>{demande ? '✓ Demandée au technicien' : '↻ Redemander'}</button>
          </div>)
      })}</div>
      {dem && <button type="button" className="pc-auto" onClick={() => { setModifie(true); setDem(null) }}>Revenir à l’automatique</button>}
      {envoye && modifie && <button type="button" className="btn primary" disabled={busy} onClick={() => { setModifie(false); onRedemander(liste) }}>{liste.length ? `Envoyer la demande au technicien (${liste.length} photo${liste.length > 1 ? 's' : ''})` : 'Enregistrer : aucune photo à prendre'}</button>}
      {!envoye && <small className="muted">La demande part avec « Envoyer au technicien ».</small>}
    </div>
  )
}

/** Fiche d'un technicien ou d'un calibreur : envoyer le lien de son app (toujours le même lien, jamais régénéré, 28/11/2026) */
export function LienTech({ contactId }: { contactId: string }) {
  const [busy, setBusy] = useState(false), [r, setR] = useState<{ lien: string; code: string; sms: boolean; email: boolean } | null>(null), [err, setErr] = useState('')
  return (
    <div className="tech-crm">
      <button type="button" className="btn" disabled={busy} onClick={async () => {
        setBusy(true); setErr('')
        try { setR(await appelerTech({ action: 'crm_lien', contact: contactId })) } catch (e) { setErr((e as Error).message) }
        setBusy(false)
      }}>📲 {busy ? 'Envoi…' : 'Envoyer son lien et son code'}</button>
      <button type="button" className="btn ghost" disabled={busy} onClick={async () => {
        setBusy(true); setErr('')
        try { const v = await appelerTech<{ lien: string; code: string }>({ action: 'crm_voir_lien', contact: contactId }); setR({ ...v, sms: false, email: false, actuel: true } as never) } catch (e) { setErr((e as Error).message) }
        setBusy(false)
      }}>Voir son lien actuel</button>
      {r && <p className="small lien-tech">{(r as { actuel?: boolean }).actuel ? 'Lien actuel (inchangé, rien n’a été envoyé)' : `Lien ${r.sms && r.email ? 'envoyé par SMS et e-mail' : r.sms ? 'envoyé par SMS' : r.email ? 'envoyé par e-mail' : 'prêt (aucun envoi possible : transmettez-le vous-même)'}`} · code <b>{r.code}</b><br /><span className="muted" style={{ wordBreak: 'break-all' }}>{r.lien}</span></p>}
      {err && <p className="error small">{err}</p>}
    </div>
  )
}

/** 01/12/2026 (SQL 134) : poses terminées repérées toutes seules, remerciement pas encore envoyé : rien ne part sans le clic du bureau */
export function MercisAEnvoyer() {
  const [rows, setRows] = useState<{ id: string; numero: string | null; client_prenom: string | null; client_nom: string | null; acquis_at: string | null; cadeau_nom: string | null }[]>([])
  useEffect(() => {
    const lire = () => void supabase.from('dossiers').select('id,numero,client_prenom,client_nom,acquis_at,cadeau_nom').eq('merci_a_envoyer', true).is('merci_envoye_at', null).is('purged_at', null).order('acquis_at').limit(50)
      .then(({ data }) => setRows((data ?? []) as typeof rows))
    lire(); const t = setInterval(() => { if (!document.hidden) lire() }, 60_000); return () => clearInterval(t)
  }, [])
  if (!rows.length) return null
  return (
    <section className="panel tc-dash">
      <h2 className="ph">Remerciements à envoyer <span className="auj-n">{rows.length}</span></h2>
      <p className="muted small">Pose terminée : ouvrez le dossier (onglet Technicien) et cliquez « Envoyer le remerciement au client ». Rien ne part tout seul.</p>
      {rows.map((d) => <div key={d.id} className="tc-dash-dossier"><Link to={`/dossiers/${d.id}`} className="tc-dash-qui"><b>{[d.client_prenom, d.client_nom].filter(Boolean).join(' ') || d.numero}</b>
        <span className="muted small">{d.numero}{d.acquis_at ? ` · posé le ${fmt({ day: '2-digit', month: '2-digit' }).format(new Date(d.acquis_at))}` : ''}{d.cadeau_nom ? ` · 🎁 ${d.cadeau_nom}` : ''}</span></Link></div>)}
    </section>
  )
}

/** Tableau de bord (25/11/2026) : dates proposées par les techniciens, à confirmer avec le client puis à valider ici en un clic */
interface AConfirmer { id: string; debut: string; dossier_id: string; contact_id: string
  dossiers: { id: string; numero: string | null; client_prenom: string | null; client_nom: string | null; client_telephone: string | null; date_intervention: string | null; statut: string } | null
  contacts: { prenom: string | null; nom: string | null; entreprise: string | null } | null }
export function CreneauxAConfirmer() {
  const [rows, setRows] = useState<AConfirmer[]>([])
  const [busy, setBusy] = useState(''), [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)
  const lire = useCallback(async () => {
    const { data } = await supabase.from('tech_creneaux')
      .select('id,debut,dossier_id,contact_id,dossiers(id,numero,client_prenom,client_nom,client_telephone,date_intervention,statut),contacts(prenom,nom,entreprise)')
      .is('annule_at', null).is('choisi_at', null).gte('debut', new Date().toISOString()).order('debut')
    setRows(((data ?? []) as unknown as AConfirmer[]).filter((r) => r.dossiers && !r.dossiers.date_intervention && !['Annulé', 'Clos'].includes(r.dossiers.statut)))
  }, [])
  useEffect(() => { void lire() }, [lire])
  useTempsReel('tech-dash', undefined, lire)
  if (!rows.length && !msg) return null
  const parDossier = [...new Map(rows.map((r) => [r.dossier_id, rows.filter((x) => x.dossier_id === r.dossier_id)])).values()]
  async function valider(c: AConfirmer) {
    setBusy(c.id); setMsg(null)
    try {
      const r = await appelerTech<Record<string, unknown>>({ action: 'crm_valider', creneau: c.id })
      setMsg({ ok: true, t: `${c.dossiers?.numero ?? 'Dossier'} : intervention fixée le ${r.quand}. Technicien prévenu.` }); await lire()
    } catch (e) { setMsg({ ok: false, t: (e as Error).message }) }
    setBusy('')
  }
  return (
    <section className="panel tc-dash">
      <h2 className="ph">Créneaux à confirmer avec le client <span className="auj-n">{parDossier.length}</span></h2>
      <p className="muted small">Le technicien a donné ses disponibilités : appelez le client, puis validez la date qu’il choisit.</p>
      {parDossier.map((cs) => {
        const d = cs[0].dossiers!, t = cs[0].contacts
        const client = [d.client_prenom, d.client_nom].filter(Boolean).join(' ') || d.client_telephone || d.numero
        const tel = d.client_telephone?.replace(/[^\d+]/g, '')
        return (
          <div key={d.id} className="tc-dash-dossier">
            <div className="tc-dash-haut">
              <Link to={`/dossiers/${d.id}`} className="tc-dash-qui"><b>{client}</b><span className="muted small">{d.numero} · {t ? nomTech({ id: '', type: '', ...t }) : 'Technicien'}</span></Link>
              {tel && <a className="btn small" href={`tel:${tel}`}>📞 Appeler</a>}
            </div>
            {cs.map((c) => (
              <div key={c.id} className="tc-dash-date">
                <span>{quand(c.debut)}</span>
                <button type="button" className="btn primary small" disabled={!!busy} onClick={() => void valider(c)}>{busy === c.id ? '…' : 'Valider'}</button>
              </div>))}
            <Redemander dossierId={d.id} onFait={(t) => { setMsg({ ok: true, t: `${d.numero ?? 'Dossier'} : ${t}` }); void lire() }} />
          </div>)
      })}
      {msg && <p className={msg.ok ? 'tech-ok' : 'error'} role="status">{msg.t}</p>}
    </section>
  )
}

/** Onglet « Photos » du dossier (25/11/2026). 15/12/2026 (demande du propriétaire) : DEUX familles bien séparées, jamais mélangées,
 *  mêmes titres que les dossiers du ZIP : « Photos de pose » (horodatées, + « Défauts avant la pose ») et
 *  « Photos redemandées par le bureau » (compteur, gros plan de l'impact, face avant : client ou technicien, jamais horodatées). */
// 28/11/2026 : heure et lieu de chaque photo (visibles ici seulement, jamais dans l'app du technicien) ; au téléchargement,
// la photo de pose porte la date et l'heure imprimées (jamais le lieu).
const heureComplete = (iso: string) => fmt({ day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(iso))
const PHASES_VUES_POSE: readonly Phase[] = ['avant', 'pendant', 'apres']
export function PhotosTech({ dossierId }: { dossierId: string }) {
  const [fam, setFam] = useState<Familles | null>(null), [urls, setUrls] = useState<Record<string, string>>({})
  const [dos, setDos] = useState<InfosDossier>({ numero: null, plaque: null })
  const [busy, setBusy] = useState(''), [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)
  const [vignettes, setVignettes] = useState<Record<string, string>>({})   // 15/12/2026 : miniatures réduites
  const lire = useCallback(async () => {
    const { dossier, familles } = await lirePhotosFamilles(dossierId)
    setFam(familles); if (dossier) setDos(dossier)
    // 15/12/2026 (lenteur) : aperçus lus directement dans le stockage, en un seul appel ; clé = chemin du fichier
    const chemins = [...familles.pose, ...familles.defauts, ...familles.autres].map((p) => p.path ?? '')
      .concat(familles.bureau.flatMap((b) => b.versions.map((v) => v.path ?? ''))).filter(Boolean)
    const [u, v] = await Promise.all([signedUrls(chemins), signedThumbs(chemins)])
    setUrls(u); setVignettes(v)
  }, [dossierId])
  useEffect(() => { void lire() }, [lire])
  useTempsReel(`tech-photos-${dossierId}`, `dossier_id=eq.${dossierId}`, lire)
  if (!fam) return <p className="muted">Chargement…</p>
  const brutTech = async (p: Photo) => {
    if (p.path) { const { data } = await supabase.storage.from('photos').download(p.path); if (data) return data }
    return appelerTech<Blob>({ action: 'crm_photo', photo: p.id }, true)
  }
  const brutChemin = async (path: string) => { const { data, error } = await supabase.storage.from('photos').download(path); if (error || !data) throw new Error('Photo illisible. Réessayez.'); return data }
  const telecharger = async (cle: string, f: () => Promise<void>) => {
    setBusy(cle); setMsg(null)
    try { await f() } catch (e) { setMsg({ ok: false, t: (e as Error).message || 'Téléchargement impossible. Réessayez.' }) }
    setBusy('')
  }
  // photo de pose : date et heure imprimées dessus, sans question
  const unePose = (p: Photo, nom: string) => telecharger(p.id, async () => enregistrer(await photoTamponnee(p, await brutTech(p), dos), `${nomDossier(dos)} - ${nom}.jpg`))
  // photo redemandée par le bureau : telle quelle, rien d'imprimé
  const uneBureau = (v: VersionBureau, nom: string) => telecharger(v.id, async () => enregistrer(v.path ? await brutChemin(v.path) : await brutTech(v.tech!), `${nomDossier(dos)} - ${nom}.jpg`))
  const tout = () => telecharger('tout', async () => {
    const r = await zipPhotosDossier(dossierId, (t) => setMsg({ ok: true, t }))
    setMsg({ ok: true, t: `${r.nom} : ${r.n} photo${r.n > 1 ? 's' : ''} téléchargée${r.n > 1 ? 's' : ''}.` })
  })
  const image = (path: string | null | undefined, titre: string, repli?: () => Promise<Blob>) => (
    <button type="button" onClick={() => openViewer({ title: titre, load: async () => ({ url: (path && urls[path]) || URL.createObjectURL(repli ? await repli() : await brutChemin(path!)), mime: 'image/jpeg', filename: `${titre}.jpg` }) })}>
      {path && urls[path] ? <img src={vignettes[path] ?? urls[path]} onError={srcRepli(urls[path])} alt={titre} loading="lazy" decoding="async" /> : <span className="muted small">Chargement…</span>}
    </button>)
  const lieu = (p: Photo) => p.geo_lat != null && p.geo_lon != null
    ? <a className="small" href={`https://www.google.com/maps?q=${p.geo_lat},${p.geo_lon}`} target="_blank" rel="noreferrer">📍 Lieu de la prise{p.geo_precision ? ` (± ${Math.round(p.geo_precision)} m)` : ''}</a>
    : <span className="muted small">Lieu inconnu (localisation refusée)</span>
  const cartePose = (p: Photo, titre: string, cle: string) => (
    <figure key={cle} className="tc-photo ok">
      {image(p.path, titre, () => brutTech(p))}
      <figcaption>
        <b>{titre}</b>
        <span className="muted small">{p.horo_at ? 'Horodatée' : 'Prise'} le {heureComplete(p.horo_at ?? p.created_at)}</span>
        {lieu(p)}
        <button type="button" className="btn ghost small" disabled={!!busy} onClick={() => void unePose(p, titre)}>{busy === p.id ? 'Préparation…' : 'Télécharger'}</button>
      </figcaption>
    </figure>)
  // pose : la dernière photo de chaque étape (avant, pendant, après ; anciens repères s'il y en a)
  const phasesPose = [...PHASES_VUES_POSE, ...(['repere_trace', 'repere_pose'] as Phase[]).filter((ph) => fam.pose.some((p) => p.phase === ph))]
    .sort((a, b) => PHASES.indexOf(a) - PHASES.indexOf(b))
  const derniere = (ph: Phase) => [...fam.pose].reverse().find((p) => p.phase === ph)
  const notes = [...new Set(fam.defauts.map((p) => p.note?.trim()).filter(Boolean))]
  const nBureau = fam.bureau.reduce((n, b) => n + b.versions.length, 0)
  return (
    <>
    <div className="tc-photos-haut">
      <button type="button" className="btn primary" disabled={!!busy} onClick={() => void tout()}>📥 {busy === 'tout' ? 'Préparation…' : 'Télécharger les photos (ZIP)'}</button>
      <span className="muted small">Un dossier « {nomDossier(dos)} » avec deux sous-dossiers : « {FAMILLE_POSE} » (date et heure imprimées) et « {FAMILLE_BUREAU} » (telles quelles).</span>
      {msg && <p className={msg.ok ? 'tech-ok small' : 'error small'} role="status">{msg.t}</p>}
    </div>

    <section className="pf-famille pf-pose" aria-label={FAMILLE_POSE}>
      <header className="pf-tete"><h3>📸 {FAMILLE_POSE}</h3><span className="pf-badge">Horodatées · technicien</span></header>
      <p className="pf-aide">Prises par le technicien dans son app, avant, pendant et après la pose. Date et heure du serveur imprimées au téléchargement.</p>
      <div className="tc-photos">
        {phasesPose.map((ph, i) => {
          const p = derniere(ph)
          return p ? cartePose(p, `${i + 1}. ${NOM_PHASE[ph]}`, ph) : (
            <figure key={ph} className="tc-photo">
              <div className="tc-photo-vide">📷<span className="muted small">Pas encore prise</span></div>
              <figcaption><b>{i + 1}. {NOM_PHASE[ph]}</b></figcaption>
            </figure>)
        })}
      </div>
      <div className="pf-sous">
        <h4>🔍 {SOUS_DEFAUTS} <span className="muted small">({fam.defauts.length})</span></h4>
        {fam.defauts.length
          ? <>
              {notes.length > 0 && <p className="pf-note"><b>Note du technicien :</b> {notes.join(' · ')}</p>}
              <div className="tc-photos">{fam.defauts.map((p, i) => cartePose(p, `Défaut ${i + 1}`, p.id))}</div>
            </>
          : <p className="muted small">Aucun défaut photographié avant la pose (étape facultative de l’app du technicien).</p>}
      </div>
    </section>

    <section className="pf-famille pf-bureau" aria-label={FAMILLE_BUREAU}>
      <header className="pf-tete"><h3>🗂️ {FAMILLE_BUREAU}</h3><span className="pf-badge">Non horodatées · client ou technicien</span></header>
      <p className="pf-aide">Compteur, gros plan de l’impact et face avant : envoyées par le client depuis son lien, ou prises par le technicien quand le bureau les a redemandées. Rien n’est imprimé dessus.</p>
      {!nBureau && <p className="muted small">Aucune photo pour l’instant.</p>}
      <div className="tc-photos">
        {fam.bureau.map((b) => b.versions.length ? b.versions.map((v, i) => {
          const titre = nomVersion(NOM_BUREAU[b.type], i)
          return (
            <figure key={v.id} className="tc-photo ok">
              {image(v.path, titre, v.tech ? () => brutTech(v.tech!) : undefined)}
              <figcaption>
                <b>{titre}</b>
                <span className="muted small">{v.source === 'client' ? 'Envoyée par le client' : 'Prise par le technicien'} le {heureComplete(v.quand)}</span>
                {i === 0 && b.versions.length > 1 && <span className="muted small">La plus récente</span>}
                <button type="button" className="btn ghost small" disabled={!!busy} onClick={() => void uneBureau(v, titre)}>{busy === v.id ? 'Préparation…' : 'Télécharger'}</button>
              </figcaption>
            </figure>)
        }) : (
          <figure key={b.type} className="tc-photo">
            <div className="tc-photo-vide">📷<span className="muted small">Aucune photo</span></div>
            <figcaption><b>{NOM_BUREAU[b.type]}</b></figcaption>
          </figure>))}
      </div>
    </section>

    {fam.autres.length > 0 && <section className="pf-famille pf-autres" aria-label="Autres photos">
      <header className="pf-tete"><h3>📦 Pièces reçues</h3></header>
      <p className="pf-aide">Photo des pièces reçues par le technicien (hors dossier d’assurance, pas dans le ZIP).</p>
      <div className="tc-photos">{fam.autres.map((p) => cartePose(p, NOM_PHASE[p.phase], p.id))}</div>
    </section>}
    </>
  )
}

/** Onglet « Messages » : ouvrir la conversation du dossier au technicien (il la voit et répond dans son app) */
export function MessagerieTech({ dossier, onChange }: { dossier: { id: string; tech_contact_id?: string | null; tech_messagerie_at?: string | null }; onChange: () => void }) {
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)
  if (!dossier.tech_contact_id) return <p className="muted small tc-msg-barre">Pour écrire au technicien, envoyez d’abord le dossier à un technicien (onglet Infos, bloc « Technicien (app) »).</p>
  const basculer = async (ouvrir: boolean) => {
    setBusy(true); setMsg(null)
    try {
      const r = await appelerTech<Record<string, unknown>>({ action: 'crm_messagerie', dossier: dossier.id, ouvrir })
      setMsg({ ok: true, t: ouvrir ? `Le technicien voit maintenant cette conversation (${Number(r.push) > 0 ? 'notification envoyée' : r.sms ? 'prévenu par SMS' : 'pas de notification possible : appelez-le'}).` : 'Le technicien ne voit plus cette conversation.' })
      onChange()
    } catch (e) { setMsg({ ok: false, t: (e as Error).message }) }
    setBusy(false)
  }
  return (
    <div className={`tc-msg-barre${dossier.tech_messagerie_at ? ' on' : ''}`}>
      {dossier.tech_messagerie_at
        ? <><span>🔧 <b>Le technicien participe à cette conversation</b> : il voit les messages écrits depuis le {fmt({ day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(dossier.tech_messagerie_at))} et répond depuis son app. <span className="muted">Retiré automatiquement 1 h après la fin de l’intervention.</span></span>
            <button type="button" className="btn ghost small" disabled={busy} onClick={() => void basculer(false)}>Retirer le technicien</button></>
        : <><span>Le technicien ne voit pas cette conversation. <span className="muted">Il y est ajouté automatiquement 1 h avant l’intervention et retiré 1 h après la fin (environ 4 h).</span></span>
            <button type="button" className="btn primary small" disabled={busy} onClick={() => void basculer(true)}>{busy ? '…' : '🔧 Ajouter le technicien à la conversation'}</button></>}
      {msg && <p className={msg.ok ? 'tech-ok small' : 'error small'}>{msg.t}</p>}
    </div>
  )
}

/** Fiche du dossier : envoyer le véhicule à une entreprise de calibrage (SQL 95). Un employé ouvre le lien, met son nom et dépose le rapport. */
interface Mission { id: string; contact_id: string; envoye_at: string; prevu_at: string | null; pris_par: string | null; pris_at: string | null; rapport_at: string | null; rappel_at: string | null; confirme_at?: string | null; confirme_par?: string | null }
export function CalCrm({ dossierId }: { dossierId: string }) {
  const [cals, setCals] = useState<Tech[]>([]), [m, setM] = useState<Mission | null>(null), [choix, setChoix] = useState('')
  const [busy, setBusy] = useState(''), [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)
  const [jour, setJour] = useState(''), [heure, setHeure] = useState('')   // 02/12/2026 : date et heure du calibrage, convenues au téléphone
  const [pose, setPose] = useState<{ jour: string; heure: string | null } | null>(null), [demanderHeure, setDemanderHeure] = useState(false)
  const champHeure = useRef<HTMLInputElement>(null)
  const lire = useCallback(async () => {
    const [c, x, dd] = await Promise.all([
      supabase.from('contacts').select('id,prenom,nom,entreprise,type').eq('type', 'Calibreur').neq('statut', 'Inactif').order('entreprise').order('nom'),
      supabase.from('cal_missions').select('id,contact_id,envoye_at,prevu_at,pris_par,pris_at,rapport_at,rappel_at,confirme_at,confirme_par').eq('dossier_id', dossierId).is('annule_at', null).maybeSingle(),
      supabase.from('dossiers').select('date_intervention,heure_intervention').eq('id', dossierId).maybeSingle(),
    ])
    setCals((c.data ?? []) as Tech[]); const mm = (x.data ?? null) as Mission | null; setM(mm); if (mm) setChoix(mm.contact_id)
    // date proposée : celle déjà envoyée au calibreur, sinon le jour de la pose (l'heure : 1 h après la pose)
    const pad = (n: number) => String(n).padStart(2, '0')
    if (mm?.prevu_at) { const t = new Date(mm.prevu_at); setJour((j) => j || `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`); setHeure((h) => h || `${pad(t.getHours())}:${pad(t.getMinutes())}`) }
    const di = dd.data as { date_intervention: string | null; heure_intervention: string | null } | null
    setPose(di?.date_intervention ? { jour: di.date_intervention.slice(0, 10), heure: di.heure_intervention?.slice(0, 5) ?? null } : null)
  }, [dossierId])
  useEffect(() => { void lire() }, [lire])
  useEffect(() => {
    const ch = supabase.channel(`cal-${dossierId}`).on('postgres_changes', { event: '*', schema: 'public', table: 'cal_missions', filter: `dossier_id=eq.${dossierId}` }, () => void lire()).subscribe()
    return () => { void supabase.removeChannel(ch) }
  }, [dossierId, lire])
  async function faire(cle: string, body: Record<string, unknown>, ok: (r: Record<string, unknown>) => string) {
    setBusy(cle); setMsg(null)
    try { const r = await appelerTech<Record<string, unknown>>(body); setMsg({ ok: true, t: ok(r) }); await lire() } catch (e) { setMsg({ ok: false, t: (e as Error).message }) }
    setBusy('')
  }
  const cal = cals.find((c) => c.id === m?.contact_id)
  const date = (iso: string) => fmt({ day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
  return (
    <div className="tech-crm">
      {cals.length === 0 && <p className="muted small">Aucun calibreur : ajoutez-en un dans Équipe (type « Calibreur »).</p>}
      {m && <div className={`cal-etat${m.rapport_at ? ' ok' : ''}`}>
        {m.rapport_at ? <>✅ <b>Rapport reçu</b> le {date(m.rapport_at)}{m.pris_par ? ` (${m.pris_par})` : ''} : il est dans l’onglet Documents.</>
          : <>📅 Calibrage {m.prevu_at ? <>le <b>{date(m.prevu_at)}</b></> : '(date à fixer)'} · <b>{cal ? nomTech(cal) : 'calibreur'}</b><br />
            📨 Envoyé le {date(m.envoye_at)} (notification, e-mail et SMS).<br />
            {m.prevu_at ? <>✅ Rendez-vous <b>confirmé par {m.confirme_par === 'Saisie' ? 'la saisie' : 'le bureau'}</b>{m.confirme_at ? ` le ${date(m.confirme_at)}` : ''}.</> : <>⏳ Date à trouver : voir le bloc « Rendez-vous » (le calibreur répond Oui / Non, la saisie ou le bureau confirme).</>}
            {m.rappel_at ? ' Rapport redemandé par e-mail.' : ''}</>}
        {m.prevu_at && !m.rapport_at && <span className="muted small"> Le rapport est demandé 15 min après l’heure du calibrage.</span>}
      </div>}
      {!m?.rapport_at && <div className="cal-quand">
        <p className="muted small">Date convenue au téléphone avec le calibreur et le client (elle peut être différente de la pose).</p>
        {pose && <button type="button" className="btn ghost small" onClick={() => { setJour(pose.jour); setHeure(''); setDemanderHeure(true); setTimeout(() => champHeure.current?.focus(), 50) }}>
          📅 Même date que la pose ({fmt({ weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(`${pose.jour}T12:00:00`))}{pose.heure ? `, pose à ${pose.heure.replace(':', ' h ')}` : ''})</button>}
        <div className="tech-crm-ligne cal-date">
          <label>Date du calibrage<DateChamp value={jour} onChange={(v) => setJour(v)} /></label>
          <label className={demanderHeure && !heure ? 'cal-heure-demandee' : ''}>Heure du calibrage<input ref={champHeure} type="time" value={heure} step={900} onChange={(e) => { setHeure(e.target.value); setDemanderHeure(false) }} /></label>
        </div>
        {demanderHeure && !heure && <p className="cal-heure-q" role="status">⏰ À quelle heure pour le calibrage ? (la pose{pose?.heure ? ` est à ${pose.heure.replace(':', ' h ')}` : ' n’a pas d’heure'})</p>}
      </div>}
      {!m?.rapport_at && <div className="tech-crm-ligne">
        <select value={choix} onChange={(e) => setChoix(e.target.value)} aria-label="Calibreur">
          <option value="">Choisir un calibreur…</option>
          {cals.map((c) => <option key={c.id} value={c.id}>{nomTech(c)}</option>)}
        </select>
        <button type="button" className="btn primary" disabled={!!busy} onClick={() => {
          if (!choix) { setMsg({ ok: false, t: 'Choisissez un calibreur.' }); return }
          if (!jour) { setMsg({ ok: false, t: 'Mettez la date du calibrage.' }); return }
          if (!heure) { setDemanderHeure(true); champHeure.current?.focus(); setMsg({ ok: false, t: 'À quelle heure pour le calibrage ?' }); return }
          void faire('env', { action: 'crm_cal_envoyer', dossier: dossierId, contact: choix, date: jour, heure }, (r) => {
            const l = r.lien as { code?: string } | null
            return `Envoyé : ${[Number(r.push) > 0 ? 'notification' : '', r.email ? 'e-mail' : '', r.sms ? 'SMS' : ''].filter(Boolean).join(' + ') || 'rien n’a pu partir : appelez-les'}.${l?.code ? ` Premier envoi : ils ont reçu leur lien et leur code (${l.code}).` : ''}`
          })
        }}>{busy === 'env' ? 'Envoi…' : '📅 Envoyer au calibreur'}</button>
        {m && <button type="button" className="btn ghost small" disabled={!!busy} onClick={() => void faire('ret', { action: 'crm_cal_retirer', dossier: dossierId }, () => 'Calibrage retiré.')}>Retirer</button>}
      </div>}
      {!m && <p className="muted small">Appelez le calibreur, convenez de la date, puis mettez-la ici et envoyez. Il reçoit une notification et un e-mail « Calibrage à faire » avec toutes les infos du véhicule (avis d’impôt comprise) et dépose le rapport dans son app. 15 min après l’heure prévue, il reçoit un e-mail pour envoyer le rapport.</p>}
      {msg && <p className={msg.ok ? 'tech-ok' : 'error'} role="status">{msg.t}</p>}
    </div>
  )
}
