import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../supabase'
import { qAudit } from '../offline/queries'
import { describeLoadError } from '../offline/cache'
import { ACTION_LABEL, auditDetails, browserLabel } from './audit'
import type { AuditEntry, Profile } from './types'

// Historique du dossier : TOUT ce qui a été fait, qui l'a fait, quand et où (journal d'audit + photos + réponses de checklist + pièces du client),
// en lecture seule (la base interdit toute modification ou suppression du journal). Super administrateur uniquement.
interface Evt { key: string; at: string; qui: string; role?: string; icone: string; ton: 'normal' | 'client' | 'statut' | 'alerte'; titre: string; detail?: string; lat?: number | null; lng?: number | null; precision?: number | null; appareil?: string }
const LAST = new Map<string, Evt[]>()
const lieux = new Map<string, string>()   // « lat,lng » arrondis → libellé (une seule recherche par endroit)

const jourTxt = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Paris' })
const heureTxt = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Europe/Paris' })
const cle = (lat: number, lng: number) => `${lat.toFixed(3)},${lng.toFixed(3)}`
const ROLE: Record<string, string> = { admin: 'Super administrateur', operateur: 'Opérateur', technicien: 'Technicien', calibreur: 'Calibreur', telepro: 'Télépro' }
// 16/12/2026 (SQL 169, fonction cadeau-iban) : attestation de remise du cadeau, preuves et IBAN (audit_log, onglet Marge, administrateur seulement).
// Gardé ici, pas dans ACTION_LABEL (audit.ts) : ACTION_LABEL sert aussi au PDF envoyé à l'assureur.
const CADEAU_AUDIT: Record<string, [string, string]> = {
  cadeau_attestation: ['🎁', 'Attestation de cadeau générée'],
  cadeau_preuve: ['🧾', 'Preuve de remise du cadeau ajoutée'],
  cadeau_joint_assurance: ['📎', 'Attestation jointe au dossier assurance'],
  cadeau_retire_assurance: ['↩️', 'Attestation retirée du dossier assurance'],
  cadeau_iban_enregistre: ['🔒', 'IBAN du client enregistré (chiffré)'],
  cadeau_iban_lu: ['👁️', 'IBAN du client affiché'],
  cadeau_iban_retire: ['🗄️', 'IBAN retiré de la base (archivé)'],
  cadeau_iban_remplace: ['🔁', 'Ancien IBAN du client archivé (remplacé)'],
}
/** Détail sûr d'une ligne cadeau : libellé de la pièce et version, jamais d'IBAN ni de montant */
function detailCadeau(d: Record<string, unknown> | null): string {
  if (!d) return ''
  const label = typeof d.label === 'string' ? d.label.slice(0, 160) : ''
  const v = typeof d.version === 'number' ? `version ${d.version}` : ''
  return label || v
}

async function lieuDe(lat: number, lng: number): Promise<string> {
  const k = cle(lat, lng)
  if (lieux.has(k)) return lieux.get(k)!
  try {
    const r = await fetch(`https://data.geopf.fr/geocodage/reverse?lon=${lng}&lat=${lat}&limit=1`)
    const p = ((await r.json()) as { features?: { properties?: { label?: string; city?: string } }[] }).features?.[0]?.properties
    const t = p?.label ?? p?.city ?? ''
    lieux.set(k, t); return t
  } catch { return '' }
}

export default function HistoryTab({ dossierId, profiles }: { dossierId: string; profiles: Profile[] }) {
  const [evts, setEvts] = useState<Evt[] | null>(LAST.get(dossierId) ?? null)
  const [err, setErr] = useState('')
  const [, setTick] = useState(0)
  const nom = (u: string | null | undefined) => (u ? profiles.find((p) => p.id === u) : undefined)

  useEffect(() => {
    let dead = false
    ;(async () => {
      const [audit, photos, items, evts] = await Promise.all([
        qAudit(dossierId),
        supabase.from('photos').select('id,step_label,user_id,server_time,lat,lng,accuracy,origine,phase').eq('dossier_id', dossierId).order('server_time'),
        supabase.from('checklist_items').select('id,step_label,done,resultat,done_by,done_at,lat,lng,accuracy').eq('dossier_id', dossierId).order('done_at'),
        // 15/12/2026 (SQL 158) : tous les événements du dossier (boutons du CRM et de la saisie, technicien, calibreur, messages, appels…)
        supabase.from('dossier_changements').select('id,quoi,avant,apres,created_at').eq('dossier_id', dossierId).order('created_at').limit(1000),
      ])
      const E: Evt[] = []
      for (const a of audit as AuditEntry[]) {
        const cad = CADEAU_AUDIT[a.action]
        const u = nom(a.user_id), det = cad ? detailCadeau(a.details) : auditDetails(a, { motif: false })
        E.push({ key: `a${a.id}`, at: a.created_at, qui: a.user_id ? u?.nom ?? 'Utilisateur inconnu' : 'Système', role: u ? ROLE[u.role] : undefined, icone: cad ? cad[0] : a.statut_apres ? '🔄' : a.action === 'statut_force' ? '⚠️' : '📝',
          ton: a.action === 'statut_force' ? 'alerte' : a.statut_apres ? 'statut' : 'normal', titre: ACTION_LABEL[a.action] ?? cad?.[1] ?? a.action,
          detail: [a.statut_avant && a.statut_apres ? `${a.statut_avant} → ${a.statut_apres}` : '', a.motif ? `Motif : ${a.motif}` : '', det || ''].filter(Boolean).join(' · ') || undefined,
          lat: a.lat, lng: a.lng, appareil: a.user_agent ? browserLabel(a.user_agent) : undefined })
      }
      for (const p of (photos.data ?? []) as { id: string; step_label: string; user_id: string | null; server_time: string; lat: number | null; lng: number | null; accuracy: number | null; origine: string | null; phase: string | null }[]) {
        const client = p.origine === 'client', u = nom(p.user_id)
        E.push({ key: `p${p.id}`, at: p.server_time, qui: client ? 'Le client' : u?.nom ?? 'Utilisateur', role: client ? undefined : u ? ROLE[u.role] : undefined, icone: '📷', ton: client ? 'client' : 'normal',
          titre: `Photo : ${p.step_label}`, detail: p.phase ? `Phase ${p.phase}` : undefined, lat: p.lat, lng: p.lng, precision: p.accuracy })
      }
      for (const i of (items.data ?? []) as { id: string; step_label: string; done: boolean; resultat: string | null; done_by: string | null; done_at: string; lat: number | null; lng: number | null; accuracy: number | null }[]) {
        const u = nom(i.done_by), r = i.resultat === 'ok' ? 'OK' : i.resultat === 'ko' ? 'KO (défaillant)' : i.resultat === 'na' ? 'sans objet' : i.done ? 'fait' : 'décoché'
        E.push({ key: `i${i.id}`, at: i.done_at, qui: u?.nom ?? 'Utilisateur', role: u ? ROLE[u.role] : undefined, icone: i.resultat === 'ko' ? '❗' : '☑️', ton: i.resultat === 'ko' ? 'alerte' : 'normal',
          titre: `Checklist : ${i.step_label}`, detail: r, lat: i.lat, lng: i.lng, precision: i.accuracy })
      }
      const QUOI: Record<string, [string, string]> = { message: ['💬', 'Message'], cession: ['✍️', 'Cession de créance'], verif_bdg: ['🛡️', 'Vérif BDG'], etape: ['🔄', 'Étape du dossier'], lien_envoye: ['🔗', 'Lien envoyé au client'], lien_ouvert: ['👀', 'Lien ouvert par le client'],
        creation: ['🆕', 'Dossier créé'], document: ['📄', 'Document'], appel: ['📞', 'Appel'], photo: ['📷', 'Photo du client'], statut: ['🔄', 'Statut'], rdv: ['📅', 'Rendez-vous'], photo_tech: ['📸', 'Photo du technicien'],
        tech_envoye: ['🛠️', 'Envoyé au technicien'], pose: ['🧰', 'Pose'], declaration: ['🗂️', 'Déclaration'], rappel: ['⏰', 'Rappel'], calibrage: ['📐', 'Calibrage'], creneaux: ['🗓️', 'Créneaux'], technicien: ['🛠️', 'Technicien'],
        cadeau: ['🎁', 'Cadeau'], whatsapp: ['🟢', 'WhatsApp'] }
      for (const c of (evts.data ?? []) as { id: number | string; quoi: string; avant: string | null; apres: string | null; created_at: string }[]) {
        const [icone, titre] = QUOI[c.quoi] ?? ['•', c.quoi]
        const qui = c.quoi === 'photo' || c.quoi === 'lien_ouvert' ? 'Le client' : c.avant && c.avant.length <= 60 && c.quoi !== 'statut' && c.quoi !== 'etape' ? c.avant : 'Système'
        E.push({ key: `c${c.id}`, at: c.created_at, qui, icone, ton: c.quoi === 'photo' || c.quoi === 'lien_ouvert' ? 'client' : c.quoi === 'statut' || c.quoi === 'etape' ? 'statut' : 'normal', titre,
          detail: (c.quoi === 'statut' || c.quoi === 'etape') && c.avant ? `${c.avant} → ${c.apres ?? ''}` : (c.apres ?? undefined)?.slice(0, 400) })
      }
      E.sort((a, b) => b.at.localeCompare(a.at))
      LAST.set(dossierId, E); if (!dead) { setEvts(E); setErr('') }
    })().catch((e) => { if (!dead && !LAST.has(dossierId)) setErr(describeLoadError(e, 'Historique')) })
    return () => { dead = true }
  }, [dossierId, profiles]) // eslint-disable-line react-hooks/exhaustive-deps

  // « Où » : l'adresse de chaque position (une seule recherche par endroit, les 60 plus récents)
  useEffect(() => {
    if (!evts) return
    let dead = false
    ;(async () => {
      for (const e of evts.slice(0, 60)) {
        if (dead) return
        if (e.lat != null && e.lng != null && !lieux.has(cle(e.lat, e.lng))) { await lieuDe(e.lat, e.lng); if (!dead) setTick((t) => t + 1) }
      }
    })()
    return () => { dead = true }
  }, [evts])

  const jours = useMemo(() => {
    const m = new Map<string, Evt[]>()
    for (const e of evts ?? []) { const j = jourTxt(e.at); if (!m.has(j)) m.set(j, []); m.get(j)!.push(e) }
    return [...m.entries()]
  }, [evts])
  if (err && !evts) return <p className="error">{err}</p>
  if (!evts) return <p className="muted">Chargement…</p>
  return (
    <div className="card">
      <p className="muted small">Tout ce qui s’est passé sur ce dossier : qui, quoi, quand et où. Journal non modifiable et non supprimable. Les valeurs saisies n’y figurent pas, seulement ce qui a changé. {evts.length} événement{evts.length > 1 ? 's' : ''}.</p>
      {evts.length === 0 ? <p className="muted">Aucune action.</p> : jours.map(([jour, liste]) => (
        <section key={jour}>
          <div className="hist-jour">{jour}</div>
          {liste.map((e) => {
            const adresse = e.lat != null && e.lng != null ? lieux.get(cle(e.lat, e.lng)) : undefined
            return (
              <div key={e.key} className="hist-ligne">
                <span className="hist-heure">{heureTxt(e.at)}</span>
                <span className={`hist-pt ${e.ton}`} aria-hidden>{e.icone}</span>
                <div>
                  <div><b>{e.titre}</b></div>
                  {e.detail && <div className="small">{e.detail}</div>}
                  <div className="hist-qui">{e.qui}{e.role ? <span className="muted small"> · {e.role}</span> : null}</div>
                  <div className="hist-lieu">
                    {e.lat != null && e.lng != null
                      ? <>📍 {adresse || 'position enregistrée'} · <a href={`https://www.openstreetmap.org/?mlat=${e.lat}&mlon=${e.lng}#map=17/${e.lat}/${e.lng}`} target="_blank" rel="noreferrer">voir sur la carte</a>{e.precision ? ` (±${Math.round(e.precision)} m)` : ''}</>
                      : <>📍 position non disponible</>}
                    {e.appareil ? ` · ${e.appareil}` : ''}
                  </div>
                </div>
              </div>)
          })}
        </section>))}
    </div>
  )
}
