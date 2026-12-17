import { useCallback, useEffect, useState, useRef } from 'react'
import { supabase } from '../supabase'
import { dateFR, dateTimeFR, vitrageLabel, type Dossier } from './types'
import { signedUrls } from './photoService'
import { courtPlanLarge, titreGrosPlan, zoneDossier } from '../../supabase/functions/_shared/photos-vitrage'
import { CLIENT_SLOT_LABEL, CLIENT_SLOT_ORDER, clientSlotLabels, QUALITE_ALERTE_LABEL, type PhotoQualite } from '../contracts'
import { startStep, STEP_NUMBER, STEP_TOTAL } from '../portal/steps'
import { useOnline } from '../offline/hooks'
import { openSecureDoc, secureDocObjectUrl } from '../lib/secureDocs'
import { openViewer } from '../lib/docViewer'
import { deleteSecureDoc, deposerPieceBureau } from '../lib/secureDocs'
import { ACCEPT_PIECE, preparerPiece } from '../lib/pieceFichier'
import { ETAPES_BUREAU } from '../../supabase/functions/_shared/etapes'
import { dernierLien, memoriserLien, pourquoiPasSms } from './lienSms'
import SuiviLien from './SuiviLien'
import HistoriqueRelances from './HistoriqueRelances'
import { etatChamps, labelChamp, lectureEnCours, lireDocument, type LectureKind, type LectureResultat } from './lectureDoc'

// Lien client (portail sans compte) : envoi, renvoi, révocation, complétude et pré-diagnostic des photos reçues. Interne uniquement.
interface Tok { id: string; created_at: string; expires_at: string; sent_at: string | null; sent_channel: string | null; revoked_at: string | null; last_used_at: string | null; use_count: number }
interface Slot { slot: string; photos: number; statut: 'manquante' | 'recue' | 'validee' | 'a_refaire'; message?: string }
interface Compl { recus: number; attendus: number; form_ok: boolean; date_ok?: boolean; slots: Slot[] }
interface Ph { id: string; step_key: string; path_original: string; server_time: string; device_time?: string | null; qualite?: PhotoQualite | null }
// 02/12/2026 : date de PRISE (et de réception si différente) d'une photo du client, pour voir si une photo redemandée a bien été refaite
const quandPh = (p: Ph) => { const f = (iso: string) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)).replace(':', ' h ')
  const prise = p.device_time ?? p.server_time, ecart = (Date.parse(p.server_time) - Date.parse(prise)) / 3600_000
  return { texte: `prise le ${f(prise)}${Math.abs(ecart) > 0.25 ? ` · reçue le ${f(p.server_time)}` : ''}${ecart > 12 ? ' · ⚠️ photo ancienne (galerie)' : ''}`, vieille: ecart > 12 } }

/** Libellés des pièces du client, dans l'ordre du parcours (src/contracts.ts). */
export const SLOT_LABEL = CLIENT_SLOT_LABEL
/** ⚠ de l'équipe : photo envoyée malgré un avertissement qualité sur le téléphone (photos.qualite). */
export const qualiteWarning = (q: PhotoQualite | null | undefined): string | null => {
  if (!q?.alertes?.length) return null
  return `Envoyée ${q.quand_meme ? 'malgré un avertissement' : 'avec un avertissement'} : ${q.alertes.map((a) => QUALITE_ALERTE_LABEL[a] ?? a).join(', ')}`
}
const CHANNEL: Record<string, string> = { email: 'e-mail', sms: 'SMS', 'email+sms': 'e-mail + SMS', manuel: 'à la main' }
const STATE: Record<Slot['statut'], [string, string]> = { manquante: ['À fournir', 'grey'], recue: ['Reçue', 'blue'], validee: ['Validée ✓', 'green'], a_refaire: ['À refaire', 'orange'] }

type Doc = { id: string; path: string; kind: string; mime: string; enc: string | null; created_at: string; url?: string }
type Snap = { tok: Tok | null; compl: Compl | null; photos: Ph[]; urls: Record<string, string>; pdfs: Doc[] }
const SNAP = new Map<string, Snap>()

// Lien du portail à copier-coller (SMS, WhatsApp…). Connu seulement juste après l'envoi : la base ne garde que son empreinte.
function LienCopier({ connu, actif, dossierId, onRegenere }: { connu: string | null; actif: boolean; dossierId: string; onRegenere: (lien: string | null, msg: { ok: boolean; text: string }) => void }) {
  const [copie, setCopie] = useState(false)
  const [suivi, setSuivi] = useState(false)
  const [lu, setLu] = useState<string | null>(null)
  const [regen, setRegen] = useState<'' | 'confirmer' | 'en_cours'>('')
  const champ = useRef<HTMLInputElement>(null)
  // Un seul lien par dossier (22/11/2026) : il est relu chiffré côté serveur et affiché ici à tout moment
  useEffect(() => {
    if (!actif || connu) return
    let vivant = true
    supabase.functions.invoke('send-client-link', { body: { dossier_id: dossierId, voir: true } }).then(({ data }) => { if (vivant) setLu((data as { link?: string | null } | null)?.link ?? null) }).catch(() => undefined)
    return () => { vivant = false }
  }, [dossierId, actif, connu])
  const lien = connu ?? lu
  async function regenerer() {
    setRegen('en_cours')
    const { data, error } = await supabase.functions.invoke('send-client-link', { body: { dossier_id: dossierId, regenerer: true } })
    setRegen('')
    if (error) return onRegenere(null, { ok: false, text: 'Régénération impossible. Réessaie.' })
    memoriserLien(dossierId, data)
    onRegenere((data as { link?: string } | null)?.link ?? null, data?.channel === 'email+sms' ? { ok: true, text: 'Nouveau lien envoyé au client par SMS et par e-mail. L’ancien ne marche plus.' } : { ok: false, text: `Nouveau lien envoyé par e-mail seulement : ${pourquoiPasSms(data) || 'SMS non parti'}. L’ancien ne marche plus.` })
  }
  return (
    <div className="lien-copier">
      <label>Lien du portail <span className="muted small">(le même du début à la fin)</span>
        <div className="lien-copier-ligne">
          <input ref={champ} readOnly className="mono" value={lien ?? ''} placeholder={actif ? 'Lecture du lien…' : 'Le lien s’affiche ici après le premier envoi'} onFocus={(e) => e.target.select()} aria-label="Lien du portail du client" />
          <button type="button" className="btn" disabled={!lien} onClick={async () => { if (!lien) return; let ok = false; try { await navigator.clipboard.writeText(lien); ok = true } catch { /* secours ci-dessous */ } if (!ok && champ.current) { champ.current.select(); ok = document.execCommand('copy') } setCopie(ok); if (ok) setTimeout(() => setCopie(false), 2000) }}>{copie ? 'Copié ✓' : 'Copier'}</button>
          <button type="button" className="btn" onClick={() => setSuivi(true)} title="Tout ce qui s’est passé sur le lien : envois, relances, ce que le client a vu, rempli, passé">👁 Suivi</button>
        </div>
      </label>
      {actif && (regen === 'confirmer'
        ? <p className="alert-o" role="alert">Régénérer le lien ? Le client reçoit un nouveau lien par SMS et e-mail, et l’ancien ne marchera plus. Ce qu’il a déjà envoyé est conservé.
            <span style={{ display: 'flex', gap: 8, marginTop: 8 }}><button type="button" className="btn danger" onClick={() => void regenerer()}>Oui, régénérer</button><button type="button" className="btn" onClick={() => setRegen('')}>Non</button></span></p>
        : <button type="button" className="link small" disabled={regen === 'en_cours'} onClick={() => setRegen('confirmer')} title="Seulement si le client est perdu : un nouveau lien remplace l’ancien">{regen === 'en_cours' ? 'Régénération…' : 'Régénérer le lien (client perdu)'}</button>)}
      {suivi && <SuiviLien dossierId={dossierId} onClose={() => setSuivi(false)} />}
    </div>)
}

export default function ClientLinkPanel({ dossier, onChange }: { dossier: Dossier; onChange?: () => void }) {
  const SLOT_LABEL = clientSlotLabels(zoneDossier(dossier))   // 09/12/2026 : libellés selon les éléments cochés
  const [histo, setHisto] = useState(false)
  const online = useOnline()
  const snap = SNAP.get(dossier.id)
  const [ready, setReady] = useState(!!snap)   // tant que la première lecture n'est pas faite, on n'affiche pas « aucun lien »
  const [tok, setTok] = useState<Tok | null>(snap?.tok ?? null)
  const [compl, setCompl] = useState<Compl | null>(snap?.compl ?? null)
  const [photos, setPhotos] = useState<Ph[]>(snap?.photos ?? [])
  const [urls, setUrls] = useState<Record<string, string>>(snap?.urls ?? {})
  const [pdfs, setPdfs] = useState<Snap['pdfs']>(snap?.pdfs ?? [])
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [asking, setAsking] = useState<{ slot: string; mode: 'complement' | 'refaire' } | null>(null)
  const [lecture, setLecture] = useState<Partial<Record<LectureKind, { busy: boolean; res?: LectureResultat }>>>({})
  const [sure, setSure] = useState<string | null>(null)   // croix pressée une première fois : « Supprimer ? » à confirmer
  const [why, setWhy] = useState('')
  // Suivi du bureau (23/11/2026) : l'étape du dossier, la même que sur le lien /saisie
  const [etape, setEtape] = useState(dossier.etape_bureau ?? 'nouveau')
  useEffect(() => { setEtape(dossier.etape_bureau ?? 'nouveau') }, [dossier.etape_bureau])
  async function changerEtape(cle: string) {
    const avant = etape
    setEtape(cle); setMsg(null)
    const { error } = await supabase.from('dossiers').update({ etape_bureau: cle }).eq('id', dossier.id)
    if (error) { setEtape(avant); setMsg({ ok: false, text: 'Étape non enregistrée. Réessaie.' }) } else onChange?.()
  }
  // Le bureau ajoute lui-même une pièce que le client n'a pas envoyée (23/11/2026)
  const [ajout, setAjout] = useState('')   // pièce en cours d'envoi
  const fichierRef = useRef<HTMLInputElement>(null), slotAjout = useRef('')
  async function ajouter(file: File) {
    const slot = slotAjout.current
    if (!slot) return
    setAjout(slot); setMsg(null)
    try {
      await deposerPieceBureau(dossier.id, slot, await preparerPiece(file, slot === 'cl_carte_grise' || slot === 'cl_memo_assurance' || slot === 'cl_identite'))
      setMsg({ ok: true, text: `${SLOT_LABEL[slot] ?? 'Pièce'} : ajoutée au dossier.` })
    } catch (e) { setMsg({ ok: false, text: (e as Error).message || 'Envoi impossible. Réessaie.' }) }
    setAjout(''); await load(); onChange?.()
  }

  const enVol = useRef(false), signale = useRef<string | null>(null)
  const dossierRef = useRef(dossier); dossierRef.current = dossier
  const onChangeRef = useRef(onChange); onChangeRef.current = onChange
  const load = useCallback(async () => {
    // Le dossier a changé (remplissage automatique depuis l’avis d’impôt / l'attestation) : on recharge la fiche
    if (enVol.current) return   // une lecture est déjà en cours : jamais deux en parallèle
    enVol.current = true
    try {
    // Le dossier a changé (remplissage automatique depuis l’avis d’impôt / l'attestation) : on prévient le parent UNE fois par changement,
    // jamais tant que la fiche n'a pas été relue (sinon : prévenir → relire → prévenir… en boucle, des centaines de requêtes par minute)
    supabase.from('dossiers').select('updated_at').eq('id', dossier.id).maybeSingle().then(({ data }) => {
      const u = data?.updated_at
      if (u && u !== dossierRef.current.updated_at && u !== signale.current) { signale.current = u; onChangeRef.current?.() }
    })
    const [t, c, p] = await Promise.all([
      supabase.from('client_tokens').select('id,created_at,expires_at,sent_at,sent_channel,revoked_at,last_used_at,use_count').eq('dossier_id', dossier.id).eq('kind', 'portail').order('created_at', { ascending: false }).limit(1),
      supabase.rpc('client_completude', { p_dossier: dossier.id }),
      supabase.from('photos').select('id,step_key,path_original,server_time,device_time,qualite').eq('dossier_id', dossier.id).eq('origine', 'client').order('server_time')])
    const tokNew = ((t.data ?? [])[0] as Tok | undefined) ?? null
    if (t.error) return   // lecture en échec : on garde ce qui est affiché plutôt que de faire croire à « aucun lien »
    setTok(tokNew)
    if (c.data) setCompl(c.data as Compl)
    const rows = (p.data ?? []) as Ph[]
    const urlsNew = await signedUrls(rows.map((r) => r.path_original))
    setPhotos(rows); setUrls(urlsNew)
    // Taxe foncière déposée en PDF par le client (documents du dossier)
    const dd = await supabase.from('dossier_documents').select('id,path,kind,mime,enc,created_at').eq('dossier_id', dossier.id).in('kind', ['attestation_client', 'carte_grise_client']).order('created_at')
    const prev = SNAP.get(dossier.id)?.pdfs ?? []
    // 15/12/2026 : la liste s'affiche tout de suite ; les aperçus des documents chiffrés arrivent ensuite (avant : tout attendait le déchiffrement)
    setPdfs(((dd.data ?? []) as Doc[]).map((r) => ({ ...r, url: prev.find((x) => x.id === r.id)?.url })))
    setReady(true)
    const pdfsNew = await Promise.all(((dd.data ?? []) as Doc[]).map(async (r) => {
      const known = prev.find((x) => x.id === r.id)?.url
      if (known) return { ...r, url: known }   // miniature déjà déchiffrée : on ne la redemande pas toutes les 4 s
      if (r.enc) return { ...r, url: r.mime.startsWith('image/') ? await secureDocObjectUrl(r.id).catch(() => undefined) : undefined }
      return { ...r, url: (await supabase.storage.from('dossier-docs').createSignedUrl(r.path, 600)).data?.signedUrl }
    }))
    setPdfs(pdfsNew)
    SNAP.set(dossier.id, { tok: tokNew, compl: (c.data as Compl | null) ?? SNAP.get(dossier.id)?.compl ?? null, photos: rows, urls: urlsNew, pdfs: pdfsNew })
    setReady(true)
    } finally { enVol.current = false }
  }, [dossier.id])   // eslint-disable-line react-hooks/exhaustive-deps -- updated_at et onChange sont lus via des refs : pas de relance en cascade
  useEffect(() => {   // en direct : les pièces du client apparaissent seules (toutes les 15 s, onglet visible)
    void load()
    const t = setInterval(() => { if (document.visibilityState === 'visible') void load() }, 45000)   // 15/12/2026 (latence) : 15 s → 45 s
    return () => clearInterval(t)
  }, [load])
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 5000); return () => clearInterval(t) }, [])
  const clientOnline = !!tok?.last_used_at && now - new Date(tok.last_used_at).getTime() < 70_000

  const state = !tok ? 'aucun' : tok.revoked_at ? 'revoque' : new Date(tok.expires_at) <= new Date() ? 'expire' : 'actif'
  async function fail(error: unknown, fallback: string) {
    let m = fallback
    try { const r = (error as { context?: Response }).context; if (r) m = ((await r.json()) as { error?: string }).error ?? m; else if ((error as Error).message) m = (error as Error).message.replace(/^.*: /, '') } catch { /* message par défaut */ }
    setMsg({ ok: false, text: m })
  }

  async function send() {
    setBusy('send'); setMsg(null)
    const { data, error } = await supabase.functions.invoke('send-client-link', { body: { dossier_id: dossier.id } })
    if (!error) memoriserLien(dossier.id, data)
    if (error) await fail(error, 'Envoi impossible. Réessaie.')
    else setMsg(data?.channel === 'email+sms' ? { ok: true, text: 'Lien envoyé au client par e-mail et par SMS.' } : { ok: false, text: `Lien envoyé par e-mail seulement : ${pourquoiPasSms(data) || 'SMS non parti'}.` })
    setBusy(''); await load(); onChange?.()
  }
  async function revoke() {
    if (!tok || !confirm('Révoquer le lien ? Le client ne pourra plus l’utiliser.')) return
    setBusy('revoke'); setMsg(null)
    const { error } = await supabase.rpc('revoke_client_token', { p_id: tok.id })
    if (error) await fail(error, 'Révocation impossible.'); else setMsg({ ok: true, text: 'Lien révoqué.' })
    setBusy(''); await load()
  }
  // Le client est perdu, a envoyé n'importe quoi, veut repartir de zéro : tout ce qui vient du portail est effacé, puis un lien neuf part.
  async function reset() {
    if (!confirm('Réinitialiser le lien client ?\n\nSeront effacés : photos et documents envoyés par le client, validations, déclaration, date du sinistre, assureur, plaque, VIN, marque, modèle, adresse, n° de contrat. Le dossier repasse « Nouveau » (le vitrage est conservé). Le lien du client reste le même : sa page repart de zéro (un nouveau lien n’est envoyé que si l’ancien a expiré).\n\nNom, prénom, e-mail et téléphone sont conservés. Action tracée.')) return
    setBusy('reset'); setMsg(null)
    const { data, error } = await supabase.functions.invoke('client-reset', { body: { dossier_id: dossier.id } })
    if (error) { await fail(error, 'Réinitialisation impossible.'); setBusy(''); return }
    SNAP.delete(dossier.id)
    const bilan = `Dossier remis à zéro (${data?.photos ?? 0} photos, ${data?.documents ?? 0} documents effacés).`
    if (data?.lien_actif) setMsg({ ok: true, text: `${bilan} Le lien du client reste valable : sa page repart de zéro.` })
    else {
      const s = await supabase.functions.invoke('send-client-link', { body: { dossier_id: dossier.id } })
      if (!s.error) memoriserLien(dossier.id, s.data)
      setMsg(s.error ? { ok: false, text: `${bilan} L’ancien lien avait expiré et le nouveau n’a pas pu partir : utilise « Envoyer le lien client ».` } : { ok: true, text: `${bilan} L’ancien lien avait expiré : un nouveau lien a été envoyé.` })
    }
    setBusy(''); await load(); onChange?.()
  }
  async function lire(kind: LectureKind) {
    setLecture((l) => ({ ...l, [kind]: { busy: true } }))
    const res = await lireDocument(dossier.id, kind)
    setLecture((l) => ({ ...l, [kind]: { busy: false, res } }))
    await load(); onChange?.()
  }
  async function supprimer(key: string, run: () => Promise<void>) {
    if (sure !== key) { setSure(key); return }
    setSure(null); setBusy(key); setMsg(null)
    try { await run(); setMsg({ ok: true, text: 'Pièce supprimée.' }) } catch (e) { setMsg({ ok: false, text: (e as Error).message || 'Suppression impossible (réservée au super administrateur).' }) }
    setBusy(''); SNAP.delete(dossier.id); await load(); onChange?.()
  }
  async function review(slot: string, decision: 'valide' | 'a_refaire', message?: string, mode?: 'complement' | 'refaire') {
    setBusy(slot); setMsg(null)
    const { error } = await supabase.rpc('review_client_photo', { p_dossier: dossier.id, p_slot: slot, p_decision: decision, p_message: message ?? null })
    if (error) await fail(error, 'Enregistrement impossible.'); else {
      setAsking(null); setWhy('')
      // Le client est prévenu par e-mail (avec son lien) : sans cela il ne saurait pas qu'une pièce lui est redemandée
      if (decision === 'a_refaire') {
        if (!dossier.client_email) setMsg({ ok: false, text: 'Demande enregistrée, mais le client n’a pas d’e-mail : renseigne-le pour le prévenir.' })
        else {
          const m = await supabase.functions.invoke('send-client-link', { body: { dossier_id: dossier.id, motif: mode === 'complement' ? 'document' : 'refaire', message: (message ?? '').replace(/^(Document en plus|À refaire) : /, '') } })
          if (!m.error) memoriserLien(dossier.id, m.data)
          setMsg(m.error ? { ok: false, text: 'Demande enregistrée, mais le lien n’a pas pu partir. Utilise « Renvoyer le lien ».' } : m.data?.channel === 'email+sms' ? { ok: true, text: 'Demande envoyée au client par e-mail et par SMS, avec son lien.' } : { ok: false, text: `Demande envoyée par e-mail seulement : ${pourquoiPasSms(m.data) || 'SMS non parti'}.` })
        }
      }
      // Dernière pièce validée : le serveur vérifie que tout est validé et envoie le SMS au client (une seule fois par dossier)
      if (decision === 'valide') supabase.functions.invoke('docs-verified-sms', { body: { dossier_id: dossier.id } }).then(({ data }) => { if (data?.sent) setMsg({ ok: true, text: 'Toutes les pièces sont validées : SMS envoyé au client.' }) }, () => undefined)
    }
    setBusy(''); await load()
  }

  const slots = (compl?.slots ?? []).filter((s) => s.slot !== 'cl_vin' && (['cl_carte_grise', 'cl_memo_assurance', 'cl_identite'].includes(s.slot) || s.photos > 0) || (s.slot === 'cl_vin' && s.photos > 0))
    .sort((a, b) => (CLIENT_SLOT_ORDER as readonly string[]).indexOf(a.slot) - (CLIENT_SLOT_ORDER as readonly string[]).indexOf(b.slot))
  // Étape où en est le client (même règle que le portail : déduite de l'état, pas mémorisée)
  const declaredAt = (dossier as { client_declared_at?: string | null }).client_declared_at ?? null
  const start = compl ? startStep({ form: { assureur: dossier.assureur, date_sinistre: dossier.date_sinistre, vitrage: dossier.vitrage ?? 'pare_brise' }, completude: compl, expires_at: '', declared_at: declaredAt }) : null
  const clientStep = !start ? '' : start.step === 'done' ? (start.redo ? `déclaration enregistrée, une pièce à refaire (${SLOT_LABEL[start.redo]?.toLowerCase()})` : 'déclaration enregistrée')
    : start.redo ? `${STEP_NUMBER[start.step]}/${STEP_TOTAL} · à refaire : ${SLOT_LABEL[start.redo]?.toLowerCase()}` : `${STEP_NUMBER[start.step]}/${STEP_TOTAL}`
  return (
    <div className="card dform lc" aria-label="Lien client">
      <div className="lc-head">
        <h3 style={{ margin: 0 }}>Lien client</h3>
        {!ready ? <span className="chip grey">Chargement…</span>
          : state === 'aucun' ? <span className="chip grey">Aucun lien envoyé</span>
          : state === 'actif' ? (clientOnline ? <span className="chip green" role="status">● Le client est sur le lien</span> : <span className="chip blue">Lien actif</span>)
          : state === 'expire' ? <span className="chip orange">Lien expiré</span> : <span className="chip red">Lien révoqué</span>}
      </div>
      {ready && tok && <p className="lc-info">
        {tok.sent_at ? `Envoyé le ${dateTimeFR(tok.sent_at)} (${CHANNEL[tok.sent_channel ?? ''] ?? '—'})` : 'Non envoyé'}
        {state === 'actif' ? ` · valable jusqu’au ${dateTimeFR(tok.expires_at)}` : ''}
        {tok.last_used_at ? ` · ouvert ${tok.use_count} fois, dernière visite le ${dateTimeFR(tok.last_used_at)}` : ' · pas encore ouvert'}
      </p>}
      {ready && tok && <button type="button" className="btn" style={{ marginTop: 6 }} onClick={() => setHisto(true)}>🔔 Historique des relances</button>}
      {histo && <HistoriqueRelances dossierId={dossier.id} complet={!!compl && compl.recus >= compl.attendus} onRelancer={() => void send()} onClose={() => setHisto(false)} />}
      {(dossier as { client_declared_at?: string | null }).client_declared_at && <p className="okmsg" role="status">✓ Déclaration validée par le client le {dateTimeFR((dossier as { client_declared_at?: string }).client_declared_at!)} : e-mail de confirmation et lien de suivi envoyés.</p>}
      {!dossier.client_email && <p className="alert-o">Renseigne l’e-mail du client (formulaire ci-dessous) puis enregistre, avant d’envoyer le lien.</p>}
      <div className="lc-actions">
        <button className="btn primary" disabled={!ready || !online || !!busy || !dossier.client_email} onClick={send} title={state === 'actif' ? 'Renvoie le même lien au client (SMS + e-mail)' : undefined}>{busy === 'send' ? 'Envoi…' : state === 'actif' ? 'Renvoyer le lien (SMS + e-mail)' : 'Envoyer le lien (SMS + e-mail)'}</button>
        {state === 'actif' && <button className="btn danger" disabled={!online || !!busy} onClick={revoke}>Révoquer</button>}
        {(tok || (compl?.recus ?? 0) > 0) && <button className="btn ghost" disabled={!online || !!busy || !dossier.client_email} onClick={reset} title="Efface tout ce que le client a envoyé et renvoie un lien neuf">{busy === 'reset' ? 'Réinitialisation…' : 'Tout effacer et repartir'}</button>}
      </div>
      {msg && <p className={msg.ok ? 'okmsg' : 'error'} role="status">{msg.text}</p>}
      {ready && <LienCopier key={dernierLien(dossier.id) ?? 'lu'} connu={dernierLien(dossier.id)} actif={state === 'actif' || !!dernierLien(dossier.id)} dossierId={dossier.id} onRegenere={(_, m) => { setMsg(m); void load(); onChange?.() }} />}

      {ready && <label className="etape-bureau">Où en est le dossier
        <select value={etape} disabled={!online} onChange={(e) => void changerEtape(e.target.value)}>
          {ETAPES_BUREAU.map((e, i) => <option key={e.cle} value={e.cle}>{i + 1}. {e.nom} · {e.aide}</option>)}
        </select></label>}
      {ready && <h3 style={{ margin: '16px 0 0' }}>Pièces du dossier</h3>}
      {ready && <p className="muted small" style={{ margin: '2px 0 0' }}>Envoyées par le client, ou ajoutées par vous avec « Ajouter » s’il ne l’a pas fait.</p>}
      <input ref={fichierRef} type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void ajouter(f) }} />
      {ready && <>
          {/* Ce que contient le lien du client, en un coup d'œil (21/11/2026) ; le détail (validation, lecture auto) reste plus bas, replié */}
          <div className="recu-liste" aria-label="Ce que le client a envoyé">
            {([['cl_carte_grise', 'Avis d’impôt', false], ['cl_memo_assurance', 'Taxe foncière', false], ['cl_identite', 'Carte d’identité', false]] as const).map(([slot, nom, facultatif]) => {
              const st = slots.find((x) => x.slot === slot), ph = photos.filter((p) => p.step_key === slot)
              const doc = pdfs.filter((f) => f.kind === (slot === 'cl_carte_grise' ? 'carte_grise_client' : slot === 'cl_memo_assurance' ? 'attestation_client' : slot === 'cl_identite' ? 'identite_client' : '')).slice(-1)[0]
              const recu = (st?.photos ?? 0) > 0 || !!doc
              const img = ph.length ? urls[ph[ph.length - 1]!.path_original] : doc?.mime.startsWith('image/') ? doc.url : undefined
              return (
                <div key={slot} className={`recu-item${recu ? ' ok' : ''}`}>
                  {/* aperçu dans la visionneuse intégrée (comme dans l'app des dossiers) : photo, image ou PDF, chiffré ou non */}
                  {img ? <button type="button" className="recu-vignette" style={{ padding: 0, border: 0, cursor: 'zoom-in' }} onClick={() => openViewer({ title: nom, ...(ph.length ? { sousTitre: quandPh(ph[ph.length - 1]!).texte, alerte: quandPh(ph[ph.length - 1]!).vieille } : {}), load: async () => ({ url: img, mime: 'image/jpeg', filename: `${nom}.jpg` }) })}><img src={img} alt={nom} /></button>
                    : doc ? <button type="button" className="recu-vignette vide" style={{ border: 0, cursor: 'zoom-in' }} title={`Voir : ${nom}`} onClick={() => (doc.enc ? openSecureDoc(doc.id, nom) : doc.url && openViewer({ title: nom, load: async () => ({ url: doc.url!, mime: doc.mime, filename: nom }) }))}>📄</button>
                    : <span className="recu-vignette vide">{recu ? '📄' : '—'}</span>}
                  <div><b>{nom}</b><span className="muted small">{recu ? (st?.statut === 'validee' ? 'Validée ✓' : st?.statut === 'a_refaire' ? 'À refaire' : 'Reçue') : facultatif ? 'Facultatif' : 'Pas encore envoyée'}{ph.length ? ` · ${quandPh(ph[ph.length - 1]!).texte}${ph.length > 1 ? ` (${ph.length} versions)` : ''}` : ''}</span></div>
                  <button type="button" className="btn small-btn recu-ajout" disabled={!online || !!ajout} title={recu ? 'Ajouter un autre fichier pour cette pièce' : 'Ajouter cette pièce vous-même'}
                    onClick={() => { slotAjout.current = slot; if (fichierRef.current) { fichierRef.current.accept = slot.startsWith('cl_bris') ? ACCEPT_PIECE.photo : ACCEPT_PIECE.doc; fichierRef.current.click() } }}>{ajout === slot ? 'Envoi…' : recu ? 'Changer' : '＋ Ajouter'}</button>
                </div>)
            })}
            <div className="recu-item info"><div><b>Adresse des travaux</b><span className="muted small">{dossier.client_adresse || 'Pas encore'}</span></div></div>
          </div>
      </>}
      {compl && (
        <>
          <div className="lc-head" style={{ marginTop: 18 }}>
            <h3 style={{ margin: 0 }}>Pièces du client <span className="count">{compl.recus}/{compl.attendus}</span></h3>
            {compl.form_ok ? <span className="chip green">Formulaire complet</span> : <span className="chip grey">Formulaire incomplet</span>}
          </div>
          <div className="bar"><i style={{ width: `${compl.attendus ? (compl.recus / compl.attendus) * 100 : 0}%` }} /></div>
          <details className="repli"><summary>Détail : valider, demander un autre document, lecture automatique</summary>
          <p className="lc-info">{clientStep ? `Étape côté client : ${clientStep}` : ''}</p>
          {slots.map((s) => {
            const mine = photos.filter((p) => p.step_key === s.slot), [label, tone] = STATE[s.statut]
            return (
              <div key={s.slot} className="lc-slot">
                <div className="lc-slot-h"><b>{SLOT_LABEL[s.slot] ?? s.slot}</b><span className={`chip ${tone}`}>{label}</span></div>
                {s.statut === 'a_refaire' && s.message && <div className="muted small">Demande envoyée au client : {s.message}</div>}
                {mine.length > 0 && <div className="thumbs">{mine.map((p) => { const w = qualiteWarning(p.qualite); return <span key={p.id} style={{ position: 'relative', display: 'inline-block' }}><a className="thumb" href={urls[p.path_original]} title={w ?? undefined} style={{ position: 'relative', cursor: 'zoom-in' }} onClick={(e) => { const u = urls[p.path_original]; if (!u) return; e.preventDefault(); openViewer({ title: SLOT_LABEL[s.slot], load: async () => ({ url: u, mime: 'image/jpeg', filename: `${SLOT_LABEL[s.slot]}.jpg` }) }) }}>{urls[p.path_original] ? <img src={urls[p.path_original]} alt={SLOT_LABEL[s.slot]} /> : <span>…</span>}{w && <span aria-label={w} style={{ position: 'absolute', top: 2, right: 4, fontSize: 14 }}>⚠</span>}</a>
                  <button type="button" className="btn small-btn" aria-label={sure === p.id ? 'Confirmer la suppression de cette photo' : 'Supprimer cette photo'} title="Supprimer cette photo" disabled={!online || !!busy} style={{ position: 'absolute', top: -6, left: -6, minWidth: 0, padding: '0 6px', lineHeight: '20px' }}
                    onClick={() => void supprimer(p.id, async () => { const a = await supabase.from('photos').delete().eq('id', p.id); if (a.error) throw new Error('Suppression refusée (réservée au super administrateur).'); await supabase.storage.from('photos').remove([p.path_original]) })}>{sure === p.id ? 'Supprimer ?' : '✕'}</button></span> })}</div>}
                {mine.some((p) => qualiteWarning(p.qualite)) && <div className="small" style={{ color: 'var(--amber)', marginTop: 4 }}>⚠ {qualiteWarning(mine.filter((p) => qualiteWarning(p.qualite)).slice(-1)[0]!.qualite)} (contrôle fait sur le téléphone du client)</div>}
                {pdfs.filter((f) => f.kind === (s.slot === 'cl_memo_assurance' ? 'attestation_client' : s.slot === 'cl_carte_grise' ? 'carte_grise_client' : s.slot === 'cl_identite' ? 'identite_client' : '')).map((f) => (
                  <div key={f.id} className="small" style={{ marginTop: 6 }}>
                    {f.mime.startsWith('image/') && f.url ? <button type="button" className="thumb" style={{ display: 'inline-block', marginRight: 8, padding: 0, border: 0, background: 'none', cursor: 'zoom-in' }} onClick={() => { const url = f.url!; openViewer({ title: SLOT_LABEL[s.slot], load: async () => ({ url, mime: f.mime, filename: `${SLOT_LABEL[s.slot]}.jpg` }) }) }}><img src={f.url} alt={SLOT_LABEL[s.slot]} /></button> : null}
                    {f.mime === 'application/pdf' && <button type="button" className="btn small-btn" onClick={() => f.enc ? openSecureDoc(f.id, SLOT_LABEL[s.slot]) : openViewer({ title: SLOT_LABEL[s.slot], load: async () => ({ url: f.url!, mime: 'application/pdf' }) })}>📄 Ouvrir le PDF</button>}
                    <span className="muted"> reçu le {dateTimeFR(f.created_at)}{f.enc ? ' · 🔒 chiffré AES-256' : ''}</span>
                    <button type="button" className="btn small-btn" aria-label={sure === f.id ? 'Confirmer la suppression de ce document' : 'Supprimer ce document'} title="Supprimer ce document" disabled={!online || !!busy} style={{ marginLeft: 8, minWidth: 0, padding: '0 8px' }}
                      onClick={() => void supprimer(f.id, () => deleteSecureDoc(f.id))}>{sure === f.id ? 'Supprimer ?' : '✕'}</button>
                  </div>))}
                {/* lecture automatique véhicule désactivée en CEE (à refaire pour l’avis d’impôt) */ (false as boolean) && (() => {
                  const kind: LectureKind = s.slot === 'cl_carte_grise' ? 'carte_grise' : 'attestation'
                  const doc = pdfs.filter((f) => f.kind === (kind === 'carte_grise' ? 'carte_grise_client' : 'attestation_client')).slice(-1)[0]
                  const e = etatChamps(dossier, kind), l = lecture[kind], enCours = l?.busy || lectureEnCours(doc?.created_at, now, e.remplis.length)
                  const nom = kind === 'carte_grise' ? 'l’avis d’impôt' : 'l’attestation'
                  return (
                    <div className="small" style={{ marginTop: 8, padding: 8, border: '1px solid var(--line)', borderRadius: 8 }} aria-live="polite">
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                        <b>Lecture automatique</b>
                        {enCours ? <span className="chip blue">Lecture de {nom} en cours…</span> : !doc ? <span className="chip grey">En attente de {nom}</span> : e.manquants.length === 0 ? <span className="chip green">Champs remplis</span> : <span className="chip orange">{e.remplis.length === 0 ? 'Rien rempli' : 'Partiellement rempli'}</span>}
                        <button type="button" className="btn small-btn" disabled={!online || !doc || !!l?.busy} onClick={() => void lire(kind)}>{l?.busy ? 'Lecture…' : kind === 'carte_grise' ? 'Lire l’avis d’impôt' : 'Lire l’attestation'}</button>
                      </div>
                      {doc && <div style={{ marginTop: 6 }}>
                        {e.remplis.length > 0 && <div>✓ Remplis : {e.remplis.join(', ')}</div>}
                        {e.manquants.length > 0 && <div style={{ color: 'var(--amber)' }}>○ Non remplis : {e.manquants.join(', ')}</div>}
                      </div>}
                      {l?.res && !l.busy && (l.res.ok
                        ? <div style={{ marginTop: 6 }} className="muted">Dernière lecture : {l.res.remplis.length > 0 ? `${l.res.remplis.map(labelChamp).join(', ')} ajouté${l.res.remplis.length > 1 ? 's' : ''} au dossier. ` : 'rien à ajouter. '}{l.res.deja_saisis.length > 0 ? `Déjà saisis, conservés : ${l.res.deja_saisis.map(labelChamp).join(', ')}. ` : ''}{l.res.non_lus.length > 0 ? `Non lus sur le document : ${l.res.non_lus.map(labelChamp).join(', ')}.` : ''}</div>
                        : <div style={{ marginTop: 6, color: 'var(--red)' }}>⚠ {l.res.message}</div>)}
                    </div>)
                })()}
                {asking?.slot === s.slot ? (
                  <div className="inline">
                    <input value={why} maxLength={250} placeholder={asking.mode === 'complement' ? 'Quel document en plus ? (ex. permis de conduire, ancienne avis d’impôt)' : 'Que doit refaire le client ? (ex. photo floue, document coupé)'} onChange={(e) => setWhy(e.target.value)} />
                    <button className="btn primary" disabled={!online || busy === s.slot || why.trim().length < 3} onClick={() => review(s.slot, 'a_refaire', `${asking.mode === 'complement' ? 'Document en plus : ' : 'À refaire : '}${why.trim()}`, asking.mode)}>Envoyer la demande</button>
                    <button className="btn" onClick={() => { setAsking(null); setWhy('') }}>Annuler</button>
                  </div>
                ) : (
                  <div className="actions">
                    {s.photos > 0 && s.statut !== 'validee' && <button className="btn success small-btn" disabled={!online || !!busy} onClick={() => review(s.slot, 'valide')}>Valider</button>}
                    {s.statut !== 'a_refaire' && s.photos > 0 && <button className="btn small-btn" disabled={!online || !!busy} onClick={() => { setAsking({ slot: s.slot, mode: 'complement' }); setWhy('') }}>Demander un autre document</button>}
                    {s.statut !== 'a_refaire' && <button className="btn small-btn" disabled={!online || !!busy} onClick={() => { setAsking({ slot: s.slot, mode: 'refaire' }); setWhy('') }}>{s.photos > 0 ? 'Refaire la photo' : 'Demander cette photo'}</button>}
                  </div>
                )}
              </div>
            )
          })}
          </details>
          <p className="muted small">Le client voit la demande en rouvrant son lien actif. Pensez à le renvoyer s’il a expiré.</p>
        </>
      )}
    </div>
  )
}
