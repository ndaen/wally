// H7 — Pourquoi des sessions hors claude-mem sont absentes de listSessions() ?
// Rejoue les conditions de la fonction interne du SDK (Ca / Zz) et n'affiche que des booléens et des comptes.
// Usage : ../clean-env.sh node 03-diagnostic-hors-claude-mem.mjs
import { readdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { listSessions } from '@anthropic-ai/claude-agent-sdk';

const PROJECTS = join(homedir(), '.claude', 'projects');
const TETE = 65536;
// Même règle que le SDK (Xve) : un texte qui commence par une balise ou par « [Request interrupted by user »
const IGNORE = /^(?:\s*<[a-z][\w-]*[\s>]|\[Request interrupted by user[^\]]*\])/;

const listees = new Set((await listSessions()).map((s) => s.sessionId));
const resultats = [];
const motifsCM = {};

for (const d of readdirSync(PROJECTS, { withFileTypes: true })) {
  if (!d.isDirectory()) continue;
  const cm = d.name.includes('claude-mem-observer');
  for (const f of readdirSync(join(PROJECTS, d.name))) {
    if (!f.endsWith('.jsonl')) continue;
    const id = f.slice(0, -6);
    if (listees.has(id)) continue;
    const chemin = join(PROJECTS, d.name, f);
    const buf = readFileSync(chemin);
    const tete = buf.subarray(0, TETE).toString('utf8');
    const queue = buf.length > TETE ? buf.subarray(buf.length - TETE).toString('utf8') : tete;
    const lignes = buf.toString('utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const users = lignes.filter((l) => l.type === 'user' && !l.isMeta && !l.isCompactSummary);
    let promptsTexte = 0, promptsIgnores = 0, promptsToolResult = 0;
    for (const u of users) {
      const c = u.message?.content;
      const textes = typeof c === 'string' ? [c] : Array.isArray(c) ? (c.some((b) => b?.type === 'tool_result') ? null : c.filter((b) => b?.type === 'text').map((b) => b.text)) : [];
      if (textes === null) { promptsToolResult++; continue; }
      for (const t of textes) { if (!t?.trim()) continue; if (IGNORE.test(t.replaceAll('\n', ' ').trim())) promptsIgnores++; else promptsTexte++; }
    }
    // Premier prompt « lisible » dans les 64 premiers Kio (ce que lit le SDK)
    const lignesTete = tete.split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const premierLisibleDansTete = lignesTete.some((u) => {
      if (u.type !== 'user' || u.isMeta || u.isCompactSummary) return false;
      const c = u.message?.content;
      const textes = typeof c === 'string' ? [c] : Array.isArray(c) && !c.some((b) => b?.type === 'tool_result') ? c.filter((b) => b?.type === 'text').map((b) => b.text) : [];
      return textes.some((t) => t?.trim() && !IGNORE.test(t.replaceAll('\n', ' ').trim()));
    });
    const ci = lignes.filter((l) => l.type === 'continued-in').at(-1);
    const r = {
      id: id.slice(0, 8),
      claudeMem: cm,
      tailleKo: Math.round(buf.length / 1024),
      entrypoint: lignes.find((l) => typeof l.entrypoint === 'string')?.entrypoint ?? '(absent)',
      titreCustomOuIA: lignes.some((l) => l.type === 'custom-title' || l.type === 'ai-title'),
      titreDansQueueOuTete: /"type":"(custom-title|ai-title)"/.test(queue) || /"type":"(custom-title|ai-title)"/.test(tete),
      lastPromptDansQueue: queue.includes('"lastPrompt"'),
      lastPromptQuelquePart: lignes.some((l) => typeof l.lastPrompt === 'string' && l.lastPrompt.trim()),
      summaryDansQueue: queue.includes('"type":"summary"'),
      nbUserHorsMeta: users.length,
      promptsTexteLisibles: promptsTexte,
      promptsCommencantParBalise: promptsIgnores,
      messagesToolResult: promptsToolResult,
      premierPromptLisibleDansLes64PremiersKo: premierLisibleDansTete,
      continuedIn: ci ? { cibleExiste: existsSync(join(dirname(chemin), `${ci.continuedInSessionId}.jsonl`)), cibleListee: listees.has(ci.continuedInSessionId) } : null,
      nbAssistant: lignes.filter((l) => l.type === 'assistant').length,
    };
    if (cm) {
      const k = `lisibles>0=${r.promptsTexteLisibles > 0} | balise>0=${r.promptsCommencantParBalise > 0} | titre=${r.titreCustomOuIA} | lastPrompt=${r.lastPromptQuelquePart} | assistant>0=${r.nbAssistant > 0}`;
      motifsCM[k] = (motifsCM[k] ?? 0) + 1;
    } else resultats.push(r);
  }
}
const out = { horsClaudeMem: resultats, claudeMemMotifs: motifsCM };
writeFileSync(join(import.meta.dirname, 'mesures', '03-diagnostic-hors-claude-mem.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 1));
