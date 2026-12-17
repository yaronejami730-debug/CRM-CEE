import { useEffect, useState, type CSSProperties } from 'react'
import { useAuth } from '../lib/auth'
import { dateTimeFR } from '../dossiers/types'
import { enregistrerLecture, lireDocumentIA, type DocRow } from './docService'
import {
  CATEGORIE_LABEL, RATTACHEMENT_LABEL, corrigerRattachement, lectureValide, type LectureDocument, type Rattachement,
} from '../marge/lecture-documents'

// Sous chaque devis Réseau Glace / facture fournisseur de l'onglet Documents (10/12/2026, demande du propriétaire) :
// « Lire avec l'IA » (au clic, CRM seulement), puis le résultat lisible : lignes, montants HT, totaux ; pour une facture VSF,
// le véhicule de chaque ligne et ce qui concerne CE dossier. Pas de vérification automatique possible : l'IA lit, l'humain contrôle.

const eur = (n: number | null | undefined) => (n == null ? '—' : `${n.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`)
const COULEUR: Record<Rattachement, string> = { ce_dossier: '#1E7B45', a_verifier: '#A15C00', autre_dossier: '#6B6B6B', frais_communs: '#3B5BA5' }
const cell: CSSProperties = { padding: '4px 6px', borderBottom: '1px solid var(--line)', verticalAlign: 'top', textAlign: 'left' }
const num: CSSProperties = { ...cell, textAlign: 'right', whiteSpace: 'nowrap' }

export default function LectureDocumentBloc({ doc, online, onSaved }: { doc: DocRow; online: boolean; onSaved: () => void }) {
  const { profile } = useAuth()
  const [lecture, setLecture] = useState<LectureDocument | null>(() => lectureValide(doc.lecture_ia))
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)
  const [ouvert, setOuvert] = useState(!!lecture)
  // La base fait foi : si une autre personne a relu / corrigé / contrôlé, on reprend sa version (relecture de l'onglet toutes les 15 s)
  const enBase = JSON.stringify(doc.lecture_ia ?? null)
  useEffect(() => { setLecture(lectureValide(JSON.parse(enBase))) }, [enBase])
  const l = lecture

  async function lire() {
    if (l && !confirm('Relire ce document avec l’IA ? Les corrections faites à la main seront remplacées.')) return
    setBusy(true); setMsg(null)
    const r = await lireDocumentIA(doc.id)
    if (!r.ok) setMsg({ ok: false, t: r.message })
    else {
      const v = lectureValide(r.lecture)
      setLecture(v); setOuvert(true)
      setMsg(r.enregistre ? { ok: true, t: 'Document lu. Contrôlez chaque montant sur le document avant de vous en servir.' } : { ok: false, t: r.message ?? 'Lu, mais pas enregistré.' })
      onSaved()
    }
    setBusy(false)
  }
  async function sauver(n: LectureDocument, ok: string) {
    setBusy(true); setMsg(null)
    try { await enregistrerLecture(doc.id, n); setLecture(n); setMsg({ ok: true, t: ok }); onSaved() }
    catch { setMsg({ ok: false, t: 'Enregistrement refusé (SQL 152 appliqué ? droits ?).' }) }
    setBusy(false)
  }
  const corriger = (i: number, r: Rattachement) => { if (l) void sauver(corrigerRattachement(l, i, r), 'Ligne corrigée.') }
  const controler = () => { if (l) void sauver({ ...l, verifie: l.verifie ? null : { par: profile.nom ?? 'Équipe', le: new Date().toISOString() } }, l.verifie ? 'Contrôle retiré.' : 'Merci : lecture marquée comme contrôlée.') }
  const lisible = /^(application\/pdf|image\/(jpeg|png|webp))$/.test(doc.mime)

  return (
    <div style={{ marginTop: 8 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <button type="button" className="btn small" disabled={busy || !online || !lisible} onClick={() => void lire()}
          title={lisible ? '' : 'PDF, JPEG, PNG ou WebP seulement'}>{busy ? 'Lecture en cours…' : l ? '🤖 Relire avec l’IA' : '🤖 Lire avec l’IA'}</button>
        {l && <button type="button" className="btn small" onClick={() => setOuvert(!ouvert)}>{ouvert ? 'Masquer la lecture' : 'Voir la lecture'}</button>}
        {l && <span className="muted small">{l.verifie ? `✓ Contrôlé par ${l.verifie.par}, ${dateTimeFR(l.verifie.le)}` : `Lu le ${dateTimeFR(l.lu_le)} · pas encore contrôlé`}</span>}
      </div>
      {msg && <p className={msg.ok ? 'muted small' : 'error'} role={msg.ok ? undefined : 'alert'}>{msg.t}</p>}
      {l && ouvert && <Detail l={l} busy={busy} corriger={corriger} controler={controler} />}
    </div>
  )
}

function Detail({ l, busy, corriger, controler }: { l: LectureDocument; busy: boolean; corriger: (i: number, r: Rattachement) => void; controler: () => void }) {
  const fo = l.type === 'fournisseur', r = l.resume
  return (
    <div style={{ marginTop: 8, padding: 10, border: '1px solid var(--line)', borderRadius: 10 }}>
      <p className="hint" style={{ margin: '0 0 8px' }}>⚠️ L’IA lit, vous contrôlez : aucune vérification automatique n’est possible. Comparez chaque montant avec le document avant de vous en servir.</p>
      <div className="small">
        <b>{fo ? (l.fournisseur ?? 'Fournisseur non lu') : 'Réseau Glace'}</b>
        {l.typeDocument ? ` · ${l.typeDocument.replace('_', ' ')}` : ''}{l.numero ? ` · n° ${l.numero}` : ''}{l.date ? ` · ${l.date.split('-').reverse().join('/')}` : ''}
        {!fo && (l.immatriculation || l.vehicule) ? ` · ${[l.immatriculation, l.vehicule].filter(Boolean).join(' · ')}` : ''}
      </div>
      <div className="small" style={{ margin: '4px 0 8px' }}>Total HT <b>{eur(l.totalHT)}</b> · TVA {eur(l.totalTVA)} · TTC {eur(l.totalTTC)}{l.franchiseTTC != null ? ` · franchise ${eur(l.franchiseTTC)} TTC` : ''}</div>

      {fo ? (
        <div className="small" style={{ marginBottom: 8 }}>
          <div>Pièces HT de <b>ce dossier</b> (plaque ou Eurocode identique) : <b>{eur(r.piecesHT)}</b></div>
          {r.piecesHTAVerifier > 0 && <div style={{ color: COULEUR.a_verifier }}>À vérifier (ni plaque ni Eurocode du dossier) : {eur(r.piecesHTAVerifier)}, non compté</div>}
          {r.fraisCommunsHT > 0 && <div>Port / frais communs : {eur(r.fraisCommunsHT)} (à répartir à la main)</div>}
          {r.autresDossiers.length > 0 && <div>Autres dossiers sur cette facture : {r.autresDossiers.map((a) =>
            `${[a.immatriculation, a.vehicule, a.numeroCommande ? `cde ${a.numeroCommande}` : null].filter(Boolean).join(' · ') || 'véhicule non lu'} (${eur(a.montantHT)})`).join(' ; ')}</div>}
        </div>
      ) : (
        <div className="small" style={{ marginBottom: 8 }}>
          Recette HT : <b>{eur(r.recetteHT)}</b>
          {Object.keys(r.parCategorie).length > 0 && <> · {Object.entries(r.parCategorie).map(([k, v]) => `${CATEGORIE_LABEL[k as keyof typeof CATEGORIE_LABEL]} ${eur(v)}`).join(' · ')}</>}
        </div>
      )}

      {l.controles.length > 0 && <ul className="small" style={{ margin: '0 0 8px', paddingLeft: 18, color: '#A15C00' }}>{l.controles.map((c) => <li key={c}>{c}</li>)}</ul>}
      {l.remarques.length > 0 && <ul className="small muted" style={{ margin: '0 0 8px', paddingLeft: 18 }}>{l.remarques.map((c) => <li key={c}>IA : {c}</li>)}</ul>}

      <div style={{ overflowX: 'auto' }}>
        <table className="small" style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr>
            <th style={cell}>Ligne</th><th style={cell}>Réf.</th><th style={num}>Qté</th><th style={num}>PU HT</th><th style={cell}>Remise</th><th style={num}>HT</th>
            {fo && <th style={cell}>Véhicule</th>}{fo && <th style={cell}>Concerne</th>}
          </tr></thead>
          <tbody>{l.lignes.map((x, i) => (
            <tr key={i}>
              <td style={cell}>{x.libelle}<div className="muted">{CATEGORIE_LABEL[x.categorie]}</div></td>
              <td style={cell}>{x.reference ?? '—'}</td><td style={num}>{x.quantite ?? '—'}</td><td style={num}>{eur(x.prixUnitaireHT)}</td>
              <td style={cell}>{x.remise ?? '—'}</td><td style={num}><b>{eur(x.montantHT)}</b></td>
              {fo && <td style={cell}>{[x.immatriculation, x.vehicule, x.numeroCommande ? `cde ${x.numeroCommande}` : null].filter(Boolean).join(' · ') || '—'}</td>}
              {fo && <td style={cell}>
                <select value={x.rattachement ?? 'a_verifier'} disabled={busy} onChange={(e) => corriger(i, e.target.value as Rattachement)}
                  style={{ color: COULEUR[x.rattachement ?? 'a_verifier'], fontWeight: 600 }} aria-label="Cette ligne concerne">
                  {(Object.keys(RATTACHEMENT_LABEL) as Rattachement[]).map((k) => <option key={k} value={k}>{RATTACHEMENT_LABEL[k]}</option>)}
                </select>
                <div className="muted">{x.corrige ? 'corrigé à la main' : x.raison ?? ''}</div>
              </td>}
            </tr>))}
          </tbody>
        </table>
      </div>
      <button type="button" className="btn small" style={{ marginTop: 8 }} disabled={busy} onClick={controler}>
        {l.verifie ? 'Retirer « contrôlé »' : '✓ J’ai contrôlé cette lecture'}</button>
    </div>
  )
}
