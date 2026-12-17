// Spike 1.7 : branchement d'une session pour « éditer et renvoyer ». Jetable.
// Usage : spikes/clean-env.sh node spikes/edit/edit.mjs   (KEEP=1 garde le dossier)
import fs from 'node:fs'
import { forkSession } from '../../node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs'
import { run, log, dumpEntries, entries, hash, jsonlPath, root, configDir } from './lib.mjs'

const ASK = 'Liste les mots secrets que je t’ai donnés dans cette conversation (ALPHA, BRAVO, CHARLIE…). Réponds seulement par la liste.'
const chain = (sid) => entries(sid).filter((e) => e.uuid && !e.isSidechain)
const isPrompt = (e) => e.type === 'user' && !e.isMeta && (typeof e.message?.content === 'string' || (Array.isArray(e.message?.content) && e.message.content.every((b) => b.type === 'text' || b.type === 'image')))
const txt = (e) => typeof e.message.content === 'string' ? e.message.content : e.message.content.map((b) => b.text ?? '').join('')
const userPrompts = (sid) => chain(sid).filter(isPrompt)

// --- Session source : 3 tours (le 2e utilise un outil)
const t1 = await run('Le mot secret 1 est ALPHA. Réponds seulement « ok1 ».')
const S = t1.sid
await run('Lis le fichier a.txt avec l’outil Read puis dis son contenu. Le mot secret 2 est BRAVO.', { resume: S })
await run('Le mot secret 3 est CHARLIE. Réponds seulement « ok3 ».', { resume: S })
const prompts = userPrompts(S)
const p3 = prompts[2]
const prev3 = p3.parentUuid
log('source', S, 'prompt3', p3.uuid.slice(0, 8), 'parent (à viser)', prev3.slice(0, 8))
const hSrc = hash(S)
const check = (label, r, sid) => {
  const ans = r.text.replace(/\s+/g, ' ')
  log(label, 'sid', sid === S ? 'SAME' : 'nouveau', '| ALPHA', /ALPHA/.test(ans), 'BRAVO', /BRAVO/.test(ans), 'CHARLIE', /CHARLIE/.test(ans), '| source intacte', hash(S) === hSrc, '|', ans.slice(0, 80))
}

// --- (b) resume + forkSession + resumeSessionAt (+ resumeDropsTurn)
const b = await run(ASK, { resume: S, forkSession: true, resumeSessionAt: prev3, resumeDropsTurn: p3.uuid, persistSession: true })
check('(b) fork@parent+dropsTurn', b, b.sid)
log('(b) result', b.result.subtype, b.result.is_error ?? '')
dumpEntries(b.sid)

// --- (b2) idem, mais à l'assistant de fin de tour 2 explicitement (même uuid ?) et SANS dropsTurn
const b2 = await run(ASK, { resume: S, forkSession: true, resumeSessionAt: prev3 })
check('(b2) sans dropsTurn', b2, b2.sid)

// --- (c) refus : on coupe au tour 1 mais on déclare jeter le tour 3 → le tour 2 est aussi jeté
const p2 = prompts[1]
const c = await run(ASK, { resume: S, forkSession: true, resumeSessionAt: p2.parentUuid, resumeDropsTurn: p3.uuid })
log('(c) refus attendu →', c.result?.subtype, c.result?.is_error, c.result?.errors?.[0], '| exception:', c.error, '| source intacte', hash(S) === hSrc)

// --- (c2) uuid trop tôt : couper sur le prompt 3 lui-même (inclus) au lieu du parent
const c2 = await run(ASK, { resume: S, forkSession: true, resumeSessionAt: p3.uuid, resumeDropsTurn: p3.uuid })
log('(c2) coupe sur le prompt lui-même', c2.result?.subtype, c2.result?.errors?.[0], '| exception:', c2.error)

// --- (a) forkSession() puis resume du fork (compte les .jsonl avant/après pour les orphelins)
const f = await forkSession(S, { upToMessageId: prev3 })
log('(a) forkSession →', f.sessionId, 'fichier', !!jsonlPath(f.sessionId), '| source intacte', hash(S) === hSrc)
dumpEntries(f.sessionId)
const a = await run(ASK, { resume: f.sessionId })
check('(a) resume du fork', a, a.sid)

// --- (d) premier prompt : rien avant
log('(d) parent du premier prompt =', prompts[0].parentUuid)
const d = await run(ASK, { resume: S, forkSession: true, resumeSessionAt: prompts[0].parentUuid ?? undefined, resumeDropsTurn: prompts[0].uuid })
log('(d) ', d.result?.subtype, d.result?.errors?.[0], '| exception:', d.error, '| sid', d.sid ?? '-')

// --- (e) compaction : /compact puis tour 4 ; éditer le tour 4
await run('/compact', { resume: S })
await run('Le mot secret 4 est DELTA. Réponds seulement « ok4 ».', { resume: S })
const p4 = userPrompts(S).find((e) => /DELTA/.test(txt(e)))
log('(e) après compaction, prompt4 parent =', p4.parentUuid.slice(0, 8))
dumpEntries(S)
const hSrc2 = hash(S)
const e1 = await run('Liste les mots secrets que tu connais (ALPHA, BRAVO, CHARLIE, DELTA). Réponds seulement par la liste.', { resume: S, forkSession: true, resumeSessionAt: p4.parentUuid, resumeDropsTurn: p4.uuid })
log('(e) fork après compaction', e1.result.subtype, 'sid', e1.sid === S ? 'SAME' : 'nouveau', 'DELTA', /DELTA/.test(e1.text), '|', e1.text.replace(/\s+/g, ' ').slice(0, 100), '| source intacte', hash(S) === hSrc2)

// --- (e2) éditer un prompt ANTÉRIEUR à la compaction (prompt 3, CHARLIE)
const nFiles = () => fs.readdirSync(configDir + '/projects', { recursive: true }).filter((f) => f.endsWith('.jsonl')).length
const n0 = nFiles()
const e2 = await run(ASK, { resume: S, forkSession: true, resumeSessionAt: prev3, resumeDropsTurn: p3.uuid })
log('(e2) édition avant compaction', e2.result?.subtype, e2.result?.errors?.[0] ?? '', '| exception:', e2.error ?? '', '| sid', !e2.sid ? '-' : e2.sid === S ? 'SAME' : 'nouveau', 'CHARLIE', /CHARLIE/.test(e2.text), 'DELTA', /DELTA/.test(e2.text), '|', e2.text.replace(/\s+/g, ' ').slice(0, 100), '| source intacte', hash(S) === hSrc2, '| .jsonl avant/après', n0, nFiles())
if (e2.sid && e2.sid !== S) dumpEntries(e2.sid)
log('dossier', root)
if (!process.env.KEEP) fs.rmSync(root, { recursive: true, force: true })
