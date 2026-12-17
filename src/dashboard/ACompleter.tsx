import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../supabase'
import { ETAPES, piece } from '../../supabase/functions/analyse-dossier/lib'

// Tableau de bord (25/11/2026, SQL 96) : « Dossiers à compléter » (remplace « À surveiller »). Ce qui manque à chaque dossier,
// l’avis d’impôt et l'attestation en rouge (les seules qui bloquent), et un bouton « 🤖 Analyser » : l'IA lit l'état du dossier
// (sans donnée personnelle) et dit en une phrase où il en est, le problème, quoi faire, et l'étape qui convient. Rien n'est envoyé au client.
interface Ligne { dossier_id: string; numero: string | null; client: string | null; telephone: string | null; statut: string; etape_bureau: string; manquants: string[]; lien_envoye: boolean; jours: number }
interface Analyse { resume: string; points?: string[]; probleme: string; action: string; etape: string; le?: string }
const BLOQUANT = (c: string) => c.startsWith('carte_grise') || c.startsWith('attestation')

export default function ACompleter() {
  const [rows, setRows] = useState<Ligne[] | null>(null), [ia, setIa] = useState<Record<string, Analyse>>({})
  const [busy, setBusy] = useState(''), [err, setErr] = useState<Record<string, string>>({}), [tous, setTous] = useState(false)
  const lire = useCallback(async () => {
    const { data, error } = await supabase.rpc('dossiers_a_completer')
    if (error) { setRows([]); return }
    const l = (data ?? []) as Ligne[]
    // d'abord ceux où il manque l’avis d’impôt ou l'attestation, puis les plus anciens
    l.sort((a, b) => Number(b.manquants.some(BLOQUANT) || !b.lien_envoye) - Number(a.manquants.some(BLOQUANT) || !a.lien_envoye) || b.jours - a.jours)
    setRows(l)
    if (l.length) {
      const a = await supabase.from('dossier_analyses').select('dossier_id,resultat,created_at').in('dossier_id', l.map((x) => x.dossier_id))
      setIa(Object.fromEntries(((a.data ?? []) as { dossier_id: string; resultat: Analyse; created_at: string }[]).map((x) => [x.dossier_id, { ...x.resultat, le: x.created_at }])))
    }
  }, [])
  useEffect(() => { void lire() }, [lire])

  async function analyser(id: string) {
    setBusy(id); setErr((e) => ({ ...e, [id]: '' }))
    const { data, error } = await supabase.functions.invoke('analyse-dossier', { body: { dossier: id, forcer: true } })
    if (error || !data?.resume) setErr((e) => ({ ...e, [id]: 'Résumé indisponible. Réessayez plus tard.' }))
    else setIa((x) => ({ ...x, [id]: data as Analyse }))
    setBusy('')
  }

  if (!rows) return <section className="panel db-panel"><div className="db-tete"><h2>📂 Dossiers à compléter</h2></div><p className="muted">Chargement…</p></section>
  const vus = tous ? rows : rows.slice(0, 6)
  const initiales = (n: string | null) => (n ?? '?').split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]!.toUpperCase()).join('') || '?'
  // pièces suivies, dans l'ordre : les deux qui bloquent d'abord
  const PIECES: [string, string][] = [['carte_grise', 'Avis d’impôt'], ['attestation', 'Assurance'], ['photo', 'Photos'], ['declaration', 'Déclaration']]
  const manque = (r: Ligne, c: string) => r.manquants.some((m) => m.startsWith(c))
  return (
    <section className="panel db-panel">
      <div className="db-tete"><h2>📂 Dossiers à compléter</h2><span className="db-compte">{rows.length}</span></div>
      {rows.length === 0 && <div className="db-vide">🎉 Tous les dossiers en cours sont complets.</div>}
      <div className="ac-cartes">{vus.map((r) => {
        const a = ia[r.dossier_id], bloque = r.manquants.some(BLOQUANT) || !r.lien_envoye
        return (
          <div key={r.dossier_id} className={`ac-carte${bloque ? ' bloque' : ''}`}>
            <div className="ac-haut">
              <span className="ac-avatar">{initiales(r.client)}</span>
              <Link to={`/dossiers/${r.dossier_id}`} className="ac-qui"><b>{r.client || r.telephone || r.numero}</b><span className="muted small">{r.numero} · {ETAPES[r.etape_bureau] ?? r.etape_bureau} · il y a {r.jours} j</span></Link>
              <button type="button" className="ia-analyser petit" disabled={busy === r.dossier_id} onClick={() => void analyser(r.dossier_id)}>{busy === r.dossier_id ? <span className="ia-spin" /> : '✦'} Résumé</button>
            </div>
            {!r.lien_envoye && <div className="ac-alerte">📨 Le lien n’a pas encore été envoyé au client</div>}
            <div className="ac-pieces">{PIECES.map(([c, l]) => {
              const m = manque(r, c), rouge = m && (c === 'carte_grise' || c === 'attestation')
              return <span key={c} className={`ac-piece${m ? (rouge ? ' rouge' : ' gris') : ' ok'}`}>{m ? (rouge ? '✕' : '–') : '✓'} {l}</span>
            })}</div>
            {a && <div className="ac-ia"><span className="ia-logo mini" aria-hidden="true">✦</span><div><small className="muted">Résumé</small><p className="ia-resume">{a.resume}</p>{!!a.points?.length && <ul className="ia-points">{a.points.map((p, i) => <li key={i}>{p}</li>)}</ul>}</div></div>}
            {err[r.dossier_id] && <p className="error small">{err[r.dossier_id]}</p>}
          </div>)
      })}</div>
      {rows.length > 6 && <button type="button" className="db-lien" onClick={() => setTous(!tous)}>{tous ? 'Voir moins' : `Voir les ${rows.length - 6} autres →`}</button>}
    </section>
  )
}
