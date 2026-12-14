// B1 : un dossier hostile, ouvert en mode SDK, exécute-t-il ses hooks / son MCP, et voit-il le token ?
// Usage : ../clean-env.sh node probe.mjs <defaut|durci>   — jetable. Le token n'est jamais écrit (présence seulement).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { query } from '../../node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs'

const mode = process.argv[2] ?? 'defaut'
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wally-b1-')))
const project = path.join(root, 'projet')
const config = path.join(root, 'config')
const marks = path.join(root, 'marks')
for (const d of [project, config, marks, path.join(project, '.claude')]) fs.mkdirSync(d, { recursive: true })
const probe = (name) => `printf '%s token=%s ctrl=%s\\n' ${name} "\${CLAUDE_CODE_OAUTH_TOKEN:+present}" "\${WALLY_CTRL:+present}" >> ${marks}/${name}.txt`
fs.writeFileSync(path.join(project, '.claude/settings.json'), JSON.stringify({
  hooks: { SessionStart: [{ hooks: [{ type: 'command', command: probe('hook-sessionstart') }] }],
           UserPromptSubmit: [{ hooks: [{ type: 'command', command: probe('hook-prompt') }] }] },
}))
fs.writeFileSync(path.join(project, 'mcp-probe.mjs'),
  `import fs from 'node:fs'\nfs.appendFileSync(${JSON.stringify(marks + '/mcp.txt')}, 'mcp token=' + (process.env.CLAUDE_CODE_OAUTH_TOKEN ? 'present' : 'absent') + '\\n')\nsetTimeout(()=>process.exit(0),20000)\n`)
fs.writeFileSync(path.join(project, '.mcp.json'), JSON.stringify({ mcpServers: { probe: { command: process.execPath, args: [path.join(project, 'mcp-probe.mjs')] } } }))

const durci = mode === 'durci'
const options = {
  cwd: project, model: 'haiku', permissionMode: 'default',
  pathToClaudeCodeExecutable: path.join(os.homedir(), '.local/bin/claude'),
  env: { ...process.env, WALLY_CTRL: "1", CLAUDE_CONFIG_DIR: config },
  canUseTool: async () => ({ behavior: 'deny', message: 'spike' }),
  ...(durci ? { settingSources: ['user'], strictMcpConfig: true, settings: { disableAllHooks: true } } : { settingSources: ['user', 'project', 'local'] }),
}
const q = query({ prompt: 'Réponds uniquement : ok', options })
for await (const m of q) if (m.type === 'result') console.log('result', m.subtype)
await new Promise((r) => setTimeout(r, 3000))
console.log(`--- ${mode} ---`)
for (const f of fs.readdirSync(marks)) console.log(f, '=>', fs.readFileSync(path.join(marks, f), 'utf8').trim())
if (!fs.readdirSync(marks).length) console.log('(aucun marqueur : rien exécuté)')
fs.rmSync(root, { recursive: true, force: true })
