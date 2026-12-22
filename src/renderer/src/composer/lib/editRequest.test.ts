import { describe, expect, it } from 'vitest'
import { imageAttachments, onEditRequest, requestEdit } from './editRequest'

describe('imageAttachments', () => {
  it('rend les images en pièces jointes base64, sans le préfixe data:', () => {
    expect(imageAttachments([{ mediaType: 'image/png', dataUrl: 'data:image/png;base64,QUJD' }])).toEqual([
      { kind: 'image', name: 'image-1', mediaType: 'image/png', data: 'QUJD' },
    ])
  })
  it('écarte les formats que l’API ne lit pas et les URL sans base64', () => {
    expect(
      imageAttachments([
        { mediaType: 'image/heic', dataUrl: 'data:image/heic;base64,QUJD' },
        { mediaType: 'image/png', dataUrl: 'file:///x.png' },
      ]),
    ).toEqual([])
  })
})

describe('bus d’édition', () => {
  it('livre la demande à la barre abonnée, puis plus rien après désabonnement', () => {
    const seen: string[] = []
    const off = onEditRequest((r) => seen.push(r.targetId))
    requestEdit({ kind: 'edit', targetId: 'a', text: 't', attachments: [] })
    off()
    requestEdit({ kind: 'fork', targetId: 'b' })
    expect(seen).toEqual(['a'])
  })
})
