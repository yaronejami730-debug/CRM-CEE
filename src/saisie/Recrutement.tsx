import { useCallback, useEffect, useMemo, useState } from 'react'
import { DateHeureChamp } from '../ui/DateChamp'

// 10/12/2026 (SQL 150, demande du propriétaire) : les leads de RECRUTEMENT (candidats techniciens / poseurs), séparés des leads clients.
// Ils arrivent de la campagne recrutement LeadGold. Étapes simples : à appeler → appelé / NRP → entretien → retenu / pas retenu.
// Retenu → « Créer sa fiche technicien » (Équipe, « En attente ») ; le lien de l'app part ensuite depuis le CRM.

export interface Candidat {
  id: string; contact_prenom: string | null; contact_nom: string | null; telephone: string | null; email: string | null; ville: string | null; code_postal: string | null
  dommage: string | null; notes: string | null; etat: string | null; etat_at: string | null; commentaire: string | null; entretien_at: string | null
  candidat_contact_id: string | null; demande_at: string | null; created_at: string
}
const ETATS: { v: string; l: string; c: string }[] = [
  { v: 'nouveau', l: 'À appeler', c: '#C8401E' }, { v: 'appele', l: 'Appelé', c: '#2563EB' }, { v: 'nrp1', l: 'NRP 1', c: '#78716C' }, { v: 'nrp2', l: 'NRP 2', c: '#78716C' },
  { v: 'nrp3', l: 'NRP 3', c: '#78716C' }, { v: 'entretien', l: 'Entretien prévu', c: '#B45309' }, { v: 'retenu', l: 'Retenu', c: '#15803D' }, { v: 'pas_retenu', l: 'Pas retenu', c: '#57534E' },
]
const FILTRES = [{ v: 'actifs', l: 'En cours' }, { v: 'nouveau', l: 'À appeler' }, { v: 'entretien', l: 'Entretiens' }, { v: 'retenu', l: 'Retenus' }, { v: 'pas_retenu', l: 'Pas retenus' }, { v: 'tous', l: 'Tous' }]
const nom = (c: Candidat) => [c.contact_prenom, c.contact_nom].filter(Boolean).join(' ') || c.telephone || c.email || 'Candidat'
const le = (iso: string) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)).replace(':', ' h ')
const versLocal = (iso: string | null) => { if (!iso) return ''; const d = new Date(iso), p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}` }

export default function Recrutement({ appel }: { appel: <T>(body: Record<string, unknown>) => Promise<T> }) {
  const [liste, setListe] = useState<Candidat[] | null>(null), [err, setErr] = useState(''), [filtre, setFiltre] = useState('actifs'), [ouvert, setOuvert] = useState('')
  const charger = useCallback(() => appel<{ candidats: Candidat[] }>({ action: 'candidats' }).then((r) => { setListe(r.candidats); setErr('') }).catch((e: Error) => setErr(e.message)), [appel])
  useEffect(() => { void charger(); const t = setInterval(() => { if (!document.hidden) void charger() }, 30_000); return () => clearInterval(t) }, [charger])
  const vus = useMemo(() => (liste ?? []).filter((c) => {
    const e = c.etat ?? 'nouveau'
    return filtre === 'tous' ? true : filtre === 'actifs' ? !['retenu', 'pas_retenu'].includes(e) : e === filtre
  }), [liste, filtre])
  const n = (v: string) => (liste ?? []).filter((c) => (v === 'actifs' ? !['retenu', 'pas_retenu'].includes(c.etat ?? 'nouveau') : v === 'tous' ? true : (c.etat ?? 'nouveau') === v)).length

  return (
    <div className="card step-card recru">
      <h1>👷 Recrutement</h1>
      <p className="muted">Les candidats (techniciens, poseurs) de la campagne recrutement. Séparés des leads clients : rien n’est mélangé.</p>
      <div className="recru-filtres" role="tablist">
        {FILTRES.map((f) => <button key={f.v} type="button" role="tab" aria-selected={filtre === f.v} className={`sx-filtre${filtre === f.v ? ' actif' : ''}`} onClick={() => setFiltre(f.v)}>{f.l} <b>{n(f.v)}</b></button>)}
      </div>
      {err && <p className="error" role="alert">{err}</p>}
      {liste === null && !err && <p className="muted">Chargement…</p>}
      {liste && vus.length === 0 && <p className="muted">Aucun candidat ici pour l’instant.</p>}
      <div className="recru-liste">
        {vus.map((c) => <CarteCandidat key={c.id} c={c} ouvert={ouvert === c.id} basculer={() => setOuvert((o) => (o === c.id ? '' : c.id))} appel={appel} recharger={charger} />)}
      </div>
    </div>
  )
}

function CarteCandidat({ c, ouvert, basculer, appel, recharger }: { c: Candidat; ouvert: boolean; basculer: () => void; appel: <T>(body: Record<string, unknown>) => Promise<T>; recharger: () => Promise<unknown> }) {
  const [com, setCom] = useState(c.commentaire ?? ''), [ent, setEnt] = useState(versLocal(c.entretien_at)), [busy, setBusy] = useState(''), [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)
  const e = ETATS.find((x) => x.v === (c.etat ?? 'nouveau')) ?? ETATS[0]!
  const tel = (c.telephone ?? '').replace(/[^\d+]/g, '')
  async function go(cle: string, body: Record<string, unknown>, t: string) {
    setBusy(cle); setMsg(null)
    try { await appel({ ...body, id: c.id }); setMsg({ ok: true, t }); await recharger() } catch (er) { setMsg({ ok: false, t: (er as Error).message }) }
    setBusy('')
  }
  return (
    <div className="recru-c">
      <button type="button" className="recru-tete" onClick={basculer} aria-expanded={ouvert}>
        <span><b>{nom(c)}</b><small>{[c.ville || c.code_postal, `reçu le ${le(c.demande_at ?? c.created_at)}`].filter(Boolean).join(' · ')}</small></span>
        <span className="recru-etat" style={{ background: e.c }}>{e.l}</span>
      </button>
      {c.entretien_at && <p className="recru-ent">📅 Entretien : {le(c.entretien_at)}</p>}
      {ouvert && <div className="recru-corps">
        {tel && <a className="btn primary" href={`tel:${tel}`} onClick={() => { if ((c.etat ?? 'nouveau') === 'nouveau') void appel({ action: 'candidat', id: c.id, etat: 'appele' }).then(recharger).catch(() => undefined) }}>📞 Appeler {c.telephone}</a>}
        {c.email && <p className="small">✉️ <a href={`mailto:${c.email}`}>{c.email}</a></p>}
        {(c.dommage || c.notes) && <p className="recru-notes">{[c.dommage, c.notes].filter(Boolean).join('\n')}</p>}
        <div className="recru-etats">{ETATS.map((x) => <button key={x.v} type="button" className={`chip${(c.etat ?? 'nouveau') === x.v ? ' on' : ''}`} disabled={!!busy}
          onClick={() => void go(`e-${x.v}`, { action: 'candidat', etat: x.v, ...(x.v === 'entretien' && ent ? { entretien_at: new Date(ent).toISOString() } : {}) }, `Étape : ${x.l}.`)}>{x.l}</button>)}</div>
        <label className="recru-champ">Date de l’entretien<DateHeureChamp step={900} value={ent} onChange={(v) => setEnt(v)} /></label>
        {ent && <button type="button" className="btn ghost small" disabled={!!busy} onClick={() => void go('ent', { action: 'candidat', etat: 'entretien', entretien_at: new Date(ent).toISOString() }, 'Entretien noté.')}>📅 Noter l’entretien</button>}
        <label className="recru-champ">Commentaire<textarea rows={3} maxLength={1000} value={com} placeholder="Expérience, véhicule, zone, disponibilités…" onChange={(ev) => setCom(ev.target.value)} /></label>
        <button type="button" className="btn ghost small" disabled={!!busy || com === (c.commentaire ?? '')} onClick={() => void go('com', { action: 'candidat', commentaire: com }, 'Commentaire enregistré.')}>Enregistrer le commentaire</button>
        {(c.etat === 'retenu' || c.candidat_contact_id) && (c.candidat_contact_id
          ? <p className="okmsg small">✓ Fiche technicien créée (Équipe, « En attente »). Envoyez-lui son lien d’app depuis le CRM.</p>
          : <button type="button" className="btn primary" disabled={!!busy} onClick={() => void go('tech', { action: 'candidat_tech' }, 'Fiche technicien créée dans Équipe (« En attente »).')}>👷 Créer sa fiche technicien</button>)}
        {msg && <p className={msg.ok ? 'okmsg small' : 'error'} role="status">{msg.t}</p>}
      </div>}
    </div>
  )
}
