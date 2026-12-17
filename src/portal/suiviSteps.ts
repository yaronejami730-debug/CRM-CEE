// Frise de la page de suivi : logique pure (testée). Les 4 étapes viennent du serveur (déclaration, intervention, calibrage, clôture) ;
// « appel du conseiller » est un repère d'affichage déduit de ces mêmes données. Le calibrage n'a pas sa propre ligne : il est fusionné avec l'intervention
// quand il est demandé. Aucune mention de l'assurance ni de son accord (le serveur ne les donne pas).
import type { Suivi, SuiviEtape } from './api'
import type { ArtKind, ArtState } from './SuiviArt'

export interface FriseStep { key: string; art: ArtKind; state: ArtState; title: string; detail: string; skip?: boolean }

export const fmtDate = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) : '')

const st = (e: SuiviEtape | undefined): ArtState => (e?.etat === 'fait' ? 'fait' : e?.etat === 'en_cours' ? 'en_cours' : 'a_venir')

export function frise(s: Suivi): FriseStep[] {
  const by = Object.fromEntries(s.etapes.map((e) => [e.key, e])) as Partial<Record<SuiviEtape['key'], SuiviEtape>>
  const dec = by.declaration, inter = by.intervention, cal = by.calibrage, clo = by.cloture
  const declared = dec?.etat === 'fait'
  const calRequis = !!cal && cal.etat !== 'non_requis'   // calibrage coché dans le CRM : il est annoncé avec l'intervention
  const out: FriseStep[] = []

  // 26/11/2026 : 5 étapes simples (demande du propriétaire) : création, déclaration de sinistre, gestion avec Réseau Glace, intervention programmée, clôture
  out.push({ key: 'creation', art: 'creation', state: 'fait', title: 'Création du dossier', detail: 'Votre dossier est ouvert' })
  out.push({ key: 'declaration', art: 'declaration', state: st(dec), title: 'Déclaration de sinistre',
    detail: declared ? `Enregistrée le ${fmtDate(dec?.date)}` : 'Documents et photos à compléter' })

  // Le conseiller appelle après la déclaration ; l'étape est close dès que l'intervention est en cours ou réalisée.
  const moved = !!inter && (inter.en_cours || inter.realisee)
  out.push({ key: 'contact', art: 'contact', state: !declared ? 'a_venir' : moved ? 'fait' : 'en_cours', title: 'Gestion avec notre partenaire Réseau Glace',
    detail: !declared ? 'Une fois la déclaration enregistrée' : moved ? 'Votre conseiller a pris en charge votre déclaration.' : 'Un conseiller Réseauglass va vous recontacter afin de prendre en charge votre déclaration : vérification de vos garanties et du prix de votre franchise. Merci de rester joignable.' })

  // L'intervention est fixée tôt : on affiche sa date et son créneau dès qu'ils existent.
  if (inter) {
    const done = !!inter.realisee && (!calRequis || !!cal?.realisee)
    const quand = inter.date ? `${inter.realisee ? 'Réalisée' : 'Prévue'} le ${fmtDate(inter.date)}${inter.creneau ? ` (${inter.creneau})` : ''}` : 'La date est fixée avec votre conseiller'
    out.push({ key: 'intervention', art: calRequis ? 'calibrage' : 'intervention', state: done ? 'fait' : inter.en_cours || inter.realisee ? 'en_cours' : 'a_venir',
      title: calRequis ? 'Intervention programmée (avec calibrage)' : 'Intervention programmée', detail: inter.en_cours ? 'En cours' : quand })
  }

  if (clo) out.push({ key: 'cloture', art: 'cloture', state: st(clo), title: 'Dossier clôturé',
    detail: clo.etat === 'fait' ? `Dossier clôturé le ${fmtDate(clo.date)}` : 'À la fin de l’intervention' })
  return out
}
