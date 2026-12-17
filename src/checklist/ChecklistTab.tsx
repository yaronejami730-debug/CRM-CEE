import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../supabase'
import { qDocRows, qItems, qPhotoRows } from '../offline/queries'
import { useOutbox, useOutboxVersion } from '../offline/hooks'
import { useAuth } from '../lib/auth'
import { dateTimeFR, type Dossier } from '../dossiers/types'
import { autoTarget } from '../dossiers/autoStatus'
import { advanceStatus } from '../dossiers/statusApi'
import { declarationTardive, evaluate, targetStatut, type CStep, type Item, type StepState } from './engine'
import { useTemplate } from './useTemplate'
import { saveItem, type SavePatch } from './saveItem'
import { StepControl, TYPES_CONTROLE, LegendeCtl } from './CtlRow'
import { useItemPhoto, type PhotoAsk } from './itemPhoto'
import { Help } from './consignes'

type DocKind = { kind: string; signed: boolean }
// Dernier état lu par dossier : en revenant sur le dossier (ou l'onglet), la checklist s'affiche remplie tout de suite, pas vide puis cochée
const LAST = new Map<string, { items: Item[]; photoRows: string[]; docRows: DocKind[] }>()

export function useChecklist(d: Dossier, opts: { technicien?: boolean } = {}) {
  const tpl = useTemplate(opts)
  const last = LAST.get(d.id)
  const [items, setItems] = useState<Item[]>(last?.items ?? [])
  const [photoRows, setPhotoRows] = useState<string[]>(last?.photoRows ?? [])
  const [docRows, setDocRows] = useState<DocKind[]>(last?.docRows ?? [])
  const [loaded, setLoaded] = useState(false)   // tout a été relu avec succès depuis l'ouverture (condition des actions automatiques)
  const [ready, setReady] = useState(!!last)    // quelque chose est affichable (dernière valeur connue ou première lecture terminée)
  const ops = useOutbox()
  const ver = useOutboxVersion()
  const load = useCallback(async () => {
    const [i, p, dd] = await Promise.allSettled([qItems(d.id), qPhotoRows(d.id), qDocRows(d.id)])
    const prev = LAST.get(d.id)
    const next = {
      items: i.status === 'fulfilled' ? i.value : prev?.items ?? [],
      photoRows: p.status === 'fulfilled' ? p.value.map((r) => r.step_key) : prev?.photoRows ?? [],
      docRows: dd.status === 'fulfilled' ? dd.value.map((r) => ({ kind: r.kind, signed: r.signed })) : prev?.docRows ?? [],
    }
    if (i.status === 'fulfilled' || p.status === 'fulfilled' || dd.status === 'fulfilled') LAST.set(d.id, next)
    if (i.status === 'fulfilled') setItems(next.items)
    if (p.status === 'fulfilled') setPhotoRows(next.photoRows)
    if (dd.status === 'fulfilled') setDocRows(next.docRows)
    setLoaded(i.status === 'fulfilled' && p.status === 'fulfilled' && dd.status === 'fulfilled')
    setReady(true)
  }, [d.id])
  useEffect(() => { load() }, [load, ver])

  // Les éléments encore en file d'attente comptent comme faits (affichage immédiat, même hors ligne)
  const { mItems, photoKeys, docKinds } = useMemo(() => {
    const map = new Map(items.map((x) => [x.step_key, x]))
    const pk = new Set(photoRows), dk = new Set<string>()
    docRows.forEach((r) => { if (r.signed || !['cession', 'ordre', 'devis'].includes(r.kind)) dk.add(r.kind) })
    for (const o of ops) {
      if (o.dossierId !== d.id) continue
      if (o.type === 'item') map.set(o.row.step_key, { ...o.row, done_by: o.row.done_by })
      else if (o.type === 'photo') pk.add(o.stepKey)
      else if (o.type === 'doc' && (o.signed || !['cession', 'ordre', 'devis'].includes(o.kind))) dk.add(o.kind)
    }
    return { mItems: [...map.values()], photoKeys: pk, docKinds: dk }
  }, [items, photoRows, docRows, ops, d.id])
  const phases = useMemo(() => evaluate(tpl, d, mItems, photoKeys, docKinds), [tpl, d, mItems, photoKeys, docKinds])
  return { tpl, phases, reload: load, loaded, ready }
}

export default function ChecklistTab({ dossier, phases, tpl, ready = true, onChange }: {
  dossier: Dossier; phases: ReturnType<typeof evaluate>; tpl: Parameters<typeof targetStatut>[0]
  /** false tant que rien n'a été lu : on affiche « Chargement… » plutôt qu'une checklist vide qui se coche ensuite */
  ready?: boolean; reload: () => Promise<void>; onChange: () => void; goTab?: (t: 'Photos' | 'Documents') => void
}) {
  const { session, isAdmin, role, profile } = useAuth()
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const tried = useRef('')

  // Avance automatique du statut quand les étapes sont validées (jamais en arrière). Chaque rôle ne demande que ce que la base lui autorise
  // (le technicien : Avant pose → Posé ; l'opérateur : suivi administratif) et un refus n'est pas rejoué en boucle.
  useEffect(() => {
    if (!ready) return
    const t = autoTarget(role, targetStatut(tpl, dossier, phases), dossier.statut)
    if (!t || !navigator.onLine) return
    const sig = `${dossier.id}:${dossier.statut}:${t}`
    if (tried.current === sig) return
    tried.current = sig
    advanceStatus(dossier.id, t).then((e) => { if (!e) onChange() })
  }, [phases, tpl, dossier, onChange, role, ready])

  async function save(step: CStep, patch: SavePatch) {
    setBusy(step.key); setErr('')
    await saveItem(dossier.id, session.user.id, step, patch)
    setBusy('')
  }
  const photo = useItemPhoto(dossier, tpl.options?.galerie)

  if (!ready) return <p className="muted">Chargement…</p>
  return (
    <div>
      {err && <p className="error">{err}</p>}
      {phases.map((ps) => (
        <section key={ps.phase.key} className={`card cl-phase ${ps.unlocked ? '' : 'locked'}`}>
          <h3>{ps.unlocked ? '' : '🔒 '}{ps.phase.title} <span className="count">{ps.done}/{ps.total}</span></h3>
          {!ps.unlocked && <p className="muted small">Termine les étapes obligatoires de la phase précédente.</p>}
          {ps.unlocked && ps.steps.some((s) => s.applicable && s.step.type === 'ctl') && <LegendeCtl />}
          {ps.unlocked && ps.steps.filter((s) => s.applicable).map((s) => (
            (TYPES_CONTROLE as readonly string[]).includes(s.step.type)
              ? <StepControl key={s.step.key} s={s} d={dossier} busy={busy === s.step.key} nom={profile.nom ?? ''} askPhoto={photo.ask} onSave={(p) => save(s.step, p)} />
              : <Row key={s.step.key} s={s} d={dossier} busy={busy === s.step.key} isAdmin={isAdmin}
                  onSave={(p) => save(s.step, p)} askPhoto={photo.ask} />
          ))}
        </section>
      ))}
      {photo.node}
    </div>
  )
}

function Row({ s, d, busy, isAdmin, onSave, askPhoto }: {
  s: StepState; d: Dossier; busy: boolean; isAdmin: boolean
  onSave: (p: { done: boolean; value?: Record<string, unknown> | null; note?: string | null }) => void
  askPhoto: (a: PhotoAsk) => Promise<string | null>
}) {
  const { step, done, item, auto, missing } = s
  const [note, setNote] = useState(item?.note ?? '')
  const late = step.alert === 'declaration_tardive' && declarationTardive(d)
  const tick = <span className={`tick ${done ? 'on' : ''}`}>{done ? '✓' : ''}</span>

  let action: React.ReactNode = null
  if (step.type === 'info') action = null
  else if (s.photos) action = null   // les photos se prennent dans la liste, sous l'étape
  else if (auto) action = null
  else if (step.type === 'check') action = (
    <button className={done ? 'btn' : 'btn primary'} disabled={busy} onClick={() => onSave({ done: !done })}>{done ? 'Annuler' : 'Fait'}</button>)
  else if (step.type === 'input') action = <span className="muted small">À renseigner dans l'onglet Infos</span>

  return (
    <div className={`cl-row ${done ? 'done' : ''}`}>
      {tick}
      <div className="cl-main">
        <div>{step.label}{step.required && <span className="req"> *</span>}</div>
        <Help stepKey={step.key} step={step} />
        {late && <div className="alert-o">⚠️ Déclaration tardive : plus de 5 jours ouvrés après le sinistre</div>}
        {!done && missing && <div className="muted small">{missing}</div>}
        {done && item && !auto && (
          <div className="muted small">{dateTimeFR(item.done_at)}{item.lat != null ? ` · ${item.lat.toFixed(4)}, ${item.lng?.toFixed(4)}` : ''}
{item.note ? ` · ${item.note}` : ''}</div>)}
        {done && auto && !s.photos && <div className="muted small">Validé automatiquement</div>}
        {s.photos && <PhotoList lines={s.photos} askPhoto={askPhoto} itemKey={step.key} />}
      </div>
      <div className="cl-act">{action}</div>
    </div>
  )
}

// Photos demandées par l'étape : chacune dit ce qu'on attend ; on la prend ici, sans quitter la checklist
function PhotoList({ lines, askPhoto }: { lines: NonNullable<StepState['photos']>; askPhoto: (a: PhotoAsk) => Promise<string | null>; itemKey: string }) {
  const todo = lines.filter((l) => l.required && !l.done).length
  return (
    <div className="photo-list">
      <p className="muted small">{todo ? `${todo} photo${todo > 1 ? 's' : ''} obligatoire${todo > 1 ? 's' : ''} à prendre` : 'Toutes les photos obligatoires sont prises ✓'}</p>
      {lines.map((l) => (
        <div key={l.key} className={`photo-line ${l.done ? 'done' : ''}`}>
          <span className={`tick ${l.done ? 'on' : ''}`}>{l.done ? '✓' : ''}</span>
          <div className="pl-main"><b>{l.n ? `${l.n}. ` : ''}{l.label}</b>{l.required ? <span className="req"> *</span> : <span className="muted small"> (facultatif)</span>}
            <div className="muted small">{l.guide}</div></div>
          <button type="button" className={l.done ? 'btn' : 'btn primary'} onClick={() => void askPhoto({ key: l.key, label: l.label, guide: l.guide, phase: l.phase, required: l.required, n: l.n, frame: l.frame })}>
            {l.done ? '＋ Autre' : '📷 Prendre'}</button>
        </div>))}
    </div>)
}
