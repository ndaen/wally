// Les tool_use absents de getSessionMessages sont-ils sur une branche abandonnée ? (comptes seulement)
import { getSessionMessages } from '@anthropic-ai/claude-agent-sdk';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os';
const id8 = process.argv[2];
const root = path.join(os.homedir(), '.claude/projects');
let file;
for (const d of fs.readdirSync(root)) { const dp = path.join(root, d);
  if (!fs.statSync(dp).isDirectory()) continue;
  for (const f of fs.readdirSync(dp)) if (f.startsWith(id8) && f.endsWith('.jsonl')) file = path.join(dp, f); }
const entries = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
const byUuid = new Map(entries.filter((e) => e.uuid).map((e) => [e.uuid, e]));
const last = [...entries].reverse().find((e) => e.uuid && (e.type === 'user' || e.type === 'assistant'));
const anc = new Set(); for (let e = last; e; e = byUuid.get(e.parentUuid ?? e.logicalParentUuid)) anc.add(e.uuid);
const sdk = new Set(); for (const m of await getSessionMessages(path.basename(file, '.jsonl'))) for (const b of (Array.isArray(m.message?.content) ? m.message.content : [])) if (b.type === 'tool_use') sdk.add(b.id);
let horsBranche = 0, surBranche = 0;
for (const e of entries) if (e.type === 'assistant' && Array.isArray(e.message?.content)) for (const b of e.message.content)
  if (b.type === 'tool_use' && !sdk.has(b.id)) (anc.has(e.uuid) ? surBranche++ : horsBranche++);
console.log({ manquantsHorsBrancheCourante: horsBranche, manquantsSurBrancheCourante: surBranche });
