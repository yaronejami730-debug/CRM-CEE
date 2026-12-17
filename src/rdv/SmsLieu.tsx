import { useEffect, useState } from 'react'
import { supabase } from '../supabase'
import { smsLieu } from '../../supabase/functions/_shared/meteo'
import { dateTimeFR, type Dossier } from '../dossiers/types'

// SMS du lieu de rendez-vous : préparé la veille à 18 h (ou ici à la main), envoyé SEULEMENT quand l'équipe l'a relu et validé.
export default function SmsLieu({ dossier, onChange }: { dossier: Dossier; onChange: () => void }) {
  const lieu = dossier.rdv_parking_nom ?? dossier.rdv_adresse ?? dossier.client_adresse ?? ''
  const propose = dossier.date_intervention && lieu
    ? smsLieu({ prenom: dossier.client_prenom, date: dossier.date_intervention, debut: dossier.heure_intervention, fin: dossier.heure_fin_intervention, lieu, parking: !!dossier.rdv_parking_nom }) : ''
  const [texte, setTexte] = useState(dossier.sms_lieu_texte ?? propose)
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const envoye = dossier.sms_lieu_envoye_at
  // le texte préparé par la tâche de 18 h (ou le lieu qui change) remplace le champ tant que l'équipe n'y a pas touché
  useEffect(() => { setTexte(dossier.sms_lieu_texte ?? propose) }, [dossier.sms_lieu_texte, propose])

  if (!dossier.date_intervention) return null
  async function enregistrer() {
    setBusy('save'); setMsg(null)
    const { error } = await supabase.from('dossiers').update({ sms_lieu_texte: texte.trim() || null, sms_lieu_prepare_at: new Date().toISOString() }).eq('id', dossier.id)
    setBusy(''); if (error) setMsg({ ok: false, text: error.message.replace(/^.*?: /, '') }); else { setMsg({ ok: true, text: 'Texte enregistré.' }); onChange() }
  }
  async function envoyer() {
    if (!confirm('Envoyer ce SMS au client maintenant ?')) return
    setBusy('send'); setMsg(null)
    const { data, error } = await supabase.functions.invoke('send-lieu-sms', { body: { dossier_id: dossier.id, texte: texte.trim() } })
    setBusy('')
    if (error || !data?.sent) {
      let m = 'SMS non envoyé. Réessaie.'
      try { const r = (error as { context?: Response } | null)?.context; if (r) m = ((await r.json()) as { error?: string }).error ?? m } catch { /* message par défaut */ }
      return setMsg({ ok: false, text: data?.reason === 'sms_non_configure' ? 'Les SMS ne sont pas configurés (secrets AllMySMS).' : m })
    }
    setMsg({ ok: true, text: 'SMS envoyé au client.' }); onChange()
  }
  return (
    <div className="rdv-sms">
      <h4>SMS du lieu de rendez-vous</h4>
      {envoye ? <p className="okmsg">✓ SMS envoyé au client le {dateTimeFR(envoye)}.</p> : (
        <>
          {dossier.sms_lieu_prepare_at && <p className="muted small">Texte préparé le {dateTimeFR(dossier.sms_lieu_prepare_at)} : relis-le, puis valide l’envoi.</p>}
          <textarea rows={3} maxLength={300} value={texte} onChange={(e) => setTexte(e.target.value)} aria-label="Texte du SMS" />
          <p className="hint">La mention « STOP au 36180 » est ajoutée à l’envoi. Rien n’est envoyé sans ton clic.{!dossier.client_telephone && ' Le dossier n’a pas de numéro de téléphone.'}</p>
          <div className="actions">
            <button className="btn" disabled={!!busy || !texte.trim()} onClick={enregistrer}>Enregistrer le texte</button>
            <button className="btn primary" disabled={!!busy || !texte.trim() || !dossier.client_telephone} onClick={envoyer}>{busy === 'send' ? 'Envoi…' : 'Valider et envoyer au client'}</button>
          </div>
        </>)}
      {msg && <p className={msg.ok ? 'okmsg' : 'error'} role="status">{msg.text}</p>}
    </div>)
}
