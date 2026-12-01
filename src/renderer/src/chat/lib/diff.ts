/**
 * Diff ligne à ligne pour les cartes Edit/MultiEdit (`old_string` → `new_string`).
 * Préfixe et suffixe communs retirés, puis plus longue sous-suite commune sur le milieu.
 */

export type DiffLine = { kind: 'same' | 'add' | 'del'; text: string }
export type FoldedLine = DiffLine | { kind: 'fold'; count: number }

/** Au-delà, le milieu est affiché en « tout supprimé puis tout ajouté » (le tableau coûterait trop). */
const MAX_CELLS = 400_000

export function splitLines(text: string): string[] {
  if (text === '') return []
  const lines = text.split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  return lines
}

const same = (text: string): DiffLine => ({ kind: 'same', text })
const add = (text: string): DiffLine => ({ kind: 'add', text })
const del = (text: string): DiffLine => ({ kind: 'del', text })

function diffMiddle(a: string[], b: string[]): DiffLine[] {
  const n = a.length
  const m = b.length
  if (n === 0) return b.map(add)
  if (m === 0) return a.map(del)
  if (n * m > MAX_CELLS) return [...a.map(del), ...b.map(add)]

  // lcs[i][j] = longueur de la plus longue sous-suite commune de a[i..] et b[j..].
  const width = m + 1
  const lcs = new Uint32Array((n + 1) * width)
  const at = (i: number, j: number) => lcs[i * width + j] ?? 0
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * width + j] = a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1))
    }
  }

  // Remontée : à égalité, les suppressions passent avant les ajouts (lecture « avant → après »).
  const out: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    const left = a[i] ?? ''
    const right = b[j] ?? ''
    if (left === right) {
      out.push(same(left))
      i++
      j++
    } else if (at(i + 1, j) >= at(i, j + 1)) {
      out.push(del(left))
      i++
    } else {
      out.push(add(right))
      j++
    }
  }
  for (; i < n; i++) out.push(del(a[i] ?? ''))
  for (; j < m; j++) out.push(add(b[j] ?? ''))
  return out
}

export function diffLines(oldText: string, newText: string): DiffLine[] {
  const a = splitLines(oldText)
  const b = splitLines(newText)
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }
  return [
    ...a.slice(0, start).map(same),
    ...diffMiddle(a.slice(start, endA), b.slice(start, endB)),
    ...a.slice(endA).map(same),
  ]
}

export function diffStats(lines: DiffLine[]): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const line of lines) {
    if (line.kind === 'add') added++
    else if (line.kind === 'del') removed++
  }
  return { added, removed }
}

/**
 * Replie les longues plages inchangées : `keep` lignes de contexte de part et d'autre de chaque
 * changement. Sans aucun changement, rien n'est replié.
 */
export function foldContext(lines: DiffLine[], keep = 3): FoldedLine[] {
  if (!lines.some((l) => l.kind !== 'same')) return lines
  const out: FoldedLine[] = []
  let i = 0
  while (i < lines.length) {
    if (lines[i]?.kind !== 'same') {
      out.push(lines[i] as DiffLine)
      i++
      continue
    }
    let j = i
    while (j < lines.length && lines[j]?.kind === 'same') j++
    const isStart = i === 0
    const isEnd = j === lines.length
    const head = isStart ? 0 : keep
    const tail = isEnd ? 0 : keep
    const run = j - i
    if (run > head + tail + 1) {
      out.push(...lines.slice(i, i + head))
      out.push({ kind: 'fold', count: run - head - tail })
      out.push(...lines.slice(j - tail, j))
    } else {
      out.push(...lines.slice(i, j))
    }
    i = j
  }
  return out
}
