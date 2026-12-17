import { Component, type ErrorInfo, type ReactNode } from 'react'
import { recharger } from '../lib/recharger'
import { versionLisible } from '../lib/version'

// 10/12/2026 (audit) : barrière d'erreur. Sans elle, une exception d'affichage (donnée inattendue, date invalide…) ou un morceau de
// code introuvable après un déploiement (onglet resté ouvert) démontait TOUTE l'application : écran blanc, sans un mot.
// Maintenant : « Cette partie n'a pas pu s'afficher » + « Recharger », et le reste de l'écran continue de marcher.
// Aucune donnée personnelle dans le journal (seulement le type d'erreur).

/** Morceau de code introuvable (nouvelle version déployée pendant que la page était ouverte) */
export const estMorceauIntrouvable = (e: unknown): boolean =>
  /dynamically imported module|Importing a module script failed|error loading dynamically imported|Failed to fetch dynamically|ChunkLoadError|Unable to preload CSS/i.test(String((e as Error)?.message ?? e ?? ''))

interface Props { children: ReactNode; /** « page » : plein écran (racine) ; sinon un encadré à la place de la partie */ page?: boolean }
interface Etat { erreur: unknown }

export default class BarriereErreur extends Component<Props, Etat> {
  state: Etat = { erreur: null }
  static getDerivedStateFromError(erreur: unknown): Etat { return { erreur } }
  componentDidCatch(e: unknown, _info: ErrorInfo) { console.log(JSON.stringify({ erreur: 'affichage', type: (e as Error)?.name ?? 'inconnue', morceau: estMorceauIntrouvable(e) })) }
  render() {
    if (!this.state.erreur) return this.props.children
    const maj = estMorceauIntrouvable(this.state.erreur)
    return (
      <div role="alert" className="card" style={this.props.page ? { margin: '24px 16px', padding: 16 } : { padding: 12, margin: '8px 0' }}>
        <b>{maj ? 'Une nouvelle version est disponible.' : 'Cette partie n’a pas pu s’afficher.'}</b>
        <p className="muted small" style={{ margin: '6px 0 10px' }}>{maj ? 'Rechargez pour l’utiliser (ce qui est enregistré ne se perd pas).' : 'Rechargez la page. Si ça recommence, prévenez le bureau.'}</p>
        {/* 16/12/2026 : le détail technique à l'écran (type et début du message, jamais de donnée du dossier) : à lire au dépannage */}
        {!maj && <p className="version-app" style={{ textAlign: 'left', margin: '0 0 10px' }}>Détail : {`${(this.state.erreur as Error)?.name ?? 'Erreur'} · ${String((this.state.erreur as Error)?.message ?? '').replace(/https?:\/\/\S+/g, '').slice(0, 120)}`}{versionLisible() ? ` · version du ${versionLisible()}` : ''}</p>}
        <button type="button" className="btn primary small" onClick={() => void recharger()}>Recharger</button>
        {!this.props.page && <button type="button" className="btn ghost small" style={{ marginLeft: 8 }} onClick={() => this.setState({ erreur: null })}>Réessayer</button>}
      </div>
    )
  }
}
