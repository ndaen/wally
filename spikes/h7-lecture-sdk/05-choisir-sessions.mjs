// H7 — Repère des sessions variées (longue, compactée, avec sous-agents, images, branches, tool-results)
// à partir de leur STRUCTURE seulement. Écrit mesures/05-candidates.json avec des IDs TRONQUÉS (8 caractères ;
// les scripts suivants retrouvent le fichier par préfixe) et sans noms de dossiers.
import { readdirSync, readFileSync, existsSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const PROJECTS = join(homedir(), '.claude', 'projects');
const lignes = [];
for (const d of readdirSync(PROJECTS, { withFileTypes: true })) {
  if (!d.isDirectory() || d.name.includes('claude-mem-observer') || d.name.includes('wally-spike-sandboxes')) continue;
  for (const f of readdirSync(join(PROJECTS, d.name))) {
    if (!/^[0-9a-f-]{36}\.jsonl$/.test(f)) continue;
    const id = f.slice(0, -6);
    if (id.startsWith(process.env.H7_EXCLURE ?? 'aaa32e7d')) continue; // la session Claude Code qui pilote ce spike, en cours d'écriture
    const chemin = join(PROJECTS, d.name, f);
    const entrees = readFileSync(chemin, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const enfants = new Map();
    let images = 0, compactions = 0, resumes = 0, sidechain = 0, persistes = 0;
    for (const e of entrees) {
      if (e.type === 'system' && e.subtype === 'compact_boundary') compactions++;
      if (e.isCompactSummary) resumes++;
      if (e.isSidechain) sidechain++;
      if ((e.type === 'user' || e.type === 'assistant') && e.parentUuid) {
        enfants.set(e.parentUuid, (enfants.get(e.parentUuid) ?? 0) + 1);
      }
      const c = e.message?.content;
      if (Array.isArray(c)) for (const b of c) {
        if (b?.type === 'image') images++;
        if (b?.type === 'tool_result') {
          const t = typeof b.content === 'string' ? b.content : JSON.stringify(b.content ?? '');
          if (t.includes('<persisted-output>') || t.includes('/tool-results/')) persistes++;
          if (Array.isArray(b.content)) for (const x of b.content) if (x?.type === 'image') images++;
        }
      }
    }
    const dossierSession = join(PROJECTS, d.name, id);
    const subDir = join(dossierSession, 'subagents');
    const metas = existsSync(subDir) ? readdirSync(subDir).filter((x) => x.endsWith('.meta.json')).map((x) => JSON.parse(readFileSync(join(subDir, x), 'utf8'))) : [];
    lignes.push({
      id, dossierProjet: d.name,
      tailleKo: Math.round(statSync(chemin).size / 1024),
      entrees: entrees.length,
      user: entrees.filter((e) => e.type === 'user').length,
      assistant: entrees.filter((e) => e.type === 'assistant').length,
      compactions, resumes, sidechain, images, persistes,
      branches: [...enfants.values()].filter((n) => n > 1).length,
      sousAgents: metas.length,
      profondeurMax: metas.reduce((m, x) => Math.max(m, x.spawnDepth ?? 0), 0),
      fichiersToolResults: existsSync(join(dossierSession, 'tool-results')) ? readdirSync(join(dossierSession, 'tool-results')).length : 0,
    });
  }
}
lignes.sort((a, b) => b.tailleKo - a.tailleKo);
const choisir = {
  plusLongue: lignes[0]?.id,
  compacteeGrosse: lignes.filter((l) => l.compactions > 0 && l.tailleKo > 5120).sort((a, b) => b.compactions - a.compactions)[0]?.id,
  compacteePetite: lignes.filter((l) => l.compactions > 0 && l.tailleKo <= 5120).sort((a, b) => b.compactions - a.compactions)[0]?.id,
  sousAgents: lignes.filter((l) => l.sousAgents > 0).sort((a, b) => b.profondeurMax - a.profondeurMax || b.sousAgents - a.sousAgents)[0]?.id,
  images: lignes.filter((l) => l.images > 0).sort((a, b) => a.tailleKo - b.tailleKo)[0]?.id,
  branches: lignes.filter((l) => l.branches > 0).sort((a, b) => b.branches - a.branches)[0]?.id,
  toolResults: lignes.filter((l) => l.persistes > 0).sort((a, b) => a.tailleKo - b.tailleKo)[0]?.id,
};
const court = (x) => ({ ...x, id: x.id.slice(0, 8), dossierProjet: undefined });
writeFileSync(join(import.meta.dirname, 'mesures', '05-candidates.json'), JSON.stringify({
  choisir: Object.fromEntries(Object.entries(choisir).map(([k, v]) => [k, v?.slice(0, 8)])),
  lignes: lignes.map(court),
}, null, 2));
console.table(lignes.slice(0, 25).map(court));
console.log('Totaux hors claude-mem :', {
  sessions: lignes.length,
  avecCompaction: lignes.filter((l) => l.compactions > 0).length,
  avecSousAgents: lignes.filter((l) => l.sousAgents > 0).length,
  avecImages: lignes.filter((l) => l.images > 0).length,
  avecBranches: lignes.filter((l) => l.branches > 0).length,
  avecSorties_persistees: lignes.filter((l) => l.persistes > 0).length,
  plusDe5Mio: lignes.filter((l) => l.tailleKo > 5120).length,
});
console.log('Choix :', Object.fromEntries(Object.entries(choisir).map(([k, v]) => [k, v?.slice(0, 8)])));
