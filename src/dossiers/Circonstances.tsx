import { useEffect, useState } from 'react'
import { verifierCirconstances } from '../../supabase/functions/_shared/circonstances-regle'

// Circonstances du sinistre (28/11/2026) : ce qui s'est passé exactement, dans les mots du client. Facultatif.
// Le bureau l'écrit ou le corrige après l'appel. Même encadré dans l'app de saisie et dans le CRM.
// 02/12/2026 : `obligatoire` (saisie) : tant qu'elles manquent, le bouton « Ajouter » clignote et l'encadré est rouge ; une vraie phrase exigée
export default function Circonstances({ texte, enregistrer, obligatoire }: { texte: string | null | undefined; enregistrer: (t: string) => Promise<void>; obligatoire?: boolean }) {
  const [edit, setEdit] = useState(false), [v, setV] = useState(texte ?? ''), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  useEffect(() => { if (!edit) setV(texte ?? '') }, [texte, edit])
  async function ok() {
    if (obligatoire) { const r = verifierCirconstances(v); if (!r.ok) { setErr(r.raison); return } }   // 02/12/2026 : vraies circonstances exigées
    setBusy(true); setErr('')
    try { await enregistrer(v.trim()); setEdit(false) } catch (e) { setErr((e as Error).message || 'Enregistrement impossible.') }
    setBusy(false)
  }
  return (
    obligatoire && !texte && !edit ? (
      // 02/12/2026 : état « à remplir » soigné (ordinateur et téléphone) : carte claire, icône, explication, un seul bouton
      <div className="circ circ-manque">
        <div className="circ-alerte">
          <span className="circ-ico" aria-hidden="true">✍️</span>
          <div className="circ-alerte-txt"><b>Circonstances du sinistre</b><span>Obligatoire avant d’envoyer le dossier. Une phrase suffit : où, quand, comment.</span></div>
          <button type="button" className="circ-cta" onClick={() => setEdit(true)}><span aria-hidden="true">＋</span> Ajouter les circonstances</button>
        </div>
        <p className="circ-exemple">Exemple : « gravillon projeté par un camion sur l’A6, impact côté conducteur ».</p>
      </div>
    ) :
    <div className={`circ${obligatoire && !texte ? ' circ-saisie' : ''}`}>
      <div className="circ-tete"><span className="muted">Circonstances{obligatoire ? ' *' : ''}</span>{!edit && <button type="button" className={`btn small${obligatoire && !texte ? ' primary clignote' : ' ghost'}`} onClick={() => setEdit(true)}>{texte ? 'Modifier' : obligatoire ? '⚠️ Ajouter les circonstances' : 'Ajouter'}</button>}</div>
      {!edit && obligatoire && texte && !verifierCirconstances(texte).ok && <p className="circ-faible" role="alert">⚠️ Circonstances insuffisantes : {(verifierCirconstances(texte) as { raison: string }).raison}</p>}
      {!edit ? <p className={texte ? 'circ-texte' : 'circ-vide'}>{texte || (obligatoire ? 'OBLIGATOIRE : pas encore renseignées. Exemple : « gravillon projeté par un camion sur l’A6, impact côté conducteur ».' : 'Pas encore renseignées (facultatif). Exemple : « gravillon projeté par un camion sur l’A6, impact côté conducteur ».')}</p> : <>
        <textarea rows={4} maxLength={2000} value={v} autoFocus disabled={busy} placeholder="Où, quand, comment : gravillon, choc, vandalisme, tempête… et ce que le client a dit." onChange={(e) => setV(e.target.value)} />
        {err && <p className="error" role="alert">{err}</p>}
        <div className="circ-actions"><button type="button" className="btn primary" disabled={busy} onClick={() => void ok()}>{busy ? 'Enregistrement…' : 'Enregistrer'}</button><button type="button" className="btn ghost" disabled={busy} onClick={() => { setEdit(false); setV(texte ?? '') }}>Annuler</button></div>
      </>}
    </div>
  )
}
