import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ChatImage, isAutoLoadedImage, Markdown } from './Markdown'

describe('images du chat', () => {
  it('ne charge que wally-file: et data: d’office', () => {
    expect(isAutoLoadedImage('wally-file:///tmp/a.png')).toBe(true)
    expect(isAutoLoadedImage('data:image/png;base64,AAAA')).toBe(true)
    expect(isAutoLoadedImage('https://evil.example/x.png?q=secret')).toBe(false)
    expect(isAutoLoadedImage('http://evil.example/x.png')).toBe(false)
    expect(isAutoLoadedImage('//evil.example/x.png')).toBe(false)
  })

  it('une image distante devient un bouton, sans balise <img> (donc aucune requête)', () => {
    const html = renderToStaticMarkup(
      createElement(Markdown, { text: '![logo](https://evil.example/x.png?q=1)' }),
    )
    expect(html).not.toContain('<img')
    expect(html).toContain('<button')
    expect(html).toContain('logo')
  })

  it('une image locale ou incorporée reste une balise <img>', () => {
    expect(
      renderToStaticMarkup(createElement(ChatImage, { src: 'wally-file:///a.png', alt: 'a' })),
    ).toContain('<img')
    expect(
      renderToStaticMarkup(createElement(ChatImage, { src: 'data:image/png;base64,AA', alt: 'b' })),
    ).toContain('<img')
  })
})
