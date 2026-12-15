import type { FileContent, FileDiff } from '@shared/files'
import pathsSource from '../../chat/lib/paths.ts?raw'

/**
 * Contenus d'exemple du bac à sable de la visionneuse (développement seulement) : aucune donnée
 * réelle, rien ne vient du disque ni du processus principal.
 */

export const ROOT = '/Users/ndaen/app-idea/wally'
const NOW = Date.now()

const textFile = (path: string, text: string): FileContent => ({
  kind: 'text',
  path,
  text,
  size: new TextEncoder().encode(text).length,
  mtimeMs: NOW,
})

// ─── Code ───────────────────────────────────────────────────────────────────

export const TS_PATH = `${ROOT}/src/renderer/src/chat/lib/paths.ts`
export const tsFile = textFile(TS_PATH, pathsSource)

/** La même source, retouchée : lignes changées, un bloc retiré, un bloc ajouté. */
function editedSource(): string {
  const lines = pathsSource.split('\n')
  const out: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ''
    if (line.startsWith('const URL_RE')) {
      out.push('/** URL web ; les URL `file://` sont traitées comme des chemins. */')
      out.push('const URL_RE = /https?:\\/\\/[^\\s<>"\'`)]+/g')
      continue
    }
    if (line.startsWith('function count(')) {
      // Bloc retiré : `count` disparaît au profit d'une version plus courte.
      out.push('const count = (text: string, char: string): number => text.split(char).length - 1')
      while (i < lines.length && lines[i] !== '}') i++
      continue
    }
    if (line.startsWith('export function resolvePath(')) {
      out.push('/** Chemin absolu, `~/…` développé si le dossier personnel est connu. */')
      out.push('export function resolveHome(path: string, home: string | undefined): string {')
      out.push("  if (!home || !(path === '~' || path.startsWith('~/'))) return path")
      out.push('  return home + path.slice(1)')
      out.push('}')
      out.push('')
    }
    out.push(line.replace('Raccourcit un chemin pour l', 'Raccourcit un chemin pour l’'))
  }
  return out.join('\n')
}

export const diffModified: FileDiff = {
  path: TS_PATH,
  original: pathsSource,
  modified: editedSource(),
  binary: false,
}

const NEW_PATH = `${ROOT}/src/renderer/src/viewer/lib.ts`
export const diffNew: FileDiff = {
  path: NEW_PATH,
  original: null,
  modified: pathsSource.split('\n').slice(0, 60).join('\n'),
  binary: false,
}

const DELETED_PATH = `${ROOT}/src/renderer/src/old/legacy.ts`
export const diffDeleted: FileDiff = {
  path: DELETED_PATH,
  original: pathsSource.split('\n').slice(150, 205).join('\n'),
  modified: null,
  binary: false,
}

/** Le fichier tel qu'il est sur le disque, d'après la version « après » d'un diff. */
export const textFileOf = (diff: FileDiff): FileContent => textFile(diff.path, diff.modified ?? '')

export const diffBinary: FileDiff = {
  path: `${ROOT}/build/icon.png`,
  original: null,
  modified: null,
  binary: true,
}

// ─── Markdown ───────────────────────────────────────────────────────────────

export const MD_PATH = `${ROOT}/docs/guide.md`

const MARKDOWN = `---
name: visionneuse
description: Exemple de document avec en-tête YAML, comme les fichiers d'agents et de skills.
---

# Visionneuse de fichiers

[![build](https://img.shields.io/badge/build-passing-brightgreen.svg)](https://github.com) ![licence](https://img.shields.io/badge/licence-MIT-blue)

La visionneuse affiche les fichiers du projet **en lecture seule** : source colorée, aperçu du Markdown, images, PDF et diff Git. Voir la [spec](./spec.md#fichiers), les [leçons](../docs/LESSONS.md) ou le code dans \`src/renderer/src/viewer/FileViewer.tsx:42\`.

| But | Commande |
|---|---|
| Dev | \`npm run dev\` |
| Tests | \`npm test\` |

\`\`\`bash
$ npm run build
\`\`\`

## Ce qui est pris en charge

| Contenu | Mode par défaut | Autres modes |
|---|---|---|
| Markdown, SVG | Aperçu | Source, Changements |
| Code, JSON, texte | Source | Changements |
| Images, PDF | Aperçu | — |
| Binaire, trop gros | Message | Changements |

- [x] Lecture seule : CodeMirror refuse toute saisie
- [x] ⌘F, ⌘A, copier
- [ ] Édition (hors v1, et c'est voulu)

> Les images distantes ne sont jamais chargées : la CSP les bloque, pour ne rien révéler à leur serveur.

## Exemple de code

\`\`\`ts
export function defaultMode(path: string): ViewerMode {
  return isMarkdownPath(path) ? 'preview' : 'source'
}
\`\`\`

## Schéma

\`\`\`mermaid
flowchart LR
  A[Colonne Fichiers] -->|clic| B(Onglet)
  A -->|espace| C(Aperçu rapide)
  B --> D{Mode}
  D --> E[Aperçu]
  D --> F[Source]
  D --> G[Changements]
\`\`\`

## Images

Image relative (résolue depuis \`docs/\`, servie par \`wally-file:\` dans l'app) :

![Maquette de Noah](./maquette.png)

Image distante, remplacée par son texte : ![Capture distante](https://example.com/capture.png)

---

Un lien vers un fichier hors du projet : \`~/.claude/settings.json\`, et une URL : https://codemirror.net.
`

export const mdFile = textFile(MD_PATH, MARKDOWN)

// ─── Gros fichiers ──────────────────────────────────────────────────────────

const WORDS = 'session agent fichier onglet aperçu source diff ligne chemin projet branche commit'.split(' ')

function record(i: number) {
  return {
    id: `evt_${i.toString(36).padStart(6, '0')}`,
    index: i,
    type: i % 7 === 0 ? 'tool_use' : i % 3 === 0 ? 'assistant' : 'user',
    timestamp: new Date(NOW - i * 61_000).toISOString(),
    cwd: ROOT,
    text: Array.from({ length: 8 + (i % 13) }, (_, k) => WORDS[(i + k * 5) % WORDS.length]).join(' '),
    usage: { input_tokens: (i * 37) % 9000, output_tokens: (i * 13) % 2000, cached: i % 2 === 0 },
    tags: ['wally', i % 2 ? 'terminal' : 'app'],
  }
}

/** JSON indenté de plusieurs Mo (~40 000 enregistrements). */
export function bigJson(): FileContent {
  const data = {
    version: 3,
    generated: new Date(NOW).toISOString(),
    events: Array.from({ length: 16_000 }, (_, i) => record(i)),
  }
  return textFile(`${ROOT}/data/events.json`, JSON.stringify(data, null, 2))
}

/** JSONL aux lignes longues, comme une session de Claude Code. */
export function bigJsonl(): FileContent {
  const lines = Array.from({ length: 6_000 }, (_, i) =>
    JSON.stringify({
      ...record(i),
      message: { role: 'assistant', content: `${'Lorem ipsum dolor sit amet. '.repeat(20 + (i % 30))}` },
    }),
  )
  return textFile(`${ROOT}/data/session.jsonl`, lines.join('\n'))
}

// ─── Images ─────────────────────────────────────────────────────────────────

/** Image en data URL (le bac à sable n'a pas le protocole `wally-file:`), avec de la transparence. */
export function pngFile(width: number, height: number, name: string): FileContent {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (ctx) {
    const gradient = ctx.createLinearGradient(0, 0, width, height)
    gradient.addColorStop(0, '#8e7be9')
    gradient.addColorStop(1, '#7fcfc4')
    ctx.fillStyle = gradient
    const r = Math.min(width, height) * 0.08
    ctx.beginPath()
    ctx.roundRect(width * 0.08, height * 0.1, width * 0.84, height * 0.8, r)
    ctx.fill()
    ctx.fillStyle = 'rgba(17, 18, 20, 0.85)'
    ctx.font = `600 ${Math.round(height * 0.12)}px Inter, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('Wally', width / 2, height / 2)
    ctx.clearRect(width * 0.7, height * 0.62, width * 0.14, height * 0.18)
  }
  const url = canvas.toDataURL('image/png')
  return {
    kind: 'image',
    path: `${ROOT}/assets/${name}`,
    mediaType: 'image/png',
    url,
    size: Math.round((url.length * 3) / 4),
    mtimeMs: NOW,
  }
}

export const SVG_PATH = `${ROOT}/build/logo.svg`
export const svgFile = textFile(
  SVG_PATH,
  `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240" viewBox="0 0 240 240">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#8e7be9"/>
      <stop offset="1" stop-color="#6759a9"/>
    </linearGradient>
  </defs>
  <rect x="20" y="20" width="200" height="200" rx="44" fill="url(#g)"/>
  <path d="M68 86l22 70 30-52 30 52 22-70" fill="none" stroke="#fff" stroke-width="14" stroke-linecap="round" stroke-linejoin="round"/>
</svg>
`,
)

// ─── États ──────────────────────────────────────────────────────────────────

export const missingFile: FileContent = { kind: 'missing', path: `${ROOT}/src/old/legacy.ts` }
export const directoryFile: FileContent = { kind: 'directory', path: `${ROOT}/src` }
export const binaryFile: FileContent = {
  kind: 'binary',
  path: `${ROOT}/dist/Wally.zip`,
  size: 87_400_000,
  mtimeMs: NOW,
}
export const tooLargeFile: FileContent = {
  kind: 'too-large',
  path: `${ROOT}/data/huge.log`,
  size: 48_600_000,
  limit: 10 * 1024 * 1024,
  mtimeMs: NOW,
}
export const pdfFile: FileContent = {
  kind: 'pdf',
  path: `${ROOT}/docs/facture.pdf`,
  url: `wally-file://local${ROOT}/docs/facture.pdf`,
  size: 182_000,
  mtimeMs: NOW,
}

// ─── README au motif GitHub (HTML dans le Markdown) ─────────────────────────

/** Dans le dossier du bac à sable : ses images relatives (`assets/…`) existent vraiment. */
export const README_PATH = `${ROOT}/src/renderer/src/viewer/sandbox/README.md`

export const readmeFile = textFile(
  README_PATH,
  `<p align="center">
  <img src="assets/logo.svg" width="128" alt="Orbit">
</p>

<h1 align="center">Orbit</h1>

<p align="center">
  Un minuteur de concentration qui vit dans la barre des menus.<br>
  <a href="https://example.com/orbit">Site</a> · <a href="docs/guide.md">Guide</a> · <a href="CHANGELOG.md">Nouveautés</a>
</p>

<p align="center">
  <a href="https://example.com/orbit/demo"><img src="assets/apercu.svg" width="520" alt="Voir la démo d'Orbit (30 s)"></a>
</p>

## Installation

Téléchargez la dernière version, puis lancez-la. Raccourci global : <kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>O</kbd>.

<details>
<summary>Compiler depuis les sources</summary>

\`\`\`sh
git clone https://example.com/orbit.git
cd orbit && make
\`\`\`

</details>

## Notes

- Compatible macOS 14<sup>+</sup>, détails dans \`docs/guide.md\`.
- Une capture en http n'est pas chargée : <img src="http://example.com/ancienne.png" alt="ancienne capture">
- Le HTML dangereux est retiré : <script>alert('non')</script><img src="assets/logo.svg" width="20" onerror="alert('non')" alt="logo">

<p align="right"><sub>Fait avec soin, en français.</sub></p>
`,
)

// ─── Fichiers sur une ligne (bouton « Formater ») ───────────────────────────

/** JSON compact sur une seule ligne (~100 Ko), comme une réponse d'API enregistrée. */
export function minifiedJson(): FileContent {
  const data = {
    version: 3,
    generated: new Date(NOW).toISOString(),
    big: 0,
    events: Array.from({ length: 300 }, (_, i) => record(i)),
  }
  // Un entier au-delà de 2^53, écrit tel quel dans le texte : le formatage doit le garder intact.
  const text = JSON.stringify(data).replace('"big":0', '"big":12345678901234567890')
  return textFile(`${ROOT}/data/api-response.json`, text)
}

export const minifiedJs = textFile(
  `${ROOT}/dist/app.min.js`,
  Array.from(
    { length: 12 },
    (_, i) =>
      `function f${i}(a,b){if(!a)return null;const c=a.map(d=>d*${i + 2}).filter(Boolean);for(let e=0;e<c.length;e++){b&&b(c[e],e)}return{total:c.reduce((x,y)=>x+y,0),count:c.length,label:"lot ${i}"}}`,
  ).join(';'),
)

export const brokenJson = textFile(
  `${ROOT}/data/broken.json`,
  '{"name":"orbit","tags":["minuteur" "focus"],"version":3}',
)

export const tsconfigFile = textFile(
  `${ROOT}/tsconfig.json`,
  '{\n  // Options du compilateur\n  "compilerOptions": {"strict": true, "target": "ES2023", /* bloc */ "paths": {"@shared/*": ["./src/shared/*"]},},\n}\n',
)
