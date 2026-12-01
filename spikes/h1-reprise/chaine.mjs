// Synthèse finale (sans appel au modèle) : qui a écrit quoi dans chaque session de la sandbox,
// et la chaîne parentUuid est-elle intacte (une racine, aucun parent introuvable, un seul fil) ?
//   node chaine.mjs  ->  mesures/synthese-chaines.json
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PROJECT_DIR, readLines, saveMesure } from './lib.mjs';

const out = {};
for (const name of readdirSync(PROJECT_DIR).filter((n) => n.endsWith('.jsonl'))) {
  const entries = readLines(join(PROJECT_DIR, name)).map((l) => JSON.parse(l));
  const chain = entries.filter((e) => typeof e.uuid === 'string' && 'parentUuid' in e);
  const uuids = new Set(chain.map((e) => e.uuid));
  const roots = chain.filter((e) => e.parentUuid === null).map((e) => e.uuid.slice(0, 8));
  const dangling = chain.filter((e) => e.parentUuid !== null && !uuids.has(e.parentUuid)).map((e) => e.uuid.slice(0, 8));
  const childCount = {};
  for (const e of chain) if (e.parentUuid) childCount[e.parentUuid] = (childCount[e.parentUuid] ?? 0) + 1;
  const branchPoints = Object.entries(childCount).filter(([, n]) => n > 1).map(([u]) => u.slice(0, 8));
  // Un prompt humain : contenu chaîne (CLI) ou tableau de blocs texte (SDK, prompt en chaîne), jamais un tool_result.
  const promptText = (c) =>
    typeof c === 'string'
      ? c
      : Array.isArray(c) && c.length > 0 && c.every((b) => b.type === 'text')
        ? c.map((b) => b.text).join(' ')
        : null;
  const turns = entries
    .filter((e) => e.type === 'user' && !e.isMeta && promptText(e.message?.content) !== null)
    .map((e) => ({
      entrypoint: e.entrypoint,
      version: e.version,
      cwd: e.cwd,
      contentForm: typeof e.message.content === 'string' ? 'chaîne' : 'blocs',
      prompt: promptText(e.message.content).slice(0, 50),
    }));
  const answers = entries
    .filter((e) => e.type === 'assistant')
    .flatMap((e) => (e.message?.content ?? []).filter((b) => b.type === 'text').map((b) => b.text.slice(0, 60)));
  const typeCounts = {};
  for (const e of entries) typeCounts[e.type] = (typeCounts[e.type] ?? 0) + 1;
  out[name] = {
    lines: entries.length,
    sessionIds: [...new Set(entries.map((e) => e.sessionId).filter(Boolean))],
    chainEntries: chain.length,
    roots,
    dangling,
    branchPoints,
    turns,
    answers,
    typeCounts,
  };
}
const p = saveMesure('synthese-chaines.json', out);
for (const [name, s] of Object.entries(out)) {
  console.log(`${name}  lignes=${s.lines} racines=${s.roots.length} orphelins=${s.dangling.length} embranchements=${s.branchPoints.length}`);
  for (const t of s.turns)
    console.log(`   ${t.entrypoint}@${t.version}  ${t.cwd.replace('/Users/ndaen/', '~/')}  [${t.contentForm}]  « ${t.prompt} »`);
  console.log(`   réponses : ${s.answers.map((x) => JSON.stringify(x)).join(' ; ')}`);
}
console.log(`(sauvé dans ${p})`);
