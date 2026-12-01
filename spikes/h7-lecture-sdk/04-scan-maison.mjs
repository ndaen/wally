// H7 — Scan maison minimal vs SDK, pour décider si la liste a besoin d'un cache.
// Variantes chronométrées : stat seul, tête/queue maison (64 Kio et 16 Kio), SDK par projet (dir),
// SDK getSessionInfo par fichier, SDK listSessions() complet.
// Lecture seule ; n'écrit que des mesures agrégées. Usage : ../clean-env.sh node 04-scan-maison.mjs <etiquette>
import { readdir, stat, open } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const etiquette = process.argv[2] ?? 'run';
const PROJECTS = join(homedir(), '.claude', 'projects');
const IGNORE = /^(?:\s*<[a-z][\w-]*[\s>]|\[Request interrupted by user[^\]]*\])/;
const ms = (t0) => +(performance.now() - t0).toFixed(1);

async function pool(items, n, fn) {
  const res = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; res[k] = await fn(items[k]); } }));
  return res;
}

// --- Inventaire : readdir en sautant claude-mem par le NOM du dossier (aucune lecture de ses fichiers) ---
async function inventaire() {
  const fichiers = [];
  for (const d of await readdir(PROJECTS, { withFileTypes: true })) {
    if (!d.isDirectory() || d.name.includes('claude-mem-observer')) continue;
    for (const f of await readdir(join(PROJECTS, d.name))) {
      if (f.endsWith('.jsonl') && /^[0-9a-f-]{36}\.jsonl$/.test(f)) fichiers.push({ id: f.slice(0, -6), dossier: d.name, chemin: join(PROJECTS, d.name, f) });
    }
  }
  return fichiers;
}

const parseLignes = (txt) => {
  const out = [];
  for (const l of txt.split('\n')) { if (!l) continue; try { out.push(JSON.parse(l)); } catch { /* ligne coupée au bord du bloc */ } }
  return out;
};
const textePrompt = (e) => {
  if (e.type !== 'user' || e.isMeta || e.isCompactSummary) return undefined;
  const c = e.message?.content;
  const textes = typeof c === 'string' ? [c] : Array.isArray(c) && !c.some((b) => b?.type === 'tool_result') ? c.filter((b) => b?.type === 'text').map((b) => b.text) : [];
  for (const t of textes) { const x = (t ?? '').replaceAll('\n', ' ').trim(); if (x && !IGNORE.test(x)) return x.slice(0, 200); }
  return undefined;
};

async function teteQueue(f, taille) {
  const fh = await open(f.chemin, 'r');
  try {
    const st = await fh.stat();
    const n1 = Math.min(taille, st.size);
    const b1 = Buffer.alloc(n1);
    await fh.read(b1, 0, n1, 0);
    let b2 = b1;
    if (st.size > taille) { b2 = Buffer.alloc(taille); await fh.read(b2, 0, taille, st.size - taille); }
    return { st, tete: b1.toString('utf8'), queue: b2.toString('utf8') };
  } finally { await fh.close(); }
}

async function infoMaison(f, taille) {
  const { st, tete, queue } = await teteQueue(f, taille);
  const lt = parseLignes(tete), lq = parseLignes(queue);
  const dernier = (ls, pred) => { for (let i = ls.length - 1; i >= 0; i--) if (pred(ls[i])) return ls[i]; return undefined; };
  const titre = dernier(lq, (e) => e.type === 'custom-title') ?? dernier(lt, (e) => e.type === 'custom-title') ?? dernier(lq, (e) => e.type === 'ai-title') ?? dernier(lt, (e) => e.type === 'ai-title');
  const premierPrompt = lt.map(textePrompt).find(Boolean);
  const lastPrompt = dernier(lq, (e) => typeof e.lastPrompt === 'string')?.lastPrompt;
  const continuedIn = dernier(lq, (e) => e.type === 'continued-in')?.continuedInSessionId;
  return {
    sessionId: f.id,
    titre: titre?.customTitle ?? titre?.aiTitle ?? titre?.title,
    premierPrompt,
    lastPrompt,
    cwd: dernier(lq, (e) => e.type === 'relocated')?.relocatedCwd ?? lt.find((e) => typeof e.cwd === 'string')?.cwd,
    gitBranch: dernier(lq, (e) => typeof e.gitBranch === 'string')?.gitBranch ?? lt.find((e) => typeof e.gitBranch === 'string')?.gitBranch,
    createdAt: Date.parse(lt.find((e) => typeof e.timestamp === 'string')?.timestamp ?? ''),
    lastModified: Math.trunc(st.mtimeMs),
    entrypoint: lt.find((e) => typeof e.entrypoint === 'string')?.entrypoint,
    continuedIn,
  };
}

const out = { etiquette, date: new Date().toISOString() };

let t0 = performance.now();
const fichiers = await inventaire();
out.inventaire = { ms: ms(t0), fichiersHorsClaudeMem: fichiers.length };

t0 = performance.now();
await pool(fichiers, 32, (f) => stat(f.chemin));
out.statSeul = { ms: ms(t0) };

for (const taille of [65536, 16384]) {
  t0 = performance.now();
  const infos = await pool(fichiers, 32, (f) => infoMaison(f, taille));
  out[`maisonTeteQueue${taille / 1024}Kio`] = { ms: ms(t0), n: infos.length };
  if (taille === 65536) out._infosMaison = infos;
}
const infosMaison = out._infosMaison;
delete out._infosMaison;

const sdk = await import('@anthropic-ai/claude-agent-sdk');

// SDK par projet : un appel listSessions({dir}) par cwd distinct (cwd lus dans la tête des fichiers).
const cwds = [...new Set(infosMaison.map((i) => i.cwd).filter(Boolean))];
t0 = performance.now();
const parDir = new Map();
for (const d of cwds) for (const s of await sdk.listSessions({ dir: d, includeWorktrees: false })) parDir.set(s.sessionId, s);
out.sdkListSessionsParDir = { ms: ms(t0), appels: cwds.length, n: parDir.size };

// SDK getSessionInfo, un appel par fichier hors claude-mem (avec et sans dir).
t0 = performance.now();
const parInfo = new Map();
await pool(fichiers, 16, async (f) => { const i = await sdk.getSessionInfo(f.id); if (i) parInfo.set(f.id, i); });
out.sdkGetSessionInfoParFichier = { ms: ms(t0), n: parInfo.size };

// SDK complet (référence).
t0 = performance.now();
const complet = await sdk.listSessions();
out.sdkListSessionsComplet = { ms: ms(t0), n: complet.length };

// --- Comparaison maison vs SDK (mêmes règles d'exclusion que /resume) ---
const idsSdk = new Set(complet.map((s) => s.sessionId));
const existe = new Set(fichiers.map((f) => f.id));
const maisonVisibles = infosMaison.filter((i) => (i.titre || i.premierPrompt || i.lastPrompt) && !(i.continuedIn && existe.has(i.continuedIn)));
const idsMaison = new Set(maisonVisibles.map((i) => i.sessionId));
const sdkParId = new Map(complet.map((s) => [s.sessionId, s]));
let memeTitre = 0, memeCwd = 0, memeBranche = 0, memeCreation = 0;
const origineSummary = { titre: 0, dernierPrompt: 0, premierPrompt: 0, autre: 0 };
const debut = (x) => (x ?? '').replaceAll('\n', ' ').trim().slice(0, 40);
for (const i of maisonVisibles) {
  const s = sdkParId.get(i.sessionId);
  if (!s) continue;
  if (s.customTitle && s.summary === s.customTitle) origineSummary.titre++;
  else if (i.lastPrompt && debut(s.summary) === debut(i.lastPrompt)) origineSummary.dernierPrompt++;
  else if (s.firstPrompt && s.summary === s.firstPrompt) origineSummary.premierPrompt++;
  else origineSummary.autre++;
  if ((i.titre ?? undefined) === (s.customTitle ?? undefined)) memeTitre++;
  if (i.cwd === s.cwd) memeCwd++;
  if (i.gitBranch === s.gitBranch) memeBranche++;
  if (i.createdAt === s.createdAt) memeCreation++;
}
out.comparaison = {
  maisonVisibles: idsMaison.size,
  sdk: idsSdk.size,
  communes: [...idsMaison].filter((id) => idsSdk.has(id)).length,
  seulementMaison: [...idsMaison].filter((id) => !idsSdk.has(id)).map((id) => id.slice(0, 8)),
  seulementSdk: [...idsSdk].filter((id) => !idsMaison.has(id)).map((id) => id.slice(0, 8)),
  memeTitre, memeCwd, memeBranche, memeCreation,
  origineSummarySdk: origineSummary,
  dernierPromptDifferentDuPremier: maisonVisibles.filter((i) => i.lastPrompt && i.premierPrompt && debut(i.lastPrompt) !== debut(i.premierPrompt)).length,
  parDirIdentiqueAuComplet: [...parDir.keys()].every((id) => idsSdk.has(id)) && parDir.size === idsSdk.size,
  getSessionInfoIdentiqueAuComplet: [...parInfo.keys()].every((id) => idsSdk.has(id)),
  getSessionInfoRenvoieAussiLesContinuees: [...parInfo.keys()].filter((id) => !idsSdk.has(id)).length,
};
const ep = {};
for (const i of infosMaison) ep[i.entrypoint ?? '(absent)'] = (ep[i.entrypoint ?? '(absent)'] ?? 0) + 1;
out.entrypointsHorsClaudeMem = ep;
const ages = complet.map((s) => s.createdAt).filter(Boolean).sort((a, b) => a - b);
out.plusAncienneSessionListee = ages.length ? new Date(ages[0]).toISOString().slice(0, 10) : null;
out.maxRssMo = +(process.resourceUsage().maxRSS / 1024).toFixed(1);

writeFileSync(join(import.meta.dirname, 'mesures', `04-scan-maison-${etiquette}.json`), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
