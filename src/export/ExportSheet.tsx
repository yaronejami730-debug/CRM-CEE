import { useEffect, useState } from 'react'
import { supabase } from '../supabase'
import { useAuth } from '../lib/auth'
import { dateTimeFR, type Dossier } from '../dossiers/types'
import { useOutbox, useOnline } from '../offline/hooks'
import { buildExport, saveBlob, shareLink, type ExportResult } from './exportService'

interface ExpRow { id: string; path: string; filename: string; size: number | null; created_at: string }
const DURATIONS = [[24, '24 heures'], [72, '3 jours']] as const

export default function ExportSheet({ dossier, onClose }: { dossier: Dossier; onClose: () => void }) {
  const { isAdmin } = useAuth()
  const online = useOnline()
  const pending = useOutbox().filter((o) => o.dossierId === dossier.id).length
  const [hours, setHours] = useState<number>(24)
  const [email, setEmail] = useState('')
  const [history, setHistory] = useState(false)
  const [step, setStep] = useState('')
  const [err, setErr] = useState('')
  const [res, setRes] = useState<ExportResult | null>(null)
  const [link, setLink] = useState<{ url: string; expires: Date } | null>(null)
  const [past, setPast] = useState<ExpRow[]>([])

  const loadPast = () => supabase.from('dossier_exports').select('*').eq('dossier_id', dossier.id).order('created_at', { ascending: false }).then(({ data }) => setPast((data as ExpRow[]) ?? []))
  useEffect(() => { loadPast() }, [dossier.id])

  async function run() {
    setErr(''); setRes(null); setLink(null)
    try {
      const r = await buildExport(dossier.id, setStep, { includeHistory: isAdmin && history })
      setRes(r); setStep('')
      try { setLink(await shareLink(r.path, `${r.base}.zip`, hours)) } catch { setErr('Export créé, mais lien de partage impossible.') }
      loadPast()
    } catch (e) { setStep(''); setErr((e as Error).message || "L'export a échoué.") }
  }
  async function relink(x: ExpRow) {
    try { setLink(await shareLink(x.path, x.filename, hours)); setRes(null) } catch { setErr('Lien impossible.') }
  }
  const mail = link ? `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(`Dossier sinistre ${dossier.n_sinistre ?? ''} — ${dossier.plaque ?? 'sans plaque'}`)}&body=${encodeURIComponent(
    `Bonjour,\n\nVeuillez trouver le dossier d'intervention (sinistre ${dossier.n_sinistre ?? '—'}, véhicule ${dossier.plaque ?? 'sans plaque'}) au lien ci-dessous.\nLe lien est valable jusqu'au ${link.expires.toLocaleString('fr-FR')}.\n\n${link.url}\n\nCordialement`)}` : ''

  return (
    <div className="overlay"><div className="sheet">
      <button className="close" onClick={onClose}>✕</button>
      <h2>Exporter le dossier (PDF)</h2>
      <p className="muted small">PDF prêt à envoyer à l’assureur (client, véhicule, sinistre, résultats de la checklist, contrôle ultrason, calibrage, photos avec GPS, date, technicien et empreinte, documents signés), sans montants. Un ZIP (photos originales, documents, empreintes) est joint au lien de partage.</p>
      {!online && <p className="error">Connexion requise pour exporter.</p>}
      {pending > 0 && <p className="alert-o">⚠️ {pending} élément(s) pas encore synchronisé(s) : export impossible tant que la synchronisation n'est pas terminée.</p>}
      {isAdmin && <label className="chk"><input type="checkbox" checked={history} onChange={(e) => setHistory(e.target.checked)} /> Inclure un résumé de l’historique</label>}
      <label>Validité du lien de partage<select value={hours} onChange={(e) => setHours(+e.target.value)}>{DURATIONS.map(([h, l]) => <option key={h} value={h}>{l}</option>)}</select></label>
      <label>Email du destinataire (optionnel)<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="sinistres@assureur.fr" /></label>
      <div className="actions"><button className="btn primary" disabled={!online || !!step || pending > 0} onClick={run}>{step || 'Générer l’export'}</button></div>
      {err && <p className="error">{err}</p>}
      {res && (
        <div className="card"><b>Export prêt</b>
          <div className="actions"><button className="btn" onClick={() => saveBlob(res.pdf, `${res.base}.pdf`)}>⬇ PDF</button>
            <button className="btn" onClick={() => saveBlob(res.zip, `${res.base}.zip`)}>⬇ ZIP</button></div>
        </div>)}
      {link && (
        <div className="card"><b>Lien sécurisé</b> <span className="muted small">valable jusqu'au {link.expires.toLocaleString('fr-FR')}</span>
          <input readOnly value={link.url} onFocus={(e) => e.target.select()} />
          <div className="actions"><button className="btn" onClick={() => navigator.clipboard?.writeText(link.url)}>Copier le lien</button>
            <a className="btn primary" href={mail}>✉ Envoyer par email</a></div></div>)}
      {past.length > 0 && <>
        <h3 className="ph">Exports précédents</h3>
        {past.map((x) => (
          <div key={x.id} className="card doc-card"><div className="top"><div><b>{x.filename}</b>
            <div className="muted small">{dateTimeFR(x.created_at)}{x.size ? ` · ${(x.size / 1048576).toFixed(1)} Mo` : ''}</div></div>
            <button className="btn" disabled={!online} onClick={() => relink(x)}>Nouveau lien</button></div>
            {isAdmin && <button className="btn danger small-btn" onClick={async () => {
              if (!confirm('Supprimer cet export ? Les liens déjà envoyés cesseront de fonctionner.')) return
              await supabase.storage.from('exports').remove([x.path]); await supabase.from('dossier_exports').delete().eq('id', x.id); loadPast()
            }}>Supprimer (révoque les liens)</button>}
          </div>))}
      </>}
    </div></div>
  )
}
