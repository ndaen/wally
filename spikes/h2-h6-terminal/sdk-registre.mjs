// H6 — Une session pilotée par le SDK apparaît-elle dans ~/.claude/sessions/, et avec quels
// kind / entrypoint ? (registre.mjs doit tourner à côté pour journaliser.)
//
//   ../clean-env.sh node sdk-registre.mjs
import fs from 'node:fs';
import path from 'node:path';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { SANDBOX, REGISTRE, estFichierRegistre, journal, hms, maintenant } from './commun.mjs';

const log = journal('actions.ndjson');
const avant = new Set(fs.readdirSync(REGISTRE).filter(estFichierRegistre));
const vus = new Map();
const espion = setInterval(() => {
  for (const nom of fs.readdirSync(REGISTRE).filter(estFichierRegistre)) {
    if (avant.has(nom) || vus.has(nom)) continue;
    try {
      const rec = JSON.parse(fs.readFileSync(path.join(REGISTRE, nom), 'utf8'));
      if (rec.cwd === SANDBOX) { vus.set(nom, rec); console.log(`${hms(maintenant())} registre : ${nom} kind=${rec.kind} entrypoint=${rec.entrypoint} sessionId=${rec.sessionId}`); }
    } catch {}
  }
}, 50);

log({ evt: 'note', etiquette: 'c2-sdk-debut' });
let sessionId;
for await (const m of query({
  prompt: 'Réponds juste : OK sdk.',
  options: { cwd: SANDBOX, model: 'haiku', permissionMode: 'default' },
})) {
  if (m.type === 'system' && m.subtype === 'init') { sessionId = m.session_id; console.log(`${hms(maintenant())} init session_id=${sessionId}`); }
  if (m.type === 'result') console.log(`${hms(maintenant())} result ${m.subtype} : ${JSON.stringify(m.result).slice(0, 60)}`);
}
log({ evt: 'note', etiquette: 'c2-sdk-fin', detail: sessionId });
clearInterval(espion);
console.log(vus.size ? `Entrée(s) de registre vue(s) pour le SDK : ${[...vus.keys()].join(', ')}` : 'Aucune entrée de registre pour la session SDK.');
