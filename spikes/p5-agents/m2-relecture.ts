// Spike phase 5 / M2 : coût de relecture d'une conversation, tel que le fait
// `SessionService.getConversation` (src/main/sessions/service.ts) : getSessionMessages (SDK) ‖
// readSubagents, puis buildConversation. Ne stocke ni n'affiche aucun contenu : uniquement des temps.
//
// Bundle (`<dir>` doit résoudre node_modules) :
//   ./node_modules/.bin/rolldown spikes/p5-agents/m2-relecture.ts --format esm --platform node \
//     --external @anthropic-ai/claude-agent-sdk --file <dir>/m2.mjs
// `CACHE=1 node …` mesure la relecture avec le cache de la tâche 2.
// Usage : `node <dir>/m2.mjs <configDir> <sessionId> <runs> [loopSeconds loopRate]`
//   CLAUDE_CONFIG_DIR=<configDir> est posé par ce script avant le chargement du SDK.
import { monitorEventLoopDelay, performance } from 'node:perf_hooks'
import { open, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { readSubagents, SubagentCache } from '../../src/main/sessions/subagents'
import { buildConversation, type TranscriptEntry } from '../../src/main/sessions/transcript'

const [configDir, sessionId, runsArg, loopSecArg, loopRateArg] = process.argv.slice(2)
process.env.CLAUDE_CONFIG_DIR = configDir
const sdk = await import('@anthropic-ai/claude-agent-sdk')

// Dossier projet de la session dans le dossier de config temporaire, et son cwd (lu dans l'en-tête, comme list.ts).
const projects = join(configDir as string, 'projects')
let projectDir = ''
for (const f of await readdir(projects)) {
  if (await stat(join(projects, f, `${sessionId}.jsonl`)).catch(() => null)) projectDir = join(projects, f)
}
const fd = await open(join(projectDir, `${sessionId}.jsonl`), 'r')
const head = Buffer.alloc(256 * 1024)
const { bytesRead } = await fd.read(head, 0, head.length, 0)
await fd.close()
const cwd = /"cwd":"((?:[^"\\]|\\.)*)"/.exec(head.subarray(0, bytesRead).toString('utf8'))?.[1] as string
const sessionDir = join(projectDir, sessionId as string)
// Avec `CACHE=1` : un cache des sous-agents partagé entre relectures, comme `SessionService`.
const cache = process.env.CACHE === '1' ? new SubagentCache() : undefined

async function readOnce() {
  const t0 = performance.now()
  let tMain = 0
  let tSub = 0
  const [main, subagents] = await Promise.all([
    sdk.getSessionMessages(sessionId as string, { dir: cwd, includeSystemMessages: true }).then((m) => {
      tMain = performance.now() - t0
      return m
    }),
    readSubagents(sessionDir, cache).then((s) => {
      tSub = performance.now() - t0
      return s
    }),
  ])
  const t1 = performance.now()
  buildConversation({ sessionId: sessionId as string, cwd, main: main as unknown as TranscriptEntry[], subagents, live: false })
  const t2 = performance.now()
  return { total: t2 - t0, main: tMain, sub: tSub, build: t2 - t1, messages: main.length, agents: subagents.length }
}

const pct = (a: number[], p: number) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.round(p * (a.length - 1)))] as number
const runs = Number(runsArg ?? 7)
const results = []
for (let i = 0; i < runs; i++) results.push(await readOnce())
const ms = (k: 'total' | 'main' | 'sub' | 'build') => results.map((r) => r[k])
const round = (n: number) => Math.round(n)
console.log(
  JSON.stringify({
    sessionMessages: results[0]?.messages,
    agents: results[0]?.agents,
    runs,
    premier: round(results[0]?.total ?? 0),
    totalP50: round(pct(ms('total'), 0.5)),
    totalMax: round(Math.max(...ms('total'))),
    sdkMainP50: round(pct(ms('main'), 0.5)),
    subagentsP50: round(pct(ms('sub'), 0.5)),
    buildP50: round(pct(ms('build'), 0.5)),
  }),
)

// Coûts séparés (un à la fois, hors parallélisme) : ce que gagnerait un cache des sous-agents.
{
  const alone: { main: number[]; sub: number[] } = { main: [], sub: [] }
  for (let i = 0; i < runs; i++) {
    let t = performance.now()
    await sdk.getSessionMessages(sessionId as string, { dir: cwd, includeSystemMessages: true })
    alone.main.push(performance.now() - t)
    t = performance.now()
    await readSubagents(sessionDir, cache)
    alone.sub.push(performance.now() - t)
  }
  console.log(JSON.stringify({ seul: { sdkMainP50: round(pct(alone.main, 0.5)), subagentsP50: round(pct(alone.sub, 0.5)) } }))
}

// Boucle : relectures enchaînées à `loopRate` par seconde (une seule à la fois, comme `reloadWatched` :
// si la précédente n'a pas fini, la suivante part dès qu'elle finit).
if (loopSecArg) {
  const seconds = Number(loopSecArg)
  const rate = Number(loopRateArg)
  const h = monitorEventLoopDelay({ resolution: 10 })
  h.enable()
  const start = performance.now()
  let done = 0
  const durations: number[] = []
  let next = start
  while (performance.now() - start < seconds * 1000) {
    const wait = next - performance.now()
    if (wait > 0) await new Promise((r) => setTimeout(r, wait))
    const t = performance.now()
    await readOnce()
    durations.push(performance.now() - t)
    done++
    next = Math.max(next + 1000 / rate, performance.now())
  }
  h.disable()
  console.log(
    JSON.stringify({
      boucle: { seconds, rate, relectures: done, parSeconde: +(done / seconds).toFixed(2), relectureP50: round(pct(durations, 0.5)), relectureMax: round(Math.max(...durations)) },
      retardBoucleMs: { p50: +(h.percentile(50) / 1e6).toFixed(1), p99: +(h.percentile(99) / 1e6).toFixed(1), max: +(h.max / 1e6).toFixed(1) },
    }),
  )
}
