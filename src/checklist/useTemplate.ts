import { useEffect, useState } from 'react'
import { qTemplate } from '../offline/queries'
import def from './tech.json'
import type { Template } from './engine'

// Modèle actif de la base ; à défaut (hors ligne, jamais chargé), le modèle technicien AVANT / PENDANT / APRÈS livré avec l'application.
// L'ancien modèle (default.json) reste dans la base, désactivé : rien n'est perdu.
// technicien : la fiche d'intervention n'affiche que le modèle technicien. Si la base a encore l'ancien modèle (migration 23 pas encore appliquée),
// on garde celui livré avec l'application plutôt que d'afficher des étapes d'administration que le technicien ne peut pas faire.
export function useTemplate(opts: { technicien?: boolean } = {}) {
  const [tpl, setTpl] = useState<Template>(def as unknown as Template)
  useEffect(() => {
    qTemplate().then((data) => { const c = data?.config as Template | undefined; if (c?.phases && c.mode === 'technicien') setTpl(c) }).catch(() => {})
  }, [opts.technicien])
  return tpl
}
