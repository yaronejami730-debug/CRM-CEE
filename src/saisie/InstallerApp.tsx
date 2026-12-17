import { useEffect, useState } from 'react'
import { android, CONSIGNE_IPHONE, installable, installee, installer, iPhone } from './webApp'

/** Invitation à installer la web app (30/11/2026) : iPhone / iPad (Safari, consigne), Android avec invitation du navigateur
 *  (bouton « Installer l'app »), autre Android / Huawei (consigne du menu ⋮). Rien quand l'app est déjà installée ou sur ordinateur. */
export default function InstallerApp({ pour, className = 'tech-astuce' }: { pour: string; className?: string }) {
  const [, maj] = useState(0)
  useEffect(() => {
    const f = () => maj((n) => n + 1)
    window.addEventListener('install-dispo', f)
    return () => window.removeEventListener('install-dispo', f)
  }, [])
  if (installee()) return null
  if (iPhone()) return <p className={className}>📲 Pour recevoir {pour} en notification : {CONSIGNE_IPHONE}</p>
  if (installable()) return <button type="button" className="btn saisie-notif" onClick={() => void installer()}>📲 Installer l’app sur ce téléphone</button>
  if (android()) return <p className={className}>📲 Installez l’app : menu <b>⋮</b> ou <b>≡</b> du navigateur → <b>« Installer l’application »</b>, <b>« Ajouter à l’écran d’accueil »</b> ou <b>« Ajouter la page à » → « Écran d’accueil »</b>, puis ouvrez-la depuis l’icône.</p>
  return null
}
