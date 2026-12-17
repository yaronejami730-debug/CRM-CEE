// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

// 17/12/2026 (relecture, constat 9) : la mention de l'avantage du bloc Devis est relue après chaque génération de l'attestation
// (prop « rafraichir », compteur tenu par l'onglet Marge), et seulement à ce moment-là ou au changement de dossier.
const mention = vi.hoisted(() => vi.fn<(dossierId: string) => Promise<string | null>>())
vi.mock('../supabase', () => ({ supabase: {} }))
vi.mock('./pdfDevisEbauche', async (importOriginal) => ({ ...(await importOriginal<typeof import('./pdfDevisEbauche')>()), mentionAvantageDossier: mention }))

import BlocDevis from './BlocDevis'
import { REGLAGES_CADEAU_DEFAUT } from './cadeau'
import { REGLAGES_DEVIS_DEFAUT } from '../../supabase/functions/devis-optimise/lib'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const etat = { origine: null, totalHT: null, totalTTC: null, coches: {} }
const bloc = (p: { dossierId?: string; rafraichir?: number; marge?: number }) => (
  <BlocDevis dossierId={p.dossierId ?? 'd1'} gd={REGLAGES_DEVIS_DEFAUT} gc={REGLAGES_CADEAU_DEFAUT} etat={etat} onEtat={() => {}}
    margeAvantCadeau={p.marge ?? 300} franchise={0} moyennes={[]} {...(p.rafraichir == null ? {} : { rafraichir: p.rafraichir })} />)

let racine: Root, hote: HTMLDivElement
const afficher = async (el: JSX.Element) => {
  await act(async () => { racine.render(el) })
  await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
}

describe('bloc Devis : mention de l’avantage', () => {
  beforeEach(() => { mention.mockReset(); hote = document.createElement('div'); document.body.appendChild(hote); racine = createRoot(hote) })
  afterEach(() => { act(() => racine.unmount()); hote.remove() })

  it('attestation régénérée (rafraichir 0 → 1) : la nouvelle mention remplace l’ancienne', async () => {
    mention.mockResolvedValueOnce('Avantage commercial remis au client : Chèque cadeau de 50,00 € TTC')
    await afficher(bloc({ rafraichir: 0 }))
    expect(hote.textContent).toContain('Chèque cadeau de 50,00 € TTC')
    mention.mockResolvedValueOnce('Avantage commercial remis au client : Carte cadeau de 80,00 € TTC')
    await afficher(bloc({ rafraichir: 1 }))
    expect(mention).toHaveBeenCalledTimes(2)
    expect(hote.textContent).toContain('Carte cadeau de 80,00 € TTC')
    expect(hote.textContent).not.toContain('Chèque cadeau de 50,00 € TTC')
  })

  it('première attestation générée alors qu’il n’y avait rien : la mention apparaît', async () => {
    mention.mockResolvedValueOnce(null)
    await afficher(bloc({ rafraichir: 0 }))
    expect(hote.textContent).not.toContain('Mention de l’avantage')
    mention.mockResolvedValueOnce('Avantage commercial remis au client : Chèque cadeau de 50,00 € TTC')
    await afficher(bloc({ rafraichir: 1 }))
    expect(hote.textContent).toContain('Mention de l’avantage')
  })

  it('autre changement de l’onglet (marge, saisie) : pas de nouvelle lecture ; sans la prop : une seule lecture', async () => {
    mention.mockResolvedValue('Avantage commercial remis au client : Chèque cadeau de 50,00 € TTC')
    await afficher(bloc({}))
    await afficher(bloc({ marge: 250 }))
    expect(mention).toHaveBeenCalledTimes(1)
    await afficher(bloc({ dossierId: 'd2' }))
    expect(mention).toHaveBeenCalledTimes(2)
    expect(mention).toHaveBeenLastCalledWith('d2')
  })
})
