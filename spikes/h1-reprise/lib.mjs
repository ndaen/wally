// Helpers partagés du spike H1 (reprise croisée terminal <-> SDK).
// Jetable : ce n'est pas du code de l'app.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const SANDBOX = join(homedir(), 'wally-spike-sandboxes', 'h1');
export const PROJECT_DIR = join(homedir(), '.claude', 'projects', '-Users-ndaen-wally-spike-sandboxes-h1');
export const NOAH_CLI = '/Users/ndaen/.local/bin/claude';
export const MESURES = new URL('./mesures/', import.meta.url).pathname;
// Copies brutes des JSONL : hors du dépôt (scratchpad de la session), seules les synthèses vont dans mesures/.
export const SNAPSHOTS =
  process.env.H1_SNAPSHOTS ??
  '/private/tmp/claude-501/-Users-ndaen-app-idea/aaa32e7d-b86e-434b-bf87-50f7a6451149/scratchpad/h1-snapshots';

export const sessionFile = (id) => join(PROJECT_DIR, `${id}.jsonl`);
export const sha = (buf) => createHash('sha256').update(buf).digest('hex').slice(0, 16);

export function readLines(file) {
  const raw = readFileSync(file, 'utf8');
  return raw.split('\n').filter((l) => l.length > 0);
}

/** État du dossier projet de la sandbox : un fichier = taille, nb de lignes, empreinte. */
export function listProject() {
  if (!existsSync(PROJECT_DIR)) return {};
  const out = {};
  for (const name of readdirSync(PROJECT_DIR).sort()) {
    const p = join(PROJECT_DIR, name);
    const st = statSync(p);
    if (st.isDirectory()) {
      out[`${name}/`] = { dir: true, entries: listDeep(p) };
    } else {
      const buf = readFileSync(p);
      out[name] = { size: st.size, lines: buf.toString('utf8').split('\n').filter(Boolean).length, sha: sha(buf) };
    }
  }
  return out;
}

function listDeep(dir, prefix = '') {
  const res = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) res.push(...listDeep(p, `${prefix}${name}/`));
    else res.push(`${prefix}${name}`);
  }
  return res;
}

/** Résumé d'une entrée JSONL, sans recopier le contenu (aperçu court du texte seulement). */
export function summarizeEntry(e, i) {
  const s = {
    i,
    type: e.type,
    subtype: e.subtype,
    sessionId: e.sessionId,
    entrypoint: e.entrypoint,
    version: e.version,
    uuid: e.uuid?.slice(0, 8),
    parentUuid: e.parentUuid === null ? null : e.parentUuid?.slice(0, 8),
    isSidechain: e.isSidechain,
    userType: e.userType,
  };
  const c = e.message?.content;
  if (typeof c === 'string') s.content = `text:${JSON.stringify(c.slice(0, 70))}`;
  else if (Array.isArray(c)) {
    s.content = c
      .map((b) => {
        if (b.type === 'text') return `text:${JSON.stringify(b.text.slice(0, 70))}`;
        if (b.type === 'tool_use') return `tool_use:${b.name}`;
        if (b.type === 'tool_result') return 'tool_result';
        return b.type;
      })
      .join(' | ');
  }
  if (e.type === 'assistant') s.model = e.message?.model;
  if (e.type === 'queue-operation') s.operation = e.operation;
  if (e.type === 'attachment') s.attachment = e.attachment?.type;
  if (e.type === 'system' && e.content) s.systemContent = String(e.content).slice(0, 70);
  for (const k of ['customTitle', 'aiTitle', 'summary', 'lastPrompt', 'permissionMode', 'mode']) {
    if (e[k] !== undefined && typeof e[k] !== 'object') s[k] = String(e[k]).slice(0, 70);
  }
  s.keys = Object.keys(e).sort().join(',');
  return Object.fromEntries(Object.entries(s).filter(([, v]) => v !== undefined));
}

export function summarizeFile(file) {
  return readLines(file).map((l, i) => {
    try {
      return summarizeEntry(JSON.parse(l), i);
    } catch {
      return { i, parseError: true, raw: l.slice(0, 80) };
    }
  });
}

/** Copie brute (hors dépôt) + synthèse d'un JSONL de session à un instant donné. */
export function snapshot(label, sessionId) {
  const file = sessionFile(sessionId);
  if (!existsSync(file)) return { label, sessionId, exists: false };
  mkdirSync(SNAPSHOTS, { recursive: true });
  const copy = join(SNAPSHOTS, `${label}--${sessionId}.jsonl`);
  copyFileSync(file, copy);
  const buf = readFileSync(file);
  return { label, sessionId, exists: true, size: buf.length, lines: readLines(file).length, sha: sha(buf), copy };
}

/** Vrai si `after` commence exactement par le contenu de `before` (ajout pur, rien de réécrit). */
export function isAppendOnly(beforeCopy, afterFile) {
  const a = readFileSync(beforeCopy);
  const b = readFileSync(afterFile);
  return b.length >= a.length && b.subarray(0, a.length).equals(a);
}

export function saveMesure(name, data) {
  mkdirSync(MESURES, { recursive: true });
  const p = join(MESURES, name);
  writeFileSync(p, `${JSON.stringify(data, null, 2)}\n`);
  return p;
}
