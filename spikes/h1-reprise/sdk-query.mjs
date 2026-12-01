// Lance UN tour avec le SDK (nouvelle session ou reprise) et mesure l'effet sur le dossier projet.
// À lancer via ../clean-env.sh (token injecté, variables CLAUDE* de la session parente retirées).
//
//   node sdk-query.mjs --label <nom> --prompt "<texte>" [--resume <id>] [--fork] [--exe <chemin CLI>]
//                      [--stream] [--expect <code>]
//
// --exe    : pathToClaudeCodeExecutable (sinon le CLI embarqué du SDK)
// --stream : prompt en AsyncIterable (mode « app », entrée ouverte jusqu'au result) au lieu d'une chaîne
// --sdk    : chemin d'un autre sdk.mjs (test de dérive de versions) ; défaut : le SDK de spikes/
// --entrypoint : valeur de CLAUDE_CODE_ENTRYPOINT passée au CLI (exploratoire ; défaut SDK : sdk-ts)
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  isAppendOnly,
  listProject,
  readLines,
  SANDBOX,
  saveMesure,
  sessionFile,
  snapshot,
  summarizeFile,
} from './lib.mjs';

const { values: a } = parseArgs({
  options: {
    label: { type: 'string' },
    prompt: { type: 'string' },
    resume: { type: 'string' },
    fork: { type: 'boolean', default: false },
    exe: { type: 'string' },
    stream: { type: 'boolean', default: false },
    expect: { type: 'string' },
    sdk: { type: 'string' },
    entrypoint: { type: 'string' },
    cwd: { type: 'string' },
  },
});
const CWD = a.cwd ?? SANDBOX; // --cwd : test d'une reprise depuis un autre dossier que celui de la session
if (!a.label || !a.prompt) throw new Error('--label et --prompt sont obligatoires');

const sdkEntry = a.sdk ?? fileURLToPath(import.meta.resolve('@anthropic-ai/claude-agent-sdk'));
const { query } = await import(sdkEntry);
const sdkVersion = JSON.parse(readFileSync(join(dirname(sdkEntry), 'package.json'), 'utf8')).version;

const warnings = [];
process.on('warning', (w) => warnings.push({ name: w.name, code: w.code, message: String(w.message).slice(0, 300) }));
const stderr = [];

const before = listProject();
const snapBefore = a.resume ? snapshot(`${a.label}-avant`, a.resume) : null;

const options = {
  cwd: CWD,
  model: 'haiku',
  stderr: (d) => stderr.push(d),
  ...(a.resume && { resume: a.resume }),
  ...(a.fork && { forkSession: true }),
  ...(a.exe && { pathToClaudeCodeExecutable: a.exe }),
  ...(a.entrypoint && { env: { ...process.env, CLAUDE_CODE_ENTRYPOINT: a.entrypoint } }),
};

let endInput;
const inputDone = new Promise((r) => {
  endInput = r;
});
async function* streamedPrompt(text) {
  yield { type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null };
  await inputDone; // on garde l'entrée ouverte jusqu'au result, comme le ferait l'app
}

const seen = {};
const texts = [];
const toolUses = [];
let init = null;
let result = null;
const t0 = Date.now();
try {
  for await (const m of query({ prompt: a.stream ? streamedPrompt(a.prompt) : a.prompt, options })) {
    const k = m.subtype ? `${m.type}/${m.subtype}` : m.type;
    seen[k] = (seen[k] ?? 0) + 1;
    if (m.type === 'system' && m.subtype === 'init') {
      init = {
        session_id: m.session_id,
        claude_code_version: m.claude_code_version,
        model: m.model,
        cwd: m.cwd,
        permissionMode: m.permissionMode,
        apiKeySource: m.apiKeySource,
        output_style: m.output_style,
        nb_tools: m.tools?.length,
        plugins: m.plugins?.map((p) => p.name),
        plugin_errors: m.plugin_errors,
        mcp_servers: m.mcp_servers?.map((s) => `${s.name}:${s.status}`),
      };
    }
    if (m.type === 'assistant') {
      for (const b of m.message.content) {
        if (b.type === 'text') texts.push(b.text);
        if (b.type === 'tool_use') toolUses.push(b.name);
      }
    }
    if (m.type === 'result') {
      result = {
        subtype: m.subtype,
        is_error: m.is_error,
        result: m.result,
        errors: m.errors,
        session_id: m.session_id,
        num_turns: m.num_turns,
        total_cost_usd: m.total_cost_usd,
        duration_ms: m.duration_ms,
      };
      endInput();
    }
  }
} catch (err) {
  result = { ...(result ?? {}), exception: String(err?.message ?? err).slice(0, 2000) };
  endInput();
}
const elapsed_ms = Date.now() - t0;

const after = listProject();
const ids = new Set([a.resume, init?.session_id, result?.session_id].filter(Boolean));
const files = {};
for (const id of ids) {
  const snap = snapshot(`${a.label}-apres`, id);
  const f = { ...snap };
  if (snap.exists) {
    const all = summarizeFile(sessionFile(id));
    const prevLines = id === a.resume && snapBefore?.exists ? snapBefore.lines : 0;
    f.appendOnly = id === a.resume && snapBefore?.exists ? isAppendOnly(snapBefore.copy, sessionFile(id)) : null;
    f.linesBefore = prevLines;
    f.newEntries = all.slice(prevLines);
    f.sessionIdsInFile = [...new Set(readLines(sessionFile(id)).map((l) => JSON.parse(l).sessionId))];
  }
  files[id] = f;
}

const answer = result?.result ?? texts.join('\n');
const out = {
  label: a.label,
  date: new Date().toISOString(),
  sdkVersion,
  sdkEntry,
  options: {
    cwd: CWD,
    model: 'haiku',
    resume: a.resume ?? null,
    forkSession: a.fork,
    pathToClaudeCodeExecutable: a.exe ?? '(CLI embarqué du SDK)',
    prompt: a.stream ? 'AsyncIterable (stream)' : 'string',
    CLAUDE_CODE_ENTRYPOINT: a.entrypoint ?? '(défaut SDK : sdk-ts)',
    settingSources: '(non fourni : défaut du SDK = toutes les sources, comme le CLI)',
  },
  promptText: a.prompt,
  elapsed_ms,
  init,
  result,
  answer,
  expected: a.expect ?? null,
  answerHasExpected: a.expect ? answer.includes(a.expect) : null,
  toolUses,
  messageTypes: seen,
  sameSessionId: a.resume ? init?.session_id === a.resume && result?.session_id === a.resume : null,
  projectFilesBefore: Object.keys(before),
  projectFilesAfter: Object.keys(after),
  newProjectFiles: Object.keys(after).filter((k) => !(k in before)),
  files,
  warnings,
  stderr: stderr.join('').slice(0, 3000),
};
const p = saveMesure(`${a.label}.json`, out);
console.log(
  JSON.stringify(
    {
      saved: p,
      sdkVersion,
      init_session: init?.session_id,
      result_session: result?.session_id,
      version: init?.claude_code_version,
      sameSessionId: out.sameSessionId,
      answer: answer.slice(0, 200),
      answerHasExpected: out.answerHasExpected,
      result_subtype: result?.subtype,
      exception: result?.exception,
      newProjectFiles: out.newProjectFiles,
      appendOnly: Object.fromEntries(Object.entries(files).map(([id, f]) => [id, f.appendOnly])),
      warnings: warnings.map((w) => w.code ?? w.name),
      cost: result?.total_cost_usd,
    },
    null,
    2,
  ),
);
