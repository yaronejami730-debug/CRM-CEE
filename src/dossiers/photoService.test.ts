// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'

const queued: Record<string, unknown>[] = []
vi.mock('../supabase', () => ({ supabase: {} }))
vi.mock('../offline/outbox', () => ({ enqueue: async (op: Record<string, unknown>) => { queued.push(op) }, nextSeq: () => 1 }))

import { enqueuePhoto } from './photoService'
import { PHOTO_STEPS } from './photoSteps'
import type { Dossier } from './types'

const d = { id: 'D1', plaque: 'AB-123-CD', numero: 'D-26-0001' } as Dossier
const step = (k: string) => PHOTO_STEPS.find((s) => s.key === k)!
const shot = (o: Record<string, unknown> = {}) => ({ blob: new Blob(['jpeg-bytes'], { type: 'image/jpeg' }), deviceTime: new Date('2026-10-20T09:00:00Z'), fix: { lat: 48.85, lng: 2.35, accuracy: 6 }, hasExif: true, ...o })

beforeEach(() => { queued.length = 0 })

describe('métadonnées de preuve à chaque photo', () => {
  it('empreinte SHA-256 de l\'original, navigateur, GPS + précision, phase déduite de l\'étape, auteur du serveur', async () => {
    const id = await enqueuePhoto(d, step('pe_baie'), shot())
    const op = queued[0]
    expect(op).toMatchObject({ type: 'photo', id, dossierId: 'D1', stepKey: 'pe_baie', phase: 'pendant', captureMode: 'camera', gpsSource: 'navigateur', plaque: 'AB-123-CD', numero: 'D-26-0001' })
    expect(op.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(op.userAgent).toBe(navigator.userAgent.slice(0, 300)); expect((op.userAgent as string).length).toBeGreaterThan(0)
    expect(op.deviceTime).toBe('2026-10-20T09:00:00.000Z'); expect(op.fix).toEqual({ lat: 48.85, lng: 2.35, accuracy: 6 })
  })
  it('même contenu = même empreinte ; contenu différent = empreinte différente', async () => {
    await enqueuePhoto(d, step('av_face'), shot()); await enqueuePhoto(d, step('av_face'), shot()); await enqueuePhoto(d, step('av_face'), shot({ blob: new Blob(['autre']) }))
    expect(queued[0].sha256).toBe(queued[1].sha256); expect(queued[2].sha256).not.toBe(queued[0].sha256)
  })
  it('position tirée de l\'EXIF : origine notée ; sans position : « GPS non disponible » (pas d\'origine)', async () => {
    await enqueuePhoto(d, step('av_face'), shot({ fixSource: 'exif' }))
    await enqueuePhoto(d, step('av_face'), shot({ fix: null }))
    expect(queued[0].gpsSource).toBe('exif'); expect(queued[1]).toMatchObject({ fix: null, gpsSource: null })
  })
  it('galerie : mode de capture noté ; photo de contrôle : élément lié et phase donnée', async () => {
    await enqueuePhoto(d, step('av_vin'), shot({ captureMode: 'galerie' }))
    await enqueuePhoto(d, { ...step('av_face'), key: 'ck_av_pluie', label: 'Contrôle : pluie' }, shot(), { checklistItem: 'av_pluie', phase: 'avant' })
    expect(queued[0].captureMode).toBe('galerie'); expect(queued[1]).toMatchObject({ stepKey: 'ck_av_pluie', checklistItem: 'av_pluie', phase: 'avant' })
  })
})
