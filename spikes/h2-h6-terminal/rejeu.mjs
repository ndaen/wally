// Rejoue, sans appel au modèle, le motif d'écriture réel d'une session (les mêmes octets, par
// les mêmes lots, aux mêmes intervalles, pauses > 2 s ramenées à 2 s) et mesure chaque canal de
// détection de façon indépendante : chokidar 4, fs.watch sur le fichier, stat toutes les 20 ms.
// Sert à trancher si chokidar rate des écritures au rythme du CLI (lots toutes les ~100 ms).
//
//   node rejeu.mjs [--pause-max 2000]
import fs from 'node:fs';
import path from 'node:path';
import { fork } from 'node:child_process';
import chokidar from 'chokidar';
import { JOURNAL, PROJETS, SANDBOX, slug, maintenant, dormir } from './commun.mjs';

const args = process.argv.slice(2);
const opt = (nom, defaut) => { const i = args.indexOf(nom); return i === -1 ? defaut : args[i + 1]; };
const PAUSE_MAX = Number(opt('--pause-max', 2000));
const SOURCE = path.join(PROJETS, slug(SANDBOX));
const CIBLE = path.join(JOURNAL, 'rejeu-tmp');

// Lots réellement écrits par le CLI, relevés par le suiveur (événements « croissance »).
const croissances = fs.readFileSync(path.join(JOURNAL, 'jsonl.ndjson'), 'utf8').trim().split('\n')
  .map((l) => JSON.parse(l)).filter((e) => e.evt === 'croissance' && e.fichier.startsWith('ee9bceb8'));
const lots = croissances.map((c, i) => ({ i, fichier: c.fichier, t: c.t, debut: c.taille - c.octets, fin: c.taille }));

if (args.includes('--ecrivain')) {
  const sources = new Map();
  let t0 = null; let tPrec = null; let horloge = 0;
  for (const lot of lots) {
    if (!sources.has(lot.fichier)) sources.set(lot.fichier, fs.readFileSync(path.join(SOURCE, lot.fichier)));
    const ecart = tPrec === null ? 0 : Math.min(lot.t - tPrec, PAUSE_MAX);
    tPrec = lot.t; horloge += ecart;
    if (t0 === null) t0 = maintenant();
    const attente = t0 + horloge - maintenant();
    if (attente > 0) await dormir(attente);
    const cible = path.join(CIBLE, lot.fichier);
    fs.mkdirSync(path.dirname(cible), { recursive: true });
    fs.appendFileSync(cible, sources.get(lot.fichier).subarray(lot.debut, lot.fin)); // un seul appendFile par lot, comme le CLI
    process.send({ i: lot.i, t: maintenant() });
  }
  process.exit(0);
}

fs.rmSync(CIBLE, { recursive: true, force: true });
fs.mkdirSync(path.join(CIBLE, 'ee9bceb8-39fc-4cbc-ae90-404f5515a27d', 'subagents'), { recursive: true });
const ecritures = new Map(); // i -> t d'écriture

const canaux = {};
function canal(nom) {
  const c = { offsets: new Map(), detections: new Map(), evenements: 0, chaine: Promise.resolve() };
  canaux[nom] = c;
  return (fichierAbs) => {
    const t = maintenant();
    c.evenements++;
    c.chaine = c.chaine.then(async () => {
      let st; try { st = await fs.promises.stat(fichierAbs); } catch { return; }
      const rel = path.relative(CIBLE, fichierAbs);
      const avant = c.offsets.get(rel) ?? 0;
      if (st.size <= avant) return;
      c.offsets.set(rel, st.size);
      for (const lot of lots) if (lot.fichier === rel && lot.fin > avant && lot.fin <= st.size && !c.detections.has(lot.i)) c.detections.set(lot.i, t);
    });
  };
}
const sChok = canal('chokidar');
const sFichier = canal('fs.watch(fichier)');
const sPoll = canal('stat 20 ms');

const chok = chokidar.watch(CIBLE, { ignoreInitial: true, atomic: false });
chok.on('add', sChok).on('change', sChok);
await new Promise((r) => chok.on('ready', r));
const fichiersVus = new Set();
const veilleurs = [];
const surveiller = (abs) => { if (fichiersVus.has(abs)) return; fichiersVus.add(abs); try { veilleurs.push(fs.watch(abs, () => sFichier(abs))); } catch {} sFichier(abs); };
const iv = setInterval(() => {
  for (const f of new Set(lots.map((l) => l.fichier))) { const abs = path.join(CIBLE, f); if (fs.existsSync(abs)) { surveiller(abs); sPoll(abs); } }
}, 20);

const enfant = fork(new URL(import.meta.url).pathname, ['--ecrivain', '--pause-max', String(PAUSE_MAX)]);
enfant.on('message', (m) => ecritures.set(m.i, m.t));
await new Promise((r) => enfant.on('exit', r));
await dormir(3000); // laisse le temps à un canal en retard de se manifester
clearInterval(iv); veilleurs.forEach((w) => w.close()); await chok.close();
for (const c of Object.values(canaux)) await c.chaine;

const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor(s.length * p))]) : null; };
console.log(`${lots.length} lots rejoués (pauses ramenées à ${PAUSE_MAX} ms max)`);
for (const [nom, c] of Object.entries(canaux)) {
  const lat = []; const lents = []; let jamais = 0;
  for (const lot of lots) {
    const tw = ecritures.get(lot.i); const td = c.detections.get(lot.i);
    if (td === undefined) { jamais++; continue; }
    const d = td - tw; lat.push(d); if (d > 150) lents.push(`#${lot.i}=${Math.round(d)}ms`);
  }
  console.log(`${nom.padEnd(20)} vus=${lat.length}/${lots.length} médiane=${q(lat, 0.5)} ms p95=${q(lat, 0.95)} ms max=${q(lat, 1)} ms jamais vus=${jamais}${lents.length ? `\n   lots vus en retard (>150 ms, donc à l'écriture suivante) : ${lents.join(' ')}` : ''}`);
}
fs.rmSync(CIBLE, { recursive: true, force: true });
