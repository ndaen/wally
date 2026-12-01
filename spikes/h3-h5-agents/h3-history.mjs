// H3d — ce que relisent après coup listSubagents() / getSubagentMessages() et les
// fichiers subagents/*.jsonl + .meta.json, comparé au journal du direct.
// Usage : clean-env.sh node h3-history.mjs <sessionId> <nom-du-journal-direct>
import fs from 'node:fs';
import path from 'node:path';
import { listSubagents, getSubagentMessages, getSessionMessages } from '@anthropic-ai/claude-agent-sdk';
import { SANDBOX, SLUG_DIR, LOG_DIR, summarizeBlock, short } from './lib.mjs';

const [sessionId, liveName] = process.argv.slice(2);
if (!sessionId || !liveName) { console.error('usage: h3-history.mjs <sessionId> <liveLogName>'); process.exit(1); }
const out = [];
const say = (...a) => { const s = a.join(' '); out.push(s); console.log(s); };

const live = fs.readFileSync(path.join(LOG_DIR, `${liveName}.jsonl`), 'utf8').trim().split('\n').map(JSON.parse);
const liveSub = live.filter((l) => (l.type === 'assistant' || l.type === 'user') && l.ptu);
const blocksSig = (blocks) => blocks.map((b) => b.b + (b.len !== undefined ? `(${b.len})` : '') + (b.id ? `[${b.id.slice(-6)}]` : '') + (b.tool_use_id ? `[→${b.tool_use_id.slice(-6)}]` : '')).join('+');

say(`# Session ${sessionId} (journal direct : ${liveName})`);
const ids = await listSubagents(sessionId, { dir: SANDBOX });
say(`listSubagents → ${JSON.stringify(ids)}`);

const subDir = path.join(SLUG_DIR, sessionId, 'subagents');
say(`fichiers dans ${subDir.replace(process.env.HOME, '~')} : ${fs.existsSync(subDir) ? fs.readdirSync(subDir).join(', ') : '(absent)'}`);

for (const agentId of ids) {
  say(`\n## agent ${agentId}`);
  const metaFile = path.join(subDir, `agent-${agentId}.meta.json`);
  if (fs.existsSync(metaFile)) say(`meta.json : ${fs.readFileSync(metaFile, 'utf8').trim()}`);

  // 1) fichier brut
  const raw = fs.readFileSync(path.join(subDir, `agent-${agentId}.jsonl`), 'utf8').trim().split('\n').map(JSON.parse);
  const typeCount = {};
  for (const r of raw) { const k = r.type + (r.attachment?.type ? `:${r.attachment.type}` : ''); typeCount[k] = (typeCount[k] || 0) + 1; }
  say(`jsonl brut : ${raw.length} lignes ${JSON.stringify(typeCount)}`);
  const rawMsgs = raw.filter((r) => r.type === 'user' || r.type === 'assistant');

  // 2) API du SDK
  const msgs = await getSubagentMessages(sessionId, agentId, { dir: SANDBOX });
  say(`getSubagentMessages → ${msgs.length} messages ; parent_tool_use_id vus : ${JSON.stringify([...new Set(msgs.map((m) => m.parent_tool_use_id))])} ; parent_agent_id vus : ${JSON.stringify([...new Set(msgs.map((m) => m.parent_agent_id))])}`);

  // 3) direct
  const liveMsgs = liveSub.filter((l) => l.agent_id === agentId);
  say(`direct : ${liveMsgs.length} messages user/assistant avec agent_id=${agentId} ; ptu vus : ${JSON.stringify([...new Set(liveMsgs.map((l) => l.ptu))])}`);

  // comparaison par uuid
  const histByUuid = new Map(msgs.map((m) => [m.uuid, m]));
  const liveByUuid = new Map(liveMsgs.map((l) => [l.uuid, l]));
  const onlyLive = liveMsgs.filter((l) => !histByUuid.has(l.uuid));
  const onlyHist = msgs.filter((m) => !liveByUuid.has(m.uuid));
  say(`uuid communs : ${liveMsgs.length - onlyLive.length} ; seulement en direct : ${onlyLive.length} ; seulement dans l'historique : ${onlyHist.length}`);
  let diffs = 0;
  say('| # | uuid | type | historique (getSubagentMessages) | direct |');
  say('|---|---|---|---|---|');
  msgs.forEach((m, i) => {
    const c = m.message?.content;
    const hb = typeof c === 'string' ? [{ b: 'string', len: c.length }] : (c || []).map(summarizeBlock);
    const l = liveByUuid.get(m.uuid);
    const lsig = l ? blocksSig(l.content.map((b) => (b.b === 'string' ? { ...b, b: 'text', len: undefined } : b))) : '—';
    const hsig = blocksSig(hb.map((b) => (b.b === 'string' ? { ...b, b: 'text', len: undefined } : b)));
    // le direct ne garde que la longueur des textes : on compare type de blocs + longueur
    const same = l && blocksSig(l.content).replace(/string|text/g, 'T').replace(/\(\d+\)/g, (x) => x) === blocksSig(hb).replace(/string|text/g, 'T');
    if (l && !same) diffs++;
    say(`| ${i} | ${m.uuid.slice(0, 8)} | ${m.type} | ${hsig} | ${l ? (same ? '= identique' : lsig) : 'ABSENT du direct'} |`);
  });
  for (const l of onlyLive) say(`  direct seulement : ${l.uuid} ${l.type} ${blocksSig(l.content)}`);
  say(`différences de contenu sur uuid communs : ${diffs}`);
  // lignes brutes user/assistant absentes de getSubagentMessages ?
  const apiUuids = new Set(msgs.map((m) => m.uuid));
  const rawNotApi = rawMsgs.filter((r) => !apiUuids.has(r.uuid));
  if (rawNotApi.length) say(`lignes user/assistant du jsonl absentes de getSubagentMessages : ${rawNotApi.length} (${rawNotApi.map((r) => r.type + ':' + (Array.isArray(r.message?.content) ? r.message.content.map((b) => b.type).join('+') : 'string')).join(', ')})`);
}

// 4) fichier principal : comment l'appel Agent et son résultat y figurent
const main = await getSessionMessages(sessionId, { dir: SANDBOX });
say(`\n## fichier principal : getSessionMessages → ${main.length} messages`);
for (const m of main) {
  const c = m.message?.content;
  if (!Array.isArray(c)) continue;
  for (const b of c) {
    if (b.type === 'tool_use' && (b.name === 'Agent' || b.name === 'Task')) say(`- tool_use ${b.name} id=${b.id} description=${JSON.stringify(b.input?.description)} bg=${b.input?.run_in_background}`);
    if (b.type === 'tool_result') {
      const txt = typeof b.content === 'string' ? b.content : (b.content || []).map((x) => x.text || '').join(' ');
      if (/agentId|Subagent|Async agent/i.test(txt)) say(`- tool_result → ${b.tool_use_id} : ${short(txt.replace(/\s+/g, ' '), 160)}`);
    }
  }
  if (typeof c === 'string' && /task-notification|<task/i.test(c)) say(`- message user (notification) : ${short(c.replace(/\s+/g, ' '), 200)}`);
}
const rawMain = fs.readFileSync(path.join(SLUG_DIR, `${sessionId}.jsonl`), 'utf8').trim().split('\n').map(JSON.parse);
const mainTypes = {};
for (const r of rawMain) { const k = r.type + (r.subtype ? `:${r.subtype}` : '') + (r.attachment?.type ? `:${r.attachment.type}` : ''); mainTypes[k] = (mainTypes[k] || 0) + 1; }
say(`jsonl principal brut : ${rawMain.length} lignes ${JSON.stringify(mainTypes)}`);
const withTur = rawMain.filter((r) => r.toolUseResult && (r.toolUseResult.agentId || r.toolUseResult.status));
for (const r of withTur) say(`- ligne user avec toolUseResult : status=${r.toolUseResult.status} agentId=${r.toolUseResult.agentId} isAsync=${r.toolUseResult.isAsync}`);
const sidechain = rawMain.filter((r) => r.isSidechain).length;
say(`lignes isSidechain dans le fichier principal : ${sidechain}`);

fs.writeFileSync(path.join(LOG_DIR, `history-${liveName}.md`), out.join('\n') + '\n');
console.log(`\n→ ${path.join(LOG_DIR, `history-${liveName}.md`)}`);
