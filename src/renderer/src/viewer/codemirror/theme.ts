import { HighlightStyle } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { tags as t } from '@lezer/highlight'

/**
 * Thème de l'éditeur : les jetons de `styles.css` pour le cadre, les couleurs du thème Shiki
 * `wally-dark` (chat/markdown/highlight.ts) pour la coloration, afin qu'un fichier ouvert en onglet
 * ait les mêmes couleurs que le même code dans une réponse de Claude.
 */

const SYNTAX = {
  text: '#c3c5cb',
  comment: '#6c6f77',
  keyword: '#b7aaff',
  punctuation: '#8b8e95',
  string: '#8fc79a',
  regexp: '#e0939a',
  constant: '#d9ab5f',
  func: '#9cc2f7',
  type: '#7fcfc4',
  tag: '#e0939a',
  attribute: '#d9ab5f',
  property: '#cfd1d7',
  parameter: '#d7d8dc',
  heading: '#b7aaff',
  inserted: '#7dc38d',
  deleted: '#d58a91',
  changed: '#d3a351',
  meta: '#8e7be9',
}

export const wallyHighlightStyle = HighlightStyle.define([
  {
    tag: [t.comment, t.lineComment, t.blockComment, t.docComment],
    color: SYNTAX.comment,
    fontStyle: 'italic',
  },
  {
    tag: [
      t.keyword,
      t.controlKeyword,
      t.definitionKeyword,
      t.moduleKeyword,
      t.operatorKeyword,
      t.modifier,
      t.self,
    ],
    color: SYNTAX.keyword,
  },
  {
    tag: [t.punctuation, t.separator, t.bracket, t.angleBracket, t.squareBracket, t.paren, t.brace],
    color: SYNTAX.punctuation,
  },
  { tag: [t.operator, t.derefOperator, t.arithmeticOperator, t.logicOperator], color: SYNTAX.punctuation },
  { tag: [t.string, t.docString, t.character, t.special(t.string), t.monospace], color: SYNTAX.string },
  { tag: [t.regexp, t.escape], color: SYNTAX.regexp },
  {
    tag: [t.number, t.integer, t.float, t.bool, t.null, t.atom, t.unit, t.constant(t.name)],
    color: SYNTAX.constant,
  },
  {
    tag: [
      t.function(t.variableName),
      t.function(t.propertyName),
      t.function(t.definition(t.variableName)),
      t.macroName,
    ],
    color: SYNTAX.func,
  },
  { tag: [t.typeName, t.className, t.namespace, t.standard(t.typeName)], color: SYNTAX.type },
  { tag: [t.tagName], color: SYNTAX.tag },
  { tag: [t.attributeName], color: SYNTAX.attribute },
  { tag: [t.propertyName, t.definition(t.propertyName)], color: SYNTAX.property },
  { tag: [t.variableName, t.labelName], color: SYNTAX.text },
  { tag: [t.definition(t.variableName), t.local(t.variableName)], color: SYNTAX.parameter },
  { tag: [t.heading, t.heading1, t.heading2, t.heading3], color: SYNTAX.heading, fontWeight: '600' },
  { tag: [t.strong], fontWeight: '600' },
  { tag: [t.emphasis], fontStyle: 'italic' },
  { tag: [t.strikethrough], textDecoration: 'line-through' },
  { tag: [t.link], color: SYNTAX.func },
  { tag: [t.url], color: SYNTAX.punctuation },
  { tag: [t.quote], color: SYNTAX.comment },
  { tag: [t.inserted], color: SYNTAX.inserted },
  { tag: [t.deleted], color: SYNTAX.deleted },
  { tag: [t.changed], color: SYNTAX.changed },
  { tag: [t.meta, t.processingInstruction, t.annotation], color: SYNTAX.meta },
  { tag: [t.invalid], color: SYNTAX.deleted },
])

/** Fonds des lignes de diff : ceux des cartes Edit du chat (6 %), un cran plus marqués sur une page entière. */
const ADD_LINE = 'rgba(61, 162, 88, 0.08)'
const DEL_LINE = 'rgba(189, 61, 74, 0.08)'
const ADD_TEXT = 'rgba(125, 195, 141, 0.13)'
const DEL_TEXT = 'rgba(213, 138, 145, 0.15)'

export const wallyTheme = EditorView.theme(
  {
    '&': {
      height: '100%',
      color: SYNTAX.text,
      backgroundColor: 'var(--color-app)',
      fontSize: '12.5px',
    },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': {
      fontFamily: 'var(--font-mono)',
      lineHeight: '1.7',
      overscrollBehavior: 'contain',
    },
    '.cm-content': { padding: '10px 0 24px', caretColor: 'var(--color-ink-muted)' },
    '.cm-line': { padding: '0 24px 0 6px' },

    // Gouttière : numéros discrets, celui de la ligne active un ton plus clair.
    '.cm-gutters': {
      backgroundColor: 'var(--color-app)',
      color: 'var(--color-ink-faint)',
      border: 'none',
    },
    '.cm-lineNumbers .cm-gutterElement': {
      minWidth: '44px',
      padding: '0 10px 0 14px',
      fontSize: '11.5px',
    },
    '.cm-activeLine': { backgroundColor: 'rgba(255, 255, 255, 0.022)' },
    '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--color-ink-soft)' },

    // Sélection violette, comme `::selection` dans le reste de l'app.
    '.cm-selectionBackground': {
      background: 'color-mix(in srgb, var(--color-accent) 22%, transparent) !important',
    },
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground': {
      background: 'color-mix(in srgb, var(--color-accent) 34%, transparent) !important',
    },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--color-ink-muted)' },
    '.cm-selectionMatch': { backgroundColor: 'color-mix(in srgb, var(--color-accent) 14%, transparent)' },
    '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': {
      backgroundColor: 'transparent',
      outline: '1px solid var(--color-line-strong)',
    },
    '.cm-specialChar': { color: 'var(--color-del)' },

    // Résultats de recherche : ambre (`warn`), pour ne pas se confondre avec la sélection violette.
    '.cm-searchMatch': {
      backgroundColor: 'rgba(211, 163, 81, 0.16)',
      outline: '1px solid rgba(211, 163, 81, 0.32)',
      borderRadius: '2px',
    },
    '.cm-searchMatch.cm-searchMatch-selected': {
      backgroundColor: 'rgba(211, 163, 81, 0.42)',
      outlineColor: 'rgba(211, 163, 81, 0.7)',
    },

    // Ligne visée par un lien `fichier:ligne` : surlignée puis estompée.
    '.cm-wally-revealed': {
      animation: 'wally-reveal 1.8s ease-out forwards',
    },
    '@keyframes wally-reveal': {
      '0%, 35%': { backgroundColor: 'color-mix(in srgb, var(--color-accent) 24%, transparent)' },
      '100%': { backgroundColor: 'color-mix(in srgb, var(--color-accent) 7%, transparent)' },
    },

    // Panneau de recherche (voir searchPanel.ts).
    '.cm-panels': { backgroundColor: 'var(--color-panel)', color: 'var(--color-ink)' },
    '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--color-line)' },
    '.cm-wally-search': {
      display: 'flex',
      alignItems: 'center',
      gap: '4px',
      height: '36px',
      padding: '0 8px 0 12px',
      fontFamily: 'var(--font-sans)',
      fontSize: '12px',
    },
    '.cm-wally-search-field': {
      display: 'flex',
      alignItems: 'center',
      gap: '6px',
      height: '24px',
      width: '280px',
      maxWidth: '45%',
      padding: '0 8px',
      borderRadius: '6px',
      border: '1px solid var(--color-line-strong)',
      backgroundColor: 'var(--color-control)',
      color: 'var(--color-ink-faint)',
    },
    '.cm-wally-search-field:focus-within': { borderColor: 'var(--color-accent-strong)' },
    '.cm-wally-search-field.cm-wally-invalid': {
      borderColor: 'color-mix(in srgb, var(--color-del) 60%, transparent)',
    },
    '.cm-wally-search-field input': {
      flex: '1',
      minWidth: '0',
      height: '100%',
      border: 'none',
      outline: 'none',
      background: 'transparent',
      color: 'var(--color-ink-strong)',
      font: 'inherit',
    },
    '.cm-wally-search-field input::placeholder': { color: 'var(--color-ink-faint)' },
    '.cm-wally-search-count': {
      minWidth: '72px',
      padding: '0 6px',
      color: 'var(--color-ink-muted)',
      fontVariantNumeric: 'tabular-nums',
      whiteSpace: 'nowrap',
    },
    '.cm-wally-search-count.cm-wally-none': { color: 'var(--color-del)' },
    '.cm-wally-search button': {
      display: 'grid',
      placeItems: 'center',
      minWidth: '24px',
      height: '24px',
      padding: '0 5px',
      border: '1px solid transparent',
      borderRadius: '5px',
      background: 'transparent',
      color: 'var(--color-ink-muted)',
      font: 'inherit',
      fontSize: '11.5px',
      cursor: 'default',
    },
    '.cm-wally-search button:hover': { backgroundColor: 'var(--color-hover)', color: 'var(--color-ink)' },
    '.cm-wally-search button:disabled': { opacity: '0.4', backgroundColor: 'transparent' },
    '.cm-wally-search button[aria-pressed="true"]': {
      backgroundColor: 'var(--color-accent-bg)',
      borderColor: 'var(--color-accent-line)',
      color: 'var(--color-accent-ink)',
    },
    '.cm-wally-search .cm-wally-sep': {
      width: '1px',
      height: '14px',
      margin: '0 4px',
      backgroundColor: 'var(--color-line-strong)',
    },
    '.cm-wally-search .cm-wally-close': { marginLeft: 'auto' },

    // Diff (unifiedMergeView) : couleurs des cartes Edit du chat.
    '&.cm-merge-b .cm-changedLine, .cm-inlineChangedLine': { backgroundColor: ADD_LINE },
    '&.cm-merge-b .cm-changedText': { background: ADD_TEXT, borderRadius: '2px' },
    '.cm-deletedChunk': { backgroundColor: DEL_LINE, padding: '0 0 0 6px' },
    '.cm-deletedChunk .cm-deletedLine': { padding: '0 24px 0 0' },
    '.cm-deletedChunk .cm-deletedText, &.cm-merge-b .cm-deletedText': {
      background: DEL_TEXT,
      borderRadius: '2px',
    },
    '.cm-deletedChunk del': { textDecoration: 'none' },
    '.cm-changeGutter': { width: '3px', padding: '0', marginLeft: '2px' },
    '&.cm-merge-b .cm-changedLineGutter': { backgroundColor: 'var(--color-add)' },
    '.cm-deletedLineGutter': { backgroundColor: 'var(--color-del)' },
    // Fichier entièrement ajouté ou retiré : toutes les lignes teintées, un trait continu en marge.
    '&.cm-wally-added .cm-line': { backgroundColor: ADD_LINE },
    '&.cm-wally-removed .cm-line': { backgroundColor: DEL_LINE },
    '&.cm-wally-added .cm-gutters': { boxShadow: 'inset -3px 0 0 var(--color-add)' },
    '&.cm-wally-removed .cm-gutters': { boxShadow: 'inset -3px 0 0 var(--color-del)' },
    // Pas de marge sur un widget de bloc : CodeMirror ne la mesure pas et la gouttière se décalerait.
    '.cm-collapsedLines': {
      padding: '4px 12px',
      border: 'none',
      background: 'var(--color-card) !important',
      borderTop: '1px solid var(--color-line)',
      borderBottom: '1px solid var(--color-line)',
      color: 'var(--color-ink-muted) !important',
      fontFamily: 'var(--font-sans)',
      fontSize: '11.5px',
      cursor: 'pointer',
    },
    '.cm-collapsedLines:hover': {
      color: 'var(--color-ink) !important',
      background: 'var(--color-hover) !important',
    },
    '.cm-collapsedLines:before, .cm-collapsedLines:after': {
      content: '"⋯"',
      color: 'var(--color-ink-faint)',
    },
  },
  { dark: true },
)

/** Textes de CodeMirror, en français. */
export const frenchPhrases = EditorState.phrases.of({
  Find: 'Rechercher',
  Replace: 'Remplacer',
  next: 'suivant',
  previous: 'précédent',
  all: 'tout',
  'match case': 'respecter la casse',
  regexp: 'expression régulière',
  'by word': 'mot entier',
  close: 'fermer',
  'current match': 'résultat actuel',
  'on line': 'à la ligne',
  'Go to line': 'Aller à la ligne',
  go: 'aller',
  'Control character': 'Caractère de contrôle',
  '$ unchanged lines': '$ lignes inchangées',
  '$ more lines': '$ lignes de plus',
})
