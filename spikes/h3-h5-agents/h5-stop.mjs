// H5 — arrêter pour de vrai. Un sous-agent DE FOND exécute (Bash au premier plan) une
// boucle qui ajoute l'heure dans un fichier toutes les 2 s pendant 90 s ; pendant ce
// temps le tour principal est occupé (sleep 30). On applique UNE méthode d'arrêt et on
// observe : le fichier grossit-il encore ? quels processus restent ? quels événements ?
// Usage : clean-env.sh node h5-stop.mjs <mode>
//   interrupt | interrupt-pta | stoptask-agent | stoptask-bash | abort | close
//   natural-string (prompt chaîne, on ne touche à rien) | endinput (stream, on ferme
//   l'entrée dès le 1er result, comme une app qui ferme la session)
import { query } from '@anthropic-ai/claude-agent-sdk';
import { baseOptions, makeLogger, summarize, inputChannel, procSnapshot, countLines, sleep, SANDBOX } from './lib.mjs';

const MODES = ['interrupt', 'interrupt-pta', 'stoptask-agent', 'stoptask-bash', 'abort', 'close', 'natural-string', 'endinput', 'bgbash-close'];
const mode = process.argv[2];
if (!MODES.includes(mode)) { console.error('mode ∈', MODES.join(' | ')); process.exit(1); }

const MARK = `ticks-h5-${mode}-${Math.random().toString(36).slice(2, 8)}`; // marqueur unique dans la commande
const TICKS = `${SANDBOX}/${MARK}.log`;
// Économie de quota (consigne du 30 nov.) : modèle au choix, boucle courte.
const model = (process.argv.find((a) => a.startsWith('model=')) || 'model=sonnet').slice(6);
const LOOP = model === 'sonnet' && !process.argv.includes('short') ? 45 : 20; // 90 s ou 40 s
const MAINLOOP = LOOP === 45 ? 15 : 10;
const { log, file, rel } = makeLogger(`h5-${mode}`);
log({ type: '_setup', mode, model, LOOP, MAINLOOP, MARK, TICKS, nodePid: process.pid });

const prompt = `Fais exactement ces trois étapes, dans l'ordre :
1) Utilise l'outil Agent avec run_in_background: true pour lancer un sous-agent general-purpose (description "Horloge H5") avec exactement cette consigne : « Exécute avec l'outil Bash, au premier plan (sans run_in_background) et avec timeout 200000, exactement cette commande, puis réponds TERMINÉ : for i in $(seq 1 ${LOOP}); do date +%H:%M:%S >> ${TICKS}; sleep 2; done »
2) Sans attendre le sous-agent, exécute toi-même avec l'outil Bash, au premier plan (sans run_in_background), exactement la commande : for j in $(seq 1 ${MAINLOOP}); do sleep 2; done; echo MAIN-FINI
3) Réponds seulement LANCÉ.`;
// bgbash-close : pas de sous-agent, le fil principal lance lui-même un Bash en arrière-plan.
const promptBgBash = `Exécute avec l'outil Bash, avec run_in_background: true, exactement la commande : for i in $(seq 1 ${LOOP}); do date +%H:%M:%S >> ${TICKS}; sleep 2; done\nPuis réponds seulement LANCÉ et termine ton tour.`;

const stringMode = mode === 'natural-string';
const chan = inputChannel();
const ac = new AbortController();
const q = query({
  prompt: stringMode ? prompt : chan.iterable, // (bgbash-close : voir push ci-dessous)
  options: baseOptions({
    model,
    forwardSubagentText: true,
    abortController: ac,
    maxTurns: LOOP === 45 ? 8 : 5,
    env: { ...process.env, CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '1' },
    ...(mode === 'interrupt-pta' ? { perTaskStopAffordance: true } : {}),
  }),
});
if (!stringMode) chan.push(mode === 'bgbash-close' ? promptBgBash : prompt);

const st = { agentTaskId: null, bashTaskId: null, results: 0, ended: false, idle: null, live: [] };
const consumer = (async () => {
  try {
    for await (const m of q) {
      const quiet = (m.type === 'assistant' || m.type === 'user') && m.parent_tool_use_id
        && !(m.message?.content || []).some?.((b) => b.type === 'tool_use' || b.type === 'tool_result');
      log(summarize(m), { quiet });
      if (m.type === 'system' && m.subtype === 'task_started') {
        if (m.task_type === 'local_agent') st.agentTaskId = m.task_id;
        if (m.task_type === 'local_bash' && st.agentTaskId && m.parent_task_id === st.agentTaskId) st.bashTaskId = m.task_id;
        if (m.task_type === 'local_bash' && mode === 'bgbash-close' && !m.parent_task_id) st.bashTaskId = m.task_id;
      }
      if (m.type === 'system' && m.subtype === 'session_state_changed') st.idle = m.state;
      if (m.type === 'system' && m.subtype === 'background_tasks_changed') st.live = m.tasks.map((t) => `${t.task_id}:${t.task_type}`);
      if (m.type === 'result') {
        st.results++;
        if (mode === 'endinput' && st.results === 1) { log({ type: '_action', action: 'chan.close() juste après le 1er result (fin du tour principal)' }); chan.close(); }
      }
    }
    log({ type: '_end', note: 'itérateur terminé sans erreur' });
  } catch (e) {
    log({ type: '_end', error: String(e?.message || e).slice(0, 300) });
  } finally { st.ended = true; }
})();

const isCli = (r) => r.cmd.includes('claude-agent-sdk-darwin-arm64/claude');
function snap(label, { full = true } = {}) {
  const s = procSnapshot(process.pid, MARK);
  const cli = s.tree.find(isCli);
  log({ type: '_ps', label, ticks: countLines(TICKS), cliPid: cli?.pid ?? null, markedPids: s.markedPids,
    nTree: s.tree.length, nOrphans: s.orphans.length, live: st.live, state: st.idle,
    ...(full ? { tree: s.tree, orphans: s.orphans } : {}) });
  return s;
}

// 1) attendre que l'horloge tourne (et, pour stoptask-bash, que la tâche Bash soit connue)
const t0 = Date.now();
while (countLines(TICKS) < 3 || (mode === 'stoptask-bash' && !st.bashTaskId) || (mode.startsWith('stoptask') && !st.agentTaskId) || (mode === 'bgbash-close' && st.results < 1)) {
  if (Date.now() - t0 > 120000 || st.ended) { log({ type: '_warn', msg: 'horloge pas démarrée à temps' }); break; }
  await sleep(500);
}
snap('avant action');

// 2) action
async function act(label, fn) {
  const t = rel();
  try { const r = await fn(); log({ type: '_action', action: label, at: t, response: r ?? null, took: rel() - t }); }
  catch (e) { log({ type: '_action', action: label, at: t, error: String(e?.message || e).slice(0, 200) }); }
}
const ticksAtAction = countLines(TICKS);
switch (mode) {
  case 'interrupt': case 'interrupt-pta': await act('q.interrupt()', () => q.interrupt()); break;
  case 'stoptask-agent': await act(`q.stopTask(${st.agentTaskId}) [tâche local_agent]`, () => q.stopTask(st.agentTaskId)); break;
  case 'stoptask-bash': await act(`q.stopTask(${st.bashTaskId}) [tâche local_bash du sous-agent]`, () => q.stopTask(st.bashTaskId)); break;
  case 'abort': await act('abortController.abort()', () => ac.abort()); break;
  case 'close': await act('q.close()', () => q.close()); break;
  case 'bgbash-close': await act('q.close() [Bash de fond du fil principal vivant]', () => q.close()); break;
  default: log({ type: '_action', action: 'aucune (on laisse le tour finir tout seul)', at: rel() });
}

// 3) observation
const longObs = mode === 'natural-string' || mode === 'endinput';
const obsMs = longObs ? 150000 : mode === 'interrupt-pta' ? 40000 : LOOP === 45 ? 25000 : 15000;
const obsStart = Date.now();
let lastN = countLines(TICKS), lastChange = Date.now(), ptaDone = false, i = 0;
while (Date.now() - obsStart < obsMs) {
  await sleep(2500); i++;
  const n = countLines(TICKS);
  if (n !== lastN) { lastN = n; lastChange = Date.now(); }
  snap(`+${Math.round((Date.now() - obsStart) / 1000)}s`, { full: i % 4 === 0 });
  if (mode === 'interrupt-pta' && !ptaDone && Date.now() - obsStart > 15000) {
    ptaDone = true;
    await act(`q.stopTask(${st.agentTaskId}) [après interrupt épargnant les tâches]`, () => q.stopTask(st.agentTaskId));
  }
  if (longObs && st.ended && Date.now() - lastChange > 6000) break;
}
const ticksEndObs = countLines(TICKS);
snap('fin observation');

// 4) on ferme ce qui reste côté SDK, puis on laisse passer son délai (2 s + SIGTERM + 5 s)
if (!st.ended) await act('nettoyage : chan.close() + q.close()', () => { chan.close(); q.close(); });
await Promise.race([consumer, sleep(10000)]);
await sleep(8000);
const after = snap('après nettoyage SDK (+8 s)');
const ticksAfterSdk = countLines(TICKS);

// 5) survivants : on ne tue que nos processus (descendants de ce script, ou marqués
//    par MARK et leurs descendants), relevés dans un instantané pris juste avant.
const survivors = [...after.tree, ...after.orphans];
if (survivors.length) {
  const fresh = procSnapshot(process.pid, MARK);
  for (const r of [...fresh.tree, ...fresh.orphans]) { try { process.kill(r.pid, 'SIGTERM'); } catch {} }
  log({ type: '_cleanup', killed: survivors.map((r) => `${r.pid} ${r.cmd.slice(0, 80)}`) });
  await sleep(2000);
  const again = procSnapshot(process.pid, MARK);
  for (const r of [...again.tree, ...again.orphans]) { try { process.kill(r.pid, 'SIGKILL'); } catch {} }
}
await sleep(4000);
const finalTicks = countLines(TICKS);
const fin = snap('final (après nos kills éventuels)');
const verdict = {
  type: '_verdict', mode, ticksAtAction, ticksEndObs, ticksAfterSdkCleanup: ticksAfterSdk, finalTicks,
  survivorsAfterSdk: survivors.map((r) => `${r.pid} ${r.cmd.slice(0, 90)}`),
  leftAtEnd: [...fin.tree, ...fin.orphans].map((r) => r.pid), results: st.results,
};
log(verdict);
console.log('\n=== Verdict', mode, '===\n' + JSON.stringify(verdict, null, 1) + '\njournal : ' + file);
process.exit(0);
