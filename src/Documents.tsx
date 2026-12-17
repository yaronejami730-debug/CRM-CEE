import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'
import DateChamp from './ui/DateChamp'

const DOC_TYPES = ['Kbis', 'RC Pro', 'Contrat', 'Autre'] as const
type DocType = (typeof DOC_TYPES)[number]
interface Doc { id: string; type: DocType; nom_fichier: string; chemin: string; date_expiration: string | null; created_at: string }

const fmt = (d: string) => new Date(d).toLocaleDateString('fr-FR')
function expiry(d: string | null) {
  if (!d) return null
  const days = Math.ceil((new Date(d).getTime() - Date.now()) / 86400000)
  if (days < 0) return { cls: 'exp-bad', txt: `Expiré le ${fmt(d)}` }
  if (days <= 30) return { cls: 'exp-warn', txt: `Expire dans ${days} j (${fmt(d)})` }
  return { cls: 'exp-ok', txt: `Valide jusqu'au ${fmt(d)}` }
}

export default function Documents({ contactId }: { contactId: string }) {
  const [docs, setDocs] = useState<Doc[]>([])
  const [type, setType] = useState<DocType>('Kbis')
  const [exp, setExp] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('documents').select('*').eq('contact_id', contactId).order('created_at', { ascending: false })
    if (error) setErr('Documents indisponibles.')
    else setDocs(data as Doc[])
  }, [contactId])
  useEffect(() => { load() }, [load])

  async function upload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setBusy(true); setErr('')
    const safe = file.name.replace(/[^\w.\-]+/g, '_')
    const path = `${contactId}/${Date.now()}_${safe}`
    const up = await supabase.storage.from('documents').upload(path, file)
    if (up.error) { setErr(`Échec de l'envoi : ${up.error.message}`); setBusy(false); return }
    const ins = await supabase.from('documents').insert({ contact_id: contactId, type, nom_fichier: file.name, chemin: path, date_expiration: exp || null })
    if (ins.error) { await supabase.storage.from('documents').remove([path]); setErr("Échec de l'enregistrement.") }
    else setExp('')
    setBusy(false)
    load()
  }

  async function open(d: Doc) {
    const { data } = await supabase.storage.from('documents').createSignedUrl(d.chemin, 60)
    if (data?.signedUrl) window.open(data.signedUrl, '_blank', 'noopener')
    else setErr('Ouverture impossible.')
  }

  async function remove(d: Doc) {
    if (!confirm(`Supprimer « ${d.nom_fichier} » ?`)) return
    await supabase.storage.from('documents').remove([d.chemin])
    await supabase.from('documents').delete().eq('id', d.id)
    load()
  }

  return (
    <section className="docs">
      <h3>Documents</h3>
      {docs.length === 0 && <p className="muted">Aucun document.</p>}
      {docs.map((d) => {
        const e = expiry(d.date_expiration)
        return (
          <div key={d.id} className="doc">
            <div className="doc-main" onClick={() => open(d)}>
              <span className="badge doc-type">{d.type}</span>
              <span className="doc-name">{d.nom_fichier}</span>
              {e && <span className={`exp ${e.cls}`}>{e.txt}</span>}
            </div>
            <button className="link-del" onClick={() => remove(d)} aria-label="Supprimer">✕</button>
          </div>
        )
      })}
      <div className="doc-add">
        <select value={type} onChange={(e) => setType(e.target.value as DocType)}>
          {DOC_TYPES.map((t) => <option key={t}>{t}</option>)}
        </select>
        <DateChamp value={exp} onChange={(v) => setExp(v)} title="Date d'expiration (optionnel)" />
        <label className={`btn primary file ${busy ? 'off' : ''}`}>
          {busy ? 'Envoi…' : '+ Ajouter un fichier'}
          <input type="file" hidden disabled={busy} onChange={upload} accept=".pdf,image/*,.doc,.docx" />
        </label>
      </div>
      <small className="muted">Date d'expiration optionnelle (utile pour le RC Pro).</small>
      {err && <p className="error">{err}</p>}
    </section>
  )
}
