// Outils communs aux spikes H3 / H5 (jetables, pas du code de l'app).
// - journal JSONL abrégé de chaque message du SDK, horodaté en ms depuis le départ
// - instantanés de l'arbre de processus (descendants de CE script + processus marqués)
// - canal d'entrée « streaming input » qu'on garde ouvert tant qu'on veut
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path, { join } from 'node:path';
import { homedir } from 'node:os';

export const SANDBOX = join(homedir(), 'wally-spike-sandboxes', 'h3');
export const LOG_DIR = new URL('./logs/', import.meta.url).pathname;
export const SLUG_DIR = path.join(process.env.HOME, '.claude/projects', SANDBOX.replace(/[^a-zA-Z0-9]/g, '-'));

// Options de base : modèle sonnet, sandbox, aucune source de settings (pas de hooks
// utilisateur qui ajouteraient des processus ou réécriraient les commandes Bash),
// permissions contournées UNIQUEMENT parce que cwd = sandbox jetable.
export function baseOptions(extra = {}) {
  return {
    cwd: SANDBOX,
    model: 'sonnet',
    settingSources: [],
    permissionMode: 'bypassPermissions',
    allowDangerouslySkipPermissions: true,
    maxTurns: 8,
    ...extra,
  };
}

export function makeLogger(name) {
  fs.mkdirSync(LOG_DIR, { recursive: true });
  const file = path.join(LOG_DIR, `${name}.jsonl`);
  fs.writeFileSync(file, '');
  const t0 = Date.now();
  const rel = () => Date.now() - t0;
  function log(obj, { quiet = false } = {}) {
    const line = JSON.stringify({ t: rel(), ...obj });
    fs.appendFileSync(file, line + '\n');
    if (!quiet) console.log(line.length > 360 ? line.slice(0, 360) + '…' : line);
  }
  return { file, log, rel, t0 };
}

export const short = (s, n = 80) =>
  typeof s === 'string' ? (s.length > n ? s.slice(0, n) + `…(+${s.length - n})` : s) : s;

function abbrevInput(input) {
  if (!input || typeof input !== 'object') return input;
  const o = {};
  for (const [k, v] of Object.entries(input)) o[k] = typeof v === 'string' ? short(v, 110) : v;
  return o;
}

export function summarizeBlock(b) {
  switch (b?.type) {
    case 'text': return { b: 'text', len: b.text.length, text: short(b.text, 120) };
    case 'thinking': return { b: 'thinking', len: (b.thinking || '').length, text: short(b.thinking, 60) };
    case 'redacted_thinking': return { b: 'redacted_thinking' };
    case 'tool_use': return { b: 'tool_use', id: b.id, name: b.name, input: abbrevInput(b.input) };
    case 'tool_result': {
      const c = typeof b.content === 'string' ? b.content : JSON.stringify(b.content);
      return { b: 'tool_result', tool_use_id: b.tool_use_id, is_error: b.is_error || undefined, content: short(c, 120) };
    }
    default: return { b: b?.type };
  }
}

function abbrevToolUseResult(r) {
  if (!r || typeof r !== 'object') return short(String(r), 80);
  const o = {};
  for (const k of ['status', 'agentId', 'agentType', 'isAsync', 'totalToolUseCount', 'totalDurationMs', 'totalTokens',
    'outputFile', 'backgroundTaskId', 'interrupted', 'stdout', 'stderr', 'description']) {
    if (r[k] !== undefined) o[k] = typeof r[k] === 'string' ? short(r[k], 90) : r[k];
  }
  if (Array.isArray(r.content)) o.content = short(r.content.map((c) => c.text || '').join(' '), 90);
  if (Object.keys(o).length === 0) o.keys = Object.keys(r);
  return o;
}

const SYSTEM_KEYS = ['task_id', 'run_id', 'tool_use_id', 'status', 'reason', 'description', 'summary', 'task_type',
  'subagent_type', 'parent_task_id', 'spawn_depth', 'is_backgrounded', 'prompt', 'state', 'patch', 'output_file',
  'usage', 'last_tool_name', 'skip_transcript', 'ambient', 'tasks', 'model', 'claude_code_version',
  'permissionMode', 'compact_metadata'];

export function summarize(m) {
  const s = { type: m.type };
  if (m.subtype) s.subtype = m.subtype;
  if ('parent_tool_use_id' in m) s.ptu = m.parent_tool_use_id;
  if (m.agent_id) s.agent_id = m.agent_id;
  if (m.subagent_type && m.type !== 'system') s.subagent_type = m.subagent_type;
  if (m.uuid) s.uuid = m.uuid;
  switch (m.type) {
    case 'assistant':
      s.msg_id = m.message?.id;
      s.content = (m.message?.content || []).map(summarizeBlock);
      if (m.message?.stop_reason) s.stop = m.message.stop_reason;
      if (m.aborted) s.aborted = true;
      if (m.error) s.error = m.error;
      break;
    case 'user': {
      const c = m.message?.content;
      s.content = typeof c === 'string' ? [{ b: 'string', text: short(c, 120) }] : (c || []).map(summarizeBlock);
      if (m.isSynthetic) s.isSynthetic = true;
      if (m.tool_use_result !== undefined) s.tur = abbrevToolUseResult(m.tool_use_result);
      if (m.isReplay) s.isReplay = true;
      break;
    }
    case 'stream_event': {
      const e = m.event || {};
      s.ev = e.type;
      if (e.type === 'content_block_start') { s.block = e.content_block?.type; s.idx = e.index; if (e.content_block?.name) s.name = e.content_block.name; }
      if (e.type === 'content_block_delta') { s.delta = e.delta?.type; s.idx = e.index; s.dlen = (e.delta?.text || e.delta?.thinking || e.delta?.partial_json || '').length; }
      if (e.type === 'message_start') s.msg_id = e.message?.id;
      break;
    }
    case 'system':
      for (const k of SYSTEM_KEYS) if (m[k] !== undefined) s[k] = typeof m[k] === 'string' ? short(m[k], 100) : m[k];
      if (m.subtype === 'init') { s.tools = m.tools; s.agents = m.agents; s.session_id = m.session_id; }
      break;
    case 'result':
      for (const k of ['is_error', 'num_turns', 'duration_ms', 'result', 'stop_reason', 'terminal_reason', 'result_index', 'total_cost_usd', 'errors']) {
        if (m[k] !== undefined) s[k] = typeof m[k] === 'string' ? short(m[k], 100) : m[k];
      }
      break;
    case 'tool_progress':
      for (const k of ['tool_use_id', 'tool_name', 'elapsed_time_seconds', 'task_id', 'heartbeat', 'subagent_type']) if (m[k] !== undefined) s[k] = m[k];
      break;
    default:
      s.keys = Object.keys(m);
  }
  return s;
}

// ---------- processus ----------
export function psAll() {
  const out = execFileSync('/bin/ps', ['-axww', '-o', 'pid=,ppid=,pgid=,stat=,etime=,command='], { encoding: 'utf8' });
  return out.split('\n').map((line) => {
    const m = line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(.*)$/);
    return m && { pid: +m[1], ppid: +m[2], pgid: +m[3], stat: m[4], etime: m[5], command: m[6] };
  }).filter((r) => r && !r.command.startsWith('/bin/ps -axww'));
}

export function descendants(rows, rootPid) {
  const kids = new Map();
  for (const r of rows) { if (!kids.has(r.ppid)) kids.set(r.ppid, []); kids.get(r.ppid).push(r); }
  const res = [];
  const stack = [rootPid];
  while (stack.length) {
    const p = stack.pop();
    for (const c of kids.get(p) || []) { res.push(c); stack.push(c.pid); }
  }
  return res;
}

// Abrège une ligne de commande en gardant le voisinage du marqueur s'il y est.
function cmdShort(cmd, marker) {
  cmd = cmd.replace(/\/Users\/ndaen\/app-idea\/wally\/spikes\/node_modules\/@anthropic-ai\//g, '<sdk>/');
  if (marker && cmd.includes(marker) && cmd.length > 150) {
    const i = cmd.indexOf(marker);
    return short(cmd.slice(0, 40), 40) + ' … ' + cmd.slice(Math.max(0, i - 60), i + 40) + ' …';
  }
  return short(cmd, 150);
}

// Instantané : descendants de rootPid + tout processus dont la commande contient
// le marqueur (et ses descendants), pour attraper les orphelins rattachés à launchd.
export function procSnapshot(rootPid, marker) {
  const rows = psAll();
  const desc = descendants(rows, rootPid);
  const seen = new Set(desc.map((r) => r.pid));
  const marked = marker ? rows.filter((r) => r.command.includes(marker)) : [];
  const extra = [];
  for (const r of marked) {
    if (!seen.has(r.pid)) { extra.push(r); seen.add(r.pid); }
    for (const d of descendants(rows, r.pid)) if (!seen.has(d.pid)) { extra.push(d); seen.add(d.pid); }
  }
  const fmt = (r) => ({ pid: r.pid, ppid: r.ppid, pgid: r.pgid, stat: r.stat, cmd: cmdShort(r.command, marker) });
  return {
    tree: desc.map(fmt),
    orphans: extra.map(fmt),
    markedPids: marked.map((r) => r.pid),
  };
}

export function countLines(file) {
  try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).length; } catch { return 0; }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- entrée en streaming ----------
export function inputChannel() {
  const queue = [];
  let waiter = null;
  let closed = false;
  const iterable = {
    [Symbol.asyncIterator]() { return this; },
    next() {
      if (queue.length) return Promise.resolve({ value: queue.shift(), done: false });
      if (closed) return Promise.resolve({ value: undefined, done: true });
      return new Promise((r) => { waiter = r; });
    },
    return() { closed = true; return Promise.resolve({ value: undefined, done: true }); },
  };
  return {
    iterable,
    push(text) {
      const msg = { type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null };
      if (waiter) { const w = waiter; waiter = null; w({ value: msg, done: false }); } else queue.push(msg);
    },
    close() {
      closed = true;
      if (waiter) { const w = waiter; waiter = null; w({ value: undefined, done: true }); }
    },
  };
}

// ---------- arbre des agents reconstruit à partir du flux seul ----------
// Nœud = un appel d'outil Agent/Task (id du tool_use). Chaque message porteur de
// parent_tool_use_id P est rangé sous le nœud P ; un tool_use Agent trouvé dans un
// message rangé sous P crée un nœud enfant de P.
export function makeTreeBuilder() {
  const nodes = new Map(); // toolUseId -> node
  const root = { id: 'main', children: [], events: 0, kinds: {} };
  const nodeOf = (ptu) => (ptu ? nodes.get(ptu) || ensureOrphan(ptu) : root);
  function ensureOrphan(ptu) {
    const n = { id: ptu, orphan: true, children: [], events: 0, kinds: {} };
    nodes.set(ptu, n); root.children.push(n);
    return n;
  }
  function add(m) {
    if (!('parent_tool_use_id' in m)) return;
    const parent = nodeOf(m.parent_tool_use_id);
    parent.events++;
    const kind = m.type === 'stream_event' ? 'stream_event' : m.type;
    parent.kinds[kind] = (parent.kinds[kind] || 0) + 1;
    if (m.agent_id) parent.agent_id = m.agent_id;
    if (m.type === 'assistant') {
      for (const b of m.message?.content || []) {
        parent.kinds['block:' + b.type] = (parent.kinds['block:' + b.type] || 0) + 1;
        if (b.type === 'tool_use' && (b.name === 'Agent' || b.name === 'Task')) {
          let n = nodes.get(b.id);
          if (n && n.orphan) { // déjà vu comme parent avant son tool_use : on le rattache
            root.children = root.children.filter((c) => c !== n); delete n.orphan;
          } else if (!n) { n = { id: b.id, children: [], events: 0, kinds: {} }; nodes.set(b.id, n); }
          n.description = b.input?.description; n.bg = b.input?.run_in_background;
          parent.children.push(n);
        }
      }
    }
  }
  function render(n = root, depth = 0, out = []) {
    const k = Object.entries(n.kinds).map(([a, b]) => `${a}=${b}`).join(' ');
    out.push(`${'  '.repeat(depth)}- ${n.id}${n.description ? ` « ${n.description} »` : ''}${n.agent_id ? ` agent_id=${n.agent_id}` : ''}${n.orphan ? ' (ORPHELIN)' : ''} : ${k}`);
    for (const c of n.children) render(c, depth + 1, out);
    return out;
  }
  return { add, render, root, nodes };
}
