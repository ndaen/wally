// H3b — imbrication : un sous-agent peut-il lancer un sous-agent ? Comment chaque
// niveau est-il rattaché dans le flux ? On reconstruit l'arbre à partir du flux seul.
// Usage : clean-env.sh node h3-nested.mjs
import { query } from '@anthropic-ai/claude-agent-sdk';
import { baseOptions, makeLogger, summarize, makeTreeBuilder } from './lib.mjs';

const { log, file } = makeLogger('h3-nested');

const prompt = `Utilise l'outil Agent (subagent_type general-purpose, run_in_background: false, description "Niveau 1") pour lancer un sous-agent avec exactement cette consigne :
---
Tu es le niveau 1. Utilise l'outil Agent (subagent_type general-purpose, run_in_background: false, description "Niveau 2") pour lancer un sous-agent avec la consigne : « Tu es le niveau 2. Utilise l'outil Agent (subagent_type general-purpose, run_in_background: false, description "Niveau 3") pour lancer un sous-agent avec la consigne : 'Tu es le niveau 3. Exécute avec l'outil Bash la commande sleep 3 && date +%T, puis réponds NIVEAU3 suivi de l'heure.' Ensuite réponds NIVEAU2 suivi de la réponse du niveau 3. » Ensuite réponds NIVEAU1 suivi de la réponse du niveau 2. Si l'outil Agent n'est pas disponible pour toi, dis-le explicitement.
---
Quand c'est fini, réponds seulement FIN suivi de la réponse du niveau 1.`;

const q = query({ prompt, options: baseOptions({ forwardSubagentText: true, maxTurns: 6 }) });

const tree = makeTreeBuilder();
const tasks = new Map(); // task_id -> {tool_use_id, parent_task_id, spawn_depth, description, type}
const agentIdsByPtu = new Map(); // ptu -> Set(agent_id)
const t0 = Date.now();
let sessionId = null;
for await (const m of q) {
  log(summarize(m));
  tree.add(m);
  if (m.type === 'system' && m.subtype === 'init') sessionId = m.session_id;
  if (m.type === 'system' && m.subtype === 'task_started') {
    tasks.set(m.task_id, { tool_use_id: m.tool_use_id, parent_task_id: m.parent_task_id, spawn_depth: m.spawn_depth, description: m.description, task_type: m.task_type, t: Date.now() - t0 });
  }
  if (m.parent_tool_use_id) {
    if (!agentIdsByPtu.has(m.parent_tool_use_id)) agentIdsByPtu.set(m.parent_tool_use_id, new Set());
    if (m.agent_id) agentIdsByPtu.get(m.parent_tool_use_id).add(m.agent_id);
  }
}
const taskTable = [...tasks.entries()].map(([id, v]) => ({ task_id: id, ...v, agent_ids_seen_under_tool_use: [...(agentIdsByPtu.get(v.tool_use_id) || [])] }));
log({ type: '_summary', sessionId, tree: tree.render(), tasks: taskTable }, { quiet: true });
console.log('\n=== Arbre reconstruit à partir de parent_tool_use_id seul ===');
console.log(tree.render().join('\n'));
console.log('\n=== Tâches (task_started) ===');
for (const r of taskTable) console.log(JSON.stringify(r));
console.log('session', sessionId, '\njournal :', file);
