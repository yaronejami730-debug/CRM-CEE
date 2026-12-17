// Site seulement : l'application mobile remplace ce fichier (mobile/metro.config.js), car Hermes ne lit pas `import.meta`.
/** Aperçu du questionnaire (serveur de développement uniquement) : ouvrir l'application avec ?apercu=1 débloque toutes les phases, ?apercu=0 le désactive. */
export function apercuPhases(): boolean {
  if (!import.meta.env.DEV || typeof window === 'undefined') return false
  try {
    const q = new URLSearchParams(window.location.search).get('apercu')
    if (q !== null) localStorage.setItem('apercu', q === '1' ? '1' : '0')
    return localStorage.getItem('apercu') === '1'
  } catch { return false }
}
