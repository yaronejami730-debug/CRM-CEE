import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../supabase'
import { purgeSecureDocs } from '../lib/secureDocs'
import { dateFR, type Dossier } from '../dossiers/types'

// Même source que la purge automatique (retention-cleanup) : app_settings.retention_months, 12 mois par défaut.
const DEFAULT_MONTHS = 12
// Mêmes statuts que la purge automatique (dossiers_a_purger, SQL 35) ; les dossiers déjà purgés ne sont plus listés.
const STATUTS_PURGE = ['Clos', 'Annulé', 'Payé', 'Facturé']

export default function RgpdAdmin() {
  const [months, setMonths] = useState(DEFAULT_MONTHS)
  const [rows, setRows] = useState<Dossier[]>([])
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async (m: number) => {
    const limit = new Date(); limit.setMonth(limit.getMonth() - m)
    const { data } = await supabase.from('dossiers').select('*').in('statut', STATUTS_PURGE).is('purged_at', null).lt('statut_change_at', limit.toISOString()).order('statut_change_at')
    setRows((data as Dossier[]) ?? [])
  }, [])
  useEffect(() => {
    supabase.from('app_settings').select('value').eq('key', 'retention_months').maybeSingle().then(({ data }) => {
      const m = typeof data?.value === 'number' ? data.value : DEFAULT_MONTHS
      setMonths(m); load(m)
    })
  }, [load])

  async function saveMonths() {
    const { error } = await supabase.from('app_settings').upsert({ key: 'retention_months', value: months })
    setMsg(error ? 'Échec.' : 'Durée enregistrée.'); load(months)
  }

  // Liste TOUS les fichiers d'un dossier dans un bucket (récursif), pour ne rien laisser derrière soi
  async function listAll(bucket: string, prefix: string): Promise<string[]> {
    const out: string[] = []
    const { data, error } = await supabase.storage.from(bucket).list(prefix, { limit: 1000 })
    if (error) throw error
    for (const e of data ?? []) {
      if (e.id) out.push(`${prefix}/${e.name}`)           // fichier
      else out.push(...(await listAll(bucket, `${prefix}/${e.name}`))) // sous-dossier
    }
    return out
  }

  async function purge(d: Dossier) {
    if (!confirm(`Supprimer définitivement le dossier ${d.numero} (${d.plaque ?? 'sans plaque'}) : photos, documents, exports, données client et traces de localisation du journal ? Irréversible. La suppression sera tracée.`)) return
    setBusy(true); setMsg('')
    try {
      // 1) tous les fichiers, tous buckets : on vérifie chaque étape (jamais de dossier supprimé avec des fichiers orphelins)
      for (const bucket of ['photos', 'dossier-docs', 'exports']) {
        const paths = await listAll(bucket, d.id)
        for (let i = 0; i < paths.length; i += 100) {
          const batch = paths.slice(i, i + 100)
          const r = await supabase.storage.from(bucket).remove(batch)
          if (r.error || (r.data?.length ?? 0) !== batch.length) throw new Error(`Suppression incomplète dans « ${bucket} »`)
        }
        if ((await listAll(bucket, d.id)).length > 0) throw new Error(`Des fichiers subsistent dans « ${bucket} »`)
      }
      // 1 bis) pièces chiffrées du client (bucket réservé à la clé de service) : par la fonction secure-docs
      await purgeSecureDocs(d.id)
      // 2) le dossier (les lignes liées partent en cascade), 3) anonymisation des lignes du journal (position, détails)
      const { error } = await supabase.from('dossiers').delete().eq('id', d.id)
      if (error) throw error
      const a = await supabase.rpc('purge_audit', { p_dossier: d.id })
      if (a.error) throw a.error
      setMsg(`Dossier ${d.numero} supprimé (fichiers effacés, journal anonymisé).`); await load(months)
    } catch (e) { setMsg(`Échec : ${(e as Error).message || 'suppression interrompue'}. Rien n'est supprimé tant que tous les fichiers ne le sont pas.`) }
    setBusy(false)
  }

  return (
    <div className="app">
      <header><Link className="link" to="/reglages">← Réglages</Link><b>RGPD · conservation</b></header>
      <main className="col">
        <div className="card dform">
          <label>Durée de conservation des dossiers clos ou annulés (mois) — la purge automatique de chaque nuit utilise cette valeur<input type="number" min={1} value={months} onChange={(e) => setMonths(Math.max(1, +e.target.value || 1))} /></label>
          <p className="muted small">Par défaut 12 mois après la clôture. Vérifie tes obligations : les factures doivent en principe être conservées 10 ans. Les accès sont limités par rôle. Le journal d’audit ne garde aucune valeur saisie ; lors d’une suppression, ses lignes sont en plus anonymisées (position et détails effacés).</p>
          <button className="btn primary" onClick={saveMonths}>Enregistrer</button>
        </div>
        {msg && <p className="muted">{msg}</p>}
        <h3 className="ph">Dossiers à supprimer ({rows.length})</h3>
        {rows.length === 0 && <p className="muted">Aucun dossier clos ou annulé depuis plus de {months} mois.</p>}
        {rows.map((d) => (
          <div key={d.id} className="card doc-card"><div className="top"><div><b>{d.numero} · {d.plaque ?? 'sans plaque'}</b>
            <div className="muted small">{d.statut} le {dateFR(d.statut_change_at)} · {d.client_nom ?? '—'}</div></div>
            <button className="btn danger" disabled={busy} onClick={() => purge(d)}>Supprimer</button></div></div>
        ))}
      </main>
    </div>
  )
}
