// Capture l'écran de la session tmux (wally-h2) toutes les 100 ms et journalise les lignes
// qui changent : sert d'horloge « ce que voit l'utilisateur » pour mesurer le retard du JSONL.
//
//   node ecran.mjs [--cible wally-h2] [--periode 100]
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { TMUX, CIBLE_TMUX, journal, maintenant, dormir } from './commun.mjs';

const execFileP = promisify(execFile);
const args = process.argv.slice(2);
const opt = (nom, defaut) => {
  const i = args.indexOf(nom);
  return i === -1 ? defaut : args[i + 1];
};
const CIBLE = opt('--cible', CIBLE_TMUX);
const PERIODE = Number(opt('--periode', 100));
const log = journal(opt('--journal', 'ecran.ndjson'));

let avant = [];
let absent = null;
let actif = true;
process.on('SIGINT', () => { actif = false; });
process.on('SIGTERM', () => { actif = false; });

log({ evt: 'demarrage', cible: CIBLE, periodeMs: PERIODE });
while (actif) {
  const t0 = maintenant();
  try {
    const { stdout } = await execFileP('/opt/homebrew/bin/tmux', [...TMUX, 'capture-pane', '-p', '-t', CIBLE], { timeout: 2000 });
    const t = maintenant();
    if (absent !== false) { log({ evt: 'session-presente' }); absent = false; }
    const lignes = stdout.split('\n');
    const changements = [];
    for (let i = 0; i < Math.max(lignes.length, avant.length); i++) {
      if ((lignes[i] ?? '') !== (avant[i] ?? '')) changements.push([i, (lignes[i] ?? '').trimEnd().slice(0, 220)]);
    }
    if (changements.length) {
      const caracteres = stdout.replace(/\s/g, '').length;
      log({ evt: 'ecran', tCapture: t, dureeCaptureMs: Math.round(t - t0), caracteres, changements });
    }
    avant = lignes;
  } catch {
    if (absent !== true) { log({ evt: 'session-absente' }); absent = true; avant = []; }
  }
  const reste = PERIODE - (maintenant() - t0);
  if (reste > 0) await dormir(reste);
}
log({ evt: 'arret' });
process.exit(0);
