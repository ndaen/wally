import { describe, expect, it } from 'vitest'
import indexHtml from '../../../../../src/renderer/index.html?raw'
import frameHtml from '../../../../../src/renderer/mermaid-frame.html?raw'
import codeBlockSource from './CodeBlock.tsx?raw'
import { svgResult } from './mermaid'
import { CONFIG } from './mermaidConfig'

describe('configuration Mermaid', () => {
  it('verrouille les clés qui laissent fuiter (themeCSS, themeVariables, fontFamily)', () => {
    expect(CONFIG.securityLevel).toBe('strict')
    for (const key of ['themeCSS', 'themeVariables', 'fontFamily', 'dompurifyConfig', 'secure']) {
      expect(CONFIG.secure).toContain(key)
    }
    expect(CONFIG.htmlLabels).toBe(false)
    expect(CONFIG.flowchart?.htmlLabels).toBe(false)
  })

  it('dompurifyConfig interdit img/image/style/foreignObject (texte des labels seulement)', () => {
    const forbidden = (CONFIG.dompurifyConfig as { FORBID_TAGS?: string[] }).FORBID_TAGS ?? []
    for (const tag of ['img', 'image', 'style', 'foreignObject']) expect(forbidden).toContain(tag)
  })
})

describe('iframe de rendu sans réseau', () => {
  it('sa CSP interdit toute image distante et la page parente accepte l’iframe', () => {
    expect(frameHtml).toContain("default-src 'none'")
    expect(frameHtml).toMatch(/img-src data:[;"]/)
    expect(frameHtml).not.toContain('https:')
    expect(indexHtml).toContain("frame-src 'self'")
  })
})

describe('svgResult', () => {
  it('produit une URL data: et la taille du viewBox', () => {
    const r = svgResult('<svg viewBox="0 0 120.5 40"><g/></svg>')
    expect('src' in r && r.src.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true)
    expect(r).toMatchObject({ width: 120.5, height: 40 })
  })

  it('ne lève pas sur un surrogate isolé', () => {
    const r = svgResult('<svg viewBox="0 0 1 1"><text>x\ud800y</text></svg>')
    expect('src' in r && r.src.includes('%EF%BF%BD')).toBe(true)
  })

  it('déclare xmlns:xlink quand le SVG utilise xlink:href (une seule fois)', () => {
    const svg = '<svg viewBox="0 0 1 1"><a xlink:href="https://x.test"/></svg>'
    const r = svgResult(svg)
    const decoded = 'src' in r ? decodeURIComponent(r.src.split(',')[1] ?? '') : ''
    expect(decoded).toContain('<svg xmlns:xlink="http://www.w3.org/1999/xlink" viewBox')
    const again = svgResult(decoded)
    expect(
      'src' in again && decodeURIComponent(again.src.split(',')[1] ?? '').match(/xmlns:xlink/g),
    ).toHaveLength(1)
  })
})

describe('MermaidBlock', () => {
  it("n'utilise plus dangerouslySetInnerHTML", () => {
    expect(codeBlockSource).not.toContain('dangerouslySetInnerHTML')
    expect(codeBlockSource).not.toContain('biome-ignore lint/security')
  })
})
