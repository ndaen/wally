// H7 — 4. Écriture partagée avec le CLI, UNIQUEMENT sur une session jetable créée ici
// (cwd ~/wally-spike-sandboxes/h7/, modèle haiku, réglages isolés pour ne déclencher aucun hook de Noah).
// Sert aussi à comparer, sur la même session, les messages reçus EN DIRECT (query) et ceux relus (getSessionMessages).
// Usage : ../clean-env.sh node 08-ecriture-session-jetable.mjs
import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { homedir } from 'node:os';
import * as sdk from '@anthropic-ai/claude-agent-sdk';

const SANDBOX = join(homedir(), 'wally-spike-sandboxes', 'h7');
const CLAUDE = join(homedir(), '.local', 'bin', 'claude');
mkdirSync(SANDBOX, { recursive: true });
writeFileSync(join(SANDBOX, 'note.txt'), 'Bonjour Wally, ceci est un fichier de test du spike H7.\n');
const DOSSIER_PROJET = join(homedir(), '.claude', 'projects', SANDBOX.replace(/[^a-zA-Z0-9]/g, '-'));
const journal = [];
const log = (etape, data) => { journal.push({ etape, ...data }); console.log(`\n### ${etape}\n${JSON.stringify(data, null, 1)}`); };
const ms = (t0) => +(performance.now() - t0).toFixed(1);

const resumeStructure = (m) => ({
  type: m.type,
  subtype: m.subtype,
  uuid: m.uuid ? m.uuid.slice(0, 8) : undefined,
  parent_tool_use_id: m.parent_tool_use_id ?? undefined,
  cles: Object.keys(m).sort().join(','),
  blocs: Array.isArray(m.message?.content) ? m.message.content.map((b) => b.type).join(',') : typeof m.message?.content,
  tool_use_result: m.tool_use_result !== undefined ? Object.keys(m.tool_use_result ?? {}).join(',') || typeof m.tool_use_result : undefined,
});

async function lancer(prompt, options) {
  const abort = new AbortController();
  const minuterie = setTimeout(() => abort.abort(), 120000);
  const recus = [];
  let sessionId;
  try {
    for await (const m of sdk.query({ prompt, options: { model: 'haiku', cwd: SANDBOX, settingSources: [], abortController: abort, ...options } })) {
      recus.push(m);
      if (m.session_id) sessionId = m.session_id;
    }
  } finally { clearTimeout(minuterie); }
  return { recus, sessionId };
}

const fichierSession = (id) => join(DOSSIER_PROJET, `${id}.jsonl`);
const lignes = (id) => readFileSync(fichierSession(id), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const queueDepuis = (id, n) => lignes(id).slice(n);
const sidecars = (id) => (existsSync(join(DOSSIER_PROJET, id)) ? readdirSync(join(DOSSIER_PROJET, id), { recursive: true }).map(String) : []);
const info = async (id) => { const i = await sdk.getSessionInfo(id, { dir: SANDBOX }); return i && { summary: i.summary, customTitle: i.customTitle, tag: i.tag, archived: i.archived, firstPrompt: i.firstPrompt }; };
const dansListe = async (id) => { const l = await sdk.listSessions({ dir: SANDBOX }); const s = l.find((x) => x.sessionId === id); return s ? { customTitle: s.customTitle, tag: s.tag, archived: s.archived, summary: s.summary } : '(absente de listSessions)'; };
const cli = (args) => {
  const t0 = performance.now();
  try {
    const sortie = execFileSync(CLAUDE, ['-p', '--model', 'haiku', '--setting-sources', 'project', ...args], { cwd: SANDBOX, encoding: 'utf8', timeout: 180000, stdio: ['ignore', 'pipe', 'pipe'] });
    return { ok: true, ms: ms(t0), sortie: sortie.trim().slice(0, 200) };
  } catch (e) { return { ok: false, ms: ms(t0), code: e.status, stderr: String(e.stderr ?? '').trim().slice(0, 300), sortie: String(e.stdout ?? '').trim().slice(0, 200) }; }
};

// ---------- 1. Session jetable créée en direct (avec un outil, pour avoir tool_use / tool_result) ----------
const r1 = await lancer(`Lis le fichier ${join(SANDBOX, 'note.txt')} avec l'outil Read, puis réponds en un seul mot : OK.`, { allowedTools: ['Read'] });
const ID = r1.sessionId;
log('1. session créée en direct', { sessionId: ID, fichier: fichierSession(ID).replace(homedir(), '~'), messagesRecus: r1.recus.length, structureDirect: r1.recus.map(resumeStructure) });

// ---------- 2. Direct vs historique sur la même session ----------
const hist = await sdk.getSessionMessages(ID, { includeSystemMessages: true });
const parUuid = new Map(hist.map((m) => [m.uuid, m]));
const tri = (o) => JSON.stringify(o, (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v));
const comparaison = [];
for (const m of r1.recus.filter((x) => x.type === 'user' || x.type === 'assistant')) {
  const h = parUuid.get(m.uuid);
  comparaison.push({
    type: m.type,
    uuid: m.uuid?.slice(0, 8),
    retrouveParUuid: !!h,
    messageIdentique: h ? tri(h.message) === tri(m.message) : null,
    clesMessageDirect: Object.keys(m.message ?? {}).sort().join(','),
    clesMessageHistorique: h ? Object.keys(h.message ?? {}).sort().join(',') : null,
    clesSeulementEnDirect: h ? Object.keys(m).filter((k) => !(k in h)).sort().join(',') : null,
    clesSeulementEnHistorique: h ? Object.keys(h).filter((k) => !(k in m)).sort().join(',') : null,
    parentToolUseIdIdentique: h ? (h.parent_tool_use_id ?? null) === (m.parent_tool_use_id ?? null) : null,
  });
}
log('2. direct vs getSessionMessages', { historique: hist.map(resumeStructure), comparaison, horsUserAssistantEnDirect: r1.recus.filter((x) => x.type !== 'user' && x.type !== 'assistant').map((x) => `${x.type}/${x.subtype ?? ''}`) });

// ---------- 3. renameSession ----------
let n = lignes(ID).length;
let taille = statSync(fichierSession(ID)).size;
await sdk.renameSession(ID, 'Titre posé par le SDK (H7)');
log('3. renameSession', { lignesAjouteesAuJsonl: queueDepuis(ID, n), sidecars: sidecars(ID), getSessionInfo: await info(ID), listSessions: await dansListe(ID) });

// ---------- 4. tagSession ----------
n = lignes(ID).length;
await sdk.tagSession(ID, 'wally-h7');
log('4. tagSession', { lignesAjouteesAuJsonl: queueDepuis(ID, n), getSessionInfo: await info(ID), listSessions: await dansListe(ID) });

// ---------- 5. archiveSession ----------
n = lignes(ID).length;
taille = statSync(fichierSession(ID)).size;
await sdk.archiveSession(ID);
const archivedJson = join(DOSSIER_PROJET, ID, 'archived.json');
log('5. archiveSession', {
  jsonlModifie: statSync(fichierSession(ID)).size !== taille,
  lignesAjouteesAuJsonl: queueDepuis(ID, n),
  sidecars: sidecars(ID),
  archivedJson: existsSync(archivedJson) ? JSON.parse(readFileSync(archivedJson, 'utf8')) : null,
  getSessionInfo: await info(ID),
  listSessions: await dansListe(ID),
});

// ---------- 6. Le CLI reprend la session (prompt) : titre, tag, archive survivent-ils ? ----------
n = lignes(ID).length;
const fichiersAvant = new Set(readdirSync(DOSSIER_PROJET));
const c1 = cli(['--resume', ID, 'Réponds juste : OK']);
const nouveaux = readdirSync(DOSSIER_PROJET).filter((f) => !fichiersAvant.has(f));
log('6. CLI claude -p --resume <id>', {
  cli: c1,
  nouveauxFichiersDansLeProjet: nouveaux,
  typesLignesAjoutees: queueDepuis(ID, n).map((e) => e.type + (e.subtype ? `/${e.subtype}` : '')),
  archivedJson: existsSync(archivedJson) ? JSON.parse(readFileSync(archivedJson, 'utf8')) : null,
  getSessionInfo: await info(ID),
  listSessions: await dansListe(ID),
});

// ---------- 7. Le /rename du CLI ----------
n = lignes(ID).length;
const c2 = cli(['--resume', ID, '/rename Titre posé par le CLI (H7)']);
log('7. CLI /rename en mode -p', { cli: c2, lignesAjoutees: queueDepuis(ID, n).map((e) => (e.type === 'custom-title' || e.type === 'tag' || e.type === 'ai-title' ? e : e.type + (e.subtype ? `/${e.subtype}` : ''))), getSessionInfo: await info(ID) });

n = lignes(ID).length;
const c3 = cli(['--resume', ID, '--name', 'Titre posé par claude --name (H7)', 'Réponds juste : OK']);
log('7b. CLI --resume --name', { cli: c3, lignesAjoutees: queueDepuis(ID, n).map((e) => (e.type === 'custom-title' || e.type === 'tag' || e.type === 'ai-title' ? e : e.type + (e.subtype ? `/${e.subtype}` : ''))), getSessionInfo: await info(ID), listSessions: await dansListe(ID) });

// ---------- 8. unarchiveSession (après ré-archivage) ----------
await sdk.archiveSession(ID);
const avant = await info(ID);
await sdk.unarchiveSession(ID);
log('8. archive puis unarchiveSession', { apresArchive: avant, archivedJson: JSON.parse(readFileSync(archivedJson, 'utf8')), getSessionInfo: await info(ID), listSessions: await dansListe(ID) });

// ---------- 9. Branche : reprise à un message antérieur (resumeSessionAt) ----------
const premierAssistant = r1.recus.filter((m) => m.type === 'assistant').at(-1);
const uaAvant = lignes(ID).filter((e) => e.type === 'user' || e.type === 'assistant').length;
const r2 = await lancer('Réponds juste : BRANCHE', { resume: ID, resumeSessionAt: premierAssistant.uuid });
const histApresBranche = await sdk.getSessionMessages(ID);
const uaApres = lignes(ID).filter((e) => e.type === 'user' || e.type === 'assistant');
const rendus = new Set(histApresBranche.map((m) => m.uuid));
log('9. branche via resumeSessionAt', {
  memeSession: r2.sessionId === ID,
  entreesUserAssistantAvant: uaAvant,
  entreesUserAssistantApres: uaApres.length,
  rendusParGetSessionMessages: histApresBranche.length,
  entreesDuFichierNonRendues: uaApres.filter((e) => !rendus.has(e.uuid)).length,
});

// ---------- 10. Compaction : direct vs historique ----------
const r3 = await lancer('/compact', { resume: ID });
const boundaryDirect = r3.recus.find((m) => m.type === 'system' && m.subtype === 'compact_boundary');
const histApresCompaction = await sdk.getSessionMessages(ID, { includeSystemMessages: true });
const boundaryFichier = lignes(ID).filter((e) => e.type === 'system' && e.subtype === 'compact_boundary').at(-1);
const boundaryHist = boundaryFichier ? histApresCompaction.find((m) => m.uuid === boundaryFichier.uuid) : undefined;
log('10. compaction', {
  structureDirect: r3.recus.map(resumeStructure),
  boundaryDirect: boundaryDirect ? { cles: Object.keys(boundaryDirect).sort().join(','), compact_metadata: Object.keys(boundaryDirect.compact_metadata ?? {}).join(',') } : null,
  boundaryDansLeFichier: boundaryFichier ? { cles: Object.keys(boundaryFichier).sort().join(','), parentUuid: boundaryFichier.parentUuid, aLogicalParent: !!boundaryFichier.logicalParentUuid } : null,
  boundaryRenduParGetSessionMessages: boundaryHist ? { cles: Object.keys(boundaryHist).sort().join(','), message: boundaryHist.message === undefined ? 'undefined' : typeof boundaryHist.message } : '(absent)',
  messagesRendusApresCompaction: histApresCompaction.map(resumeStructure),
  premierPromptEncoreRendu: histApresCompaction.some((m) => m.uuid === r1.recus.find((x) => x.type === 'user')?.uuid),
});

log('11. état final', { getSessionInfo: await info(ID), listSessions: await dansListe(ID), sidecars: sidecars(ID), lignesJsonl: lignes(ID).length });
writeFileSync(join(import.meta.dirname, 'mesures', '08-ecriture-session-jetable.json'), JSON.stringify({ sessionId: ID, journal }, null, 2));
