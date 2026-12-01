/**
 * Partage structurel : renvoie `next`, mais en réutilisant chaque sous-objet de `prev` resté
 * identique en profondeur. Le processus principal renvoie toute la conversation à chaque
 * changement (copie IPC, donc de nouveaux objets) ; grâce à ce partage, les éléments inchangés
 * gardent leur identité et les composants mémoïsés ne se redessinent pas.
 */
export function replaceEqualDeep<T>(prev: unknown, next: T): T {
  if (prev === next) return next
  const prevIsArray = Array.isArray(prev)
  const nextIsArray = Array.isArray(next)
  if (prevIsArray && nextIsArray) {
    const a = prev as unknown[]
    const b = next as unknown[]
    let equal = a.length === b.length
    const copy = b.map((value, i) => {
      const shared = replaceEqualDeep(a[i], value)
      if (shared !== a[i]) equal = false
      return shared
    })
    return (equal ? prev : copy) as T
  }
  if (!prevIsArray && !nextIsArray && isPlainObject(prev) && isPlainObject(next)) {
    const a = prev as Record<string, unknown>
    const b = next as Record<string, unknown>
    const keys = Object.keys(b)
    let equal = keys.length === Object.keys(a).length
    const copy: Record<string, unknown> = {}
    for (const key of keys) {
      const shared = replaceEqualDeep(a[key], b[key])
      if (shared !== a[key] || !Object.hasOwn(a, key)) equal = false
      copy[key] = shared
    }
    return (equal ? prev : copy) as T
  }
  return next
}

function isPlainObject(value: unknown): boolean {
  if (value === null || typeof value !== 'object') return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}
