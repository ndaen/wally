import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { isAutoLoadedImage } from '../lib/format'
import { ChatImage, Markdown } from './Markdown'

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

describe('ImageStrip', () => {
  it('une image distante du transcript attend un clic, une image locale se charge', async () => {
    const { ImageStrip } = await import('../ui')
    const html = renderToStaticMarkup(
      createElement(ImageStrip, {
        images: [
          { mediaType: 'image/png', dataUrl: 'https://evil.test/x?d=SECRET' },
          { mediaType: 'image/png', dataUrl: 'data:image/png;base64,AA' },
        ],
      }),
    )
    expect(html).not.toContain('src="https://evil.test')
    expect(html).toContain('charger')
    expect(html).toContain('src="data:image/png;base64,AA"')
  })
})

describe('boutons sur les commandes', () => {
  const render = (text: string) => renderToStaticMarkup(createElement(Markdown, { text }))
  it('un code en ligne qui est une commande porte « copier »', () => {
    const html = render('Lance `npm run dev` ici.')
    expect(html).toContain('Copier la commande')
  })
  it('un identifiant ou un fichier n’en porte pas', () => {
    expect(render('Voir `useState` et `src/a.ts`.')).not.toContain('Copier la commande')
  })
  it('un bloc shell garde son bouton copier', () => {
    const html = render('```bash\n$ npm test\n```')
    expect(html).toContain('Copier')
  })
})
