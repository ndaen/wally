// Micro-banc : délai de détection d'un ajout à un fichier, par canal
// (chokidar 4, fs.watch sur le fichier, fs.watch récursif sur le dossier, stat toutes les 20 ms).
// Un processus enfant écrit N lignes contenant leur heure d'écriture ; le parent mesure.
//
//   node bench-watch.mjs [--n 120] [--dossier /tmp/x]
import fs from 'node:fs';
import path from 'node:path';
import { fork } from 'node:child_process';
import chokidar from 'chokidar';
import { maintenant, dormir, DOSSIER_SPIKE } from './commun.mjs';

const args = process.argv.slice(2);
const opt = (nom, defaut) => { const i = args.indexOf(nom); return i === -1 ? defaut : args[i + 1]; };

if (args.includes('--ecrivain')) {
  const f = opt('--fichier');
  const n = Number(opt('--n', 120));
  await dormir(800);
  for (let i = 0; i < n; i++) {
    // ligne de taille variable (100 o à 300 Ko) pour voir aussi l'effet des grosses écritures
    const pad = i % 10 === 9 ? 'x'.repeat(300_000) : 'x'.repeat(100);
    fs.appendFileSync(f, JSON.stringify({ i, t: maintenant(), pad }) + '\n');
    const gmin = Number(opt('--pause-min', 30)), gmax = Number(opt('--pause-max', 200));
    await dormir(gmin + Math.random() * (gmax - gmin));
  }
  process.exit(0);
}

const dossier = opt('--dossier', path.join(DOSSIER_SPIKE, 'journal', 'bench-tmp'));
fs.rmSync(dossier, { recursive: true, force: true });
fs.mkdirSync(dossier, { recursive: true });
const fichier = path.join(dossier, 'bench.jsonl');
fs.writeFileSync(fichier, '');
const n = Number(opt('--n', 120));

const canaux = {};
function canal(nom) {
  const c = { offset: 0, reste: '', lat: [], partiels: 0, lecture: Promise.resolve() };
  canaux[nom] = c;
  return () => {
    const t = maintenant();
    c.lecture = c.lecture.then(async () => {
      const st = await fs.promises.stat(fichier);
      if (st.size <= c.offset) return;
      const fd = await fs.promises.open(fichier, 'r');
      const buf = Buffer.alloc(st.size - c.offset);
      await fd.read(buf, 0, buf.length, c.offset);
      await fd.close();
      c.offset = st.size;
      const s = c.reste + buf.toString('utf8');
      const lignes = s.split('\n');
      c.reste = lignes.pop();
      if (c.reste.length) c.partiels++;
      for (const l of lignes) { const o = JSON.parse(l); c.lat.push({ i: o.i, ms: t - o.t, gros: l.length > 100_000 }); }
    });
  };
}

// --canaux chokidar,fichier,dossier,poll (tous par défaut) : un canal seul évite que les
// lectures des autres canaux modifient l'atime du fichier (chokidar compare atime et mtime).
const actifs = new Set(opt('--canaux', 'chokidar,fichier,dossier,poll').split(','));
const rien = () => {};
const sChok = actifs.has('chokidar') ? canal('chokidar') : rien;
const sWatchFichier = actifs.has('fichier') ? canal('fs.watch(fichier)') : rien;
const sWatchDossier = actifs.has('dossier') ? canal('fs.watch(dossier, récursif)') : rien;
const sPoll = actifs.has('poll') ? canal('stat 20 ms') : rien;

const chok = chokidar.watch(dossier, { ignoreInitial: true, atomic: false });
chok.on('change', sChok);
await new Promise((r) => chok.on('ready', r));
const w1 = fs.watch(fichier, sWatchFichier);
const w2 = fs.watch(dossier, { recursive: true }, sWatchDossier);
const iv = setInterval(sPoll, 20);

const enfant = fork(new URL(import.meta.url).pathname, ['--ecrivain', '--fichier', fichier, '--n', String(n), '--pause-min', opt('--pause-min', '30'), '--pause-max', opt('--pause-max', '200')]);
await new Promise((r) => enfant.on('exit', r));
await dormir(1500);
clearInterval(iv); w1.close(); w2.close(); await chok.close();
for (const c of Object.values(canaux)) await c.lecture;

const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return Math.round(s[Math.min(s.length - 1, Math.floor(s.length * p))] * 10) / 10; };
console.log(`${n} lignes écrites (1 sur 10 fait ~300 Ko)`);
for (const [nom, c] of Object.entries(canaux)) {
  const ms = c.lat.map((x) => x.ms);
  console.log(`${nom.padEnd(28)} vues=${String(c.lat.length).padStart(3)}  médiane=${q(ms, 0.5)} ms  p95=${q(ms, 0.95)} ms  max=${q(ms, 1)} ms  lectures partielles=${c.partiels}`);
  if (args.includes('--detail')) {
    const lents = c.lat.filter((x) => x.ms > 20).map((x) => `#${x.i}${x.gros ? '(gros)' : ''}=${Math.round(x.ms)}ms`);
    if (lents.length) console.log(`   lentes (>20 ms) : ${lents.join(' ')}`);
  }
}
fs.rmSync(dossier, { recursive: true, force: true });
