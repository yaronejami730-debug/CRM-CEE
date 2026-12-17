import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../supabase'
import { getFix } from '../lib/geo'
import { sha256Hex } from '../lib/hash'
import { uuid } from '../lib/uuid'
import { describeLoadError } from '../offline/cache'
import { enqueue, nextSeq, type DocOp, type PhotoOp } from '../offline/outbox'
import { useOutbox, useOutboxVersion } from '../offline/hooks'
import { enqueuePhoto, signedUrls } from '../dossiers/photoService'
import { capturedFromFile, pickPhoto } from '../dossiers/capture'
import { CAL_STEPS, type PhotoStep } from '../dossiers/photoSteps'
import { EQUIPEMENTS, EQUIP_LABEL, dateTimeFR, type Dossier } from '../dossiers/types'
import Plate from '../ui/Plate'
import { Camera, Check, Clock, FileUp, X } from '../ui/icons'
import MessagesRepli from '../dossiers/MessagesRepli'
import { qCalDossiers, qCalPhotos, qCalReports, type CalDossier } from './data'

export default function CalibreurDossier() {
  const { id } = useParams()
  const [d, setD] = useState<CalDossier | null>(null)
  const [photos, setPhotos] = useState<Awaited<ReturnType<typeof qCalPhotos>>>([])
  const [urls, setUrls] = useState<Record<string, string>>({})
  const [reports, setReports] = useState<Awaited<ReturnType<typeof qCalReports>>>([])
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState(false)
  const [note, setNote] = useState('')
  const [conforme, setConforme] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const ver = useOutboxVersion()
  const ops = useOutbox()
  const pendDocs = ops.filter((o): o is DocOp => o.type === 'doc' && o.dossierId === id)
  const pendPhotos = useMemo(() => ops.filter((o): o is PhotoOp => o.type === 'photo' && o.dossierId === id), [ops, id])

  const load = useCallback(async () => {
    try {
      const all = await qCalDossiers(); setD(all.find((x) => x.id === id) ?? null)
      const p = await qCalPhotos(id!); setPhotos(p); setUrls(await signedUrls(p.map((x) => x.path)))
      setReports(await qCalReports(id!))
    } catch (e) { setErr(describeLoadError(e, 'Chargement du dossier')) }
  }, [id])
  useEffect(() => { load() }, [load, ver])

  // Pièce minimale pour réutiliser la capture photo (le calibreur ne connaît ni le numéro de dossier ni le client)
  const asDossier = useMemo(() => (d ? ({ id: d.id, plaque: d.plaque, numero: '—' } as unknown as Dossier) : null), [d])

  async function shoot(s: PhotoStep) {
    const file = await pickPhoto(false)
    if (!file || !asDossier) return
    try { setErr(''); await enqueuePhoto(asDossier, s, await capturedFromFile(file, false)) }
    catch (e) { setErr((e as Error).message || 'Photo non enregistrée. Reprends-la.') }
  }

  async function answer(result: 'calibre' | 'non_calibre', why?: string) {
    if (!navigator.onLine) return setErr('Connexion requise pour envoyer ta réponse.')
    setBusy(true); setErr('')
    const fix = await getFix(2500)
    const { error } = await supabase.rpc('set_calibration', { p_dossier: id, p_result: result, p_note: why ?? null, p_lat: fix?.lat ?? null, p_lng: fix?.lng ?? null, p_acc: fix?.accuracy ?? null, p_conforme: result === 'calibre' ? conforme : false })
    setBusy(false)
    if (error) return setErr(describeLoadError(error, 'Envoi de la réponse'))
    setAsking(false); setNote(''); await load()
  }

  async function uploadReport(f: File) {
    setBusy(true); setErr('')
    try {
      const fix = await getFix(3000)
      await enqueue({ type: 'doc', id: uuid(), seq: nextSeq(), dossierId: id!, attempts: 0, blob: f, sha256: await sha256Hex(f),
        kind: 'rapport_calibrage', label: `Rapport de calibrage — ${new Date().toLocaleDateString('fr-FR')}`, ext: (f.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, ''), fix })
    } catch (e) { setErr((e as Error).message || "Échec de l'envoi du fichier.") }
    setBusy(false)
  }
  const open = async (path: string) => {
    const { data } = await supabase.storage.from('dossier-docs').createSignedUrl(path, 600)
    if (data?.signedUrl) window.open(data.signedUrl, '_blank', 'noopener')
  }
  const equip = useMemo(() => (d ? EQUIPEMENTS.map(([k, l]) => [l, d.equipements?.[k] ?? 'verifier'] as const) : []), [d])

  if (!d) return <div className="center">{err || 'Chargement…'}</div>

  const have = (k: string) => photos.some((p) => p.step_key === k)
  const waiting = (k: string) => pendPhotos.some((p) => p.stepKey === k)
  const hasRapport = have('cal_rapport')
  const unsynced = pendPhotos.length
  const canAnswer = hasRapport && conforme && unsynced === 0 && !busy
  const done = d.calibration_status

  return (
    <div className="page">
      <header className="page-head">
        <div className="page-head-main">
          <Link className="back" to="/">← Calibrages</Link>
          <div className="title-row"><Plate value={d.plaque} size="lg" /><div><h1>{[d.marque, d.modele].filter(Boolean).join(' ') || 'Véhicule'}</h1>
            <p className="sub">{[d.finition, d.annee].filter(Boolean).join(' · ') || 'Calibrage des aides à la conduite'}</p></div></div>
        </div>
        {done && <span className={`chip ${done === 'calibre' ? 'green' : 'amber'}`}>{done === 'calibre' ? <Check size={14} /> : <X size={14} />}{done === 'calibre' ? 'Calibré' : 'Non calibré'}</span>}
      </header>

      <main className="stack">
        <MessagesRepli dossierId={d.id} />
        <section className="panel">
          <h2>Véhicule</h2>
          <dl className="facts">
            <div><dt>VIN</dt><dd className="mono">{d.vin ?? '—'}</dd></div>
            <div><dt>Référence du pare-brise posé</dt><dd>{d.ref_pare_brise ?? '—'}</dd></div>
            <div className="wide"><dt>Équipements</dt><dd className="tags">{equip.map(([l, v]) => <span key={l} className={`tag ${v === 'oui' ? 'on' : ''}`}>{l} · {EQUIP_LABEL[v]}</span>)}</dd></div>
          </dl>
        </section>

        <section className="panel">
          <h2>Tes photos</h2>
          <p className="hint">Prends-les avec l’appareil photo de l’application : date, heure et plaque y sont incrustées. La photo du rapport est obligatoire.</p>
          <ul className="steps">
            {CAL_STEPS.map((s) => {
              const mine = photos.filter((p) => p.step_key === s.key)
              const wait = pendPhotos.filter((p) => p.stepKey === s.key)
              return (
                <li key={s.key} className={`step ${have(s.key) ? 'ok' : ''}`}>
                  <div className="step-main">
                    <span className="step-dot">{have(s.key) ? <Check size={14} /> : waiting(s.key) ? <Clock size={14} /> : null}</span>
                    <div><b>{s.label}{s.required && <i className="req"> obligatoire</i>}</b><p>{s.guide}</p></div>
                    <button className={have(s.key) || waiting(s.key) ? 'btn ghost' : 'btn primary'} onClick={() => void shoot(s)}><Camera size={16} />{have(s.key) || waiting(s.key) ? 'Ajouter' : 'Photo'}</button>
                  </div>
                  {(mine.length > 0 || wait.length > 0) && (
                    <div className="thumbs">
                      {mine.map((p) => <a key={p.id} className="thumb" href={urls[p.path]} target="_blank" rel="noreferrer">{urls[p.path] ? <img src={urls[p.path]} alt={p.step_label} /> : null}</a>)}
                      {wait.map((p) => <span key={p.id} className="thumb pend" title={`Prise le ${dateTimeFR(p.deviceTime)} — en attente d’envoi`} />)}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </section>

        <section className="panel">
          <h2>Résultat du calibrage</h2>
          {done && (
            <p className="result-line"><span className={`chip ${done === 'calibre' ? 'green' : 'amber'}`}>{done === 'calibre' ? 'Calibré' : 'Non calibré'}</span>
              {d.calibration_at && <span className="muted"> {dateTimeFR(d.calibration_at)}</span>}
              {done === 'calibre' && d.calibration_conforme && <span className="muted"> · conforme aux préconisations du constructeur</span>}
              {d.calibration_note && <span className="muted"> — {d.calibration_note}</span>}</p>)}
          {!asking ? (
            <>
              <label className="check"><input type="checkbox" checked={conforme} onChange={(e) => setConforme(e.target.checked)} />
                <span>J’atteste que le calibrage a été réalisé conformément aux préconisations du constructeur.</span></label>
              {!hasRapport && <p className="hint warn">Prends d’abord la photo du rapport de calibrage.</p>}
              {unsynced > 0 && <p className="hint warn">{unsynced} photo(s) en cours d’envoi : attends la fin pour répondre.</p>}
              <div className="actions">
                <button className="btn success lg" disabled={!canAnswer} onClick={() => answer('calibre')}><Check size={18} />Calibré</button>
                <button className="btn lg" disabled={busy} onClick={() => setAsking(true)}><X size={18} />Non calibré</button>
              </div>
            </>
          ) : (
            <div className="form">
              <label>Motif (obligatoire)<textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ex. cible introuvable, véhicule non conforme…" autoFocus /></label>
              <div className="actions"><button className="btn" onClick={() => setAsking(false)}>Annuler</button>
                <button className="btn primary" disabled={busy || !note.trim()} onClick={() => answer('non_calibre', note)}>Envoyer « non calibré »</button></div>
            </div>
          )}
          {done && <p className="hint">Tu peux changer ta réponse : la dernière fait foi, toutes sont conservées dans le journal.</p>}
          {err && <p className="error" role="alert">{err}</p>}
        </section>

        <section className="panel">
          <h2>Rapport complémentaire</h2>
          <p className="hint">Facultatif : joins le fichier PDF ou la photo fournis par ton outil de calibrage.</p>
          {reports.map((r) => <div key={r.id} className="line"><div><b>{r.label}</b><p>{dateTimeFR(r.created_at)}</p></div><button className="btn ghost" onClick={() => open(r.path)}>Ouvrir</button></div>)}
          {pendDocs.map((o) => <div key={o.id} className="line"><div><b>{o.label}</b><p><Clock size={13} /> En attente d’envoi</p></div></div>)}
          <input ref={fileRef} type="file" accept="application/pdf,image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadReport(f); e.target.value = '' }} />
          <button className="btn ghost" disabled={busy} onClick={() => fileRef.current?.click()}><FileUp size={16} />Joindre un rapport</button>
        </section>
      </main>

    </div>
  )
}
