import { useEffect, useState } from 'react'
import { supabase } from '../supabase'
import { dateTimeFR } from './types'

// « Historique des relances » (fiche › Pièces du client, 22/11/2026) : chaque envoi du lien par le bureau, chaque relance automatique
// (J+1, J+2, J+4, J+7 : e-mail, + un SMS à J+1 ; seulement s'il manque l’avis d’impôt ou l'attestation) avec son canal, et la prochaine relance prévue. Lu par historique_lien (SQL 77).
const DELAIS_J = [1, 2, 4, 7]
const CANAL: Record<string, string> = { email: 'e-mail', sms: 'SMS', 'email+sms': 'SMS + e-mail', manuel: 'à la main' }
type Ligne = { at: string; quoi: 'envoi' | 'desactive' | 'relance'; canal: string | null; etape: number | null }

export default function HistoriqueRelances({ dossierId, complet, onRelancer, onClose }: { dossierId: string; complet: boolean; onRelancer: () => void; onClose: () => void }) {
  const [lignes, setLignes] = useState<Ligne[] | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    supabase.rpc('historique_lien', { p_dossier: dossierId }).then(({ data, error }) => {
      if (error) { setErr('Historique indisponible (connexion, ou SQL 77 pas encore appliqué).'); setLignes([]) } else setLignes((data ?? []) as Ligne[])
    })
  }, [dossierId])

  // Prochaine relance : comptée depuis le dernier envoi du lien par le bureau, première étape pas encore faite
  const dernierEnvoi = (lignes ?? []).find((l) => l.quoi === 'envoi')
  const faites = new Set((lignes ?? []).filter((l) => l.quoi === 'relance' && dernierEnvoi && l.at >= dernierEnvoi.at).map((l) => l.etape))
  const prochaine = !complet && dernierEnvoi ? DELAIS_J.map((j, i) => ({ etape: i + 1, j, at: new Date(new Date(dernierEnvoi.at).getTime() + j * 86400_000) })).find((x) => !faites.has(x.etape) && x.at.getTime() > Date.now() - 3600_000) : undefined
  const texte = (l: Ligne) => l.quoi === 'envoi' ? `Lien envoyé par le bureau (${CANAL[l.canal ?? ''] ?? '—'})`
    : l.quoi === 'desactive' ? 'Ancien lien désactivé (lien régénéré)'
    : `Relance automatique ${l.etape}/4 (J+${DELAIS_J[(l.etape ?? 1) - 1]}) · ${l.canal === 'echec' ? 'échec d’envoi' : l.canal === 'saute' ? 'sautée (étape dépassée)' : l.canal === 'bureau' ? 'client non relancé (avis d’impôt et attestation déjà reçues) : bureau prévenu' : l.canal ? CANAL[l.canal] ?? l.canal : 'en cours'}`

  return (
    <div className="overlay" onClick={onClose}>
      <div className="sheet suivi-lien" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Historique des relances">
        <button className="close" onClick={onClose} aria-label="Fermer">✕</button>
        <h2>Historique des relances</h2>
        <p className="muted small">Relances automatiques du client tant qu’il manque son avis d’impôt ou son attestation : e-mail et SMS à J+1, J+2, J+4 et J+7, entre 8 h et 21 h. S’il ne manque que le reste (photos, date…), le client n’est pas relancé : vous êtes prévenus par notification.</p>
        {err && <p className="alert-o">{err}</p>}
        {complet ? <p className="okmsg">Le client a tout envoyé : plus de relance.</p>
          : prochaine ? <p className="alert-o" style={{ background: '#FAF7F5', color: 'var(--ink)', borderLeftColor: 'var(--marine-2)' }}>Prochaine relance automatique : <b>{prochaine.etape}/4 (J+{prochaine.j})</b>, à partir du {dateTimeFR(prochaine.at.toISOString())}{' · e-mail + SMS'}.</p>
          : dernierEnvoi ? <p className="muted small">Plus de relance automatique prévue : relance le client toi-même.</p> : null}
        <button type="button" className="btn primary" onClick={() => { onRelancer(); onClose() }}>Relancer maintenant (SMS + e-mail, même lien)</button>
        {lignes === null ? <p className="muted">Chargement…</p> : lignes.length === 0 ? <p className="muted">Aucun envoi pour l’instant.</p> : (
          <ol className="suivi-fil">{lignes.map((l, i) => (
            <li key={i} className={l.canal === 'echec' ? 'alerte' : l.quoi === 'relance' ? '' : 'ok'}>
              <span className="suivi-ico" aria-hidden="true">{l.quoi === 'relance' ? '🔔' : l.quoi === 'envoi' ? '📤' : '⛔'}</span>
              <div><b>{texte(l)}</b><span className="muted small">{dateTimeFR(l.at)}</span></div></li>))}
          </ol>)}
      </div>
    </div>
  )
}
