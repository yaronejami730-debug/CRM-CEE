import { useEffect, useState } from 'react'
import { dateTimeFR, type Dossier } from '../dossiers/types'
import { CALIBRAGE_CHOIX, type StepState } from './engine'
import { phaseOfKey, type PhotoAsk } from './itemPhoto'
import type { SavePatch } from './saveItem'
import { Help } from './consignes'

// Contrôles du technicien : gros boutons, utilisables d'une main avec des gants, fort contraste.
export interface ControlProps {
  s: StepState; d: Dossier; busy?: boolean; nom?: string
  onSave: (patch: SavePatch) => void | Promise<void>
  askPhoto: (a: PhotoAsk) => Promise<string | null>
}

export const TYPES_CONTROLE = ['ctl', 'ultrason', 'calibrage'] as const
export const CALIBRAGE_LABEL: Record<(typeof CALIBRAGE_CHOIX)[number], string> = {
  non_requis: 'Non requis', realise: 'Requis · réalisé', sous_traite: 'Requis · sous-traité', a_planifier: 'Requis · à planifier',
}

export function StepControl(p: ControlProps) {
  const t = p.s.step.type
  if (t === 'ctl') return <CtlRow {...p} />
  if (t === 'ultrason') return <UltrasonRow {...p} />
  if (t === 'calibrage') return <CalibrageRow {...p} />
  return <CheckBig {...p} />
}

const Req = ({ on }: { on?: boolean }) => (on ? <span className="req"> *</span> : null)

// Mêmes valeurs enregistrées qu'avant (ok / ko / na) ; seuls les libellés changent
const LABELS = { ok: 'Fonctionne', ko: 'Défaillant', na: 'Absent' }

/** Explication des trois réponses, affichée une fois en tête des contrôles. */
export const LegendeCtl = () => (
  <ul className="ctl-legend">
    <li><b>Fonctionne</b> : présent et en bon état.</li>
    <li><b>Défaillant</b> : présent mais pas en bon état (ne fonctionne pas, abîmé). Photo obligatoire.</li>
    <li><b>Absent</b> : la voiture n’a pas cet équipement, ou la question ne la concerne pas.</li>
  </ul>
)

// OK / KO / N.A. + commentaire + photo. KO = défaut préexistant : la photo est obligatoire (aussi vérifié par la base).
export function CtlRow({ s, d, onSave, askPhoto, busy }: ControlProps) {
  const { step, item } = s
  const res = item?.resultat ?? null
  const ouinon = step.answers === 'ouinon' || step.answers === 'okko'
  const labels = step.answers === 'okko' ? { ok: 'OK', ko: 'KO', na: 'Absent' } : ouinon ? { ok: 'Oui', ko: 'Non', na: 'Absent' } : LABELS
  const [note, setNote] = useState(item?.note ?? '')
  const [msg, setMsg] = useState('')
  useEffect(() => { setNote(item?.note ?? '') }, [item?.note])
  const ask = (required: boolean): PhotoAsk => ({ key: `ck_${step.key}`, label: `Contrôle : ${step.label}`, itemKey: step.key, phase: phaseOfKey(step.key), required })

  async function choose(r: 'ok' | 'ko' | 'na') {
    setMsg('')
    if (r === 'ko') {
      const pid = item?.photo_id ?? (await askPhoto(ask(true)))
      if (!pid) { setMsg('Une photo est obligatoire pour signaler un défaut (' + labels.ko + ').'); return }
      await onSave({ done: true, resultat: 'ko', photo_id: pid, note: note.trim() || null })
    } else await onSave({ done: true, resultat: r, photo_id: item?.photo_id ?? null, note: note.trim() || null })
  }
  async function photo() {
    const pid = await askPhoto(ask(res === 'ko'))
    if (pid && res) await onSave({ done: true, resultat: res, photo_id: pid, note: note.trim() || null })
  }
  const saveNote = () => { if (res && (note.trim() || null) !== (item?.note ?? null)) void onSave({ done: true, resultat: res, photo_id: item?.photo_id ?? null, note: note.trim() || null }) }

  return (
    <div className={`ctl-row ${res ? `r-${res}` : ''}`}>
      <div className="ctl-q">{step.label}<Req on={step.required} /></div>
      <Help stepKey={step.key} step={step} equip={d.equipements} />
      <div className="ctl-btns" role="group" aria-label={step.label}>
        {((ouinon ? ['ok', 'ko'] : ['ok', 'ko', 'na']) as ('ok' | 'ko' | 'na')[]).map((r) => (
          <button key={r} type="button" disabled={busy} className={`ctl-btn ${r} ${res === r ? 'on' : ''}`} aria-pressed={res === r} onClick={() => void choose(r)}>
            {labels[r]}</button>))}
      </div>
      {res === 'ko' && (
        <div className="ctl-more">
          <textarea rows={2} placeholder={res === 'ko' ? 'Commentaire (défaut constaté)' : 'Commentaire (facultatif)'} value={note} onChange={(e) => setNote(e.target.value)} onBlur={saveNote} />
          <button type="button" className={`btn ctl-photo ${res === 'ko' && !item?.photo_id ? 'primary' : ''}`} onClick={() => void photo()}>
            📷 {item?.photo_id ? 'Autre photo' : res === 'ko' ? 'Photo (obligatoire)' : 'Photo'}</button>
          {item?.photo_id && <span className="ctl-ok">Photo jointe ✓</span>}
        </div>
      )}
      {msg && <p className="error" role="alert">{msg}</p>}
    </div>
  )
}

// Contrôle ultrason : photo de l'écran de mesure OU attestation du technicien (case cochée + nom ; l'heure retenue est celle du serveur)
export function UltrasonRow({ s, onSave, askPhoto, busy, nom }: ControlProps) {
  const { step, item } = s
  const v = item?.value ?? {}
  const [ok, setOk] = useState(v.attestation === true)
  const [name, setName] = useState(String(v.nom ?? nom ?? ''))
  const signed = v.attestation === true && String(v.nom ?? '').trim().length >= 2
  const photo = s.done && !signed   // validé sans attestation = photo de l'écran reçue
  return (
    <div className={`ctl-row ${s.done ? 'r-ok' : ''}`}>
      <div className="ctl-q">{step.label}<Req on={step.required} /></div>
      <Help stepKey={step.key} step={step} />
      {photo && <p className="ctl-ok">Photo de l’écran de mesure reçue ✓</p>}
      {signed && <p className="ctl-ok">Attesté par {String(v.nom)} le {dateTimeFR(String(v.horodatage_serveur ?? v.horodatage ?? item?.done_at))} ✓</p>}
      {!s.done && (
        <>
          <label className="ctl-check"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} /> Contrôle ultrason conforme</label>
          <label>Nom du technicien<input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></label>
          <div className="ctl-more">
            <button type="button" className="btn primary ctl-photo" disabled={busy || !ok || name.trim().length < 2}
              onClick={() => void onSave({ done: true, value: { attestation: true, nom: name.trim(), horodatage: new Date().toISOString() } })}>Valider l’attestation</button>
            <button type="button" className="btn ctl-photo" onClick={() => void askPhoto({ key: 'ap_ultrason', label: 'Écran de mesure ultrason', guide: 'Écran de l’appareil de mesure, lisible', itemKey: step.key, phase: 'apres', required: false })}>
              📷 Photo de l’écran de mesure</button>
          </div>
        </>
      )}
    </div>
  )
}

// Calibrage ADAS : non requis / requis (réalisé, sous-traité, à planifier). « À planifier » n'empêche pas de clore l'intervention du technicien.
export function CalibrageRow({ s, d, onSave, busy }: ControlProps) {
  const { step, item } = s
  const cur = (item?.value?.statut as string | undefined) ?? undefined
  return (
    <div className={`ctl-row ${s.done ? 'r-ok' : ''}`}>
      <div className="ctl-q">{step.label}<Req on={step.required} /></div>
      <Help stepKey={step.key} step={step} />
      {!cur && d.equipements?.camera_adas === 'oui' && <p className="muted small">Ce véhicule a une caméra ADAS.</p>}
      <div className="ctl-btns four" role="group" aria-label="Calibrage ADAS">
        {CALIBRAGE_CHOIX.map((c) => (
          <button key={c} type="button" disabled={busy} className={`ctl-btn neutral ${cur === c ? 'on' : ''}`} aria-pressed={cur === c}
            onClick={() => void onSave({ done: true, value: { statut: c } })}>{CALIBRAGE_LABEL[c]}</button>))}
      </div>
    </div>
  )
}

// Case simple (immobilisation communiquée, nettoyage…) en gros bouton
export function CheckBig({ s, onSave, busy }: ControlProps) {
  const { step, done } = s
  return (
    <div className={`ctl-row ${done ? 'r-ok' : ''}`}>
      <div className="ctl-q">{step.label}<Req on={step.required} /></div>
      <Help stepKey={step.key} step={step} />
      <button type="button" disabled={busy} className={`ctl-btn neutral wide ${done ? 'on' : ''}`} aria-pressed={done} onClick={() => void onSave({ done: !done })}>
        {done ? '✓ Fait (toucher pour annuler)' : 'Fait'}</button>
    </div>
  )
}
