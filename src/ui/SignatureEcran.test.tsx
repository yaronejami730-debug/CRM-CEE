// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import SignatureEcran, { tailleChangee } from './SignatureEcran'

// 17/12/2026 : la zone de signature se réinitialise quand son cadre change vraiment de taille (téléphone tourné, fenêtre redimensionnée)

describe('tailleChangee', () => {
  it('première mesure, largeur, hauteur ou densité différentes : oui', () => {
    expect(tailleChangee(null, { w: 298, h: 180, d: 3 })).toBe(true)
    expect(tailleChangee({ w: 298, h: 180, d: 3 }, { w: 749, h: 177, d: 3 })).toBe(true)
    expect(tailleChangee({ w: 298, h: 180, d: 3 }, { w: 298, h: 200, d: 3 })).toBe(true)
    expect(tailleChangee({ w: 298, h: 180, d: 2 }, { w: 298, h: 180, d: 3 })).toBe(true)
  })
  it('moins d’un demi-pixel d’écart : non', () => {
    expect(tailleChangee({ w: 298, h: 180, d: 3 }, { w: 298.3, h: 179.8, d: 3 })).toBe(false)
  })
})

describe('SignatureEcran', () => {
  let rect = { width: 298, height: 180 }
  let rappels: (() => void)[] = []
  const disconnect = vi.fn()
  const ctx = { setTransform: vi.fn(), scale: vi.fn(), fillRect: vi.fn(), beginPath: vi.fn(), arc: vi.fn(), fill: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(),
    fillStyle: '', lineCap: '', lineJoin: '', lineWidth: 0, strokeStyle: '' }
  let hote: HTMLDivElement, racine: Root

  beforeEach(() => {
    rect = { width: 298, height: 180 }; rappels = []; disconnect.mockClear(); Object.values(ctx).forEach((f) => typeof f === 'function' && (f as ReturnType<typeof vi.fn>).mockClear())
    vi.stubGlobal('ResizeObserver', class { constructor(cb: () => void) { rappels.push(cb) } observe() {} disconnect() { disconnect() } })
    Object.defineProperty(window, 'devicePixelRatio', { value: 3, configurable: true })
    vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({ left: 0, top: 0, x: 0, y: 0, right: rect.width, bottom: rect.height, ...rect, toJSON: () => ({}) }) as DOMRect)
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ctx as unknown as CanvasRenderingContext2D)
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    hote = document.createElement('div'); document.body.appendChild(hote); racine = createRoot(hote)
  })
  afterEach(() => { act(() => racine.unmount()); hote.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

  const canvas = () => hote.querySelector('canvas')!
  const valider = () => Array.from(hote.querySelectorAll('button')).find((b) => b.textContent === 'Valider la signature')!
  const signer = () => act(() => {
    canvas().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 20, clientY: 40, pointerId: 1 }))
    canvas().dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 250, clientY: 60, pointerId: 1 }))
    canvas().dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: 250, clientY: 60, pointerId: 1 }))
  })

  it('taille du canvas = cadre × densité, puis réinitialisée quand le cadre change vraiment (trace effacée)', () => {
    act(() => racine.render(<SignatureEcran titre="Bon pour réception" onValider={() => undefined} />))
    expect([canvas().width, canvas().height]).toEqual([894, 540])
    expect(ctx.scale).toHaveBeenLastCalledWith(3, 3)
    signer()
    expect(valider().disabled).toBe(false)

    // même taille (premier rappel de l'observateur) : rien ne bouge, la signature reste
    const remplissages = ctx.fillRect.mock.calls.length
    act(() => rappels.forEach((f) => f()))
    expect(ctx.fillRect.mock.calls.length).toBe(remplissages)
    expect(valider().disabled).toBe(false)

    // téléphone tourné : nouvelle taille, fond repeint, signature effacée et message
    rect = { width: 749, height: 177 }
    act(() => rappels.forEach((f) => f()))
    expect([canvas().width, canvas().height]).toEqual([2247, 531])
    expect(ctx.fillRect).toHaveBeenLastCalledWith(0, 0, 749, 177)
    expect(valider().disabled).toBe(true)
    expect(hote.textContent).toContain('signez à nouveau')

    // le client resigne : le message disparaît
    signer()
    expect(valider().disabled).toBe(false)
    expect(hote.textContent).not.toContain('signez à nouveau')
  })

  it('observateur débranché au démontage', () => {
    act(() => racine.render(<SignatureEcran titre="x" onValider={() => undefined} />))
    expect(disconnect).not.toHaveBeenCalled()
    act(() => racine.unmount())
    expect(disconnect).toHaveBeenCalledTimes(1)
    racine = createRoot(hote)   // afterEach démonte de nouveau sans erreur
  })
})
