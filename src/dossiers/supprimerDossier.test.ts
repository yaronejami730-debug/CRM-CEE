import { describe, expect, it } from 'vitest'
import { confirmeNumero, fichiersParBucket } from './supprimerDossier'

describe('suppression de dossier', () => {
  it('lit les fichiers par bucket, ignore ce qui n’est pas un chemin', () => {
    const f = fichiersParBucket({ photos: ['a/b.jpg', '', 3, null], 'dossier-docs': 'pas-un-tableau', exports: ['x.pdf'] })
    expect(f.photos).toEqual(['a/b.jpg']); expect(f['dossier-docs']).toEqual([]); expect(f['client-docs']).toEqual([]); expect(f.exports).toEqual(['x.pdf'])
    expect(fichiersParBucket(null).photos).toEqual([])
  })
  it('le numéro saisi confirme le dossier, sans tenir compte de la casse, des espaces ni des tirets', () => {
    expect(confirmeNumero('d 26 0014', 'D-26-0014')).toBe(true)
    expect(confirmeNumero('D-26-0015', 'D-26-0014')).toBe(false)
    expect(confirmeNumero('', 'D-26-0014')).toBe(false)
  })
})
