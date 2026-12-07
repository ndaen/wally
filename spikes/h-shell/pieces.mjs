// Affiche les attachements `queued_command` d'un dossier de config d'un scénario. Usage : node pieces.mjs <dossier>
import fs from 'node:fs'
import path from 'node:path'
const dir = path.join(process.argv[2], 'config/projects')
for (const f of fs.readdirSync(dir, { recursive: true })) {
  if (!String(f).endsWith('.jsonl')) continue
  for (const l of fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean)) {
    if (l.includes('queued_command')) console.log(l.slice(0, 700))
  }
}
