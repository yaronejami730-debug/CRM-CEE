import { useEffect, useState } from 'react'
import { CADEAUX, CHEQUES, MONTANT_MAX, cadeauDe } from '../../supabase/functions/_shared/cadeau-client'
import { Choix } from './Choix'

// 01/12/2026 (SQL 134) : cadeau convenu avec le client, dans la saisie et dans le CRM. Après l'accord de l'assurance et la signature :
// on choisit le cadeau, le client reçoit tout de suite un e-mail + un SMS (cadeau, date de l'intervention, quand il le recevra).
const fmt = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

// 02/12/2026 : avant d'envoyer, TOUJOURS demander si l'intervention est déjà faite (le message au client n'est pas le même) ;
// `suggestion` = ce que dit le dossier (posé, ou date passée), affiché comme indice mais jamais choisi à la place de la personne.
/** 15/12/2026 (SQL 158, demande du propriétaire) : une fois le cadeau promis au client, on suit s'il est RÉGLÉ (chèque cadeau, virement) ou
 *  ENVOYÉ (cadeau physique) ; facture du cadeau facultative. Usage interne : le client n'est pas prévenu. */
export interface SuiviCadeau { le: string | null; par?: string | null; onRegle: (fait: boolean) => Promise<void>; deposerFacture?: (f: File) => Promise<unknown> }

export default function CadeauChoix({ actuel, annonceAt, onChoisir, suggestion, suivi }: {
  actuel: string | null; annonceAt?: string | null; suggestion?: boolean | null
  onChoisir: (id: string | null, fait: boolean | null) => Promise<{ sms?: boolean; email?: boolean }>
  suivi?: SuiviCadeau
}) {
  const [choix, setChoix] = useState(actuel ?? ''), [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)
  const [fait, setFait] = useState<boolean | null>(null)
  useEffect(() => { setChoix(actuel ?? '') }, [actuel])
  const nom = (id: string | null) => cadeauDe(id)?.nom
  // 15/12/2026 : « Autre montant » (chèque cadeau ou virement) : on tape le montant voulu
  const [autre, setAutre] = useState<'' | 'cheque' | 'virement'>(''), [montant, setMontant] = useState('')
  const libre = (t: 'cheque' | 'virement', v: string) => { const n = Math.round(Number(v.replace(',', '.'))); return n >= 1 && n <= MONTANT_MAX ? `${t}_${n}` : '' }
  const horsListe = !!actuel && !!cadeauDe(actuel) && !CADEAUX.some((c) => c.id === actuel)
  const change = choix !== (actuel ?? '')
  async function go() {
    setBusy(true); setMsg(null)
    try {
      const r = await onChoisir(choix || null, choix ? fait : null)
      setMsg({ ok: true, t: !choix ? 'Cadeau retiré.' : `Cadeau enregistré. Client prévenu : ${[r.sms ? 'SMS' : '', r.email ? 'e-mail' : ''].filter(Boolean).join(' + ') || 'aucun envoi possible (ni portable ni e-mail valide) : prévenez-le vous-même'}.` })
    } catch (e) { setMsg({ ok: false, t: (e as Error).message }) }
    setBusy(false)
  }
  return (
    <div className="cadeau-choix">
      {actuel && <p className="small" style={{ margin: 0 }}>🎁 <b>{nom(actuel) ?? actuel}</b>{annonceAt ? <span className="muted"> · client prévenu le {fmt.format(new Date(annonceAt))}</span> : ''}</p>}
      <select value={autre ? `autre_${autre}` : choix} disabled={busy} aria-label="Cadeau du client" onChange={(e) => {
        const v = e.target.value; setMsg(null)
        if (v === 'autre_cheque' || v === 'autre_virement') { const t = v === 'autre_cheque' ? 'cheque' : 'virement'; setAutre(t); setChoix(libre(t, montant)) } else { setAutre(''); setChoix(v) } }}>
        <option value="">Aucun cadeau</option>
        {horsListe && <option value={actuel!}>{nom(actuel)}</option>}
        <optgroup label="Chèque cadeau (carte cadeau reçue par e-mail)">{CHEQUES.map((v) => <option key={v} value={`cheque_${v}`}>Chèque cadeau de {v} €</option>)}<option value="autre_cheque">Chèque cadeau : autre montant…</option></optgroup>
        <optgroup label="Virement instantané">{CHEQUES.map((v) => <option key={`v${v}`} value={`virement_${v}`}>Virement instantané de {v} €</option>)}<option value="autre_virement">Virement : autre montant…</option></optgroup>
        <optgroup label="Cadeau">{CADEAUX.filter((c) => c.type === 'objet').map((c) => <option key={c.id} value={c.id}>{c.nom}</option>)}</optgroup>
      </select>
      {autre && <label className="small cadeau-montant">Montant ({autre === 'cheque' ? 'chèque cadeau' : 'virement'}) :{' '}
        <input type="number" inputMode="numeric" min={1} max={MONTANT_MAX} step={1} value={montant} autoFocus placeholder="ex. 35" style={{ width: 90 }}
          onChange={(e) => { setMontant(e.target.value); setChoix(libre(autre, e.target.value)) }} /> €</label>}
      {change && <>
        {choix && <div className="cadeau-fait" role="group" aria-label="L’intervention est-elle déjà faite ?">
          <b>L’intervention est-elle déjà faite ?</b>
          {/* 10/12/2026 (demande du propriétaire) : beaux boutons, les mêmes partout (src/ui/Choix.tsx) */}
          <Choix<boolean> label="L’intervention est-elle déjà faite ?" valeur={fait} onChange={setFait}
            options={[{ v: false, l: 'Pas encore', ton: 'non' }, { v: true, l: 'Oui, déjà posé', ton: 'oui' }]} />
          {suggestion != null && <small className="muted">D’après le dossier : {suggestion ? 'l’intervention semble faite' : 'l’intervention n’est pas encore faite'}. Vérifiez avant d’envoyer.</small>}
          {fait != null && <small className="muted">Le client recevra : « {fait ? 'Votre intervention est faite. Dans les prochains jours, vous recevrez votre cadeau' : 'À l’issue de l’intervention, dans les prochains jours, vous recevrez votre cadeau'} ».</small>}
        </div>}
        <button type="button" className="btn primary small" disabled={busy || (!!choix && fait == null)} onClick={() => void go()}>{busy ? 'Envoi…' : choix ? (fait == null ? 'Répondez à la question ci-dessus' : 'Confirmer au client (SMS + e-mail)') : 'Retirer le cadeau'}</button>
      </>}
      {actuel && !change && suivi && <SuiviCadeauBloc cadeau={actuel} suivi={suivi} />}
      {msg && <p className={msg.ok ? 'tech-ok small' : 'error small'} role="status" style={{ margin: 0 }}>{msg.t}</p>}
    </div>
  )
}

function SuiviCadeauBloc({ cadeau, suivi }: { cadeau: string; suivi: SuiviCadeau }) {
  const c = cadeauDe(cadeau), objet = c?.type === 'objet'
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)
  const quoi = objet ? 'envoyé' : 'payé'
  async function regle(fait: boolean) {
    setBusy(true); setMsg(null)
    try { await suivi.onRegle(fait) } catch (e) { setMsg({ ok: false, t: (e as Error).message }) }
    setBusy(false)
  }
  async function facture(f: File | undefined) {
    if (!f || !suivi.deposerFacture) return
    setBusy(true); setMsg(null)
    try { await suivi.deposerFacture(f); setMsg({ ok: true, t: 'Facture du cadeau enregistrée dans les documents du dossier.' }) } catch (e) { setMsg({ ok: false, t: (e as Error).message }) }
    setBusy(false)
  }
  return (
    <div className={`cadeau-suivi${suivi.le ? ' fait' : ''}`} role="group" aria-label={`Cadeau ${quoi} ?`}>
      {suivi.le
        ? <span>✅ <b>Cadeau {quoi}</b> le {fmt.format(new Date(suivi.le))}{suivi.par ? ` · ${suivi.par}` : ''}</span>
        : <span>{objet ? '📦' : '💳'} <b>Cadeau {quoi} ?</b> <span className="muted">Pour nous seulement : le client n’est pas prévenu.</span></span>}
      <div className="cadeau-suivi-act">
        {suivi.le
          ? <button type="button" className="btn ghost small" disabled={busy} onClick={() => void regle(false)}>Annuler</button>
          : <button type="button" className="btn primary small" disabled={busy} onClick={() => void regle(true)}>{busy ? '…' : objet ? '📦 Cadeau envoyé' : '✅ Cadeau payé'}</button>}
        {suivi.deposerFacture && <label className="btn ghost small">📎 Facture du cadeau
          <input type="file" accept="application/pdf,image/jpeg,image/png" hidden disabled={busy} onChange={(e) => { void facture(e.target.files?.[0]); e.target.value = '' }} /></label>}
      </div>
      {msg && <small className={msg.ok ? 'tech-ok' : 'error'} role="status">{msg.t}</small>}
    </div>
  )
}
