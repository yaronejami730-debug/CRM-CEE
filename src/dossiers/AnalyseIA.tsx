import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../supabase'
import { ETAPES } from '../../supabase/functions/analyse-dossier/lib'

// Haut de la fiche dossier (25/11/2026) : « Analysé par l'IA » remplace « À faire maintenant ». L'analyse ne part QUE sur le bouton
// « Analyser » (demande du propriétaire) ; la dernière analyse gardée s'affiche à l'ouverture. CRM seulement, rien n'est envoyé au client.
interface Etat { manquants: string[]; lien: boolean; technicien: string; tech: boolean; date: boolean; calibrage: string }
interface Analyse { resume: string; points?: string[]; probleme: string; action: string; etape: string; le?: string; etat?: Etat }

export default function AnalyseIA({ dossierId, etape, telephone, onChange, aller, poseFaite = false }: { dossierId: string; etape: string; telephone?: string | null; onChange: () => void; aller: (onglet: 'Infos' | 'Technicien') => void; /** 30/11/2026 : après la pose, jamais « Envoyer au technicien » */ poseFaite?: boolean }) {
  const [a, setA] = useState<Analyse | null>(null), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const analyser = useCallback(async (forcer = false) => {
    setBusy(true); setErr('')
    const { data, error } = await supabase.functions.invoke('analyse-dossier', { body: { dossier: dossierId, forcer } })
    if (error || !data?.resume) setErr('Résumé indisponible pour le moment.'); else setA(data as Analyse)
    setBusy(false)
  }, [dossierId])
  // à l'ouverture : la dernière analyse gardée (lecture seule, sans IA, gratuite)
  useEffect(() => {
    void supabase.from('dossier_analyses').select('resultat,created_at').eq('dossier_id', dossierId).maybeSingle()
      .then(({ data }) => { if (data) setA({ ...(data.resultat as Analyse), le: data.created_at as string }) })
  }, [dossierId])

  async function appliquer(cle: string) {
    setBusy(true)
    const { error } = await supabase.from('dossiers').update({ etape_bureau: cle }).eq('id', dossierId)
    if (error) setErr('Changement impossible.'); else onChange()
    setBusy(false)
  }
  // UN seul bouton, et seulement s'il y a quelque chose à faire (demande du 25/11/2026)
  const e = a?.etat, tel = (telephone ?? '').replace(/[^\d+]/g, '')
  const manque = e?.manquants?.filter((c) => c.startsWith('carte_grise') || c.startsWith('attestation')) ?? []
  const bouton: { label: string; run?: () => void; href?: string } | null = !a || !e ? null
    : !e.lien ? { label: '📨 Envoyer le lien au client', run: () => aller('Infos') }
    : manque.length && tel ? { label: `📞 Appeler le client (${manque.map((c) => (c.startsWith('carte') ? 'avis d’impôt' : 'attestation')).join(' et ')})`, href: `tel:${tel}` }
    : / à valider/.test(e.technicien) ? { label: '✅ Valider une date du technicien', run: () => aller('Technicien') }
    : !manque.length && !e.tech && !poseFaite ? { label: '🔧 Envoyer au technicien', run: () => aller('Technicien') }
    : a.etape !== etape && ETAPES[a.etape] ? { label: `Passer en « ${ETAPES[a.etape]} »`, run: () => void appliquer(a.etape) }
    : null
  return (
    <div className="ia-carte" role="status">
      <div className="ia-entete">
        <span className="ia-logo" aria-hidden="true">✦</span>
        <div className="ia-titre"><b>Résumé des messages</b><small>{a?.le ? `Résumé du ${new Date(a.le).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}` : 'Appuyez sur « Résumé »'}</small></div>
        <button type="button" className="ia-analyser" disabled={busy} onClick={() => void analyser(true)}>{busy ? <span className="ia-spin" /> : '✦'} {busy ? 'Résumé…' : 'Résumé'}</button>
      </div>
      {err && <p className="ia-err">{err}</p>}
      {a && <div className="ia-corps">
        <p className="ia-resume">{a.resume}</p>
        {!!a.points?.length && <ul className="ia-points">{a.points.map((p, i) => <li key={i}>{p}</li>)}</ul>}
        {bouton && <div className="ia-action">{bouton.href ? <a className="btn primary" href={bouton.href}>{bouton.label}</a> : <button type="button" className="btn primary" disabled={busy} onClick={bouton.run}>{bouton.label}</button>}</div>}
      </div>}
    </div>
  )
}
