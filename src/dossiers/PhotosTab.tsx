import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '../lib/auth'
import { PHASES, galerieAutorisee, stepsFor, type Phase, type PhotoStep } from './photoSteps'
import { useTemplate } from '../checklist/useTemplate'
import { adminDeletePhoto, enqueuePhoto, signedThumbs, signedUrls, srcRepli, verifyHash, type PhotoRow } from './photoService'
import { capturedFromFile, pickPhoto } from './capture'
import { dateTimeFR, type Dossier } from './types'
import { CLIENT_SLOT_ORDER, clientSlotLabels } from '../contracts'
import { zoneDossier } from '../../supabase/functions/_shared/photos-vitrage'
import { qualiteWarning } from './ClientLinkPanel'
import { qPhotoRows } from '../offline/queries'
import { useOutbox, useOutboxVersion } from '../offline/hooks'
import type { PhotoOp } from '../offline/outbox'
import { FAMILLE_BUREAU, FAMILLE_POSE, SLOTS_BUREAU } from '../tech/photosFamilles'
import '../tech/photos-familles.css'

const POSE_ETAPES: Phase[] = ['Avant', 'Pendant', 'Après']
// Dernières photos lues par dossier : en revenant sur l'onglet, les vignettes sont là tout de suite (pas « 0/N » puis les photos)
const LAST = new Map<string, { photos: PhotoRow[]; urls: Record<string, string> }>()

// phases : n'afficher que ces phases (fiche du technicien) ; sans elle, toutes (vue interne)
export default function PhotosTab({ dossier, onChange, phases }: { dossier: Dossier; onChange: () => void; phases?: Phase[] }) {
  const CLIENT_SLOT_LABEL = clientSlotLabels(zoneDossier(dossier))
  const { isAdmin } = useAuth()
  const galerie = useTemplate().options?.galerie ?? 'facultatives'
  const last = LAST.get(dossier.id)
  const [ready, setReady] = useState(!!last)   // première lecture terminée (ou dernière valeur connue) : avant, « Chargement… »
  const [photos, setPhotos] = useState<PhotoRow[]>(last?.photos ?? [])
  const [urls, setUrls] = useState<Record<string, string>>(last?.urls ?? {})
  const [shotErr, setShotErr] = useState('')
  const [open, setOpen] = useState<PhotoRow | null>(null)
  const [check, setCheck] = useState('')
  const ver = useOutboxVersion()
  const ops = useOutbox()
  const pend = useMemo(() => ops.filter((o): o is PhotoOp => o.type === 'photo' && o.dossierId === dossier.id), [ops, dossier.id])
  const pendKey = pend.map((p) => p.id).join(',')
  const [pendUrls, setPendUrls] = useState<Record<string, string>>({})
  useEffect(() => {
    const m: Record<string, string> = {}
    pend.forEach((p) => { m[p.id] = URL.createObjectURL(p.blob) })
    setPendUrls(m)
    return () => Object.values(m).forEach((u) => URL.revokeObjectURL(u))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendKey])

  const [vignettes, setVignettes] = useState<Record<string, string>>({})   // 15/12/2026 : miniatures réduites pour la grille
  const load = useCallback(async () => {
    try {
      const rows = await qPhotoRows(dossier.id)
      const [u, v] = await Promise.all([signedUrls(rows.map((r) => r.path_stamped)), signedThumbs(rows.map((r) => r.path_stamped))])
      setVignettes((x) => ({ ...x, ...v }))
      // hors ligne, aucune adresse signée : on garde celles déjà connues plutôt que de vider les vignettes
      const urlsNext = Object.keys(u).length ? u : LAST.get(dossier.id)?.urls ?? {}
      LAST.set(dossier.id, { photos: rows, urls: urlsNext })
      setPhotos(rows); setUrls(urlsNext)
    } catch { /* hors ligne sans cache : on montre au moins les photos en attente */ }
    setReady(true)
  }, [dossier.id])
  useEffect(() => { load() }, [load, ver])

  // le technicien ne voit pas les photos du calibreur tant qu'il n'y en a pas ; personne d'autre que le calibreur ne les prend
  const existing = useMemo(() => [...photos.map((p) => p.step_key), ...pend.map((p) => p.stepKey)], [photos, pend])
  const steps = stepsFor(dossier, existing)
    .filter((s) => s.who !== 'calibreur' || photos.some((p) => p.step_key === s.key) || pend.some((p) => p.stepKey === s.key))
    .filter((s) => !phases || phases.includes(s.phase))
  const done = (k: string) => photos.some((p) => p.step_key === k) || pend.some((p) => p.stepKey === k)
  // Photos déposées par le client (cl_*), dans l'ordre du parcours ; l'attestation est cachée au technicien par la base
  const clientPhotos = useMemo(() => photos.filter((p) => p.step_key.startsWith('cl_')), [photos])
  // 15/12/2026 (propriétaire) : deux familles jamais mélangées. Compteur, gros plan, face avant = « Photos redemandées par le bureau »
  const bureauPhotos = clientPhotos.filter((p) => SLOTS_BUREAU.includes(p.step_key))
  const autresClient = clientPhotos.filter((p) => !SLOTS_BUREAU.includes(p.step_key))
  const vignetteClient = (p: PhotoRow) => { const w = qualiteWarning(p.qualite); return (
    <button key={p.id} className="thumb" title={w ?? p.step_label} style={{ position: 'relative' }} onClick={() => { setOpen(p); setCheck('') }}>
      {urls[p.path_stamped] ? <img src={vignettes[p.path_stamped] ?? urls[p.path_stamped]} onError={srcRepli(urls[p.path_stamped])} loading="lazy" decoding="async" alt={p.step_label} /> : <span>…</span>}{w && <span aria-label={w} style={{ position: 'absolute', top: 2, right: 4, fontSize: 14 }}>⚠</span>}</button>) }
  const slotsClient = (liste: PhotoRow[]) => CLIENT_SLOT_ORDER.filter((k) => liste.some((p) => p.step_key === k)).map((k) => (
    <div key={k} className="card pstep">
      <div className="top"><div><b>{CLIENT_SLOT_LABEL[k] ?? k}</b></div></div>
      <div className="thumbs">{liste.filter((p) => p.step_key === k).map(vignetteClient)}</div>
    </div>))
  const nReq = steps.filter((s) => s.required).length
  const nDone = steps.filter((s) => s.required && done(s.key)).length

  // L'appareil photo du téléphone s'ouvre aussitôt ; la photo part dans la file d'envoi sans écran intermédiaire
  async function shoot(s: PhotoStep) {
    const gal = galerieAutorisee(galerie, s.required)
    const file = await pickPhoto(gal)
    if (!file) return
    try { setShotErr(''); await enqueuePhoto(dossier, s, await capturedFromFile(file, gal)); onChange() }
    catch (e) { setShotErr((e as Error).message || 'Photo non enregistrée. Reprends-la.') }
  }

  const etapePhase = (ph: Phase) => (
        <div key={ph}>
          <h3 className="ph">{ph === 'Calibrage' ? 'Calibrage (photos du calibreur)' : ph}</h3>
          {steps.filter((s) => s.phase === ph).map((s) => {
            const list = photos.filter((p) => p.step_key === s.key)
            const wait = pend.filter((p) => p.stepKey === s.key)
            return (
              <div key={s.key} className="card pstep">
                <div className="top"><div><b>{s.n ? `${s.n}. ` : ''}{s.label}</b>{s.required && <span className="req"> *</span>}
                  <div className="muted small">{s.guide}</div></div>
                  {s.who !== 'calibreur' && <button className={list.length || wait.length ? 'btn' : 'btn primary'} onClick={() => void shoot(s)}>{list.length || wait.length ? '＋' : '📷 Photo'}</button>}</div>
                {(list.length > 0 || wait.length > 0) && <div className="thumbs">
                  {list.map((p) => (
                    <button key={p.id} className="thumb" onClick={() => { setOpen(p); setCheck('') }}>
                      {urls[p.path_stamped] ? <img src={vignettes[p.path_stamped] ?? urls[p.path_stamped]} onError={srcRepli(urls[p.path_stamped])} loading="lazy" decoding="async" alt={p.step_label} /> : <span>…</span>}</button>))}
                  {wait.map((p) => (
                    <span key={p.id} className="thumb pend" title={`Prise le ${dateTimeFR(p.deviceTime)} — en attente d'envoi`}>
                      {pendUrls[p.id] && <img src={pendUrls[p.id]} alt="En attente d'envoi" />}</span>))}
                </div>}
              </div>
            )
          })}
        </div>
  )
  if (!ready) return <p className="muted">Chargement…</p>
  return (
    <div>
      <div className="card"><b>{nDone}/{nReq}</b> photos obligatoires
        <div className="bar"><i style={{ width: `${nReq ? (nDone / nReq) * 100 : 0}%` }} /></div></div>
      {POSE_ETAPES.some((ph) => !phases || phases.includes(ph)) && <section className="pf-famille pf-pose" aria-label={FAMILLE_POSE}>
        <header className="pf-tete"><h3>📸 {FAMILLE_POSE}</h3><span className="pf-badge">Technicien</span></header>
        {PHASES.filter((ph) => (!phases || phases.includes(ph)) && POSE_ETAPES.includes(ph)).map(etapePhase)}
      </section>}
      {PHASES.filter((ph) => (!phases || phases.includes(ph)) && !POSE_ETAPES.includes(ph)).map(etapePhase)}

      {bureauPhotos.length > 0 && (
        <section className="pf-famille pf-bureau" aria-label={FAMILLE_BUREAU}>
          <header className="pf-tete"><h3>🗂️ {FAMILLE_BUREAU}</h3><span className="pf-badge">Non horodatées · client</span></header>
          <p className="pf-aide">Compteur, gros plan de l’impact, face avant : déposées par le client via son lien (lecture seule ; validation dans l’onglet Infos). ⚠ : envoyée malgré un avertissement qualité sur son téléphone.</p>
          {slotsClient(bureauPhotos)}
        </section>
      )}

      {autresClient.length > 0 && (
        <div>
          <h3 className="ph">Autres pièces du client</h3>
          {slotsClient(autresClient)}
        </div>
      )}

      {!phases && photos.some((p) => p.step_key.startsWith('ck_')) && (
        <div>
          <h3 className="ph">Photos des contrôles</h3>
          <div className="card"><div className="thumbs">{photos.filter((p) => p.step_key.startsWith('ck_')).map((p) => (
            <button key={p.id} className="thumb" title={p.step_label} onClick={() => { setOpen(p); setCheck('') }}>
              {urls[p.path_stamped] ? <img src={vignettes[p.path_stamped] ?? urls[p.path_stamped]} onError={srcRepli(urls[p.path_stamped])} loading="lazy" decoding="async" alt={p.step_label} /> : <span>…</span>}</button>))}</div></div>
        </div>
      )}

      {shotErr && <p className="error" role="alert">{shotErr}</p>}

      {open && (
        <div className="overlay" onClick={() => setOpen(null)}><div className="sheet" onClick={(e) => e.stopPropagation()}>
          <button className="close" onClick={() => setOpen(null)}>✕</button>
          <h2>{open.step_label}</h2>
          {urls[open.path_stamped] && <img className="full" src={urls[open.path_stamped]} alt={open.step_label} />}
          <div className="kv"><span>Heure appareil (capture)</span>{dateTimeFR(open.device_time)}</div>
          <div className="kv"><span>Heure serveur (synchro)</span>{dateTimeFR(open.server_time)}</div>
          <div className="kv"><span>GPS</span>{open.lat != null ? `${open.lat.toFixed(5)}, ${open.lng?.toFixed(5)} (±${Math.round(open.accuracy ?? 0)} m)` : 'Indisponible'}</div>
          <div className="kv"><span>Origine du GPS</span>{open.gps_indisponible || open.lat == null ? 'GPS non disponible' : open.gps_source === 'exif' ? 'EXIF de l’image' : 'Navigateur'}</div>
          <div className="kv"><span>Capture</span>{open.capture_mode === 'galerie' ? 'Galerie' : 'Appareil photo'}{open.phase ? ` · ${open.phase}` : ''}</div>
          {qualiteWarning(open.qualite) && <div className="kv"><span>Qualité (téléphone du client)</span>⚠ {qualiteWarning(open.qualite)}</div>}
          <div className="kv"><span>Navigateur / appareil</span>{open.user_agent || '—'}</div>
          <div className="kv"><span>Plaque · Dossier</span>{open.plaque} · {open.numero}</div>
          <div className="kv"><span>SHA-256 (original)</span><code className="hash">{open.sha256}</code></div>
          <div className="actions">
            <button className="btn" onClick={async () => { setCheck('Vérification…'); setCheck((await verifyHash(open)) ? '✅ Empreinte conforme au fichier stocké' : '❌ Empreinte différente (ou hors ligne)') }}>Vérifier l'empreinte</button>
            {isAdmin && <button className="btn danger" onClick={async () => { if (confirm('Supprimer cette photo ? Action tracée dans l’historique.')) { await adminDeletePhoto(open); setOpen(null); await load(); onChange() } }}>Supprimer</button>}
          </div>
          {check && <p>{check}</p>}
        </div></div>
      )}
    </div>
  )
}
