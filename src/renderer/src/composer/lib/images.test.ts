import { describe, expect, it } from 'vitest'
import { base64Length, fitWithin, imagePlan, MAX_IMAGE_BASE64, reductionSides } from './images'

describe('imagePlan', () => {
  it('envoie telle quelle une image légère d’un format lu par l’API', () => {
    expect(imagePlan('image/png', 200_000)).toBe('as-is')
    expect(imagePlan('image/webp', 2_600_000)).toBe('as-is')
  })

  it('réduit une image trop lourde une fois encodée, ou d’un autre format', () => {
    // 2,7 Mo d'octets → 3,6 Mo en base64 : au-delà de la cible.
    expect(imagePlan('image/jpeg', 2_700_000)).toBe('reduce')
    expect(imagePlan('image/bmp', 10_000)).toBe('reduce')
    expect(imagePlan('image/heic', 10_000)).toBe('reduce')
  })

  it('joint comme fichier ce qui n’est pas une image, et le SVG (du texte)', () => {
    expect(imagePlan('application/pdf', 10_000)).toBe('file')
    expect(imagePlan('', 10)).toBe('file')
    expect(imagePlan('image/svg+xml', 10_000)).toBe('file')
  })
})

describe('base64Length', () => {
  it('compte 4 caractères par groupe de 3 octets entamé', () => {
    expect(base64Length(3)).toBe(4)
    expect(base64Length(4)).toBe(8)
    expect(base64Length(2_625_000)).toBe(MAX_IMAGE_BASE64)
  })
})

describe('fitWithin', () => {
  it('ramène le plus grand côté sous la limite en gardant les proportions', () => {
    expect(fitWithin(4000, 3000, 2048)).toEqual({ width: 2048, height: 1536 })
    expect(fitWithin(1000, 5000, 2048)).toEqual({ width: 410, height: 2048 })
  })

  it('n’agrandit jamais', () => {
    expect(fitWithin(800, 600, 2048)).toEqual({ width: 800, height: 600 })
  })
})

describe('reductionSides', () => {
  it('part de 2048 et réduit d’un quart à chaque essai', () => {
    expect(reductionSides(6000, 4000)).toEqual([2048, 1536, 1152, 864, 648])
  })

  it('part de la taille de l’image si elle est plus petite', () => {
    expect(reductionSides(1200, 800)).toEqual([1200, 900, 675, 506, 380])
    expect(reductionSides(80, 40)).toEqual([80])
  })
})
