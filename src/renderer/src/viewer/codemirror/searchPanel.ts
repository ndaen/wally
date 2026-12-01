import {
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  SearchQuery,
  setSearchQuery,
} from '@codemirror/search'
import { type EditorView, type Panel, runScopeHandlers, type ViewUpdate } from '@codemirror/view'

/**
 * Panneau de recherche (⌘F) au style de Wally, à la place de celui de CodeMirror : champ, compteur
 * « 3 sur 17 », options casse / mot entier / expression régulière, précédent / suivant, fermer.
 * Pas de remplacement : la visionneuse est en lecture seule.
 */

/** Au-delà, le compteur affiche « 10 000+ » : compter plus coûterait sans rien apprendre. */
const MAX_MATCHES = 10_000
/** Sur un gros document, le décompte attend une courte pause de la frappe. */
const LARGE_DOC = 500_000
const COUNT_DELAY = 120

const numbers = new Intl.NumberFormat('fr-FR')

const ICONS = {
  search: ['M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0', 'm21 21-4.3-4.3'],
  previous: ['m18 15-6-6-6 6'],
  next: ['m6 9 6 6 6-6'],
  close: ['M18 6 6 18', 'm6 6 12 12'],
}

function icon(paths: string[], size = 13): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  for (const [name, value] of Object.entries({
    width: String(size),
    height: String(size),
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.9',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  })) {
    svg.setAttribute(name, value)
  }
  for (const d of paths) {
    const path = document.createElementNS(ns, 'path')
    path.setAttribute('d', d)
    svg.appendChild(path)
  }
  return svg
}

function button(title: string, content: string | SVGSVGElement, onClick: () => void): HTMLButtonElement {
  const el = document.createElement('button')
  el.type = 'button'
  el.title = title
  el.setAttribute('aria-label', title)
  if (typeof content === 'string') el.textContent = content
  else el.appendChild(content)
  // Garder le focus dans le champ : un clic sur un bouton ne doit pas l'en faire sortir.
  el.addEventListener('mousedown', (e) => e.preventDefault())
  el.addEventListener('click', onClick)
  return el
}

export function createSearchPanel(view: EditorView): Panel {
  let query = getSearchQuery(view.state)
  /** Positions des résultats, à plat : [from0, to0, from1, to1, …]. */
  let matches: number[] = []
  let capped = false
  let timer: ReturnType<typeof setTimeout> | undefined

  const dom = document.createElement('div')
  dom.className = 'cm-wally-search'

  const field = document.createElement('label')
  field.className = 'cm-wally-search-field'
  field.appendChild(icon(ICONS.search, 12))
  const input = document.createElement('input')
  input.type = 'text'
  input.placeholder = 'Rechercher dans le fichier'
  input.spellcheck = false
  input.value = query.search
  input.setAttribute('main-field', 'true')
  input.setAttribute('aria-label', 'Rechercher dans le fichier')
  field.appendChild(input)
  dom.appendChild(field)

  const count = document.createElement('span')
  count.className = 'cm-wally-search-count'
  count.setAttribute('aria-live', 'polite')
  dom.appendChild(count)

  const options = { caseSensitive: query.caseSensitive, wholeWord: query.wholeWord, regexp: query.regexp }
  const toggle = (key: keyof typeof options, label: string, title: string) => {
    const el = button(title, label, () => {
      options[key] = !options[key]
      el.setAttribute('aria-pressed', String(options[key]))
      commit()
    })
    el.setAttribute('aria-pressed', String(options[key]))
    dom.appendChild(el)
    return el
  }
  const caseButton = toggle('caseSensitive', 'Aa', 'Respecter la casse')
  const wordButton = toggle('wholeWord', 'Mot', 'Mot entier')
  const regexpButton = toggle('regexp', '.*', 'Expression régulière')

  const separator = document.createElement('span')
  separator.className = 'cm-wally-sep'
  dom.appendChild(separator)

  const previous = button('Résultat précédent (⇧↩)', icon(ICONS.previous), () => findPrevious(view))
  const next = button('Résultat suivant (↩)', icon(ICONS.next), () => findNext(view))
  dom.append(previous, next)

  const close = button('Fermer (Échap)', icon(ICONS.close), () => {
    closeSearchPanel(view)
    view.focus()
  })
  close.classList.add('cm-wally-close')
  dom.appendChild(close)

  function commit(): void {
    const next = new SearchQuery({ search: input.value, ...options })
    if (next.eq(query)) return
    query = next
    view.dispatch({ effects: setSearchQuery.of(next) })
  }

  function recount(): void {
    timer = undefined
    matches = []
    capped = false
    if (query.valid) {
      const cursor = query.getCursor(view.state)
      for (let r = cursor.next(); !r.done; r = cursor.next()) {
        matches.push(r.value.from, r.value.to)
        if (matches.length >= MAX_MATCHES * 2) {
          capped = true
          break
        }
      }
    }
    render()
  }

  function scheduleCount(): void {
    if (timer) clearTimeout(timer)
    if (view.state.doc.length > LARGE_DOC) timer = setTimeout(recount, COUNT_DELAY)
    else recount()
  }

  /** Rang du résultat sélectionné (recherche dichotomique), `-1` si la sélection n'en est pas un. */
  function currentIndex(): number {
    const { from, to } = view.state.selection.main
    let lo = 0
    let hi = matches.length / 2 - 1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      const start = matches[mid * 2] ?? 0
      if (start === from) return matches[mid * 2 + 1] === to ? mid : -1
      if (start < from) lo = mid + 1
      else hi = mid - 1
    }
    return -1
  }

  function render(): void {
    const total = matches.length / 2
    const empty = !query.search
    field.classList.toggle('cm-wally-invalid', !empty && !query.valid)
    count.classList.toggle('cm-wally-none', !empty && query.valid && total === 0)
    if (empty || !query.valid) count.textContent = ''
    else if (total === 0) count.textContent = 'Aucun résultat'
    else {
      const shown = `${numbers.format(total)}${capped ? '+' : ''}`
      const index = currentIndex()
      count.textContent =
        index >= 0 ? `${numbers.format(index + 1)} sur ${shown}` : `${shown} résultat${total > 1 ? 's' : ''}`
    }
    previous.disabled = total === 0
    next.disabled = total === 0
  }

  input.addEventListener('input', commit)
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      if (e.shiftKey) findPrevious(view)
      else findNext(view)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      closeSearchPanel(view)
      view.focus()
    } else if (runScopeHandlers(view, e, 'search-panel')) {
      e.preventDefault()
    }
  })

  return {
    dom,
    top: true,
    mount() {
      // Comme le panneau de CodeMirror : à l'ouverture, le champ prend le focus, texte sélectionné.
      input.select()
      recount()
    },
    update(update: ViewUpdate) {
      let queryChanged = false
      for (const tr of update.transactions) {
        for (const effect of tr.effects) {
          if (effect.is(setSearchQuery) && !effect.value.eq(query)) {
            // Requête posée de l'extérieur (⌘F sur une sélection, ⌘E…) : le panneau la reprend.
            query = effect.value
            input.value = query.search
            options.caseSensitive = query.caseSensitive
            options.wholeWord = query.wholeWord
            options.regexp = query.regexp
            caseButton.setAttribute('aria-pressed', String(query.caseSensitive))
            wordButton.setAttribute('aria-pressed', String(query.wholeWord))
            regexpButton.setAttribute('aria-pressed', String(query.regexp))
          }
          if (effect.is(setSearchQuery)) queryChanged = true
        }
      }
      if (queryChanged || update.docChanged) scheduleCount()
      else if (update.selectionSet) render()
    },
    destroy() {
      if (timer) clearTimeout(timer)
    },
  }
}
