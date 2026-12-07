// Rend les sessions du spike avec le vrai `buildTranscript` : quels items `command` obtient-on ?
// SPIKE_DIRS=nom=dossier,nom2=dossier2 npx vitest run -c spikes/h-shell/vitest.config.ts
import { getSessionMessages, listSessions } from '@anthropic-ai/claude-agent-sdk'
import { test } from 'vitest'
import { buildTranscript } from '../../src/main/sessions/transcript'

for (const spec of (process.env.SPIKE_DIRS ?? '').split(',').filter(Boolean)) {
  const [nom, dossier] = spec.split('=')
  test(`rendu ${nom}`, async () => {
    process.env.CLAUDE_CONFIG_DIR = `${dossier}/config`
    const sessions = await listSessions({ dir: `${dossier}/projet` })
    for (const s of sessions) {
      const msgs = await getSessionMessages(s.sessionId, { dir: `${dossier}/projet` })
      const { items } = buildTranscript(msgs as never)
      const vue = (items as Array<Record<string, unknown>>).map((i) => ({
        kind: i.kind,
        name: i.name,
        args: i.args,
        output: i.output,
        text: typeof i.text === 'string' ? i.text.slice(0, 80) : undefined,
      }))
      console.log(`## ${nom}\n${JSON.stringify(vue)}`)
    }
  })
}
