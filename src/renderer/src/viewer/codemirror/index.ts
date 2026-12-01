import { standardKeymap } from '@codemirror/commands'
import { bracketMatching, type LanguageSupport, syntaxHighlighting } from '@codemirror/language'
import { getChunks, getOriginalDoc, unifiedMergeView } from '@codemirror/merge'
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search'
import {
  Compartment,
  EditorState,
  type Extension,
  StateEffect,
  StateField,
  type Text,
} from '@codemirror/state'
import {
  Decoration,
  type DecorationSet,
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from '@codemirror/view'
import { loadLanguage } from './language'
import { createSearchPanel } from './searchPanel'
import { frenchPhrases, wallyHighlightStyle, wallyTheme } from './theme'

/**
 * Éditeur CodeMirror 6 en lecture seule : source d'un fichier et diff Git (unifiedMergeView).
 * Ce module est chargé à la demande (`import()` dans `../editor.tsx`) : CodeMirror et ses
 * grammaires ne pèsent rien au démarrage de l'app.
 */

/**
 * Au-delà (en caractères), pas de coloration. La grammaire analyse le document en tâche de fond par
 * tranches de 100 ms : sur un JSON de 7 Mo, une douzaine de tranches d'affilée après un saut en fin
 * de fichier, et le défilement saccade pendant ce temps (mesuré dans le bac à sable). Sous 1 Mo,
 * deux tranches au plus.
 */
export const MAX_HIGHLIGHT = 1_000_000

/** Grammaire du fichier, ou `null` (fichier inconnu, ou trop gros pour être coloré). */
export function languageFor(filename: string, length: number): Promise<LanguageSupport | null> {
  return length > MAX_HIGHLIGHT ? Promise.resolve(null) : loadLanguage(filename)
}

// ─── Ligne visée (`fichier:42`) ─────────────────────────────────────────────

const setRevealed = StateEffect.define<number | null>()
const revealedLine = Decoration.line({ class: 'cm-wally-revealed' })

const revealedField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(decorations, tr) {
    let next = decorations.map(tr.changes)
    for (const effect of tr.effects) {
      if (effect.is(setRevealed)) {
        next = effect.value === null ? Decoration.none : Decoration.set([revealedLine.range(effect.value)])
      }
    }
    return next
  },
  provide: (field) => EditorView.decorations.from(field),
})

/** Durée du surlignage, un peu plus que l'animation `wally-reveal` du thème. */
const REVEAL_MS = 1900

// ─── Socle commun ───────────────────────────────────────────────────────────

function baseExtensions(language: LanguageSupport | null, wrap: boolean): Extension[] {
  return [
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightActiveLine(),
    highlightSpecialChars(),
    // Curseur fixe et discret : il sert à naviguer et sélectionner au clavier, pas à écrire.
    drawSelection({ cursorBlinkRate: 0 }),
    bracketMatching(),
    highlightSelectionMatches(),
    // Lecture seule : CodeMirror refuse toute saisie, collage, coupe ou dépôt. Le contenu reste
    // éditable au sens du DOM pour garder le focus, la sélection au clavier, ⌘A et ⌘F.
    EditorState.readOnly.of(true),
    EditorView.contentAttributes.of({
      spellcheck: 'false',
      autocorrect: 'off',
      autocapitalize: 'off',
      'aria-readonly': 'true',
    }),
    search({
      top: true,
      createPanel: createSearchPanel,
      // Le résultat courant au milieu de la vue, pas au ras du bord.
      scrollToMatch: (range) => EditorView.scrollIntoView(range, { y: 'center' }),
    }),
    // Déplacements et sélection au clavier (flèches, Page↑/↓, ⌘↑/↓, ⌘A…) ; les commandes d'écriture
    // de ce jeu de touches ne font rien sur un état en lecture seule.
    keymap.of([...searchKeymap, ...standardKeymap]),
    frenchPhrases,
    wallyTheme,
    syntaxHighlighting(wallyHighlightStyle),
    revealedField,
    wrap ? EditorView.lineWrapping : [],
    language ?? [],
  ]
}

/** CodeMirror lit `\r\n` et `\r` comme des fins de ligne et les rend en `\n`. */
const normalize = (text: string): string => (text.includes('\r') ? text.replace(/\r\n?/g, '\n') : text)

/** Le plus petit remplacement qui fait passer `doc` à `text` : la position de lecture est gardée. */
function minimalChange(doc: Text, text: string): { from: number; to: number; insert: string } | null {
  const current = doc.toString()
  if (current === text) return null
  const max = Math.min(current.length, text.length)
  let start = 0
  while (start < max && current.charCodeAt(start) === text.charCodeAt(start)) start++
  let endOld = current.length
  let endNew = text.length
  while (endOld > start && endNew > start && current.charCodeAt(endOld - 1) === text.charCodeAt(endNew - 1)) {
    endOld--
    endNew--
  }
  return { from: start, to: endOld, insert: text.slice(start, endNew) }
}

// ─── Source ─────────────────────────────────────────────────────────────────

export interface SourceEditor {
  /** Nouveau contenu du fichier (modifié sur le disque) : la position de lecture est gardée. */
  setText(text: string): void
  /** Fait défiler jusqu'à la ligne (1-based), la centre, y place le curseur et la surligne un instant. */
  reveal(line: number): void
  focus(): void
  destroy(): void
}

export function createSourceEditor(
  parent: HTMLElement,
  options: { text: string; language: LanguageSupport | null; wrap: boolean },
): SourceEditor {
  // La grammaire se retire si le texte affiché dépasse le seuil (un JSON minifié reformaté grossit).
  const languageSlot = new Compartment()
  let highlighted = options.language !== null && options.text.length <= MAX_HIGHLIGHT
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: normalize(options.text),
      extensions: [
        baseExtensions(null, options.wrap),
        languageSlot.of(highlighted && options.language ? options.language : []),
      ],
    }),
  })
  let revealTimer: ReturnType<typeof setTimeout> | undefined

  return {
    setText(text) {
      const next = normalize(text)
      const change = minimalChange(view.state.doc, next)
      if (!change) return
      const effects: StateEffect<unknown>[] = []
      const wanted = options.language !== null && next.length <= MAX_HIGHLIGHT
      if (wanted !== highlighted) {
        highlighted = wanted
        effects.push(languageSlot.reconfigure(wanted && options.language ? options.language : []))
      }
      // Presque tout a changé (affichage reformaté, fichier réécrit) : on repart du début.
      const rewritten = change.to - change.from > view.state.doc.length / 2
      view.dispatch({
        changes: change,
        effects,
        ...(rewritten ? { selection: { anchor: 0 }, scrollIntoView: true } : {}),
      })
    },
    reveal(lineNumber) {
      const doc = view.state.doc
      const line = doc.line(Math.min(Math.max(1, Math.floor(lineNumber) || 1), doc.lines))
      view.dispatch({
        selection: { anchor: line.from },
        effects: [EditorView.scrollIntoView(line.from, { y: 'center' }), setRevealed.of(line.from)],
      })
      clearTimeout(revealTimer)
      revealTimer = setTimeout(() => view.dispatch({ effects: setRevealed.of(null) }), REVEAL_MS)
    },
    focus() {
      view.focus()
    },
    destroy() {
      clearTimeout(revealTimer)
      view.destroy()
    },
  }
}

// ─── Diff ───────────────────────────────────────────────────────────────────

export interface DiffStats {
  added: number
  removed: number
}

export interface DiffEditor {
  stats: DiffStats
  focus(): void
  destroy(): void
}

/** Nombre de lignes couvertes par `[from, to)`, où `to` pointe juste après le saut de la dernière ligne. */
function linesIn(doc: Text, from: number, to: number): number {
  if (to <= from) return 0
  return doc.lineAt(Math.min(to - 1, doc.length)).number - doc.lineAt(from).number + 1
}

/** Lignes d'un document entier, sans la ligne vide qui suit un saut de ligne final. */
function lineTotal(doc: Text): number {
  if (doc.length === 0) return 0
  return doc.lines - (doc.line(doc.lines).length === 0 ? 1 : 0)
}

/**
 * Diff en lecture seule.
 * - Fichier modifié : diff unifié (le document affiché est la version actuelle, les lignes retirées
 *   au-dessus de celles qui les remplacent, les zones inchangées repliées).
 * - Fichier nouveau (`original` vide) ou supprimé (`modified` vide) : le fichier lui-même, teinté en
 *   ajout ou en retrait. Le diff unifié y montrerait une ligne vide fantôme (un document a toujours
 *   au moins une ligne) et perdrait les numéros de ligne du fichier supprimé.
 */
export function createDiffEditor(
  parent: HTMLElement,
  options: { original: string; modified: string; language: LanguageSupport | null; wrap: boolean },
): DiffEditor {
  const whole = options.original === '' ? 'added' : options.modified === '' ? 'removed' : null
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: normalize(whole === 'removed' ? options.original : options.modified),
      extensions: [
        baseExtensions(options.language, options.wrap),
        whole
          ? EditorView.editorAttributes.of({ class: `cm-wally-${whole}` })
          : unifiedMergeView({
              original: normalize(options.original),
              mergeControls: false,
              highlightChanges: true,
              gutter: true,
              syntaxHighlightDeletions: true,
              collapseUnchanged: { margin: 3, minSize: 6 },
              // Diff borné dans le temps : au-delà, CodeMirror retombe sur un diff grossier mais rapide.
              diffConfig: { scanLimit: 1000, timeout: 500 },
            }),
      ],
    }),
  })

  const stats: DiffStats = { added: 0, removed: 0 }
  if (whole === 'added') stats.added = lineTotal(view.state.doc)
  else if (whole === 'removed') stats.removed = lineTotal(view.state.doc)
  else {
    const original = getOriginalDoc(view.state)
    for (const chunk of getChunks(view.state)?.chunks ?? []) {
      stats.removed += linesIn(original, chunk.fromA, chunk.toA)
      stats.added += linesIn(view.state.doc, chunk.fromB, chunk.toB)
    }
  }

  return {
    stats,
    focus() {
      view.focus()
    },
    destroy() {
      view.destroy()
    },
  }
}
