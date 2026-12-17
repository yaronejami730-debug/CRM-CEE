import { useCallback, useEffect, useRef, useState } from 'react'
import { declare, fetchMyDoc, loadState, logEvent, PortalError, saveForm, uploadPhoto, type PortalState, type SlotState } from './api'
import { decodeScaled, MAX_SIDE, toJpeg } from './image'
import { preparerDirect } from './jpegDirect'
import { documentsAllValidated } from '../../supabase/functions/_shared/docs-verified'
import { checkPdfFile, PDF_MESSAGE } from './pdfCheck'
import { ASSUREURS } from './assureurs'
import { checkCanvas, toMeta, type Verdict } from './photoChecks'
import { DOC_INFO, isDocStep, premiereManquante, prochaineEtape, addDaysIso, EXTRA_SLOTS, firstRedo, fmtDateIso, isPhotoStep, missing, PHOTO_STEPS, photoTitle, photoGuideZone, vitrageProche, zonePortail, prevStep, slotOk, slotRedo, startStep, STEP_NUMBER, STEP_ORDER, STEP_SLOT, STEP_TOTAL, stepDone, stepOfSlot, todayParis, validateDate, vitrageWord, type StepId } from './steps'
import { Illustration } from './Illustration'
import { OuiNon } from '../ui/Choix'
import { courtPlanLarge, titreGrosPlan } from '../../supabase/functions/_shared/photos-vitrage'
import { CLIENT_PHOTO_SLOTS, MARQUE, PORTAL_CONTACT_EMAIL, type ClientPhotoKey } from '../contracts'
import { proposerAdresses, type AdresseProposee } from '../lib/adresseSuggest'

// Page publique du lien client (/c/:token) : pas de compte, pas de menu, aucune autre donnée que celles du dossier.
// Parcours CEE en 4 étapes, un geste par écran : avis d’impôt → taxe foncière → carte d’identité → adresse des travaux → récapitulatif. Chaque étape est
// bloquante ; l'étape courante se déduit de l'état serveur (src/portal/steps.ts), rien n'est mémorisé sur l'appareil.
// Documents : l'appareil photo du téléphone, c'est tout (pas de scanner ni de revue) ; la photo est ré-encodée puis envoyée.
const DOC_SLOTS = ['cl_carte_grise', 'cl_memo_assurance', 'cl_identite']
const isDoc = (slot: string) => DOC_SLOTS.includes(slot)
const onPhone = () => { try { return /iPhone|iPad|Android|Mobile/i.test(navigator.userAgent) } catch { return true } }
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })

interface Declared { at: string; suivi: string | null }
interface Toast { id: number; text: string; kind: 'ok' | 'warn' | 'err' }
/** Libellé d'une pièce dans les messages au client. */
export const slotLabel = (slot: string): string => {
  if (slot === 'cl_carte_grise') return 'Avis d’impôt'
  if (slot === 'cl_memo_assurance') return 'Taxe foncière'
  if (slot === 'cl_identite') return 'Carte d’identité'
  const p = CLIENT_PHOTO_SLOTS.find((x) => x.slot === slot)
  if (p) return p.label
  const i = (EXTRA_SLOTS as readonly string[]).indexOf(slot)
  return i >= 0 ? `Photo supplémentaire ${i + 1}` : 'Document'
}
/** Ce qui a changé côté équipe entre deux états : validation ou demande de reprise d'une pièce. */
export function slotChanges(prev: PortalState, next: PortalState): { slot: string; text: string; kind: 'ok' | 'warn' }[] {
  const was = Object.fromEntries(prev.completude.slots.map((x) => [x.slot, x.statut]))
  const out: { slot: string; text: string; kind: 'ok' | 'warn' }[] = []
  for (const x of next.completude.slots) {
    if (x.statut === was[x.slot]) continue
    const what = isDoc(x.slot) ? `votre ${slotLabel(x.slot).toLowerCase()}` : `la photo « ${slotLabel(x.slot)} »`
    if (x.statut === 'validee') out.push({ slot: x.slot, text: `✓ ${what[0]!.toUpperCase()}${what.slice(1)} a été ${x.slot === 'cl_carte_grise' ? 'validé' : 'validée'} par notre équipe`, kind: 'ok' })
    else if (x.statut === 'a_refaire') out.push({ slot: x.slot, text: `Notre équipe vous demande de reprendre ${what}${x.message ? ` : ${x.message}` : ''}`, kind: 'warn' })
  }
  if (documentsAllValidated(next.completude) && !documentsAllValidated(prev.completude)) out.push({ slot: '', text: '✓ Tous vos documents ont été validés. Votre demande est prise en charge.', kind: 'ok' })
  return out
}

export default function PortalPage() {
  const token = location.pathname.split('/')[2] ?? ''
  const [st, setSt] = useState<PortalState | null>(null)
  const [fatal, setFatal] = useState('')
  const [expired, setExpired] = useState(false)   // 404 en cours de session : le lien a été révoqué, a expiré ou le dossier est passé « Avant pose »
  const [busy, setBusy] = useState('')
  const [step, setStep] = useState<StepId | null>(null)
  const stepRef = useRef<StepId | null>(null)
  const [resume, setResume] = useState<number | null>(null)   // « Bon retour ! Vous en étiez à l'étape n »
  const [declared, setDeclared] = useState<Declared | null>(null)
  const [declareErr, setDeclareErr] = useState('')
  const [slotErr, setSlotErr] = useState<Record<string, string>>({})
  const [vreview, setVreview] = useState<{ slot: string; key: ClientPhotoKey; jpeg: Blob; url: string; verdict: Verdict | null; w: number; h: number; mode: 'camera' | 'galerie'; prise?: number } | null>(null)   // revue d'une photo du vitrage
  const camRef = useRef<HTMLInputElement>(null)        // appareil photo du téléphone via un champ fichier (documents)
  const camSlot = useRef('')
  const [toasts, setToasts] = useState<Toast[]>([])
  const toast = useCallback((text: string, kind: Toast['kind'] = 'ok') => {
    const id = Date.now() + Math.random()
    setToasts((t) => [...t, { id, text, kind }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 7000)
  }, [])
  const [viewer, setViewer] = useState<{ slot: string; url?: string; mime?: string } | null>(null)
  const viewerSlot = useRef('')
  // Cache mémoire des pièces (session) : ce que le client vient d'envoyer et ce qui a été téléchargé ; vignettes dérivées.
  const docCache = useRef<Record<string, { blob: Blob; mime: string }>>({})
  const [thumbs, setThumbs] = useState<Record<string, string>>({})
  const remember = useCallback((slot: string, d: { blob: Blob; mime: string }) => {
    docCache.current[slot] = d
    if (d.mime.startsWith('image/')) setThumbs((t) => { if (t[slot]) URL.revokeObjectURL(t[slot]!); return { ...t, [slot]: URL.createObjectURL(d.blob) } })
  }, [])

  useEffect(() => {
    const add = (name: string, content: string) => { const m = document.createElement('meta'); m.name = name; m.content = content; document.head.appendChild(m); return m }
    const a = add('robots', 'noindex, nofollow'), b = add('referrer', 'no-referrer'); document.title = `Votre dossier · ${MARQUE}`
    return () => { a.remove(); b.remove() }
  }, [])

  // Filet de sécurité (22/11/2026) : si Safari recharge la page pendant le choix d'une photo (mémoire du téléphone), la photo est perdue
  // sans rien dire. On note l'ouverture du sélecteur ; au rechargement qui suit, le client est prévenu et peut réessayer.
  useEffect(() => {
    const K = 'portail-choix-photo'
    try {
      const t = Number(sessionStorage.getItem(K) ?? 0)
      if (t && Date.now() - t < 3 * 60_000) toast(navigateurIntegre() ? 'Votre application de messagerie a rechargé la page : la photo n’est pas partie. Ouvrez ce lien dans Safari (bouton ⋯ puis « Ouvrir dans Safari »), ou prenez la photo avec l’appareil photo.' : 'La photo n’a pas pu être chargée. Réessayez, ou prenez-la directement avec l’appareil photo.', 'warn')
      sessionStorage.removeItem(K)
    } catch { /* stockage indisponible */ }
    const ouvre = (e: Event) => { const el = e.target as HTMLInputElement | null; if (el?.tagName === 'INPUT' && el.type === 'file') try { sessionStorage.setItem(K, String(Date.now())) } catch { /* facultatif */ } }
    const choisi = (e: Event) => { const el = e.target as HTMLInputElement | null; if (el?.tagName === 'INPUT' && el.type === 'file') try { sessionStorage.removeItem(K) } catch { /* facultatif */ } }
    // sélecteur fermé sans choisir (événement « cancel ») : rien à signaler
    document.addEventListener('click', ouvre, true); document.addEventListener('change', choisi, true); document.addEventListener('cancel', choisi, true)
    return () => { document.removeEventListener('click', ouvre, true); document.removeEventListener('change', choisi, true); document.removeEventListener('cancel', choisi, true) }
  }, [toast])

  // Navigation locale : pushState par étape (le geste retour revient à l'étape précédente, ne quitte pas la page).
  // Étapes déjà vues pendant cette visite (gardées si la page se recharge) : une photo facultative vue n'est plus reproposée par « Continuer »
  const vues = useRef<Set<StepId>>(new Set((() => { try { return JSON.parse(sessionStorage.getItem(`portail-vues-${token}`) ?? '[]') as StepId[] } catch { return [] } })()))
  const go = useCallback((s: StepId, push = true) => {
    if (stepRef.current !== s) logEvent(token, 'etape', s)   // suivi du lien : quelle étape le client a vue
    vues.current.add(s); try { sessionStorage.setItem(`portail-vues-${token}`, JSON.stringify([...vues.current])) } catch { /* facultatif */ }
    stepRef.current = s; setStep(s); setResume(null); setDeclareErr('')
    try { if (push) history.pushState({ step: s }, ''); else history.replaceState({ step: s }, '') } catch { /* navigation facultative */ }
    window.scrollTo({ top: 0 })
  }, [])
  useEffect(() => {
    const pop = (e: PopStateEvent) => { const s = (e.state as { step?: StepId } | null)?.step; if (s && (STEP_ORDER.includes(s) || s === 'done')) { stepRef.current = s; setStep(s); setResume(null) } }
    window.addEventListener('popstate', pop)
    return () => window.removeEventListener('popstate', pop)
  }, [])

  // L'état n'est remplacé que s'il a changé ; un changement décidé par l'équipe est signalé ; l'étape de départ est déduite au premier chargement.
  const stRef = useRef<PortalState | null>(null)
  const apply = useCallback((s: PortalState) => {
    const prev = stRef.current
    if (prev && JSON.stringify(prev) === JSON.stringify(s)) return
    if (prev) for (const c of slotChanges(prev, s)) toast(c.text, c.kind)
    stRef.current = s
    setSt(s)
    if (s.declared_at) setDeclared((d) => d ?? { at: s.declared_at!, suivi: null })
    else setDeclared(null)
    if (!stepRef.current) {
      // 02/12/2026 : lien de relance « il nous manque l'adresse d'intervention » (?adresse=1) : on ouvre directement l'étape adresse
      if (new URLSearchParams(location.search).has('adresse') && !s.renseigne?.adresse) { go('adresse', false); return }
      const s0 = startStep(s)
      go(s0.step, false)
      if (s0.step !== 'avis_impot' && s0.step !== 'done') setResume(STEP_NUMBER[s0.step])
    } else if (!prev?.declared_at && s.declared_at && stepRef.current !== 'done') go('done')   // déclaré depuis un autre appareil
    else if (prev?.declared_at && !s.declared_at) go(startStep(s).step, false)                  // remise à zéro par l'équipe
  }, [toast, go])
  const onErr = useCallback((e: unknown): string => {
    if (e instanceof PortalError && e.status === 404) { setExpired(true); return '' }
    return (e as Error).message
  }, [])
  useEffect(() => {
    loadState(token).then(apply).catch((e: PortalError) => setFatal(e.status === 404 ? 'Ce lien n’est plus valable.' : e.message))
  }, [token, apply])
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === 'visible' && stRef.current) loadState(token).then(apply).catch((e) => { if (e instanceof PortalError && e.status === 404) setExpired(true) }) }
    const t = setInterval(refresh, 15_000)
    document.addEventListener('visibilitychange', refresh)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', refresh) }
  }, [token, apply])

  // Préchargement discret des pièces reçues (vignettes et « Voir » instantané), sauf économiseur de données.
  const receivedKey = st ? st.completude.slots.filter((x) => x.photos > 0).map((x) => x.slot).join(',') : ''
  const preloading = useRef(false)
  useEffect(() => {
    if (!receivedKey) return
    try { if ((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return } catch { /* pas d'info réseau */ }
    let stop = false
    const run = async () => {
      if (preloading.current) return
      preloading.current = true
      try { for (const slot of receivedKey.split(',')) { if (stop || docCache.current[slot]) continue; try { remember(slot, await fetchMyDoc(token, slot, true)) } catch { /* « Voir » réessaiera */ } } }
      finally { preloading.current = false }
    }
    const idle = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback
    const t = setTimeout(() => (idle ? idle(() => void run(), { timeout: 4000 }) : void run()), 1200)
    return () => { stop = true; clearTimeout(t) }
  }, [receivedKey, token, remember])

  // ---- Documents (avis d’impôt, attestation) : appareil photo ou galerie → photo ré-encodée → envoi ; PDF direct. Rien d'autre.
  async function send(slot: string, file: File) {
    let pdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
    if (pdf && file.size <= 8 * 1024 * 1024) {
      const v = await checkPdfFile(file)
      if (v.kind === 'image') { pdf = false; file = new File([file], file.name.replace(/\.pdf$/i, '') || 'photo', { type: v.mime }) }
      else if (v.kind !== 'pdf') { setSlotErr((p) => ({ ...p, [slot]: PDF_MESSAGE[v.kind] })); return }
    }
    setBusy(slot); setSlotErr((p) => ({ ...p, [slot]: '' }))
    try {
      if (pdf) {
        if (file.size > 8 * 1024 * 1024) throw new Error('Ce PDF est trop volumineux (8 Mo maximum). Prenez-le en photo.')
        await upload(slot, new Blob([file], { type: 'application/pdf' }))
      } else {
        // JPEG raisonnable : envoyé tel quel, sans décodage (navigateur de Gmail : pas de mémoire pour décoder une grande photo)
        const direct = await preparerDirect(file)
        await upload(slot, direct ? direct.jpeg : await toJpeg(file))
      }
    } catch (er) { const m = onErr(er); if (m) setSlotErr((p) => ({ ...p, [slot]: m })) }
    setBusy('')
  }
  async function upload(slot: string, payload: Blob, meta?: Record<string, unknown> | null) {
    apply(await uploadPhoto(token, slot, payload, meta))
    remember(slot, { blob: payload, mime: payload.type || 'image/jpeg' })
  }
  /** Appareil photo du téléphone (champ fichier avec capture) : aucune caméra en direct, aucun scanner. */
  function shoot(slot: string) { camSlot.current = slot; camRef.current?.click() }

  // ---- Photos du vitrage : appareil natif ou galerie → ré-encodage → contrôles qualité (non bloquants) → revue → envoi avec métadonnées.
  async function pickVehicle(slot: string, key: ClientPhotoKey, file: File, mode: 'camera' | 'galerie') {
    setSlotErr((p) => ({ ...p, [slot]: '' })); setBusy(`prep:${slot}`)
    try {
      if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) throw new Error('Pour cette pièce, prenez une photo.')
      // JPEG raisonnable : aucune analyse ni réduction (rien à décoder, donc aucun risque de manque de mémoire) ; aperçu puis envoi tel quel
      const direct = await preparerDirect(file)
      // Pas d'aperçu plein écran pour une photo envoyée telle quelle : l'afficher en grand en pleine résolution dépasse la mémoire du
      // navigateur de Gmail (page rechargée, photo perdue). Elle part tout de suite, comme l’avis d’impôt, et s'affiche en vignette.
      if (direct) {
        setBusy(slot)
        try { await upload(slot, direct.jpeg, toMeta(null, { w: direct.w, h: direct.h, mode, quandMeme: false, prise: file.lastModified })) }
        catch (er) { const m = onErr(er); if (m) setSlotErr((p) => ({ ...p, [slot]: m })) }
        setBusy(''); return
      }
      const c = await decodeScaled(file)
      // Taille d'origine : si la copie n'a pas été réduite, c'est celle-ci ; sinon l'original dépasse 2400 px (jamais « petite »).
      const source = { w: Math.max(c.width, c.height) >= MAX_SIDE ? MAX_SIDE : c.width, h: Math.max(c.width, c.height) >= MAX_SIDE ? MAX_SIDE : c.height }
      const verdict = checkCanvas(c, key, source)
      const jpeg = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', key === 'gros_plan' ? 0.9 : 0.85))
      if (!jpeg) throw new Error('Cette photo ne peut pas être traitée. Réessayez.')
      setVreview({ slot, key, jpeg, url: URL.createObjectURL(jpeg), verdict, w: c.width, h: c.height, mode, prise: file.lastModified })
    } catch (er) { setSlotErr((p) => ({ ...p, [slot]: (er as Error).message })) }
    setBusy('')
  }
  async function useVehicle(quandMeme: boolean) {
    const v = vreview
    if (!v) return
    setVreview(null); URL.revokeObjectURL(v.url); setBusy(v.slot)
    try { await upload(v.slot, v.jpeg, toMeta(v.verdict, { w: v.w, h: v.h, mode: v.mode, quandMeme, prise: v.prise })) }
    catch (er) { const m = onErr(er); if (m) setSlotErr((p) => ({ ...p, [v.slot]: m })) }
    setBusy('')
  }

  async function view(slot: string) {
    viewerSlot.current = slot
    const show = (d: { blob: Blob; mime: string }) => { if (viewerSlot.current === slot) setViewer({ slot, url: URL.createObjectURL(d.blob), mime: d.mime }) }
    const cached = docCache.current[slot]
    if (cached) { show(cached); return }
    setViewer({ slot })
    try { const d = await fetchMyDoc(token, slot); remember(slot, d); show(d) }
    catch (er) { if (viewerSlot.current === slot) { setViewer(null); if (onErr(er)) toast('Pièce indisponible pour le moment.', 'err') } }
  }
  function closeViewer() { viewerSlot.current = ''; if (viewer?.url) URL.revokeObjectURL(viewer.url); setViewer(null) }
  async function validate() {
    setBusy('declare'); setDeclareErr('')
    try {
      const r = await declare(token)
      setDeclared({ at: r.declared_at, suivi: r.suivi_link })
      apply(r)
      go('done')
    } catch (er) { const m = onErr(er); if (m) setDeclareErr(m) }
    setBusy('')
  }

  if (fatal) return <Shell><div className="card"><h1>Lien indisponible</h1><p className="muted">{fatal}</p><p className="muted small">Pour recevoir un nouveau lien : <a href={`mailto:${PORTAL_CONTACT_EMAIL}`}>{PORTAL_CONTACT_EMAIL}</a></p></div></Shell>
  if (expired) return <Shell><div className="card"><h1>Ce lien n’est plus valable</h1><p className="muted">Il a expiré ou votre dossier a avancé. Rien de ce que vous aviez envoyé n’est perdu.</p><p className="muted small">Pour recevoir un nouveau lien : <a href={`mailto:${PORTAL_CONTACT_EMAIL}`}>{PORTAL_CONTACT_EMAIL}</a></p></div></Shell>
  if (!st || !step) return <Shell><p className="muted" style={{ textAlign: 'center' }}>Chargement…</p></Shell>

  const by = Object.fromEntries(st.completude.slots.map((s) => [s.slot, s])) as Record<string, SlotState | undefined>
  const zone = zonePortail(st.form), vitrage = vitrageProche(zone)
  const redoSlot = firstRedo(st)
  const n = STEP_NUMBER[step]
  const continueTo = (s: StepId): StepId => (st.declared_at ? 'done' : prochaineEtape(s, st, vues.current))
  const dotTarget = (i: number): StepId | null => {   // un point n'est tapable que vers une étape déjà faite
    const target: StepId = i === 1 ? 'avis_impot' : i === 2 ? 'taxe_fonciere' : i === 3 ? 'identite' : 'recap'
    return stepDone(target, st) || (i === 4 && stepDone('recap', st)) ? target : null
  }
  const header = step !== 'done' && (
    <div className="step-head">
      <div className="step-row">
        {prevStep(step) ? <button type="button" className="back" aria-label="Étape précédente" onClick={() => go(prevStep(step)!)}>←</button> : <span className="back" aria-hidden />}
        <span className="step-n">Étape {n} sur {STEP_TOTAL}{isPhotoStep(step) ? ` · photo ${PHOTO_STEPS.find((p) => p.step === step)!.n}/3` : ''}</span>
        <span className="back" aria-hidden />
      </div>
      <div className="dots" aria-hidden>
        {[1, 2, 3, 4].map((i) => {
          const t = dotTarget(i), redo = redoSlot && STEP_NUMBER[stepOfSlot(redoSlot)!] === i
          const cls = redo ? 'redo' : i < n ? 'done' : i === n ? 'cur' : ''
          return <i key={i} className={cls} onClick={t && i !== n ? () => go(t) : undefined} style={t && i !== n ? { cursor: 'pointer' } : undefined} />
        })}
      </div>
    </div>
  )
  const footer = <p className="muted small valid">Valable jusqu’au {fmtDate(st.expires_at)}.</p>

  let body: React.ReactNode = null
  if (step === 'adresse') body = (
    <AdresseStep busy={busy === 'adresse'} deja={!!st.renseigne?.adresse} onGarder={() => go(continueTo('adresse'))} onSkip={() => { logEvent(token, 'passe', 'adresse'); go(continueTo('adresse')) }} onSave={async (adresse) => { setBusy('adresse'); try { apply(await saveForm(token, { adresse })); go(continueTo('adresse')) } catch (er) { const m = onErr(er); setBusy(''); return m || null } setBusy(''); return null }} />
  )
  else if (isDocStep(step)) {
    const slot = STEP_SLOT[step]!, s = by[slot], ok = slotOk(s), info = DOC_INFO[step]
    body = (
      <>
        <h1>{info.titre}</h1>
        <BandeauSafari />
        <DocBlock slot={slot} state={s} thumb={thumbs[slot]} busy={busy === slot} disabled={!!busy} err={slotErr[slot]} help={info.aide}
          shootLabel={info.bouton} onShoot={() => shoot(slot)} onPick={(f) => send(slot, f)} onView={() => void view(slot)} viewing={viewer?.slot === slot && !viewer.url} />
        {ok && <button type="button" className="btn primary sticky" disabled={!!busy} onClick={() => go(continueTo(step))}>Continuer</button>}
        {!ok && !busy && WHATSAPP_PRO && <a className="btn wa-btn" href={waLien(st.numero, info.court)} target="_blank" rel="noopener noreferrer" onClick={() => { logEvent(token, 'whatsapp', step); setTimeout(() => go(continueTo(step)), 400) }}><WaIcon />Je préfère l’envoyer par WhatsApp</a>}
        {!ok && !busy && <button type="button" className="btn skip" onClick={() => { logEvent(token, 'passe', step); go(continueTo(step)) }}>{info.plusTard}</button>}
        {!ok && <p className="muted small later">Pas sous la main ? Continuez : nous vous enverrons un rappel par e-mail demain, avec le même accès.</p>}
        {footer}<Rgpd />
      </>
    )
  }
  else if (step === 'recap') {
    const manque = missing(st), pret = manque.length === 0
    const nextExtra = EXTRA_SLOTS.find((k) => !(by[k]?.photos))
    const rows: { slot?: string; label: string; value?: string; step: StepId; optional?: boolean }[] = [
      { slot: 'cl_carte_grise', label: 'Avis d’impôt', step: 'avis_impot' },
      { slot: 'cl_memo_assurance', label: 'Taxe foncière', step: 'taxe_fonciere' },
      { slot: 'cl_identite', label: 'Carte d’identité', step: 'identite' },
      { label: 'Adresse des travaux (recommandée)', value: st.renseigne?.adresse ? 'renseignée' : undefined, step: 'adresse' as StepId, optional: true },
      ...EXTRA_SLOTS.filter((k) => (by[k]?.photos ?? 0) > 0).map((k, i) => ({ slot: k, label: `Document supplémentaire ${i + 1}`, step: 'recap' as StepId })),
    ]
    body = (
      <>
        <h1>{pret ? 'Tout est là, merci !' : 'Récapitulatif'}</h1>
        <p className="small" style={{ fontWeight: 600 }}>{st.completude.recus}/{st.completude.attendus} éléments reçus</p>
        <div className="bar"><i style={{ width: `${st.completude.attendus ? (st.completude.recus / st.completude.attendus) * 100 : 0}%` }} /></div>
        <div className="recap">
          {rows.map((r) => {
            const s = r.slot ? by[r.slot] : undefined
            const got = r.slot ? (s?.photos ?? 0) > 0 : !!r.value, redo = s?.statut === 'a_refaire', valid = s?.statut === 'validee'
            const chip = redo ? { cls: 'orange', text: 'À refaire' } : !got ? (r.optional ? { cls: 'grey', text: 'Facultatif' } : { cls: 'grey', text: 'À fournir' }) : valid ? { cls: 'valid', text: 'Validée ✓' } : r.slot ? { cls: 'blue', text: 'Reçue' } : null
            return (
              <div key={r.slot ?? r.label} className="recap-row">
                <div className="recap-main"><b>{r.label}</b>{r.value && <span className="muted"> : {r.value}</span>}{redo && s?.message && <div className="error">{s.message}</div>}</div>
                <span className="slot-right">
                  {r.slot && got && <button type="button" className="eye" disabled={!!busy || (viewer?.slot === r.slot && !viewer.url)} onClick={() => void view(r.slot!)} aria-label={`Voir : ${r.label}`}><EyeIcon />Voir</button>}
                  {chip && <span className={`chip ${chip.cls}`}>{chip.text}</span>}
                  {r.step !== 'recap' && <button type="button" className="link-btn tiny" disabled={!!busy} onClick={() => go(r.step)}>{got ? 'Modifier' : 'Fournir'}</button>}
                </span>
              </div>
            )
          })}
        </div>
        {nextExtra && pret && <PickButton label="Ajouter un document (facultatif)" disabled={!!busy} onPick={(f) => void pickVehicle(nextExtra, 'plan_large', f, 'galerie')} link />}
        {slotErr[nextExtra ?? ''] && <p className="error" role="alert">{slotErr[nextExtra ?? '']}</p>}
        {/* 22/11/2026 : le client peut toujours terminer ; ce qui manque lui sera redemandé (rappel par e-mail, ou l'équipe) avec le même lien */}
        {!pret && <p className="muted small" style={{ textAlign: 'center', marginTop: 12 }}>Il manque encore : {manque.join(', ')}. Vous pouvez terminer maintenant et l’ajouter plus tard avec le même lien : nous vous le rappellerons.</p>}
        {declareErr && <p className="error" role="alert" style={{ textAlign: 'center' }}>{declareErr}</p>}
        <p className="muted small" style={{ textAlign: 'center', marginTop: 14 }}>En validant, vous confirmez que ces informations sont exactes.</p>
        <button type="button" className="btn primary sticky" disabled={!!busy} onClick={() => void validate()}>{busy === 'declare' ? 'Enregistrement…' : 'Envoyer mon dossier'}</button>
        {!pret && premiereManquante(st) && <button type="button" className="btn skip" disabled={!!busy} onClick={() => go(premiereManquante(st)!)}>Ajouter ce qui manque maintenant</button>}
        {footer}<Rgpd />
      </>
    )
  }
  else if (step === 'done') body = (
    <>
      {redoSlot && (
        <div className="redo-banner" role="alert">
          <b>Notre équipe a besoin d’un nouveau document : {slotLabel(redoSlot).toLowerCase()}.</b>{by[redoSlot]?.message && <div>{by[redoSlot]!.message}</div>}
          <button type="button" className="btn primary" style={{ marginTop: 8 }} onClick={() => go(stepOfSlot(redoSlot)!)}>Reprendre</button>
        </div>
      )}
      <div className="done-head" role="status">
        <svg className="done-badge" viewBox="0 0 64 64" width="64" height="64" aria-hidden>
          <defs><linearGradient id="dg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#27AE7A" /><stop offset="1" stopColor="#127049" /></linearGradient></defs>
          <circle className="ring" cx="32" cy="32" r="29.5" fill="none" stroke="#157A53" strokeOpacity=".22" strokeWidth="1.5" />
          <circle className="disc" cx="32" cy="32" r="23" fill="url(#dg)" />
          <path className="tick" d="M22 33l7 7 13-14.5" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <h1>Merci, votre dossier est bien reçu</h1>
      </div>
      {(declared?.at || st.declared_at) && <p className="done-date">{fmtDate(declared?.at || st.declared_at!)}</p>}
      {premiereManquante(st) && !redoSlot && (
        <div className="redo-banner" role="status">
          <b>Il nous manque encore : {missing(st).join(', ')}.</b>
          <div>Vous pouvez l’ajouter maintenant ou plus tard avec ce même lien.</div>
          <button type="button" className="btn primary" style={{ marginTop: 8 }} onClick={() => go(premiereManquante(st)!)}>Ajouter maintenant</button>
        </div>)}
      <p className="done-text">Un conseiller va étudier vos documents, vérifier votre éligibilité aux aides (CEE, MaPrimeRénov’) et vous recontacter pour organiser la visite technique.</p>
      <p className="done-text">Merci de rester joignable.</p>
      <a className="done-link" href={declared?.suivi ?? `/suivi/${token}`}>Suivre mon dossier <span aria-hidden>→</span></a>
      <Rgpd />
    </>
  )

  return (
    <Shell>
      {toasts.length > 0 && (
        <div className="toasts" aria-live="polite">
          {toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`} role="status">{t.text}</div>)}
        </div>
      )}
      {header}
      {resume !== null && step !== 'done' && <p className="resume" role="status">Bon retour ! Vous en étiez à l’étape {resume} sur {STEP_TOTAL}.</p>}
      {redoSlot && step !== 'done' && STEP_SLOT[step] === redoSlot && <p className="redo-banner" role="alert"><b>Notre équipe vous demande de la reprendre</b>{by[redoSlot]?.message ? ` : ${by[redoSlot]!.message}` : '.'}</p>}
      <div className="card step-card">{body}</div>
      <input ref={camRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f && camSlot.current) void send(camSlot.current, f); e.target.value = '' }} />

      {viewer && <DocViewer label={slotLabel(viewer.slot)} url={viewer.url} mime={viewer.mime} onClose={closeViewer} onReplace={() => { const slot = viewer.slot; closeViewer(); const s = stepOfSlot(slot); if (s) go(s); if (isDoc(slot)) shoot(slot) }} />}
      {vreview && <VehicleReview url={vreview.url} title={photoTitle(vreview.key, zone)} verdict={vreview.verdict} onUse={(q) => void useVehicle(q)} onRetake={() => { URL.revokeObjectURL(vreview.url); setVreview(null) }} />}
    </Shell>
  )
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="portal">
      <img src="/eh2-logo.png" alt={MARQUE} className="logo" />
      {children}
    </div>
  )
}

const Rgpd = () => (
  <p className="rgpd">🔒 Vos documents (avis d’impôt, taxe foncière, carte d’identité) sont chiffrés à l’envoi et pendant leur conservation, et lisibles seulement par l’équipe qui traite votre dossier. Ils sont <b>supprimés définitivement 6 mois après la pose</b> de votre pompe à chaleur.</p>
)

// ---------------------------------------------------------------- Étape 1 : date du sinistre
function DateStep({ value, declaration, vitrage, intro, busy, declared, onSave, onKeep }: { value: string | null; declaration: string | null; vitrage: string | null | undefined; intro: boolean; busy: boolean; declared: boolean; onSave: (iso: string, declaration: string) => Promise<string | null>; onKeep: () => void }) {
  const [edit, setEdit] = useState(!value)
  const [other, setOther] = useState(false)
  const [iso, setIso] = useState(value ?? '')
  const [err, setErr] = useState('')
  // Juste après le jour : « Avez-vous déjà déclaré le sinistre à votre assurance ? » ; oui → à quelle date ; non → aujourd'hui (on déclare le jour même)
  const [jourChoisi, setJourChoisi] = useState<string | null>(null)
  const [oui, setOui] = useState(false)
  const [decl, setDecl] = useState(declaration ?? '')
  const today = todayParis()
  const choisir = (v: string) => {
    const e = validateDate(v, today)
    if (e) { setErr(e); return }
    setErr(''); setJourChoisi(v); setOui(false); setDecl(declaration && declaration >= v ? declaration : '')
  }
  const enregistrer = async (d: string) => {
    if (!jourChoisi) return
    const e = validateDate(d, today) ?? (d < jourChoisi ? 'La déclaration ne peut pas précéder le sinistre.' : null)
    if (e) { setErr(e); return }
    setErr('')
    const m = await onSave(jourChoisi, d)
    if (m) setErr(m)
  }
  if (jourChoisi) return (
    <>
      <h1>Avez-vous déjà déclaré le sinistre à votre assurance ?</h1>
      <p className="muted small">Sinistre du {fmtDateIso(jourChoisi)}.</p>
      {/* 10/12/2026 (demande du propriétaire) : beaux boutons Oui / Non, les mêmes partout (src/ui/Choix.tsx) */}
      <OuiNon<boolean> label="Sinistre déjà déclaré à l’assurance ?" vOui={true} vNon={false} valeur={oui ? true : busy ? false : null} disabled={busy}
        onChange={(x) => { setOui(x); setErr(''); if (!x) void enregistrer(today) }} />
      {oui && (
        <>
          <p className="muted small">À quelle date ?</p>
          <input type="date" value={decl} max={today} min={jourChoisi} disabled={busy} onChange={(e) => { setDecl(e.target.value); setErr('') }} aria-label="Date de déclaration à l’assurance" />
          <button type="button" className="btn primary sticky" disabled={busy || !decl} onClick={() => void enregistrer(decl)}>{busy ? 'Enregistrement…' : 'Continuer'}</button>
        </>
      )}
      {busy && !oui && <div className="sending" role="status"><i aria-hidden />Enregistrement…</div>}
      {err && <p className="error" role="alert">{err}</p>}
      <button type="button" className="link-btn" disabled={busy} onClick={() => { setJourChoisi(null); setErr('') }}>← Changer la date du sinistre</button>
    </>
  )
  return (
    <>
      {intro && <p className="muted small intro">5 étapes, environ 5 minutes. Vous pourrez revenir ici avec le même lien.</p>}
      <h1>Quelle est la date du sinistre ?</h1>
      {!edit && value ? (
        <>
          <p className="noted">Nous avons noté le <b>{fmtDateIso(value)}</b>{declaration ? <>, déclaré à l’assurance le <b>{fmtDateIso(declaration)}</b></> : null}.</p>
          <button type="button" className="btn primary sticky" disabled={busy} onClick={() => (declaration ? onKeep() : choisir(value))}>C’est bien cela</button>
          <button type="button" className="link-btn" disabled={busy} onClick={() => { setEdit(true); setOther(true) }}>Modifier</button>
        </>
      ) : (
        <>
          <div className="pills">
            <button type="button" className="btn" disabled={busy} onClick={() => choisir(today)}>Aujourd’hui</button>
            <button type="button" className="btn" disabled={busy} onClick={() => choisir(addDaysIso(today, -1))}>Hier</button>
            <button type="button" className={`btn${other ? ' on' : ''}`} disabled={busy} onClick={() => setOther(true)}>Une autre date</button>
          </div>
          {other && (
            <>
              <input type="date" value={iso} max={today} min={addDaysIso(today, -731)} disabled={busy} onChange={(e) => { setIso(e.target.value); setErr('') }} aria-label="Date du sinistre" />
              <button type="button" className="btn primary sticky" disabled={busy || !iso} onClick={() => choisir(iso)}>Continuer</button>
            </>
          )}
          {err && <p className="error" role="alert">{err}</p>}
          {value && declared && <button type="button" className="link-btn" disabled={busy} onClick={onKeep}>Garder le {fmtDateIso(value)}</button>}
        </>
      )}
    </>
  )
}

// ---------------------------------------------------------------- Étape 3 : compagnie d'assurance
/** Adresse d'intervention : là où le technicien viendra (domicile, lieu de travail…). Rien à voir avec l'adresse de l’avis d’impôt. */


// Navigateur intégré d'une application (Gmail, Facebook, Instagram…) sur iPhone : il recharge parfois la page au retour de la photothèque,
// et la photo choisie est perdue. Repérable : pas de jeton « Safari/ » dans l'identité du navigateur, ou nom de l'application.
export function navigateurIntegre(ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''): boolean {
  const ios = /iPhone|iPad|iPod/.test(ua)
  return /FBAN|FBAV|Instagram|GSA\/|GmailApp|Line\/|Snapchat|LinkedInApp/.test(ua) || (ios && !/Safari\//.test(ua))
}
function BandeauSafari() {
  const [copie, setCopie] = useState(false)
  if (!navigateurIntegre()) return null
  return (
    <div className="bandeau-safari" role="note">
      <b>Pour choisir une photo de votre galerie, ouvrez ce lien dans Safari.</b>
      <span>Touchez <b>⋯</b> (ou l’icône de partage) puis « Ouvrir dans Safari ». Vous pouvez aussi prendre la photo directement avec l’appareil.</span>
      <button type="button" className="btn" onClick={async () => { try { await navigator.clipboard.writeText(location.href); setCopie(true) } catch { setCopie(false) } }}>{copie ? 'Lien copié : collez-le dans Safari' : 'Copier le lien'}</button>
    </div>)
}

// WhatsApp professionnel ([numéro à compléter]) : le client préfère envoyer ses documents par WhatsApp. La conversation s'ouvre avec un message
// prérempli (n° de dossier) ; il y joint ses photos. Le bureau les reçoit sur le WhatsApp pro et les range dans le dossier.
// Numéro WhatsApp de l'entreprise CEE (format international sans +), dans .env : VITE_WHATSAPP_PRO. Vide = bouton masqué.
const WHATSAPP_PRO: string = import.meta.env.VITE_WHATSAPP_PRO ?? ''
const waLien = (numero: string | undefined, piece: string) => `https://wa.me/${WHATSAPP_PRO}?text=${encodeURIComponent(`Bonjour, je vous envoie ${piece} pour mon dossier de rénovation énergétique${numero ? ` ${numero}` : ''}.`)}`
const WaIcon = () => <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2c-1.6 0-3.1-.4-4.4-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8s-.4-.1-.6.1-.7.8-.8 1-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.3-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6a2.7 2.7 0 0 0 1.8-1.3 2.2 2.2 0 0 0 .2-1.3c-.1-.1-.3-.2-.5-.3Z"/></svg>

function AdresseStep({ busy, onSave, onSkip, deja, onGarder }: { busy: boolean; onSave: (adresse: string) => Promise<string | null>; onSkip: () => void; deja: boolean; onGarder: () => void }) {
  const [v, setV] = useState('')
  const [err, setErr] = useState('')
  const [liste, setListe] = useState<AdresseProposee[]>([])
  const timer = useRef<ReturnType<typeof setTimeout>>()
  const ctrl = useRef<AbortController>()
  useEffect(() => () => { clearTimeout(timer.current); ctrl.current?.abort() }, [])
  const taper = (x: string) => {
    setV(x); setErr('')
    clearTimeout(timer.current); ctrl.current?.abort()
    if (x.trim().length < 4) { setListe([]); return }
    timer.current = setTimeout(() => {
      ctrl.current = new AbortController()
      proposerAdresses(x.trim(), 5, ctrl.current.signal).then(setListe).catch(() => setListe([]))
    }, 250)
  }
  const ok = v.trim().length >= 6
  return (
    <>
      <h1>À quelle adresse devons-nous intervenir ?</h1>
      <p className="muted small">Là où se trouve le véhicule : chez vous, sur votre lieu de travail… Ce n’est pas forcément l’adresse de votre avis d’impôt.</p>
      <div className="adresse-auto">
        <input type="text" autoComplete="off" maxLength={300} value={v} disabled={busy} placeholder="Commencez à taper : 12 rue de la Paix…" onChange={(e) => taper(e.target.value)} aria-label="Adresse d’intervention" aria-autocomplete="list" />
        {liste.length > 0 && <ul className="sugg" role="listbox">{liste.map((l) => (
          <li key={`${l.lat},${l.lon},${l.label}`}><button type="button" role="option" aria-selected={v === l.label} onClick={() => { setV(l.label); setListe([]) }}>{l.label}</button></li>
        ))}</ul>}
      </div>
      {deja && !v.trim() ? <>
        <p className="okmsg" role="status">✓ Votre adresse d’intervention est déjà enregistrée. Tapez-en une nouvelle seulement pour la changer.</p>
        <button type="button" className="btn primary sticky" disabled={busy} onClick={onGarder}>Garder cette adresse</button>
      </> : <button type="button" className="btn primary sticky" disabled={busy || !ok} onClick={() => void onSave(v.trim()).then((m) => m && setErr(m))}>{busy ? 'Enregistrement…' : 'Continuer'}</button>}
      {/* facultative, mais à remplir de préférence : le « Passer » reste discret */}
      {!deja && <button type="button" className="btn skip discret" disabled={busy} onClick={onSkip}>Passer (je préciserai l’adresse plus tard)</button>}
      {err && <p className="error" role="alert">{err}</p>}
    </>)
}

function AssureurField({ value, busy, disabled, onSave }: { value: string | null; busy: boolean; disabled: boolean; onSave: (v: string) => Promise<string | null> }) {
  const known = (ASSUREURS as readonly string[]).includes(value ?? '')
  const [autre, setAutre] = useState(!!value && !known)
  const [autreVal, setAutreVal] = useState(!known ? value ?? '' : '')
  const [msg, setMsg] = useState('')
  const pick = async (v: string) => {
    setAutre(v === 'Autre'); setMsg('')
    if (v === 'Autre' || !v) return
    const m = await onSave(v); setMsg(m ?? 'Assurance enregistrée ✓')
  }
  return (
    <>
      <label>Votre compagnie d’assurance
        <select value={autre ? 'Autre' : known ? value ?? '' : ''} disabled={disabled} onChange={(e) => void pick(e.target.value)}>
          <option value="">Choisir dans la liste…</option>
          {ASSUREURS.map((a) => <option key={a} value={a}>{a}</option>)}
        </select></label>
      {autre && (
        <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
          <input value={autreVal} maxLength={120} placeholder="Nom de votre assurance" onChange={(e) => setAutreVal(e.target.value)} style={{ flex: 1 }} />
          <button type="button" className="btn" style={{ width: 'auto' }} disabled={disabled || autreVal.trim().length < 2} onClick={async () => { const m = await onSave(autreVal.trim()); setMsg(m ?? 'Assurance enregistrée ✓') }}>OK</button>
        </div>)}
      {(msg || (value && !busy)) && <p className={msg && !msg.endsWith('✓') ? 'error' : 'muted small'} role="status">{msg || 'Assurance enregistrée ✓'}</p>}
    </>
  )
}

// ---------------------------------------------------------------- Document (avis d’impôt, attestation) : un geste principal, un lien discret
function DocBlock({ slot, state, thumb, busy, disabled, err, help, shootLabel, onShoot, onPick, onView, viewing }: { slot: string; state?: SlotState; thumb?: string; busy: boolean; disabled: boolean; err?: string; help: string; shootLabel: string; onShoot: () => void; onPick: (f: File) => void; onView: () => void; viewing: boolean }) {
  const ok = slotOk(state), redo = slotRedo(state), valid = state?.statut === 'validee'
  return (
    <div className="doc-block">
      {!ok && <p className="muted help">{help}</p>}
      {ok && (
        <div className="received">
          {thumb ? <button type="button" className="thumb-btn" onClick={onView} aria-label={`Voir : ${slotLabel(slot)}`}><img src={thumb} alt="" /></button> : <button type="button" className="eye" disabled={disabled || viewing} onClick={onView}><EyeIcon />{viewing ? '…' : 'Voir'}</button>}
          <span className={`chip ${valid ? 'valid' : 'blue'}`}>{valid ? 'Validée ✓' : `✓ ${slotLabel(slot)} reçue`}</span>
        </div>
      )}
      {err && <p className="error" role="alert">{err}</p>}
      {busy ? <div className="sending" role="status"><i aria-hidden />Envoi en cours…</div> : !ok ? (
        <div className="actions">
          <button type="button" className="btn primary" disabled={disabled} onClick={onShoot}>📷 {onPhone() ? shootLabel : 'Choisir un fichier (photo ou PDF)'}</button>
          <PickButton pdf label={redo ? 'ou choisir une photo / un PDF' : 'ou choisir une photo / un PDF'} disabled={disabled} onPick={onPick} link />
        </div>
      ) : (
        <div className="links quiet"><button type="button" className="link-btn" disabled={disabled} onClick={onShoot}>Remplacer</button><PickButton pdf label="Choisir un fichier" disabled={disabled} onPick={onPick} link /></div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- Étape 4 : une photo du vitrage par écran
function PhotoStep({ n, title, guide, family, vitrage, state, ok, redo, thumb, busy, preparing, disabled, err, onPick, onView, viewing, onContinue, onSkip, skipLabel, footer }: {
  n: number; title: string; guide: { text: string; tips: string[] }; family: ClientPhotoKey; vitrage: string | null | undefined; state?: SlotState; ok: boolean; redo: boolean; thumb?: string; busy: boolean; preparing: boolean; disabled: boolean; err?: string
  onPick: (f: File, mode: 'camera' | 'galerie') => void; onView: () => void; viewing: boolean; onContinue: () => void; onSkip?: () => void; skipLabel?: string; footer: React.ReactNode
}) {
  const camRef = useRef<HTMLInputElement>(null), galRef = useRef<HTMLInputElement>(null)
  const valid = state?.statut === 'validee'
  return (
    <>
      <h1>{title}</h1>
      {!ok && <Illustration photo={family} vitrage={vitrage} />}
      {!ok && <p className="guide-text">{guide.text}</p>}
      {!ok && <ul className="tips">{guide.tips.map((t) => <li key={t}>{t}</li>)}</ul>}
      {ok && (
        <div className="received">
          {thumb ? <button type="button" className="thumb-btn" onClick={onView} aria-label={`Voir : photo ${n}`}><img src={thumb} alt="" /></button> : <button type="button" className="eye" disabled={disabled || viewing} onClick={onView}><EyeIcon />{viewing ? '…' : 'Voir'}</button>}
          <span className={`chip ${valid ? 'valid' : 'blue'}`}>{valid ? 'Validée ✓' : '✓ Photo reçue'}</span>
        </div>
      )}
      {err && <p className="error" role="alert">{err}</p>}
      {!onPhone() && !ok && <p className="muted small" style={{ textAlign: 'center' }}>Le plus simple : ouvrez ce lien sur votre téléphone (il est dans l’e-mail).</p>}
      <input ref={camRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) onPick(f, 'camera'); e.target.value = '' }} />
      <input ref={galRef} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) onPick(f, 'galerie'); e.target.value = '' }} />
      {busy ? <div className="sending" role="status"><i aria-hidden />{preparing ? 'Préparation…' : 'Envoi en cours…'}</div> : !ok ? (
        <div className="actions">
          <button type="button" className="btn primary" disabled={disabled} onClick={() => camRef.current?.click()}>📷 {redo ? 'Reprendre la photo' : 'Prendre la photo'}</button>
          <button type="button" className="link-btn" disabled={disabled} onClick={() => galRef.current?.click()}>ou choisir dans mes photos</button>
          {onSkip && !redo && <button type="button" className="btn skip" disabled={disabled} onClick={onSkip}>{skipLabel ?? 'Passer'}</button>}
        </div>
      ) : (
        <>
          <button type="button" className="btn primary sticky" disabled={disabled} onClick={onContinue}>Continuer</button>
          <div className="links quiet"><button type="button" className="link-btn" disabled={disabled} onClick={() => camRef.current?.click()}>Remplacer</button><button type="button" className="link-btn" disabled={disabled} onClick={() => galRef.current?.click()}>Choisir dans mes photos</button></div>
        </>
      )}
      {footer}
    </>
  )
}

/** Revue d'une photo du vitrage : aperçu plein écran, avertissement qualité non bloquant. */
function VehicleReview({ url, title, verdict, onUse, onRetake }: { url: string; title: string; verdict: Verdict | null; onUse: (quandMeme: boolean) => void; onRetake: () => void }) {
  useEffect(() => { const p = document.body.style.overflow; document.body.style.overflow = 'hidden'; return () => { document.body.style.overflow = p } }, [])
  const warn = !!verdict?.message
  return (
    <div className="portal-view" role="dialog" aria-modal="true" aria-label={title}>
      <div className="portal-view-top"><span>{title}</span><button type="button" className="portal-view-x" onClick={onRetake} aria-label="Fermer">×</button></div>
      <div className="portal-view-body"><img src={url} alt="" /></div>
      {warn ? <p className="portal-view-warn" role="alert">{verdict!.message}</p> : verdict ? <p className="portal-view-ok">Nette et bien éclairée</p> : <p className="portal-view-ok">Vérifiez que la photo est nette et bien visible.</p>}
      <div className="portal-view-bar">
        {warn ? (
          <><button type="button" className="btn" onClick={() => onUse(true)}>Envoyer quand même</button><button type="button" className="btn primary" onClick={onRetake}>Reprendre</button></>
        ) : (
          <><button type="button" className="btn" onClick={onRetake}>Reprendre</button><button type="button" className="btn primary" onClick={() => onUse(false)}>Utiliser cette photo</button></>
        )}
      </div>
    </div>
  )
}

const EyeIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" /><circle cx="12" cy="12" r="3" /></svg>
)

/** Aperçu plein écran d'une pièce envoyée : image ou PDF, « Fermer », « Remplacer ». */
function DocViewer({ label, url, mime, onClose, onReplace }: { label: string; url?: string; mime?: string; onClose: () => void; onReplace: () => void }) {
  useEffect(() => {
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', esc)
    return () => { document.body.style.overflow = previous; document.removeEventListener('keydown', esc) }
  }, [onClose])
  const pdf = /pdf/i.test(mime ?? '')
  return (
    <div className="portal-view" role="dialog" aria-modal="true" aria-label={label}>
      <div className="portal-view-top"><span>{label}</span><button type="button" className="portal-view-x" onClick={onClose} aria-label="Fermer">×</button></div>
      <div className="portal-view-body">
        {!url ? <div className="portal-view-loading" role="status"><i aria-hidden />Chargement de votre pièce…</div> : pdf ? <iframe src={url} title={label} /> : <img src={url} alt={label} />}
      </div>
      <div className="portal-view-bar">
        <button type="button" className="btn" onClick={onClose}>Fermer</button>
        <button type="button" className="btn primary" onClick={onReplace} disabled={!url}>Remplacer</button>
      </div>
    </div>
  )
}

function PickButton({ label, disabled, onPick, pdf, link }: { pdf?: boolean; label: string; disabled: boolean; onPick: (f: File) => void; link?: boolean }) {
  const ref = useRef<HTMLInputElement>(null)
  return (
    <>
      <input ref={ref} type="file" accept={pdf ? 'image/*,application/pdf,.pdf' : 'image/*'} hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) onPick(f); e.target.value = '' }} />
      <button type="button" className={link ? 'link-btn' : 'btn'} disabled={disabled} onClick={() => ref.current?.click()}>{label}</button>
    </>
  )
}
