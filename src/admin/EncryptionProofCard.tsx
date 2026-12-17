import { useEffect, useState } from 'react'
import { supabase } from '../supabase'
import { downloadRawStored, encryptionProof, openSecureDoc, type EncryptionProof } from '../lib/secureDocs'

// Preuve de chiffrement, vérifiable par le super administrateur : ce que contient réellement le stockage pour une pièce client
// (avis d’impôt, attestation), à comparer avec le document lisible servi par l'application.
interface Row { id: string; label: string; dossier_id: string; created_at: string; enc: string | null }

export default function EncryptionProofCard() {
  const [rows, setRows] = useState<Row[]>([])
  const [sel, setSel] = useState('')
  const [proof, setProof] = useState<EncryptionProof | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => {
    supabase.from('dossier_documents').select('id,label,dossier_id,created_at,enc').in('kind', ['attestation_client', 'carte_grise_client']).order('created_at', { ascending: false }).limit(20)
      .then(({ data }) => { const r = (data as Row[]) ?? []; setRows(r); if (r[0]) setSel(r[0].id) })
  }, [])
  async function check() {
    setBusy(true); setErr(''); setProof(null)
    try { setProof(await encryptionProof(sel)) } catch (e) { setErr((e as Error).message) }
    setBusy(false)
  }
  const ok = proof && proof.algorithme && !proof.signature_jpeg && !proof.signature_pdf && proof.format_reconnu.startsWith('EPB1') && proof.dechiffrement === 'ok' && proof.empreinte_en_clair_verifiee === true
  return (
    <div className="card">
      <h3>Chiffrement des pièces client</h3>
      <p className="muted">Avis d’impôt et taxe foncière sont chiffrées (AES-256-GCM) par nos fonctions avant d’être stockées. La clé n’est ni dans la base, ni dans le stockage, ni dans les sauvegardes. Vérifie-le toi-même sur n’importe quelle pièce reçue :</p>
      {rows.length === 0 ? <p className="muted small">Aucune pièce client reçue pour l’instant.</p> : (
        <>
          <label>Pièce à contrôler<select value={sel} onChange={(e) => { setSel(e.target.value); setProof(null) }}>
            {rows.map((r) => <option key={r.id} value={r.id}>{r.label} · {new Date(r.created_at).toLocaleString('fr-FR')}{r.enc ? '' : ' (en clair, avant chiffrement)'}</option>)}</select></label>
          <div className="actions">
            <button className="btn primary" disabled={busy || !sel} onClick={check}>{busy ? 'Lecture…' : 'Lire ce que contient le stockage'}</button>
            <button className="btn" disabled={!sel} onClick={() => openSecureDoc(sel, rows.find((r) => r.id === sel)?.label ?? 'Document')}>Ouvrir le document déchiffré</button>
            <button className="btn" disabled={!sel} onClick={() => void downloadRawStored(sel)}>Télécharger le fichier stocké (brut)</button>
          </div>
          {err && <p className="error" role="alert">{err}</p>}
          {proof && (
            <div className="dform" style={{ marginTop: 12 }}>
              <p className={ok ? 'okmsg' : 'error'} role="status">{ok ? '✓ Fichier stocké chiffré, déchiffrement de contrôle réussi, empreinte du document en clair vérifiée.' : proof.dechiffrement !== 'ok' ? '⚠️ Fichier chiffré mais la clé actuelle ne le lit pas (clé changée ou fichier altéré).' : '⚠️ Ce fichier n’est pas au format chiffré attendu.'}</p>
              <table className="kv"><tbody>
                <tr><td>Emplacement</td><td><code>{proof.bucket}/{proof.chemin}</code></td></tr>
                <tr><td>Algorithme</td><td>{proof.algorithme ?? '— (en clair)'} · {proof.format_reconnu}{proof.identifiant_cle ? ` · clé n° ${proof.identifiant_cle}` : ''}</td></tr>
                <tr><td>Déchiffrement de contrôle</td><td>{proof.dechiffrement === 'ok' ? 'réussi' : 'échec'} · empreinte en clair {proof.empreinte_en_clair_verifiee ? 'vérifiée ✓' : 'non vérifiée'}</td></tr>
                <tr><td>Premiers octets stockés</td><td><code style={{ wordBreak: 'break-all' }}>{proof.entete_hex}</code></td></tr>
                <tr><td>Signature JPEG / PDF détectée</td><td>{proof.signature_jpeg ? 'JPEG' : proof.signature_pdf ? 'PDF' : 'aucune (le fichier ne s’ouvre pas comme image ni PDF)'}</td></tr>
                <tr><td>Taille stockée / en clair</td><td>{proof.taille_stockee} / {proof.taille_declaree ?? '?'} octets (+17 octets d’en-tête et IV, +16 d’étiquette d’intégrité)</td></tr>
                <tr><td>SHA-256 du fichier stocké</td><td><code style={{ wordBreak: 'break-all' }}>{proof.empreinte_sha256_stockee}</code></td></tr>
                <tr><td>SHA-256 du document en clair</td><td><code style={{ wordBreak: 'break-all' }}>{proof.empreinte_sha256_en_clair ?? '—'}</code></td></tr>
                <tr><td>Clé</td><td>{proof.cle}</td></tr>
              </tbody></table>
              <p className="muted small">Pour le constater sans l’application : « Télécharger le fichier stocké » puis essayer de l’ouvrir : aucun lecteur d’image ou de PDF ne le lit. Le même document s’ouvre normalement via « Ouvrir le document déchiffré », car seule l’application détient la clé. En plus de ce chiffrement, Supabase chiffre ses disques et son stockage au repos (AES-256, SOC 2 type II). Ce chiffrement protège contre une fuite de la base, du stockage ou d’une sauvegarde ; pas contre la compromission du compte Supabase lui-même, où vivent les clés.</p>
            </div>)}
        </>)}
    </div>
  )
}
