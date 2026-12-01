// H7 — Direct vs historique, champ par champ, sur une session jetable du sandbox (avec thinking + outil).
// Répond à : « un seul moteur de rendu peut-il afficher l'historique ET le direct ? »
// Usage : ../clean-env.sh node 09-direct-vs-historique.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import * as sdk from '@anthropic-ai/claude-agent-sdk';

const SANDBOX = join(homedir(), 'wally-spike-sandboxes', 'h7');
mkdirSync(SANDBOX, { recursive: true });

const abort = new AbortController();
const minuterie = setTimeout(() => abort.abort(), 180000);
const direct = [];
for await (const m of sdk.query({
  prompt: `Réfléchis brièvement, puis lance la commande Bash « ls ${SANDBOX} » et lis ${join(SANDBOX, 'note.txt')} avec Read, puis résume en une phrase.`,
  options: { model: 'haiku', cwd: SANDBOX, settingSources: [], allowedTools: ['Read', 'Bash(ls:*)'], thinking: { type: 'enabled', budgetTokens: 2000 }, abortController: abort },
})) direct.push(m);
clearTimeout(minuterie);
const id = direct.find((m) => m.session_id)?.session_id;
const hist = await sdk.getSessionMessages(id, { includeSystemMessages: true });
const parUuid = new Map(hist.map((m) => [m.uuid, m]));

// Différences de valeurs entre deux objets, chemin par chemin (sans recopier les valeurs).
function diff(a, b, chemin = '', out = []) {
  if (a === b) return out;
  const ta = Array.isArray(a) ? 'array' : a === null ? 'null' : typeof a;
  const tb = Array.isArray(b) ? 'array' : b === null ? 'null' : typeof b;
  if (ta !== tb) { out.push(`${chemin || '(racine)'} : ${ta} en direct / ${tb} en historique`); return out; }
  if (ta === 'object' || ta === 'array') {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (!(k in a)) out.push(`${chemin}.${k} : absent en direct`);
      else if (!(k in b)) out.push(`${chemin}.${k} : absent en historique`);
      else diff(a[k], b[k], `${chemin}.${k}`, out);
    }
    return out;
  }
  out.push(`${chemin} : valeur différente (${ta})`);
  return out;
}

const lignes = [];
for (const m of direct) {
  if (m.type !== 'user' && m.type !== 'assistant') { lignes.push({ direct: `${m.type}/${m.subtype ?? ''}`, historique: '(pas un message de conversation)' }); continue; }
  const h = parUuid.get(m.uuid);
  lignes.push({
    direct: `${m.type} [${Array.isArray(m.message?.content) ? m.message.content.map((b) => b.type).join(',') : typeof m.message?.content}]`,
    uuid: m.uuid.slice(0, 8),
    historique: h ? 'même uuid' : 'ABSENT',
    differencesDuMessage: h ? diff(m.message, h.message, 'message') : null,
    clesWrapperSeulementEnDirect: h ? Object.keys(m).filter((k) => !(k in h)) : null,
    clesWrapperSeulementEnHistorique: h ? Object.keys(h).filter((k) => !(k in m)) : null,
  });
}
const enPlusDansHistorique = hist.filter((h) => !direct.some((m) => m.uuid === h.uuid)).map((h) => `${h.type} [${Array.isArray(h.message?.content) ? h.message.content.map((b) => b.type).join(',') : typeof h.message?.content}] ${h.uuid.slice(0, 8)}`);
const toolUseResultDirect = direct.filter((m) => m.type === 'user' && m.tool_use_result !== undefined).map((m) => Object.keys(m.tool_use_result ?? {}).join(','));
const out = { sessionId: id, comparaison: lignes, enPlusDansHistorique, toolUseResultDirect };
writeFileSync(join(import.meta.dirname, 'mesures', '09-direct-vs-historique.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 1));
