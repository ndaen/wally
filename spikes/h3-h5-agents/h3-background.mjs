// H3c — agent de fond (run_in_background: true) : quels événements, et son contenu
// arrive-t-il en direct, y compris après la fin du tour principal ?
// Usage : clean-env.sh node h3-background.mjs mode=stream|string
//   stream : entrée en streaming gardée ouverte (le processus CLI reste vivant)
//   string : prompt chaîne (un tour, stdin fermé par le SDK après le result)
import { query } from '@anthropic-ai/claude-agent-sdk';
import { baseOptions, makeLogger, summarize, makeTreeBuilder, inputChannel, sleep } from './lib.mjs';

const mode = process.argv.includes('mode=string') ? 'string' : 'stream';
const sse = process.argv.includes('sse=1'); // CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1
const { log, file, rel } = makeLogger(`h3-background-${mode}${sse ? '-sse' : ''}`);

const prompt = `Utilise l'outil Agent avec run_in_background: true pour lancer un sous-agent general-purpose (description "Fond H3") avec exactement cette consigne :
« Fais 5 appels Bash séparés, l'un après l'autre, chacun avec la commande \`sleep 5 && date +%T\`. Avant chaque appel, écris une phrase courte du type "Étape N". À la fin, réponds FOND suivi des 5 heures. »
Ne l'attends pas : dès qu'il est lancé, réponds seulement LANCÉ et termine ton tour.`;

const chan = inputChannel();
const q = query({
  prompt: mode === 'stream' ? chan.iterable : prompt,
  options: baseOptions({ forwardSubagentText: true, agentProgressSummaries: true, maxTurns: 6,
    ...(sse ? { env: { ...process.env, CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '1' } } : {}) }),
});
if (mode === 'stream') chan.push(prompt);

const tree = makeTreeBuilder();
let liveTasks = new Set();
let results = 0;
let lastActivity = Date.now();
let idle = false;
let sessionId = null;

// En mode stream : on ferme l'entrée quand la session est idle, sans tâche vivante,
// depuis 8 s (sinon le CLI attendrait un prochain message indéfiniment).
const watchdog = mode === 'stream' ? setInterval(() => {
  if ((idle || !sse) && results >= 1 && liveTasks.size === 0 && Date.now() - lastActivity > 8000) {
    log({ type: '_action', action: `close input (${sse ? 'idle + ' : ''}aucune tâche ni message depuis 8 s)` });
    chan.close();
    clearInterval(watchdog);
  }
}, 1000) : null;
const hardStop = setTimeout(() => { log({ type: '_action', action: 'hard stop 240 s' }); chan.close(); q.close(); }, 240000);

for await (const m of q) {
  lastActivity = Date.now();
  log(summarize(m));
  tree.add(m);
  if (m.type === 'system' && m.subtype === 'init') sessionId = m.session_id;
  if (m.type === 'result') results++;
  if (m.type === 'system' && m.subtype === 'session_state_changed') idle = m.state === 'idle';
  if (m.type === 'system' && m.subtype === 'background_tasks_changed') liveTasks = new Set(m.tasks.map((t) => t.task_id));
}
clearTimeout(hardStop);
if (watchdog) clearInterval(watchdog);
log({ type: '_summary', mode, sessionId, results, tree: tree.render() }, { quiet: true });
console.log(`\n=== Arbre (${mode}) ===\n` + tree.render().join('\n'));
console.log('session', sessionId, '| results reçus :', results, '| fin à', rel(), 'ms\njournal :', file);
await sleep(500);
