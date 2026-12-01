// H7 — 1. La liste : listSessions() sur toutes les sessions de Noah.
// Lecture seule. N'écrit que des mesures agrégées (comptes, durées, tailles), jamais de contenu.
// Usage : ../clean-env.sh node 01-liste.mjs <etiquette>   (etiquette : froid | chaud1 | chaud2…)
import { readdirSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const etiquette = process.argv[2] ?? 'run';
const PROJECTS = join(homedir(), '.claude', 'projects');
const estClaudeMemDossier = (nom) => nom.includes('claude-mem-observer');
const mem = () => {
  const m = process.memoryUsage();
  return { rssMo: +(m.rss / 1048576).toFixed(1), heapMo: +(m.heapUsed / 1048576).toFixed(1) };
};
const chrono = async (fn) => {
  const t0 = performance.now();
  const r = await fn();
  return { ms: +(performance.now() - t0).toFixed(1), r };
};

const out = { etiquette, date: new Date().toISOString(), memDepart: mem() };

// Carte sessionId -> dossier projet (pour savoir d'où vient chaque session), par readdir uniquement.
const dossierDe = new Map();
const mtimeDe = new Map();
for (const d of readdirSync(PROJECTS, { withFileTypes: true })) {
  if (!d.isDirectory()) continue;
  for (const f of readdirSync(join(PROJECTS, d.name))) {
    if (!f.endsWith('.jsonl')) continue;
    const id = f.slice(0, -6);
    dossierDe.set(id, d.name);
    mtimeDe.set(id, statSync(join(PROJECTS, d.name, f)).mtimeMs);
  }
}
out.fichiersJsonlRacine = dossierDe.size;
out.fichiersClaudeMem = [...dossierDe.values()].filter(estClaudeMemDossier).length;

const imp = await chrono(() => import('@anthropic-ai/claude-agent-sdk'));
const sdk = imp.r;
out.importSdkMs = imp.ms;
out.memApresImport = mem();

// --- Appel 1 : tout, sans option (premier appel du processus) ---
const a1 = await chrono(() => sdk.listSessions());
out.appel1 = { ms: a1.ms, n: a1.r.length, memApres: mem(), maxRssMo: +(process.resourceUsage().maxRSS / 1024).toFixed(1) };
const tout = a1.r;

// --- Appel 2 : même processus (caches internes éventuels) ---
const a2 = await chrono(() => sdk.listSessions());
out.appel2 = { ms: a2.ms, n: a2.r.length };

// --- Tri ---
let trie = true;
for (let i = 1; i < tout.length; i++) if (tout[i - 1].lastModified < tout[i].lastModified) { trie = false; break; }
let ecartsMtime = 0;
for (const s of tout) if (mtimeDe.has(s.sessionId) && Math.abs(Math.trunc(mtimeDe.get(s.sessionId)) - s.lastModified) > 1) ecartsMtime++;
out.tri = { decroissantParLastModified: trie, sessionsDontLastModifiedDiffereDuMtime: ecartsMtime };

// --- Champs réellement remplis ---
const champs = ['summary', 'customTitle', 'firstPrompt', 'cwd', 'gitBranch', 'lastModified', 'createdAt', 'fileSize', 'archived', 'tag'];
const remplissage = (liste) => {
  const r = { n: liste.length };
  for (const c of champs) r[c] = liste.filter((s) => s[c] !== undefined && s[c] !== null && s[c] !== '').length;
  r.clesVues = [...new Set(liste.flatMap((s) => Object.keys(s)))].sort();
  return r;
};
const estCM = (s) => estClaudeMemDossier(dossierDe.get(s.sessionId) ?? '');
const cm = tout.filter(estCM);
const horsCM = tout.filter((s) => !estCM(s));
out.remplissage = { tout: remplissage(tout), claudeMem: remplissage(cm), horsClaudeMem: remplissage(horsCM) };

// summary : d'où vient-il ? (customTitle, firstPrompt ou autre : lastPrompt / summary)
const origineSummary = { customTitle: 0, firstPrompt: 0, autre: 0 };
for (const s of horsCM) {
  if (s.customTitle && s.summary === s.customTitle) origineSummary.customTitle++;
  else if (s.firstPrompt && s.summary === s.firstPrompt) origineSummary.firstPrompt++;
  else origineSummary.autre++;
}
out.origineSummaryHorsCM = origineSummary;
const longueurs = (xs) => {
  const v = xs.filter(Boolean).map((x) => x.length).sort((a, b) => a - b);
  return v.length ? { min: v[0], mediane: v[Math.floor(v.length / 2)], max: v.at(-1) } : null;
};
out.longueursHorsCM = { summary: longueurs(horsCM.map((s) => s.summary)), customTitle: longueurs(horsCM.map((s) => s.customTitle)), firstPrompt: longueurs(horsCM.map((s) => s.firstPrompt)) };

// --- Filtre claude-mem : par cwd ? ---
const cwdsCM = {};
for (const s of cm) { const k = s.cwd ?? '(absent)'; cwdsCM[k] = (cwdsCM[k] ?? 0) + 1; }
out.cwdDesSessionsClaudeMem = cwdsCM; // chemin d'outil, pas du contenu de conversation
const filtreCwd = (s) => (s.cwd ?? '').includes('claude-mem');
out.filtreParCwd = {
  vraisPositifs: cm.filter(filtreCwd).length,
  fauxNegatifs: cm.filter((s) => !filtreCwd(s)).length,
  fauxPositifs: horsCM.filter(filtreCwd).length,
};
const sansSession = [...dossierDe.keys()].filter((id) => !tout.some((s) => s.sessionId === id));
out.fichiersSansSessionDansListe = {
  total: sansSession.length,
  claudeMem: sansSession.filter((id) => estClaudeMemDossier(dossierDe.get(id))).length,
  horsClaudeMem: sansSession.filter((id) => !estClaudeMemDossier(dossierDe.get(id))).length,
};
for (const n of [20, 50, 100, 200]) out[`partClaudeMemDansLes${n}PlusRecentes`] = tout.slice(0, n).filter(estCM).length;

// --- Pagination ---
const p1 = await chrono(() => sdk.listSessions({ limit: 50 }));
const p2 = await chrono(() => sdk.listSessions({ limit: 50, offset: 50 }));
const p3 = await chrono(() => sdk.listSessions({ limit: 50, offset: 1000 }));
out.pagination = {
  limit50: { ms: p1.ms, n: p1.r.length, memeOrdreQueSansLimit: p1.r.every((s, i) => s.sessionId === tout[i]?.sessionId) },
  limit50offset50: { ms: p2.ms, n: p2.r.length, memeOrdre: p2.r.every((s, i) => s.sessionId === tout[50 + i]?.sessionId) },
  limit50offset1000: { ms: p3.ms, n: p3.r.length },
};

// --- includeProgrammatic: false (parité avec /resume du terminal) ---
const ip = await chrono(() => sdk.listSessions({ includeProgrammatic: false }));
const idsIP = new Set(ip.r.map((s) => s.sessionId));
const retirees = tout.filter((s) => !idsIP.has(s.sessionId));
out.includeProgrammaticFalse = {
  ms: ip.ms,
  n: ip.r.length,
  retirees: retirees.length,
  retireesClaudeMem: retirees.filter(estCM).length,
  retireesHorsClaudeMem: retirees.filter((s) => !estCM(s)).length,
  claudeMemRestantes: ip.r.filter(estCM).length,
};

// --- dir : une liste par projet (alternative pour éviter de lire claude-mem) ---
const cwdsHorsCM = [...new Set(horsCM.map((s) => s.cwd).filter(Boolean))];
const tDir = performance.now();
let nDir = 0;
const vus = new Set();
for (const d of cwdsHorsCM) {
  const r = await sdk.listSessions({ dir: d, includeWorktrees: false });
  for (const s of r) { if (!estCM(s)) vus.add(s.sessionId); }
  nDir += r.length;
}
out.listeParDir = {
  nbCwdDistincts: cwdsHorsCM.length,
  ms: +(performance.now() - tDir).toFixed(1),
  sessionsRenvoyees: nDir,
  sessionsHorsCMUniques: vus.size,
  horsCMAttendues: horsCM.length,
};

// --- getSessionInfo : coût unitaire ---
const echantillon = horsCM.slice(0, 20);
const gi = await chrono(async () => { for (const s of echantillon) await sdk.getSessionInfo(s.sessionId); });
const giDir = await chrono(async () => { for (const s of echantillon) await sdk.getSessionInfo(s.sessionId, { dir: s.cwd }); });
const memeInfo = await (async () => {
  let ok = 0;
  for (const s of echantillon) {
    const i = await sdk.getSessionInfo(s.sessionId);
    if (i && i.summary === s.summary && i.cwd === s.cwd && i.lastModified === s.lastModified) ok++;
  }
  return ok;
})();
out.getSessionInfo = { n: echantillon.length, msTotalSansDir: gi.ms, msTotalAvecDir: giDir.ms, identiquesAListSessions: memeInfo };

out.memFin = mem();
out.maxRssMo = +(process.resourceUsage().maxRSS / 1024).toFixed(1);

const fichier = join(import.meta.dirname, 'mesures', `01-liste-${etiquette}.json`);
writeFileSync(fichier, JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
