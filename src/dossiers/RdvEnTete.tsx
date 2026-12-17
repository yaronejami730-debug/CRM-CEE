import { useEffect, useState } from 'react'
import { supabase } from '../supabase'
import { enTeteRdv, type Creneau } from '../../supabase/functions/_shared/moteur-rdv'

// 10/12/2026 : le rendez-vous de pose EN HAUT du dossier CRM (et de l'onglet Technicien). Demande du propriétaire : quand le rendez-vous
// est confirmé, il faut le voir tout de suite, sans chercher : « 📅 Rendez-vous pose : mardi 15 décembre, 10 h 00 → 11 h 30 »,
// « 📐 Calibrage : 11 h 30 (Speed Adas) », « Confirmé par la saisie / le bureau » ; et « ⏳ Rendez-vous en cours de recherche »
// tant que le moteur cherche. Le texte est calculé par le moteur (pur, testé) ; ici on lit seulement le créneau confirmé et le calibreur.

type Conf = Pick<Creneau, 'debut_pose' | 'duree_pose_min' | 'debut_calib' | 'calibrage'> & { confirme_par: string | null }
export interface DossierRdv {
  id: string; date_intervention?: string | null; heure_intervention?: string | null; heure_fin_intervention?: string | null
  rdv_moteur_at?: string | null; pose_suspendue_at?: string | null; calibrage_reponse?: string | null; calibrage_requis?: boolean | null; updated_at?: string | null
}

export default function RdvEnTete({ dossier, compact }: { dossier: DossierRdv; compact?: boolean }) {
  const [conf, setConf] = useState<Conf | null>(null)
  const [cal, setCal] = useState<{ prevu_at: string | null; nom: string | null } | null>(null)
  const { id, date_intervention, heure_intervention, updated_at } = dossier
  useEffect(() => {
    if (!date_intervention) { setConf(null); setCal(null); return }
    let vivant = true
    void (async () => {
      const [c, m] = await Promise.all([
        supabase.from('rdv_creneaux').select('debut_pose,duree_pose_min,debut_calib,calibrage,confirme_par').eq('dossier_id', id).not('confirme_at', 'is', null).order('confirme_at', { ascending: false }).limit(1),
        supabase.from('cal_missions').select('prevu_at,contact_id').eq('dossier_id', id).is('annule_at', null).order('envoye_at', { ascending: false }).limit(1),
      ])
      const mission = ((m.data ?? [])[0] as { prevu_at: string | null; contact_id: string | null } | undefined) ?? null
      let nom: string | null = null
      if (mission?.contact_id) {
        const { data } = await supabase.from('contacts').select('entreprise,prenom,nom').eq('id', mission.contact_id).maybeSingle()
        const k = data as { entreprise: string | null; prenom: string | null; nom: string | null } | null
        nom = k ? (k.entreprise || [k.prenom, k.nom].filter(Boolean).join(' ') || null) : null
      }
      if (!vivant) return
      if (!c.error) setConf(((c.data ?? [])[0] as Conf | undefined) ?? null)   // lecture en échec : on garde ce qui est affiché
      if (!m.error) setCal(mission ? { prevu_at: mission.prevu_at, nom } : null)
    })()
    return () => { vivant = false }
  }, [id, date_intervention, heure_intervention, updated_at])

  const e = enTeteRdv(dossier, conf, { prevu_at: cal?.prevu_at ?? null, nom: cal?.nom ?? null, requis: dossier.calibrage_reponse === 'oui' || !!dossier.calibrage_requis })
  if (!e) return null
  if (e.type === 'recherche') return (
    <div className={`rdv-entete recherche${compact ? ' compact' : ''}`} role="status">
      <b>⏳ Rendez-vous en cours de recherche</b>
      <span className="muted small">La cliente, le technicien et le calibreur sont consultés. Rien n’est officiel avant « Confirmer ».</span>
    </div>
  )
  return (
    <div className={`rdv-entete${e.passe ? ' passe' : e.quand ? ' proche' : ''}${compact ? ' compact' : ''}`} role="status" aria-label="Rendez-vous de pose">
      <b>📅 Rendez-vous pose : {e.pose}{e.quand && <span className="rdv-quand">{e.quand}</span>}</b>
      {e.calib && <span>📐 Calibrage : {e.calib}</span>}
      {e.par && <span className="rdv-par">✓ {e.par}</span>}
    </div>
  )
}
