// H3e — getSessionMessages() perd-il aussi les appels d'outils parallèles du fil
// principal (chaîne parentUuid ramifiée) ? Relecture seule, aucun appel au modèle.
// Usage : node h3-parallel-check.mjs <sessionId>...
import fs from 'node:fs';
import path from 'node:path';
import { getSessionMessages } from '@anthropic-ai/claude-agent-sdk';
import { SANDBOX, SLUG_DIR } from './lib.mjs';

const blocks = (c) => (Array.isArray(c) ? c.map((b) => b.type + (b.name ? `:${b.name}` : '') + (b.tool_use_id ? `→${b.tool_use_id.slice(-6)}` : '') + (b.id ? `[${b.id.slice(-6)}]` : '')).join('+') : 'string');
for (const sid of process.argv.slice(2)) {
  const raw = fs.readFileSync(path.join(SLUG_DIR, `${sid}.jsonl`), 'utf8').trim().split('\n').map(JSON.parse)
    .filter((r) => (r.type === 'user' || r.type === 'assistant') && !r.isSidechain);
  const api = await getSessionMessages(sid, { dir: SANDBOX });
  const apiIds = new Set(api.map((m) => m.uuid));
  console.log(`\n# ${sid} : jsonl user/assistant = ${raw.length}, getSessionMessages = ${api.length}`);
  for (const r of raw) {
    console.log(`${apiIds.has(r.uuid) ? '  ok   ' : '  PERDU'} ${r.uuid.slice(0, 8)} parent=${(r.parentUuid || 'null').slice(0, 8)} ${r.type.padEnd(9)} msg=${(r.message?.id || '').slice(-6).padEnd(6)} ${blocks(r.message?.content)}`);
  }
}
