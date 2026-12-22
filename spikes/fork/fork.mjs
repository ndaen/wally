// Spike 1.8 : « Repartir d'ici » (fork gardé jusqu'à une réponse incluse). Jetable.
// Usage : spikes/clean-env.sh node spikes/fork/fork.mjs [a b c d e]   (KEEP=1 garde le dossier, DUMP=1 montre les JSONL)
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { getSessionInfo, query, renameSession } from '../../node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs'
import { configDir, dumpEntries, entries, hash, jsonlPath, log, opts, project, root, run } from '../edit/lib.mjs'

const parts = process.argv.slice(2).length ? process.argv.slice(2) : ['a', 'b', 'c', 'd', 'e']
const dir = fs.realpathSync(project)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const failures = []
const expect = (label, ok) => { if (!ok) failures.push(label); return ok ? 'OK' : 'ÉCHEC' }

const WORDS = ['ZINC', 'PAVOT', 'OTARIE', 'MENHIR']
// Mots sans suite logique, ni cités dans la question ni visibles ailleurs (description d'une commande) : haiku
// complétait ALPHA par BRAVO. La preuve de la coupe est le JSONL du fork (`gardés`), la réponse la confirme.
const ASK = 'Liste tous les mots secrets donnés dans cette conversation. Réponds seulement par la liste, sans outil.'
const secret = (n) => `Le mot secret ${n + 1} est ${WORDS[n]}. Réponds seulement « ok${n + 1} ».`

const chain = (sid) => entries(sid).filter((e) => e.uuid && !e.isSidechain)
const textOf = (e) => {
  const c = e.message?.content ?? e.content
  return typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => b.text ?? '').join('') : ''
}
/** Entrée (user ou system) dont le texte contient `needle`, hors méta. */
const find = (sid, needle) => {
  const e = chain(sid).find((x) => (x.type === 'user' || x.type === 'system') && !x.isMeta && textOf(x).includes(needle))
  if (!e) throw new Error(`entrée introuvable : ${needle}`)
  return e
}
const files = () => fs.readdirSync(path.join(configDir, 'projects'), { recursive: true }).filter((f) => /^[^/]+\/[^/]+\.jsonl$/.test(f)).length
const dump = (sid, force) => { if (force || process.env.DUMP) dumpEntries(sid) }

/** Processus gardé vivant, comme dans Wally (entrée en streaming). */
function live(extra = {}) {
  const queue = []
  let wake, ended = false
  const messages = []
  let error
  const input = (async function* () {
    for (;;) {
      if (queue.length) yield queue.shift()
      else if (ended) return
      else await new Promise((r) => { wake = r })
    }
  })()
  const q = query({ prompt: input, options: opts(extra) })
  const done = (async () => { try { for await (const m of q) messages.push(m) } catch (e) { error = e.message } })()
  const until = async (label, test, ms = 120_000) => {
    const end = Date.now() + ms
    for (;;) {
      const v = test()
      if (v) return v
      if (error || Date.now() > end) throw new Error(`${label} : ${error ?? 'délai dépassé'}`)
      await sleep(20)
    }
  }
  const results = () => messages.filter((m) => m.type === 'result')
  const push = (text, more = {}) => {
    queue.push({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] }, parent_tool_use_id: null, uuid: randomUUID(), origin: { kind: 'human' }, ...more })
    wake?.()
  }
  return {
    q, messages, until, results, push,
    get sid() { return messages.findLast((m) => m.type === 'system' && m.subtype === 'init')?.session_id },
    async turn(text, more) { const n = results().length; push(text, more); await until(text.slice(0, 30), () => results().length > n); return results().at(-1) },
    async close() { ended = true; wake?.(); q.close(); await done; await sleep(300) },
  }
}

/** Fork de S avec ces options ; `want` = mots attendus, `null` si le refus du garde-fou est attendu (rien d'exigé si absent) ; `gone` = texte qui ne doit plus être dans le fil. */
async function fork(label, S, extra, want, gone) {
  const h = hash(S), n = files()
  const r = await run(ASK, { resume: S, forkSession: true, settingSources: ['project'], ...extra })
  const ok = r.result?.subtype === 'success' && !r.error
  const known = WORDS.filter((w) => r.text.includes(w))
  const intact = hash(S) === h
  // Mots présents dans le fil du fork, sa question et sa réponse exclues.
  const thread = ok ? chain(r.sid).slice(0, chain(r.sid).findIndex((e) => textOf(e) === ASK)).map(textOf).join('\n') : ''
  const kept = WORDS.filter((w) => thread.includes(w))
  const nouveau = ok && r.sid !== S && jsonlPath(r.sid) !== undefined
  const verdict = want === undefined ? 'mesure' : expect(label, intact && (want === null ? !ok && files() === n && /Resume rejected by --resume-drops-turn:/.test(r.result?.errors?.[0] ?? '') : nouveau && known.join() === want.join() && kept.join() === want.join() && !(gone && thread.includes(gone))))
  log(`${label} → ${verdict} |`, ok ? `succès, id ${r.sid === S ? 'SAME' : 'nouveau'}, gardés [${kept}], connaît [${known}]${gone ? `, commande ${thread.includes(gone) ? 'PRÉSENTE' : 'absente'}` : ''}` : `REFUS ${r.result?.errors?.[0] ?? r.error}`, '| source intacte', intact, '| fichiers', n, '→', files())
  if (!intact) failures.push(`${label} : SOURCE MODIFIÉE`)
  if (ok) dump(r.sid)
  return r
}
const cut = (e) => ({ resumeSessionAt: e.parentUuid })
const cutDrop = (e) => ({ resumeSessionAt: e.parentUuid, resumeDropsTurn: e.uuid })

// ─── (a) dernière réponse, et réponse au milieu ─────────────────────────────
if (parts.includes('a')) {
  log('=== (a) fork complet')
  const S = (await run(secret(0))).sid
  await run(`Lis le fichier ${dir}/a.txt avec l’outil Read. ${secret(1)}`, { resume: S })
  await run(secret(2), { resume: S })
  dump(S, true)
  await fork('a1 sans resumeSessionAt', S, {}, ['ZINC', 'PAVOT', 'OTARIE'])
  await fork('a2 resumeSessionAt = dernière entrée', S, { resumeSessionAt: chain(S).at(-1).uuid }, ['ZINC', 'PAVOT', 'OTARIE'])
  const p2 = find(S, 'PAVOT'), p3 = find(S, 'OTARIE')
  await fork('a3 avant prompt 3 (dernier tour jeté) + dropsTurn', S, cutDrop(p3), ['ZINC', 'PAVOT'])
  await fork('a4 avant prompt 2 (DEUX tours jetés) + dropsTurn', S, cutDrop(p2), null)
  await fork('a5 avant prompt 2 (DEUX tours jetés) sans dropsTurn', S, cut(p2), ['ZINC'])
  await run('/compact', { resume: S })
  await run(secret(3), { resume: S })
  await fork('a6 avant prompt 3, compaction ENSUITE, + dropsTurn', S, cutDrop(p3), null)
  await fork('a7 avant prompt 3, compaction ENSUITE, sans dropsTurn', S, cut(p3), ['ZINC', 'PAVOT'])
}

// ─── (b) couper avant une commande ──────────────────────────────────────────
if (parts.includes('b')) {
  fs.mkdirSync(path.join(project, '.claude/commands'), { recursive: true })
  fs.writeFileSync(path.join(project, '.claude/commands/secret.md'), '---\ndescription: Commande de test\n---\nLe mot secret 2 est PAVOT. Réponds seulement « ok2 ».\n')
  const shell = async (s) => {
    await s.turn('<bash-input>cat secret.txt</bash-input>', { shouldQuery: false })
    await s.turn('<bash-stdout>Le mot secret 2 est PAVOT.</bash-stdout><bash-stderr></bash-stderr>', { shouldQuery: false })
  }
  const cases = [
    ['b1 commande qui lance un tour (/secret)', (s) => s.turn('/secret'), '<command-name>/secret'],
    ['b2 commande locale (/context)', (s) => s.turn('/context'), '<command-name>/context'],
    ['b3 !cmd', shell, '<bash-input>'],
  ]
  for (const [name, act, needle] of cases) {
    log('===', name)
    const s = live({ settingSources: ['project'] })
    await s.turn(secret(0))
    await act(s)
    const S = s.sid
    await s.close()
    dump(S, true)
    let e
    try { e = find(S, needle) } catch (err) { log('  ', err.message); failures.push(name); continue }
    log('   entrée visée', e.type, e.subtype ?? '', e.uuid.slice(0, 8), 'parent', e.parentUuid?.slice(0, 8))
    await fork(`${name}, en fin de session, sans dropsTurn`, S, cut(e), ['ZINC'], needle)
    await fork(`${name}, en fin de session, + dropsTurn`, S, cutDrop(e))
    await run(secret(2), { resume: S, settingSources: ['project'] })
    await fork(`${name}, suivie d'un tour, sans dropsTurn`, S, cut(e), ['ZINC'], needle)
    await fork(`${name}, suivie d'un tour, + dropsTurn`, S, cutDrop(e))
    const before = chain(S).find((x) => x.uuid === e.parentUuid)
    if (before?.isMeta) await fork(`${name}, coupe AVANT l'avertissement méta qui précède`, S, cut(before), ['ZINC'], '<local-command-caveat>')
    // Le prompt qui suit la commande : la coupe de « Modifier ».
    await fork(`${name}, coupe avant le prompt qui la suit, + dropsTurn`, S, cutDrop(find(S, 'OTARIE')), name.startsWith('b2') ? ['ZINC'] : ['ZINC', 'PAVOT'])
  }
}

// ─── (c) tour interrompu ────────────────────────────────────────────────────
if (parts.includes('c')) {
  for (const [name, prompt, ready] of [
    ['c1 interrompu pendant un outil', 'Le mot secret 2 est PAVOT. Lance avec Bash `echo un`, puis, dans un second appel Bash au premier plan, `for i in $(seq 60); do sleep 1; done`.',
      (s) => s.messages.filter((m) => m.type === 'assistant' && m.message.content.some((b) => b.type === 'tool_use' && /seq 60/.test(b.input?.command ?? ''))).length > 0],
    ['c2 interrompu pendant le texte', 'Le mot secret 2 est PAVOT. Écris une histoire de 1500 mots sur un phare, sans outil.',
      (s) => s.messages.filter((m) => m.type === 'stream_event' && m.event.type === 'content_block_delta' && m.event.delta.type === 'text_delta').length > 5],
  ]) {
    log('===', name)
    const s = live({ includePartialMessages: true })
    await s.turn(secret(0))
    s.push(prompt)
    await s.until('point d’interruption', () => ready(s))
    await sleep(500)
    await s.q.interrupt()
    await s.until('result interrompu', () => s.results().length >= 2)
    const S = s.sid
    await s.close()
    dump(S, true)
    await fork(`${name}, dernier tour, fork complet`, S, {}, ['ZINC', 'PAVOT'])
    await run(secret(2), { resume: S })
    const p = find(S, 'OTARIE')
    await fork(`${name}, avant le prompt suivant, + dropsTurn`, S, cutDrop(p), ['ZINC', 'PAVOT'])
    await fork(`${name}, avant le prompt suivant, sans dropsTurn`, S, cut(p), ['ZINC', 'PAVOT'])
  }
}

// ─── (d) titre ──────────────────────────────────────────────────────────────
if (parts.includes('d')) {
  const titles = async (sid) => {
    const lines = entries(sid).filter((e) => e.type === 'custom-title' || e.type === 'ai-title').map((e) => `${e.type}:${e.customTitle ?? e.aiTitle}`)
    const info = await getSessionInfo(sid, { dir })
    return { shown: info?.customTitle, text: `customTitle=${JSON.stringify(info?.customTitle)} firstPrompt=${JSON.stringify(info?.firstPrompt?.slice(0, 30))} lignes=[${lines.join(', ')}]` }
  }
  for (const renamed of [false, true]) {
    const S = (await run(secret(0))).sid
    await run(secret(1), { resume: S })
    if (renamed) await renameSession(S, 'Titre source', { dir })
    log(`=== (d) source ${renamed ? 'renommée' : 'jamais renommée'} :`, (await titles(S)).text)
    const h = hash(S)
    for (const when of ['pendant le tour', 'après le result']) {
      const name = `d ${renamed ? 'renommée' : 'non renommée'}, titre ${when}`
      const s = live({ resume: S, forkSession: true })
      const t0 = Date.now()
      s.push('Écris un texte de 150 mots sur la mer, sans outil.')
      await s.until('init', () => s.sid)
      const F = s.sid, tInit = Date.now() - t0
      await s.until('fichier', () => jsonlPath(F))
      log(`${name} : init à ${tInit} ms, JSONL à ${Date.now() - t0} ms, tour fini : ${s.results().length > 0}`)
      if (when === 'après le result') await s.until('result', () => s.results().length)
      await renameSession(F, 'Titre fork', { dir })
      log('   juste après renommage (tour fini :', `${s.results().length > 0})`, (await titles(F)).text)
      await s.until('result', () => s.results().length)
      await sleep(1000)
      const steps = [['fin du tour', async () => {}], ['2e tour, même processus', () => s.turn('Réponds « ok ».')], ['processus fermé', () => s.close()], ['reprise', () => run('Réponds « ok ».', { resume: F })]]
      for (const [step, act] of steps) {
        await act()
        await sleep(300)
        const t = await titles(F)
        log(`   ${step} → ${expect(`${name} / ${step}`, t.shown === 'Titre fork')}`, t.text)
      }
    }
    // Option `title` sur un fork complet (dernière réponse), sans renommage ensuite : fermeture puis reprise.
    const whole = live({ resume: S, forkSession: true, title: 'Titre option' })
    await whole.turn('Réponds « ok ».')
    const W = whole.sid
    for (const [step, act] of [['fin du tour', async () => {}], ['processus fermé', () => whole.close()], ['reprise', () => run('Réponds « ok ».', { resume: W })]]) {
      await act()
      await sleep(300)
      const t = await titles(W)
      log(`d option title, fork complet / ${step} → ${expect(`d option title, fork complet / ${step}`, t.shown === 'Titre option')}`, t.text)
    }
    // L'option `title` de query(), comme Wally l'enverrait (processus vivant, coupe au milieu), puis un renommage manuel.
    const name = `d ${renamed ? 'renommée' : 'non renommée'}, option title`
    const s = live({ resume: S, forkSession: true, ...cut(find(S, 'PAVOT')), title: 'Titre option' })
    s.push('Réponds « ok ».')
    await s.until('init', () => s.sid)
    const F = s.sid
    const steps = [
      ['fin du tour', 'Titre option', () => s.until('result', () => s.results().length)],
      ['2e tour', 'Titre option', () => s.turn('Réponds « ok ».')],
      ['renommé à la main', 'Titre manuel', () => renameSession(F, 'Titre manuel', { dir })],
      ['3e tour', 'Titre manuel', () => s.turn('Réponds « ok ».')],
      ['processus fermé', 'Titre manuel', () => s.close()],
      ['reprise', 'Titre manuel', () => run('Réponds « ok ».', { resume: F })],
    ]
    log(name, ': dès init', (await titles(F)).text)
    for (const [step, want, act] of steps) {
      await act()
      await sleep(300)
      const t = await titles(F)
      log(`   ${step} → ${expect(`${name} / ${step}`, t.shown === want)}`, t.text)
    }
    log('d source intacte →', expect('d source intacte', hash(S) === h))
  }
}

// ─── (e) sous-agents ────────────────────────────────────────────────────────
if (parts.includes('e')) {
  log('=== (e) réponse avec sous-agent')
  const S = (await run(secret(0))).sid
  await run('Utilise l’outil Agent (subagent_type general-purpose, run_in_background: false) avec la consigne exacte « Lance `echo sous-agent-vu` avec Bash puis réponds par sa sortie. ». Ensuite dis : fini. Le mot secret 2 est PAVOT.', { resume: S })
  await run(secret(2), { resume: S })
  dump(S, true)
  const full = await fork('e1 fork complet', S, {}, ['ZINC', 'PAVOT', 'OTARIE'])
  const mid = await fork('e2 avant le prompt 3 + dropsTurn', S, cutDrop(find(S, 'OTARIE')), ['ZINC', 'PAVOT'])
  // Le vrai service de Wally, chargé par Vite (alias `@shared`, TypeScript).
  const { createServer } = await import('../../node_modules/vite/dist/node/index.js')
  const repo = path.resolve(import.meta.dirname, '../..')
  const vite = await createServer({ root: repo, configFile: false, logLevel: 'error', server: { middlewareMode: true, ws: false, watch: null }, optimizeDeps: { noDiscovery: true }, resolve: { alias: { '@shared': path.join(repo, 'src/shared') } } })
  const { SessionService } = await vite.ssrLoadModule('/src/main/sessions/service.ts')
  const service = new SessionService()
  await service.listSessions()
  const show = async (label, sid) => {
    const conv = await service.getConversation(sid)
    const sub = path.join(path.dirname(jsonlPath(sid)), sid, 'subagents')
    log(`${label} : dossier subagents`, fs.existsSync(sub) ? fs.readdirSync(sub) : 'ABSENT')
    log('   items', conv.items.map((i) => i.kind + (i.blocks ? `(${i.blocks.map((b) => b.type === 'tool' ? `${b.call.name}${b.call.result ? '+résultat' : ''}` : b.type)})` : '')).join(' '))
    const { items, ...rest } = conv
    log('   reste', JSON.stringify(rest).slice(0, 900))
  }
  await show('source', S)
  await show('e1', full.sid)
  await show('e2', mid.sid)
  service.stop()
  await vite.close()
}

log('dossier', root)
if (!process.env.KEEP) fs.rmSync(root, { recursive: true, force: true })
log(failures.length ? `ÉCHECS : ${failures.join(' ; ')}` : 'aucun échec inattendu')
process.exit(failures.length ? 1 : 0)
