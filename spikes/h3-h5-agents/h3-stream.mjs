// H3a — que reçoit-on en direct d'un sous-agent au premier plan ?
// Usage : clean-env.sh node h3-stream.mjs fwd=0|1 part=0|1
import { query } from '@anthropic-ai/claude-agent-sdk';
import { baseOptions, makeLogger, summarize, makeTreeBuilder, SANDBOX } from './lib.mjs';

const fwd = process.argv.includes('fwd=1');
const part = process.argv.includes('part=1');
const think = process.argv.includes('think=1');
const name = `h3-stream-fwd${+fwd}-part${+part}${think ? '-think' : ''}`;
const { log, file } = makeLogger(name);

const prompt = `Utilise l'outil Agent pour lancer UN seul sous-agent de type general-purpose, avec run_in_background: false et la description "Sous-agent H3". Transmets-lui exactement cette consigne :
« ${think ? "0) Réfléchis soigneusement avant d'agir et calcule combien de nombres entre 1 et 300 sont divisibles par 4 ou par 6 mais pas par les deux. " : ''}1) Écris d'abord une courte phrase qui annonce ce que tu vas faire. 2) Exécute avec l'outil Bash la commande \`sleep 4 && date +%T\`. 3) Lis le fichier ${SANDBOX}/note.txt avec l'outil Read. 4) Réponds en une phrase avec l'heure obtenue et le contenu du fichier. »
Quand le sous-agent a fini, réponds seulement « FIN ».`;

const q = query({
  prompt,
  options: baseOptions({ forwardSubagentText: fwd, includePartialMessages: part, maxTurns: 6,
    ...(think ? { thinking: { type: 'adaptive', display: 'summarized' }, effort: 'high' } : {}) }),
});

const tree = makeTreeBuilder();
const perPtu = {}; // ptu -> { kind -> {n, first, last} }
let agentResultAt = null;
let sessionId = null;
const t0 = Date.now();
for await (const m of q) {
  const t = Date.now() - t0;
  const s = summarize(m);
  log(s, { quiet: m.type === 'stream_event' });
  tree.add(m);
  if (m.type === 'system' && m.subtype === 'init') sessionId = m.session_id;
  if ('parent_tool_use_id' in m && m.parent_tool_use_id) {
    const k = m.type === 'assistant' || m.type === 'user'
      ? `${m.type}:${(m.message?.content || []).map?.((b) => b.type).join('+') || 'string'}`
      : m.type === 'stream_event' ? `stream:${m.event?.type}` : m.type;
    const p = (perPtu[m.parent_tool_use_id] ??= {});
    const e = (p[k] ??= { n: 0, first: t, last: t });
    e.n++; e.last = t;
  }
  if (m.type === 'user' && !m.parent_tool_use_id && Array.isArray(m.message?.content)) {
    for (const b of m.message.content) if (b.type === 'tool_result' && m.tool_use_result?.agentId) agentResultAt = t;
  }
}
const summary = { type: '_summary', fwd, part, sessionId, agentResultAt, perPtu, tree: tree.render() };
log(summary, { quiet: true });
console.log('\n=== Résumé', name, '===');
console.log('session', sessionId, '| tool_result de l\'Agent reçu à', agentResultAt, 'ms');
for (const [ptu, kinds] of Object.entries(perPtu)) {
  console.log('ptu', ptu);
  for (const [k, v] of Object.entries(kinds)) console.log(`   ${k.padEnd(40)} n=${String(v.n).padStart(3)}  ${v.first}→${v.last} ms`);
}
console.log(tree.render().join('\n'));
console.log('journal :', file);
