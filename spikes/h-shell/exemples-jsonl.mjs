// Lecture seule : forme (sans contenu) des entrées `!cmd` dans les JSONL réels du CLI.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
const root = join(process.env.HOME, '.claude/projects')
const files = []
for (const d of readdirSync(root)) {
  const p = join(root, d)
  if (!statSync(p).isDirectory()) continue
  for (const f of readdirSync(p)) if (f.endsWith('.jsonl')) files.push(join(p, f))
}
let shown = 0
let nFiles = 0
for (const f of files) {
  const raw = readFileSync(f, 'utf8')
  if (!raw.includes('<bash-stdout>')) continue
  nFiles++
  if (shown > 8) continue
  const lines = raw.split('\n').filter(Boolean).map((l) => JSON.parse(l))
  lines.forEach((e, i) => {
    const c = e.message?.content
    const t = typeof c === 'string' ? c : JSON.stringify(c)
    if (!/<bash-(input|stdout|stderr)>/.test(t || '')) return
    if (shown++ > 8) return
    const next = lines[i + 1]
    console.log({
      type: e.type,
      role: e.message?.role,
      isMeta: e.isMeta,
      userType: e.userType,
      origin: e.origin,
      contentType: typeof c,
      tags: [...t.matchAll(/<(bash-[a-z]+)>/g)].map((m) => m[1]),
      hasUuid: !!e.uuid,
      parentIsPrev: i > 0 && e.parentUuid === lines[i - 1].uuid,
      nextType: next?.type,
      nextMeta: next?.isMeta,
      nextTags: [...(typeof next?.message?.content === 'string' ? next.message.content : '').matchAll(/<(bash-[a-z]+)>/g)].map((m) => m[1]),
    })
  })
}
console.log('fichiers avec bash-stdout:', nFiles)
