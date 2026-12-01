// H7 — 2. La conversation : getSessionMessages() sur des sessions réelles variées.
// Mesure le temps, la pagination, la FORME des messages (clés, types de blocs) et la couverture
// (quelles entrées du JSONL sont rendues ou non, et pourquoi). Aucun contenu n'est écrit ni affiché.
// Usage : ../clean-env.sh node 06-conversation.mjs [ids…]   (par défaut : mesures/05-candidates.json)
// Variable utile : CLAUDE_CODE_DISABLE_PRECOMPACT_SKIP=1 (désactive le saut de l'avant-compaction > 5 Mio).
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const PROJECTS = join(homedir(), '.claude', 'projects');
const skip = process.env.CLAUDE_CODE_DISABLE_PRECOMPACT_SKIP ? 'sansSaut' : 'defaut';
const { choisir } = JSON.parse(readFileSync(join(import.meta.dirname, 'mesures', '05-candidates.json'), 'utf8'));
// Les candidates sont stockées en préfixes de 8 caractères : on retrouve l'ID complet par readdir.
function idComplet(prefixe) {
  for (const d of readdirSync(PROJECTS)) {
    const dir = join(PROJECTS, d);
    try { const f = readdirSync(dir).find((x) => x.startsWith(prefixe) && x.endsWith('.jsonl')); if (f) return f.slice(0, -6); } catch { /* pas un dossier */ }
  }
  return undefined;
}
const prefixes = process.argv.length > 2 ? Object.fromEntries(process.argv.slice(2).map((p) => [p.slice(0, 8), p.slice(0, 8)])) : choisir;
const cibles = Object.fromEntries(Object.entries(prefixes).map(([role, p]) => [role, p && idComplet(p)]));
const sdk = await import('@anthropic-ai/claude-agent-sdk');

const inc = (o, k, n = 1) => { o[k] = (o[k] ?? 0) + n; };
const ms = (t0) => +(performance.now() - t0).toFixed(1);

function trouverFichier(id) {
  for (const d of readdirSync(PROJECTS)) { const f = join(PROJECTS, d, `${id}.jsonl`); if (existsSync(f)) return f; }
  return null;
}

function formeMessages(msgs) {
  const f = { n: msgs.length, parType: {}, clesHaut: {}, clesMessage: { user: {}, assistant: {}, system: {} }, contenu: { string: 0, array: 0, autre: 0 }, blocs: {}, blocsDansToolResult: {}, blocsParAssistant: {}, idsApiPartages: 0, parentToolUseIdNonNul: 0, parentAgentIdNonNul: 0, sousTypesSystem: {}, images: 0, imagesBase64Ko: 0, sortiesPersistees: 0, toolUseResultPresent: 0, timestampPresent: 0 };
  const parIdApi = new Map();
  for (const m of msgs) {
    inc(f.parType, m.type);
    for (const k of Object.keys(m)) inc(f.clesHaut, k);
    if (m.parent_tool_use_id) f.parentToolUseIdNonNul++;
    if (m.parent_agent_id) f.parentAgentIdNonNul++;
    if (m.tool_use_result !== undefined || m.toolUseResult !== undefined) f.toolUseResultPresent++;
    if (m.timestamp !== undefined) f.timestampPresent++;
    const msg = m.message;
    if (msg && typeof msg === 'object') for (const k of Object.keys(msg)) inc(f.clesMessage[m.type] ?? (f.clesMessage[m.type] = {}), k);
    if (m.type === 'system') { inc(f.sousTypesSystem, msg?.subtype ?? '(sans subtype)'); continue; }
    const c = msg?.content;
    if (typeof c === 'string') f.contenu.string++;
    else if (Array.isArray(c)) {
      f.contenu.array++;
      if (m.type === 'assistant') {
        inc(f.blocsParAssistant, String(c.length));
        if (msg.id) parIdApi.set(msg.id, (parIdApi.get(msg.id) ?? 0) + 1);
      }
      for (const b of c) {
        inc(f.blocs, `${m.type}:${b?.type}`);
        if (b?.type === 'image') { f.images++; f.imagesBase64Ko += Math.round((b.source?.data?.length ?? 0) / 1024); }
        if (b?.type === 'tool_result') {
          const t = typeof b.content === 'string' ? b.content : JSON.stringify(b.content ?? '');
          if (t.includes('<persisted-output>')) f.sortiesPersistees++;
          if (Array.isArray(b.content)) for (const x of b.content) { inc(f.blocsDansToolResult, x?.type); if (x?.type === 'image') { f.images++; f.imagesBase64Ko += Math.round((x.source?.data?.length ?? 0) / 1024); } }
          else inc(f.blocsDansToolResult, typeof b.content);
        }
      }
    } else f.contenu.autre++;
  }
  f.idsApiPartages = [...parIdApi.values()].filter((n) => n > 1).length;
  return f;
}

const resultats = {};
for (const [role, id] of Object.entries(cibles)) {
  if (!id) continue;
  const fichier = trouverFichier(id);
  const brut = readFileSync(fichier, 'utf8').split('\n').filter(Boolean).map((l, i) => { try { return { i, e: JSON.parse(l) }; } catch { return null; } }).filter(Boolean);
  const dernierBoundary = brut.filter(({ e }) => e.type === 'system' && e.subtype === 'compact_boundary').at(-1)?.i ?? -1;
  const brutUA = brut.filter(({ e }) => e.type === 'user' || e.type === 'assistant');
  const typesBruts = {};
  for (const { e } of brut) inc(typesBruts, e.type === 'system' ? `system:${e.subtype}` : e.type);

  let t0 = performance.now();
  const msgs = await sdk.getSessionMessages(id);
  const tDefaut = ms(t0);
  t0 = performance.now();
  const msgsSys = await sdk.getSessionMessages(id, { includeSystemMessages: true });
  const tSys = ms(t0);
  t0 = performance.now();
  const page1 = await sdk.getSessionMessages(id, { limit: 50 });
  const tPage1 = ms(t0);
  t0 = performance.now();
  const pageFin = await sdk.getSessionMessages(id, { limit: 50, offset: Math.max(0, msgs.length - 50) });
  const tPageFin = ms(t0);

  // Couverture : quelles entrées user/assistant du fichier ne sont pas rendues, et pourquoi.
  const rendus = new Set(msgs.map((m) => m.uuid));
  const absents = { total: 0, sidechain: 0, isMeta: 0, avantDerniereCompaction: 0, resumeCompaction: 0, autre: 0 };
  for (const { i, e } of brutUA) {
    if (rendus.has(e.uuid)) continue;
    absents.total++;
    if (e.isSidechain) absents.sidechain++;
    else if (e.isMeta) absents.isMeta++;
    else if (e.isCompactSummary) absents.resumeCompaction++;
    else if (i < dernierBoundary) absents.avantDerniereCompaction++;
    else absents.autre++;
  }
  const uuidsBruts = new Set(brut.map(({ e }) => e.uuid));
  const premierUserBrut = brutUA.find(({ e }) => e.type === 'user' && !e.isMeta)?.e.uuid;
  resultats[role] = {
    id: id.slice(0, 8),
    tailleKo: Math.round(readFileSync(fichier).length / 1024),
    brut: { entrees: brut.length, userAssistant: brutUA.length, types: typesBruts, indexDerniereCompaction: dernierBoundary },
    temps: { defautMs: tDefaut, avecSystemeMs: tSys, page50Ms: tPage1, derniere50Ms: tPageFin },
    pagination: {
      page1Identique: page1.every((m, k) => m.uuid === msgs[k]?.uuid),
      pageFinIdentique: pageFin.every((m, k) => m.uuid === msgs[msgs.length - pageFin.length + k]?.uuid),
    },
    rendus: msgs.length,
    rendusAvecSysteme: msgsSys.length,
    poidsJsonKo: Math.round(JSON.stringify(msgs).length / 1024),
    couverture: {
      absents,
      rendusInconnusDuFichier: msgs.filter((m) => !uuidsBruts.has(m.uuid)).length,
      premierPromptDuFichierRendu: premierUserBrut ? rendus.has(premierUserBrut) : null,
      inversionsDOrdreParRapportAuFichier: (() => {
        const pos = new Map(brut.map(({ i, e }) => [e.uuid, i]));
        let inv = 0, prec = -1;
        for (const m of msgs) { const p = pos.get(m.uuid); if (p === undefined) continue; if (p < prec) inv++; prec = p; }
        return inv;
      })(),
    },
    forme: formeMessages(msgs),
    formeSysteme: formeMessages(msgsSys.filter((m) => m.type === 'system')),
  };
  console.error(`ok ${role} ${id.slice(0, 8)} : ${msgs.length} messages en ${tDefaut} ms`);
}
const fichierSortie = join(import.meta.dirname, 'mesures', `06-conversation-${skip}.json`);
writeFileSync(fichierSortie, JSON.stringify(resultats, null, 2));
console.log(fichierSortie);
