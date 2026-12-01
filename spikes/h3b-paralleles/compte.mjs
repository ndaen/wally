// H3b — getSessionMessages() perd-il les appels d'outils parallèles du fil PRINCIPAL ?
// Lecture seule, aucun appel au modèle. N'écrit que des comptes (jamais de contenu).
import { getSessionMessages } from '@anthropic-ai/claude-agent-sdk';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os';

const root = path.join(os.homedir(), '.claude/projects');
const files = [];
for (const d of fs.readdirSync(root)) {
  if (d.includes('claude-mem-observer')) continue;
  const dp = path.join(root, d);
  if (!fs.statSync(dp).isDirectory()) continue;
  for (const f of fs.readdirSync(dp)) if (f.endsWith('.jsonl')) {
    const p = path.join(dp, f); const st = fs.statSync(p);
    files.push({ p, id: f.slice(0, -6), m: st.mtimeMs });
  }
}
files.sort((a, b) => b.m - a.m);

const rows = [];
for (const f of files.slice(0, 80)) {
  let compact = false;
  const raw = new Map();            // tool_use id -> message.id
  for (const l of fs.readFileSync(f.p, 'utf8').split('\n')) {
    if (!l) continue; let j; try { j = JSON.parse(l); } catch { continue; }
    if (j.isCompactSummary || (j.type === 'system' && j.subtype === 'compact_boundary')) compact = true;
    if (j.type === 'assistant' && Array.isArray(j.message?.content))
      for (const b of j.message.content) if (b.type === 'tool_use') raw.set(b.id, j.message.id);
  }
  if (compact || raw.size === 0) continue;   // la compaction fausserait la comparaison (cf. H7)
  const perMsg = new Map();
  for (const mid of raw.values()) perMsg.set(mid, (perMsg.get(mid) || 0) + 1);
  const sdk = new Set();
  for (const m of await getSessionMessages(f.id)) {
    const c = m.message?.content;
    if (Array.isArray(c)) for (const b of c) if (b.type === 'tool_use') sdk.add(b.id);
  }
  const missing = [...raw.keys()].filter((id) => !sdk.has(id));
  rows.push({
    session: f.id.slice(0, 8), toolUseJsonl: raw.size, toolUseSdk: sdk.size,
    groupesParalleles: [...perMsg.values()].filter((n) => n > 1).length,
    manquants: missing.length,
    manquantsDansGroupesParalleles: missing.filter((id) => perMsg.get(raw.get(id)) > 1).length,
  });
}
console.table(rows.filter((r) => r.manquants > 0));
const t = (k) => rows.reduce((s, r) => s + r[k], 0);
console.log(JSON.stringify({
  sessionsComparees: rows.length,
  avecGroupesParalleles: rows.filter((r) => r.groupesParalleles > 0).length,
  toolUseJsonl: t('toolUseJsonl'), toolUseSdk: t('toolUseSdk'),
  manquants: t('manquants'), manquantsDansGroupesParalleles: t('manquantsDansGroupesParalleles'),
}));
