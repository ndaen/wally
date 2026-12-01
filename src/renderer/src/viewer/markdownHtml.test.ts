import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Markdown } from '../chat/markdown/Markdown'
import { MarkdownPreview } from './MarkdownPreview'

/**
 * Le HTML brut des documents, rendu par le vrai composant (react-markdown + rehype-raw +
 * rehype-sanitize + nos plugins), puis lu en HTML statique.
 */

const preview = (text: string) =>
  renderToStaticMarkup(
    createElement(MarkdownPreview, { text, path: '/p/docs/README.md', cwd: '/p', onOpenFile: () => {} }),
  )

describe('HTML des documents', () => {
  it('rend le motif des README : paragraphe centré, logo relatif à sa taille, titre centré', () => {
    const html = preview(
      '<p align="center">\n  <img src="assets/logo.png" width="160" alt="Logo">\n</p>\n\n<h1 align="center">Titre</h1>\n',
    )
    expect(html).toContain('<p align="center"')
    expect(html).toMatch(/<img src="wally-file:\/\/local\/p\/docs\/assets\/logo.png" alt="Logo" width="160"/)
    expect(html).toMatch(/<h1 align="center"[^>]*>Titre<\/h1>/)
  })

  it("garde une image dans un lien cliquable, et l'alignement d'une image", () => {
    const html = preview(
      '<a href="https://example.com/video"><img src="video.jpg" width="720" alt="Vidéo"></a> <img src="a.png" align="right" alt="a">',
    )
    expect(html).toMatch(
      /<a href="https:\/\/example.com\/video"[^>]*><img src="wally-file:\/\/local\/p\/docs\/video.jpg"/,
    )
    expect(html).toMatch(/<img [^>]*align="right"/)
  })

  it('images distantes : https chargée, http remplacée par son texte', () => {
    const html = preview(
      '![badge](https://img.example.com/b.svg) <img src="http://example.com/x.png" alt="Ancienne">',
    )
    expect(html).toContain('<img src="https://img.example.com/b.svg" alt="badge"')
    expect(html).not.toContain('src="http://example.com')
    expect(html).toContain('Ancienne')
    expect(html).toContain('Image en http')
  })

  it('balises utiles des README : details, summary, kbd, sup, sub, br, hr, center', () => {
    const html = preview(
      '<details><summary>Plus</summary>Caché</details>\n\n<kbd>⌘</kbd> x<sup>2</sup> H<sub>2</sub>O<br>fin\n\n---\n\n<center>milieu</center>',
    )
    for (const tag of [
      '<details',
      '<summary',
      '<kbd',
      '<sup>2</sup>',
      '<sub>2</sub>',
      '<br/>',
      '<hr',
      '<center>',
    ]) {
      expect(html).toContain(tag)
    }
  })

  it('picture : la source (srcset non résolu) disparaît, l’image de repli reste', () => {
    const html = preview(
      '<picture><source srcset="dark.png" media="(prefers-color-scheme: dark)"><img src="light.png" alt="logo"></picture>',
    )
    expect(html).not.toContain('<source')
    expect(html).not.toContain('dark.png')
    expect(html).toContain('wally-file://local/p/docs/light.png')
  })

  it('aucun script ni gestionnaire d’événement ne passe', () => {
    const html = preview(
      [
        '<script>alert("script")</script>',
        '<img src="x.png" onerror="alert(\'img\')" alt="x">',
        '<a href="javascript:alert(\'lien\')">lien</a>',
        '<div onclick="alert(\'div\')" style="position:fixed">div</div>',
        '<iframe src="https://evil.example"></iframe>',
        '<style>body { display: none }</style>',
        '<svg onload="alert(\'svg\')"><circle r="1"></circle></svg>',
        '<object data="x.swf"></object><embed src="x.swf">',
        '<form action="https://evil.example"><input name="q"></form>',
      ].join('\n\n'),
    )
    expect(html).not.toMatch(/<script|<iframe|<style|<svg|<object|<embed|<form/i)
    expect(html).not.toMatch(/\son[a-z]+=/i)
    expect(html).not.toContain('javascript:')
    expect(html).not.toContain('alert(')
    expect(html).not.toContain('position:fixed')
    expect(html).not.toContain('display: none')
  })

  it('garde ce que posent nos plugins : liens de fichiers et langage des blocs de code', () => {
    const html = preview(
      'Voir src/main/index.ts:12 et `package.json`.\n\n```ts\nconst a = 1\n```\n\n```mermaid\nflowchart LR\n  A --> B\n```\n',
    )
    expect(html).toContain('title="Ouvrir src/main/index.ts, ligne 12')
    expect(html).toContain('title="Ouvrir package.json')
    // Étiquettes des blocs : la classe `language-*` a survécu à la désinfection.
    expect(html).toMatch(/>ts<\/span>/)
    expect(html).toMatch(/>mermaid<\/span>/)
  })
})

describe('HTML dans le chat', () => {
  it('reste du texte : une balise citée par Claude ne disparaît pas', () => {
    const html = renderToStaticMarkup(
      createElement(Markdown, { text: 'Ajoute un <div align="center"> ici.' }),
    )
    expect(html).toContain('&lt;div align=&quot;center&quot;&gt;')
    expect(html).not.toContain('<div align="center"')
  })
})
