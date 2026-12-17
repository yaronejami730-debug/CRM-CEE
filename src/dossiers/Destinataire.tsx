import { Choix } from '../ui/Choix'
import { choixPossibles, defautProgramme, etatMessage, libelleProgramme, suggestions, type MsgEtat, type Pour, type Present } from '../../supabase/functions/_shared/messages-programmes'
import DateChamp from '../ui/DateChamp'

// « À qui parlez-vous ? » (26/11/2026, SQL 112) puis 10/12/2026 (SQL 155, demande du propriétaire : « pouvoir parler soit au calibreur,
// soit au technicien » et « programmer ») : de GROS boutons toujours visibles au-dessus de la zone d'écriture (CRM et lien /saisie) :
// Équipe / Technicien / Calibreur / Les deux. Technicien et calibreur ne se voient jamais : chacun ne reçoit que ce qui lui est adressé.
// « ⏰ Programmer » : le message est écrit maintenant et part au jour et à l'heure choisis (heure de Paris) ; annulable avant l'envoi.
export type { Pour, Present }
export { etiquettePour } from '../../supabase/functions/_shared/messages-programmes'

/** Gros boutons « À qui ? » (sélection gardée jusqu'au changement) */
export function ChoixPour({ presents, valeur, onChange }: { presents: Present[]; valeur: Pour; onChange: (p: Pour) => void }) {
  // 10/12/2026 (fusion) : branché sur le modèle unique de boutons de choix (src/ui/Choix.tsx)
  return (
    <div className="dest-choix">
      <b>À qui parlez-vous ?</b>
      <Choix<Pour> label="À qui parlez-vous ?" auto valeur={valeur} onChange={onChange}
        options={choixPossibles(presents).map((c) => ({ v: c.pour, l: c.label, ton: 'marque', off: !c.actif, aide: c.aide }))} />
      {valeur !== 'equipe' && <small className="muted">{valeur === 'tous' ? 'Le technicien et le calibreur' : valeur === 'technicien' ? 'Le technicien' : 'Le calibreur'} reçoi{valeur === 'tous' ? 'vent' : 't'} une notification et un e-mail. Ils ne voient jamais les messages de l’autre.</small>}
    </div>
  )
}

/** Ancien choix au moment d'envoyer (gardé pour compatibilité) : mêmes gros boutons, envoi au clic */
export function ChoixDestinataire({ presents, onChoix, onAnnuler }: { presents: Present[]; onChoix: (p: Pour) => void; onAnnuler: () => void }) {
  return (
    <div className="dest-choix" role="group" aria-label="À qui parlez-vous ?">
      <b>À qui parlez-vous ?</b>
      <div className="dest-gros">
        {choixPossibles(presents).filter((c) => c.actif).map((c) => <button key={c.pour} type="button" className="dest-btn" onClick={() => onChoix(c.pour)}>{c.label}</button>)}
        <button type="button" className="btn small ghost" onClick={onAnnuler} aria-label="Annuler">✕</button>
      </div>
    </div>
  )
}

export interface Programme { jour: string; heure: string }

/** « ⏰ Programmer » : replié par défaut ; ouvert → raccourcis (ce soir, demain, veille du RDV) + jour et heure */
export function Programmer({ valeur, onChange, dateIntervention }: { valeur: Programme | null; onChange: (p: Programme | null) => void; dateIntervention?: string | null }) {
  // 10/12/2026 (audit) : raccourcis recalculés à chaque affichage du panneau (avant : figés au montage, quand la date du RDV n'était pas
  // encore lue → jamais « Veille du RDV 18 h » ni « Jour du RDV 7 h 30 », et « Ce soir 18 h » encore proposé après 18 h)
  const sugg = valeur ? suggestions(new Date(), dateIntervention) : []
  if (!valeur) return <button type="button" className="btn small ghost prog-ouvrir" onClick={() => onChange(defautProgramme())}>⏰ Programmer l’envoi</button>
  return (
    <div className="prog" role="group" aria-label="Programmer l’envoi">
      <div className="prog-tete"><b>⏰ Envoyer le</b><button type="button" className="btn small ghost" onClick={() => onChange(null)}>Envoyer tout de suite</button></div>
      {sugg.length > 0 && <div className="prog-sugg">{sugg.map((s) => (
        <button key={s.label} type="button" className={`btn small${valeur.jour === s.jour && valeur.heure === s.heure ? ' primary' : ' ghost'}`} onClick={() => onChange({ jour: s.jour, heure: s.heure })}>{s.label}</button>
      ))}</div>}
      <div className="prog-champs">
        <DateChamp value={valeur.jour} aria-label="Jour d’envoi" onChange={(v) => onChange({ ...valeur, jour: v })} />
        <input type="time" step={300} value={valeur.heure} aria-label="Heure d’envoi" onChange={(e) => onChange({ ...valeur, heure: e.target.value })} />
      </div>
    </div>
  )
}

/** Ligne sous un message programmé : « ⏰ Programmé pour demain à 18 h 00 · Annuler », « Parti à l'heure programmée », « Annulé » */
export function EtatProgramme({ m, onAnnuler }: { m: MsgEtat & { annule_par?: string | null }; onAnnuler?: () => void }) {
  const e = etatMessage(m)
  if (e === 'immediat') return null
  if (e === 'annule') return <span className="msg-prog annule">🚫 Message programmé annulé{m.annule_par ? ` par ${m.annule_par}` : ''} : il n’est pas parti.</span>
  if (e === 'envoye') return <span className="msg-prog">⏰ Parti à l’heure programmée</span>
  return <span className="msg-prog attente">{libelleProgramme(m.envoyer_at!)}{onAnnuler && <> · <button type="button" className="lien-btn" onClick={onAnnuler}>Annuler</button></>}</span>
}
