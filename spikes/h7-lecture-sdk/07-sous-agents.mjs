// H7 — 3. Les sous-agents : listSubagents() / getSubagentMessages() sur les sessions réelles qui en ont.
// Contenu (forme), rattachement au tool_use parent, imbrication. Structure seulement, aucun contenu.
// Usage : ../clean-env.sh node 07-sous-agents.mjs [sessionId…]  (par défaut : toutes les sessions avec subagents/)
import { readdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { listSubagents, getSubagentMessages, getSessionMessages } from '@anthropic-ai/claude-agent-sdk';

const PROJECTS = join(homedir(), '.claude', 'projects');
const SESSION_PARENTE = process.env.H7_EXCLURE ?? 'aaa32e7d'; // la session Claude Code qui pilote ce spike (en cours d'écriture)
const inc = (o, k) => { o[k] = (o[k] ?? 0) + 1; };
const ms = (t0) => +(performance.now() - t0).toFixed(1);

const sessions = [];
for (const d of readdirSync(PROJECTS, { withFileTypes: true })) {
  if (!d.isDirectory() || d.name.includes('claude-mem-observer')) continue;
  for (const e of readdirSync(join(PROJECTS, d.name), { withFileTypes: true })) {
    if (!e.isDirectory() || !existsSync(join(PROJECTS, d.name, e.name, 'subagents'))) continue;
    if (e.name.startsWith(SESSION_PARENTE)) continue;
    if (process.argv.length > 2 && !process.argv.slice(2).some((x) => e.name.startsWith(x))) continue;
    sessions.push({ id: e.name, dossier: join(PROJECTS, d.name, e.name, 'subagents') });
  }
}

const global = { sessions: sessions.length, sousAgentsSurDisque: 0, sousAgentsListes: 0, msTotalListSubagents: 0, msTotalGetSubagentMessages: 0, messagesSousAgents: 0 };
const forme = { clesHaut: {}, parType: {}, blocs: {}, parentToolUseId: { nul: 0, egalToolUseIdDuMeta: 0, autre: 0 }, parentAgentIdNonNul: 0, timestamp: 0 };
const rattachement = { metaAvecToolUseId: 0, toolUseTrouveDansLaSessionRenduSDK: 0, toolUseAbsentCarAvantCompaction: 0, toolUseIntrouvableAilleurs: 0, nomOutilParent: {}, toolResultRenduMentionneAgentId: 0, toolUseResultBrutAvecAgentId: 0 };
const imbrication = { spawnDepth: {}, clesMeta: {} };
const couverture = { brutUA: 0, rendus: 0, ecartsParAgent: [] };

for (const s of sessions) {
  const fichiers = readdirSync(s.dossier).filter((f) => f.endsWith('.jsonl'));
  global.sousAgentsSurDisque += fichiers.length;
  let t0 = performance.now();
  const ids = await listSubagents(s.id);
  global.msTotalListSubagents += ms(t0);
  global.sousAgentsListes += ids.length;

  // La session principale, telle que le SDK la rend, et le fichier brut (pour retrouver les tool_use d'avant compaction)
  const principaux = await getSessionMessages(s.id);
  const toolUsesRendus = new Map();
  const toolResultsRendus = new Map();
  for (const m of principaux) for (const b of Array.isArray(m.message?.content) ? m.message.content : []) {
    if (b.type === 'tool_use') toolUsesRendus.set(b.id, b.name);
    if (b.type === 'tool_result') toolResultsRendus.set(b.tool_use_id, typeof b.content === 'string' ? b.content : JSON.stringify(b.content));
  }
  const fichierPrincipal = join(s.dossier, '..', '..', `${s.id}.jsonl`);
  const brutPrincipal = existsSync(fichierPrincipal) ? readFileSync(fichierPrincipal, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean) : [];
  const toolUsesBruts = new Map();
  const toolUseResultBrut = new Map();
  for (const e of brutPrincipal) {
    for (const b of Array.isArray(e.message?.content) ? e.message.content : []) {
      if (b.type === 'tool_use') toolUsesBruts.set(b.id, b.name);
      if (b.type === 'tool_result' && e.toolUseResult && typeof e.toolUseResult === 'object') toolUseResultBrut.set(b.tool_use_id, e.toolUseResult);
    }
  }

  for (const agentId of ids) {
    const metaFichier = join(s.dossier, `agent-${agentId}.meta.json`);
    const meta = existsSync(metaFichier) ? JSON.parse(readFileSync(metaFichier, 'utf8')) : {};
    for (const k of Object.keys(meta)) inc(imbrication.clesMeta, k);
    inc(imbrication.spawnDepth, String(meta.spawnDepth ?? '(absent)'));
    t0 = performance.now();
    const msgs = await getSubagentMessages(s.id, agentId);
    global.msTotalGetSubagentMessages += ms(t0);
    global.messagesSousAgents += msgs.length;
    const brut = readFileSync(join(s.dossier, `agent-${agentId}.jsonl`), 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const brutUA = brut.filter((e) => e.type === 'user' || e.type === 'assistant').length;
    couverture.brutUA += brutUA;
    couverture.rendus += msgs.length;
    if (brutUA !== msgs.length) couverture.ecartsParAgent.push({ agent: agentId.slice(0, 8), brutUA, rendus: msgs.length });
    for (const m of msgs) {
      for (const k of Object.keys(m)) inc(forme.clesHaut, k);
      inc(forme.parType, m.type);
      if (m.timestamp) forme.timestamp++;
      if (m.parent_agent_id) forme.parentAgentIdNonNul++;
      if (m.parent_tool_use_id === null || m.parent_tool_use_id === undefined) forme.parentToolUseId.nul++;
      else if (m.parent_tool_use_id === meta.toolUseId) forme.parentToolUseId.egalToolUseIdDuMeta++;
      else forme.parentToolUseId.autre++;
      for (const b of Array.isArray(m.message?.content) ? m.message.content : []) inc(forme.blocs, `${m.type}:${b.type}`);
    }
    if (meta.toolUseId) {
      rattachement.metaAvecToolUseId++;
      if (toolUsesRendus.has(meta.toolUseId)) { rattachement.toolUseTrouveDansLaSessionRenduSDK++; inc(rattachement.nomOutilParent, toolUsesRendus.get(meta.toolUseId)); }
      else if (toolUsesBruts.has(meta.toolUseId)) { rattachement.toolUseAbsentCarAvantCompaction++; inc(rattachement.nomOutilParent, toolUsesBruts.get(meta.toolUseId)); }
      else rattachement.toolUseIntrouvableAilleurs++;
      if ((toolResultsRendus.get(meta.toolUseId) ?? '').includes(agentId)) rattachement.toolResultRenduMentionneAgentId++;
      const tur = toolUseResultBrut.get(meta.toolUseId);
      if (tur && JSON.stringify(tur).includes(agentId)) rattachement.toolUseResultBrutAvecAgentId++;
    }
  }
}
// Clés du toolUseResult brut d'un résultat d'Agent (structure), pour savoir ce que le SDK ne rend pas.
const out = { global, forme, rattachement, imbrication, couverture };
writeFileSync(join(import.meta.dirname, 'mesures', '07-sous-agents.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
