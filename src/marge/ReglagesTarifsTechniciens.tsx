import { useEffect, useState } from 'react'
import { supabase } from '../supabase'
import type { TarifTechnicien } from './tarif-technicien'

// Réglages › Rentabilité › Tarifs des techniciens (10/12/2026, demande du propriétaire) : le contrat de CHAQUE technicien
// (table tarifs_technicien, SQL 153). L'onglet Marge du dossier s'en sert pour remplir tout seul le coût du technicien
// selon le vitrage (pare-brise, avis 5 étoiles, vitre latérale, lunette, toit) et plafonner la colle. Montants HT nets.
// Case vide = non renseigné dans le contrat : la marge le signale et prend le coût par défaut. Administrateur seulement.
interface Tech { id: string; nom: string | null; prenom: string | null; entreprise: string | null; type: string }
type Cle = 'pare_brise' | 'pare_brise_avis5' | 'vitre_laterale' | 'lunette_arriere' | 'toit' | 'colle_plafond'
const COLONNES: [Cle, string][] = [
  ['pare_brise', 'Pare-brise'], ['pare_brise_avis5', 'Pare-brise avec avis 5 étoiles'], ['vitre_laterale', 'Vitre latérale / déflecteur / custode'],
  ['lunette_arriere', 'Lunette arrière'], ['toit', 'Toit vitré'], ['colle_plafond', 'Colle : plafond par pose'],
]
const VIDE = (contact_id: string): TarifTechnicien => ({ contact_id, pare_brise: null, pare_brise_avis5: null, vitre_laterale: null, lunette_arriere: null, toit: null, colle_plafond: null, sans_tva: true, idf_seulement: true, note: null })
const lire = (s: string): number | null => { const t = s.replace(/\s/g, '').replace(',', '.'); if (!t) return null; const n = Number(t); return Number.isFinite(n) && n >= 0 ? n : null }
const ecrire = (n: number | null) => (n == null ? '' : String(n).replace('.', ','))

export default function ReglagesTarifsTechniciens() {
  const [techs, setTechs] = useState<Tech[] | null>(null), [tarifs, setTarifs] = useState<Record<string, TarifTechnicien>>({})
  const [ouvert, setOuvert] = useState<string | null>(null), [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null), [busy, setBusy] = useState(false)
  useEffect(() => {
    void Promise.all([
      supabase.from('contacts').select('id,nom,prenom,entreprise,type').in('type', ['Technicien', 'Partenaire technicien', 'Partenaire']).order('nom'),
      supabase.from('tarifs_technicien').select('*'),
    ]).then(([c, t]) => {
      setTechs((c.data ?? []) as Tech[])
      setTarifs(Object.fromEntries(((t.data ?? []) as TarifTechnicien[]).map((x) => [x.contact_id, x])))
      if (t.error) setMsg({ ok: false, t: 'Tarifs des techniciens indisponibles (migration 153 pas encore appliquée ?).' })
    })
  }, [])
  if (!techs) return <section className="mg-bloc"><h3>Tarifs des techniciens</h3><p className="muted">Chargement…</p></section>
  const nom = (x: Tech) => x.entreprise || [x.prenom, x.nom].filter(Boolean).join(' ') || 'Technicien'
  const maj = (id: string, p: Partial<TarifTechnicien>) => { setMsg(null); setTarifs({ ...tarifs, [id]: { ...(tarifs[id] ?? VIDE(id)), ...p } }) }

  async function enregistrer(id: string) {
    setBusy(true); setMsg(null)
    const t = tarifs[id] ?? VIDE(id)
    const { error } = await supabase.from('tarifs_technicien').upsert({ ...t, contact_id: id, updated_at: new Date().toISOString() })
    setBusy(false)
    setMsg(error ? { ok: false, t: 'Enregistrement impossible. Réessayez.' } : { ok: true, t: 'Tarif enregistré ✓' })
  }

  return (
    <section className="mg-bloc">
      <h3>Tarifs des techniciens <span className="muted small">(contrat de chacun, HT net)</span></h3>
      <p className="muted small">L’onglet Marge du dossier prend le prix du contrat selon le vitrage. Case vide = non prévu au contrat (à compléter) : la marge le signale.</p>
      {techs.length === 0 && <p className="muted">Aucun technicien dans les contacts.</p>}
      {techs.map((x) => {
        const t = tarifs[x.id], o = ouvert === x.id
        return (
          <div key={x.id} className="mg-q">
            <button type="button" className="mg-lien" onClick={() => setOuvert(o ? null : x.id)}>{o ? '▾' : '▸'} {nom(x)} <span className="muted small">{t ? `· pare-brise ${t.pare_brise == null ? '—' : `${ecrire(t.pare_brise)} €`} · latérale ${t.vitre_laterale == null ? '—' : `${ecrire(t.vitre_laterale)} €`}` : '· pas de contrat enregistré'}</span></button>
            {o && <>
              <div className="mg-grille">
                {COLONNES.map(([k, l]) => (
                  <label key={k} className="mg-champ"><span>{l}</span>
                    <span className="mg-saisie"><input defaultValue={ecrire(t?.[k] ?? null)} inputMode="decimal" placeholder="non renseigné" onChange={(e) => maj(x.id, { [k]: lire(e.target.value) })} onFocus={(e) => e.target.select()} /><b className="mg-u">HT</b></span>
                  </label>))}
              </div>
              <label className="mg-case"><input type="checkbox" checked={t?.sans_tva ?? true} onChange={(e) => maj(x.id, { sans_tva: e.target.checked })} /> Sans TVA (entreprise individuelle, « TVA non applicable, art. 293 B ») : le prix payé est le coût</label>
              <label className="mg-case"><input type="checkbox" checked={t?.idf_seulement ?? true} onChange={(e) => maj(x.id, { idf_seulement: e.target.checked })} /> Prix valables en Île-de-France (ailleurs : prix convenu à part, la marge le signale)</label>
              <label className="mg-champ"><span>Note</span><textarea rows={2} defaultValue={t?.note ?? ''} maxLength={1000} onChange={(e) => maj(x.id, { note: e.target.value || null })} /></label>
              <button type="button" className="btn primary" disabled={busy} onClick={() => void enregistrer(x.id)}>{busy ? 'Enregistrement…' : `Enregistrer le tarif de ${nom(x)}`}</button>
            </>}
          </div>)
      })}
      {msg && <p className={msg.ok ? 'tech-ok' : 'error'} role="status">{msg.t}</p>}
    </section>
  )
}
