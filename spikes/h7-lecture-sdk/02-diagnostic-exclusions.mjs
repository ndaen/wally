// H7 — Pourquoi listSessions() écarte certaines sessions (claude-mem et quelques autres) ?
// Diagnostic STRUCTUREL uniquement : types d'entrées, drapeaux, entrypoint. Aucun contenu affiché.
// Usage : ../clean-env.sh node 02-diagnostic-exclusions.mjs
import { readdirSync, openSync, readSync, fstatSync, closeSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { listSessions } from '@anthropic-ai/claude-agent-sdk';

const PROJECTS = join(homedir(), '.claude', 'projects');
const TETE = 65536; // même taille que le SDK (Mn = 65536)

function teteQueue(chemin) {
  const fd = openSync(chemin, 'r');
  try {
    const taille = fstatSync(fd).size;
    const b1 = Buffer.alloc(Math.min(TETE, taille));
    readSync(fd, b1, 0, b1.length, 0);
    let b2 = b1;
    if (taille > TETE) { b2 = Buffer.alloc(TETE); readSync(fd, b2, 0, TETE, taille - TETE); }
    return { taille, tete: b1.toString('utf8'), queue: b2.toString('utf8') };
  } finally { closeSync(fd); }
}

const lignesJson = (txt) => txt.split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);

const listees = new Set((await listSessions()).map((s) => s.sessionId));
const stats = { claudeMem: {}, horsClaudeMem: {} };
const inc = (o, k) => { o[k] = (o[k] ?? 0) + 1; };
const exclues = [];

for (const d of readdirSync(PROJECTS, { withFileTypes: true })) {
  if (!d.isDirectory()) continue;
  const groupe = d.name.includes('claude-mem-observer') ? 'claudeMem' : 'horsClaudeMem';
  for (const f of readdirSync(join(PROJECTS, d.name))) {
    if (!f.endsWith('.jsonl')) continue;
    const id = f.slice(0, -6);
    const { taille, tete, queue } = teteQueue(join(PROJECTS, d.name, f));
    const s = stats[groupe];
    const lignes = lignesJson(tete);
    const premiere = lignes[0];
    inc(s, `listee=${listees.has(id)}`);
    inc(s, `taille0=${taille === 0}`);
    inc(s, `premiereLigne.type=${premiere?.type ?? '(illisible)'}`);
    inc(s, `premiereLigne.isSidechain=${premiere?.isSidechain === true}`);
    const ep = lignes.find((l) => typeof l.entrypoint === 'string')?.entrypoint ?? '(absent)';
    inc(s, `entrypoint=${ep}`);
    const types = new Set(lignes.map((l) => l.type));
    inc(s, `aDesUser=${types.has('user')}`);
    inc(s, `aDesAssistant=${types.has('assistant')}`);
    inc(s, `aParentUuid=${tete.includes('"parentUuid":') || queue.includes('"parentUuid":')}`);
    inc(s, `aContinuedIn=${queue.includes('"type":"continued-in"')}`);
    if (!listees.has(id)) {
      exclues.push({
        groupe,
        id: id.slice(0, 8),
        taille,
        premiereType: premiere?.type ?? '(illisible)',
        sidechain: premiere?.isSidechain === true,
        entrypoint: ep,
        typesEntrees: [...types].sort(),
        nbLignesTete: lignes.length,
      });
    }
  }
}

const horsCMExclues = exclues.filter((e) => e.groupe === 'horsClaudeMem');
const cmExclues = exclues.filter((e) => e.groupe === 'claudeMem');
const resume = (xs) => {
  const r = {};
  for (const e of xs) inc(r, `sidechain=${e.sidechain} | premiere=${e.premiereType} | types=${e.typesEntrees.join(',')}`);
  return r;
};
const out = { stats, horsClaudeMemExclues: horsCMExclues, claudeMemExcluesMotifs: resume(cmExclues) };
writeFileSync(join(import.meta.dirname, 'mesures', '02-diagnostic-exclusions.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
