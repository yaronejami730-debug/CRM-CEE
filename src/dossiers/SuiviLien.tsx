import { useEffect, useState } from 'react'
import { supabase } from '../supabase'
import { CLIENT_SLOT_LABEL } from '../contracts'
import { dateTimeFR } from './types'

// « Suivi du lien » (bouton 👁 de Pièces du client, 22/11/2026) : tout ce qui s'est passé sur le lien du client, du plus récent au plus ancien.
// Envois et désactivations (client_tokens), relances automatiques (lien_relances), et chaque action du client sur son portail
// (portal_events, SQL 74) : ouverture, étape vue, étape passée, pièce envoyée, champs remplis, choix WhatsApp, déclaration.
const ETAPE: Record<string, string> = { avis_impot: 'Avis d’impôt', taxe_fonciere: 'Taxe foncière', identite: 'Carte d’identité', date: 'Date', carte_grise: 'Avis d’impôt', assurance: 'Taxe foncière', photo_plan_large: 'Photo du pare-brise en entier', photo_gros_plan: 'Photo en gros plan', photo_interieur: 'Photo de l’intérieur', adresse: 'Adresse d’intervention', recap: 'Récapitulatif', done: 'Confirmation' }
const CHAMP: Record<string, string> = { date_sinistre: 'date du sinistre', adresse: 'adresse d’intervention', assureur: 'assurance', nom: 'nom', prenom: 'prénom', email: 'e-mail', telephone: 'téléphone', immatriculation: 'plaque', vin: 'VIN', n_contrat: 'n° de contrat' }
const CANAL: Record<string, string> = { email: 'e-mail', sms: 'SMS', 'email+sms': 'SMS + e-mail', manuel: 'à la main' }
type Ligne = { at: string; icone: string; texte: string; ton?: 'ok' | 'alerte' | 'neutre' }

export default function SuiviLien({ dossierId, onClose }: { dossierId: string; onClose: () => void }) {
  const [lignes, setLignes] = useState<Ligne[] | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    void (async () => {
      const [t, r, e] = await Promise.all([
        supabase.from('client_tokens').select('id,created_at,sent_at,sent_channel,revoked_at,expires_at').eq('dossier_id', dossierId).eq('kind', 'portail').order('created_at'),
        supabase.from('lien_relances').select('etape,canaux,tente_le').eq('dossier_id', dossierId).order('tente_le'),
        supabase.from('portal_events').select('kind,detail,created_at').eq('dossier_id', dossierId).order('created_at'),
      ])
      if (t.error) { setErr('Suivi indisponible (connexion ?).'); setLignes([]); return }
      const out: Ligne[] = []
      for (const x of (t.data ?? []) as { created_at: string; sent_at: string | null; sent_channel: string | null; revoked_at: string | null; expires_at: string }[]) {
        out.push({ at: x.sent_at ?? x.created_at, icone: '📤', texte: x.sent_at ? `Lien envoyé au client (${CANAL[x.sent_channel ?? ''] ?? '—'})` : 'Lien créé (pas envoyé)', ton: 'neutre' })
        if (x.revoked_at) out.push({ at: x.revoked_at, icone: '⛔', texte: 'Ce lien a été désactivé (remplacé par un nouveau ou révoqué)', ton: 'neutre' })
      }
      for (const x of (r.data ?? []) as { etape: number; canaux: string | null; tente_le: string }[]) {
        out.push({ at: x.tente_le, icone: '🔔', texte: x.canaux === 'echec' ? 'Relance automatique : échec d’envoi' : x.canaux === 'saute' ? 'Relance automatique sautée' : `Relance automatique envoyée (${CANAL[x.canaux ?? ''] ?? 'en cours'})`, ton: x.canaux === 'echec' ? 'alerte' : 'neutre' })
      }
      const ev = (e.data ?? []) as { kind: string; detail: string | null; created_at: string }[]
      let derniereOuverture = 0
      for (const x of ev) {
        const d = x.detail ?? ''
        if (x.kind === 'ouverture') {
          const t0 = new Date(x.created_at).getTime()
          if (t0 - derniereOuverture < 5 * 60_000) continue   // rechargements rapprochés : une seule ouverture
          derniereOuverture = t0
          out.push({ at: x.created_at, icone: '👁', texte: 'Le client a ouvert son lien' })
        } else if (x.kind === 'etape') {
          if (d === 'done') continue
          out.push({ at: x.created_at, icone: '➡️', texte: `A vu l’étape « ${ETAPE[d] ?? d} »` })
        } else if (x.kind === 'passe') out.push({ at: x.created_at, icone: '⏭', texte: `A passé « ${ETAPE[d] ?? d} » (plus tard)`, ton: 'alerte' })
        else if (x.kind === 'photo') out.push({ at: x.created_at, icone: '📎', texte: `A envoyé : ${CLIENT_SLOT_LABEL[d as keyof typeof CLIENT_SLOT_LABEL] ?? d}`, ton: 'ok' })
        else if (x.kind === 'saisie') out.push({ at: x.created_at, icone: '✏️', texte: `A rempli : ${d.split(',').filter(Boolean).map((k) => CHAMP[k] ?? k).join(', ')}`, ton: 'ok' })
        else if (x.kind === 'whatsapp') out.push({ at: x.created_at, icone: '💬', texte: `A choisi d’envoyer « ${ETAPE[d] ?? d} » par WhatsApp ([numéro à compléter]) : à vérifier sur le WhatsApp pro`, ton: 'alerte' })
        else if (x.kind === 'declaration') out.push({ at: x.created_at, icone: '✅', texte: 'A validé sa déclaration', ton: 'ok' })
      }
      out.sort((a, b) => b.at.localeCompare(a.at))
      setLignes(out)
      if (e.error) setErr('Le détail des actions du client n’est pas encore disponible (SQL 74 à appliquer).')
    })()
  }, [dossierId])

  const passes = (lignes ?? []).filter((l) => l.icone === '⏭' || l.icone === '💬')
  return (
    <div className="overlay" onClick={onClose}>
      <div className="sheet suivi-lien" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Suivi du lien">
        <button className="close" onClick={onClose} aria-label="Fermer">✕</button>
        <h2>Suivi du lien</h2>
        {err && <p className="alert-o">{err}</p>}
        {passes.length > 0 && <p className="muted small">Passé ou envoyé par WhatsApp : {[...new Set(passes.map((p) => p.texte.match(/« (.+?) »/)?.[1]).filter(Boolean))].join(', ')}.</p>}
        {lignes === null ? <p className="muted">Chargement…</p> : lignes.length === 0 ? <p className="muted">Rien pour l’instant : le lien n’a pas encore été envoyé.</p> : (
          <ol className="suivi-fil">{lignes.map((l, i) => (
            <li key={i} className={l.ton ?? ''}><span className="suivi-ico" aria-hidden="true">{l.icone}</span><div><b>{l.texte}</b><span className="muted small">{dateTimeFR(l.at)}</span></div></li>))}
          </ol>)}
      </div>
    </div>
  )
}
