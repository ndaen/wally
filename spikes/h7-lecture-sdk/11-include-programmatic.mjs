// H7 — Vérification demandée par le coordinateur (info du spike H1) :
// listSessions() masque-t-il par défaut les sessions créées par le SDK (entrypoint sdk-*) ?
// Lecture seule, AUCUN appel au modèle. Compare includeProgrammatic absent / true / false, par entrypoint,
// et regarde chaque session des bacs à sable des spikes (créées par le SDK) : présente ou non, et pourquoi.
// Usage : ../clean-env.sh node 11-include-programmatic.mjs
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { listSessions } from '@anthropic-ai/claude-agent-sdk';

const PROJECTS = join(homedir(), '.claude', 'projects');
const IGNORE = /^(?:\s*<[a-z][\w-]*[\s>]|\[Request interrupted by user[^\]]*\])/;

// entrypoint de chaque fichier (lu dans le JSONL), claude-mem exclu
const entrypointDe = new Map();
const cheminDe = new Map();
for (const d of readdirSync(PROJECTS, { withFileTypes: true })) {
  if (!d.isDirectory() || d.name.includes('claude-mem-observer')) continue;
  for (const f of readdirSync(join(PROJECTS, d.name))) {
    if (!/^[0-9a-f-]{36}\.jsonl$/.test(f)) continue;
    const chemin = join(PROJECTS, d.name, f);
    const ep = readFileSync(chemin, 'utf8').split('\n').map((l) => { try { return JSON.parse(l).entrypoint; } catch { return undefined; } }).find((x) => typeof x === 'string');
    entrypointDe.set(f.slice(0, -6), ep ?? '(absent)');
    cheminDe.set(f.slice(0, -6), chemin);
  }
}

const variantes = {
  'sans option': await listSessions(),
  'includeProgrammatic: true': await listSessions({ includeProgrammatic: true }),
  'includeProgrammatic: false': await listSessions({ includeProgrammatic: false }),
};
const parEntrypoint = {};
for (const [nom, liste] of Object.entries(variantes)) {
  const c = {};
  for (const s of liste) { const ep = entrypointDe.get(s.sessionId) ?? '(claude-mem ou inconnu)'; c[ep] = (c[ep] ?? 0) + 1; }
  parEntrypoint[nom] = { total: liste.length, ...c };
}

// Sessions des bacs à sable (créées par le SDK ou le CLI des spikes) : présentes ? sinon pourquoi ?
const ids = (l) => new Set(l.map((s) => s.sessionId));
const defaut = ids(variantes['sans option']);
const sansProg = ids(variantes['includeProgrammatic: false']);
const bacs = [];
for (const [id, chemin] of cheminDe) {
  if (!chemin.includes('wally-spike-sandboxes')) continue;
  const lignes = readFileSync(chemin, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const prompts = lignes.filter((e) => e.type === 'user' && !e.isMeta && !e.isCompactSummary).flatMap((e) => {
    const c = e.message?.content;
    if (typeof c === 'string') return [c];
    if (Array.isArray(c) && !c.some((b) => b?.type === 'tool_result')) return c.filter((b) => b?.type === 'text').map((b) => b.text);
    return [];
  });
  bacs.push({
    bac: chemin.match(/wally-spike-sandboxes-([a-z0-9]+)/)?.[1],
    id: id.slice(0, 8),
    entrypoint: entrypointDe.get(id),
    dansListeParDefaut: defaut.has(id),
    dansListeIncludeProgrammaticFalse: sansProg.has(id),
    nbPromptsLisibles: prompts.filter((t) => t?.trim() && !IGNORE.test(t.replaceAll('\n', ' ').trim())).length,
    nbPromptsCommencantParBaliseOuInterrompus: prompts.filter((t) => t?.trim() && IGNORE.test(t.replaceAll('\n', ' ').trim())).length,
    titre: lignes.some((e) => e.type === 'custom-title' || e.type === 'ai-title'),
    continuedIn: lignes.some((e) => e.type === 'continued-in'),
    nbUserMeta: lignes.filter((e) => e.type === 'user' && e.isMeta).length,
  });
}
const out = { parEntrypoint, sessionsDesBacsASable: bacs };
writeFileSync(join(import.meta.dirname, 'mesures', '11-include-programmatic.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify(parEntrypoint, null, 1));
console.table(bacs);
