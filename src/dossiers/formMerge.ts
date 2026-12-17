// Fusion d'un formulaire avec une nouvelle version du dossier (rafraîchissement automatique, remplissage par IA depuis l’avis d’impôt…).
// Un champ que l'opérateur a modifié (différent de la valeur de départ) est conservé ; les autres prennent la valeur fraîche.
// Renvoie `current` tel quel si rien ne change (aucun nouveau rendu inutile).
export function mergeForm<T extends Record<string, string>>(current: T, base: T, next: T): T {
  let out: T | null = null
  for (const k of Object.keys(next) as (keyof T)[]) {
    const dirty = current[k] !== base[k]
    const v = dirty ? current[k] : next[k]
    if (v !== current[k]) { out ??= { ...current }; out[k] = v }
  }
  return out ?? current
}

/** Champs modifiés par l'opérateur depuis la dernière synchronisation. */
export function dirtyKeys<T extends Record<string, string>>(current: T, base: T): (keyof T)[] {
  return (Object.keys(current) as (keyof T)[]).filter((k) => current[k] !== base[k])
}
