import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { Choix, OuiNon } from './Choix'

// 10/12/2026 (demande du propriétaire) : les mêmes beaux boutons Oui / Non partout. On vérifie le rendu (classes, état choisi, tons).
const rien = () => {}

describe('Choix / OuiNon', () => {
  it('conteneur .choix-g (pas .choix, classe encore utilisée par les onglets tarifs / planning)', () => {
    const html = renderToStaticMarkup(<OuiNon valeur={null} onChange={rien} label="Q ?" />)
    expect(html).toMatch(/class="choix-g"/)
    expect(html).not.toMatch(/class="choix[ "]/)
    expect(html).toContain('aria-label="Q ?"')
  })

  it('rien de choisi : aucun bouton coloré, aucune coche', () => {
    const html = renderToStaticMarkup(<OuiNon valeur={null} onChange={rien} />)
    expect(html).not.toMatch(/choix-b[^"]* on"/)
    expect(html).not.toContain('✓')
    expect(html.match(/aria-checked="false"/g)).toHaveLength(2)
  })

  it('Oui choisi : vert (ton-oui) avec coche ; Non en noir (ton-non)', () => {
    const oui = renderToStaticMarkup(<OuiNon valeur="oui" onChange={rien} />)
    expect(oui).toMatch(/class="choix-b ton-oui on"[^>]*>.*✓.*Oui/)
    expect(oui).toMatch(/class="choix-b ton-non"/)
    const non = renderToStaticMarkup(<OuiNon valeur="non" onChange={rien} />)
    expect(non).toMatch(/class="choix-b ton-non on"/)
  })

  it('valeurs booléennes : false est bien un choix (pas « rien »)', () => {
    const html = renderToStaticMarkup(<OuiNon<boolean> vOui={true} vNon={false} valeur={false} onChange={rien} />)
    expect(html).toMatch(/class="choix-b ton-non on"/)
    expect(html).not.toMatch(/ton-oui on/)
  })

  it('libellés, icônes et sous-texte ; ton marque par défaut ; compact', () => {
    const html = renderToStaticMarkup(<Choix<'vsf' | 'normale'> compact valeur="vsf" onChange={rien}
      options={[{ v: 'vsf', l: 'Commande VSF', icone: '📦', sous: 'détail' }, { v: 'normale', l: 'Commande normale', icone: '🛒' }]} />)
    expect(html).toMatch(/class="choix-g compact"/)
    expect(html).toMatch(/ton-marque on/)
    expect(html).toContain('<small>détail</small>')
    expect(html).toContain('🛒')
    expect(html).toContain('grid-template-columns:repeat(2, minmax(0, 1fr))')
  })

  it('désactivé : tous les boutons le sont', () => {
    const html = renderToStaticMarkup(<OuiNon valeur={null} onChange={rien} disabled oui="Oui, disponible" />)
    expect(html.match(/disabled=""/g)).toHaveLength(2)
    expect(html).toContain('Oui, disponible')
  })

  // 10/12/2026 (fusion messagerie) : « À qui parlez-vous ? » : une option grisée seule, explication au survol, passage à la ligne
  it('option off : seule celle-ci est désactivée, avec son aide ; auto = colonnes qui passent à la ligne', () => {
    const html = renderToStaticMarkup(<Choix auto valeur="equipe" onChange={rien} options={[
      { v: 'equipe', l: 'Équipe' }, { v: 'calibreur', l: 'Calibreur', off: true, aide: 'Pas encore de calibreur' }]} />)
    expect(html.match(/disabled=""/g)).toHaveLength(1)
    expect(html).toContain('title="Pas encore de calibreur"')
    expect(html).toContain('auto-fit')
  })
})
