// Pilote le CLI interactif dans tmux, sur le serveur dédié -L wally-spikes, session wally-h1 uniquement.
// À lancer via ../clean-env.sh (le serveur tmux hérite alors d'un environnement propre).
//
//   node tmux.mjs start "<commande>"          crée la session (remain-on-exit pour lire l'écran après /exit)
//   node tmux.mjs submit "<texte>"            tape le texte puis Entrée (pause entre les deux : détection de collage)
//   node tmux.mjs key <touche>...             touches tmux (Enter, Escape, Down, C-c…)
//   node tmux.mjs capture [nom]               écran + historique ; avec [nom], copie dans mesures/ecran-<nom>.txt
//   node tmux.mjs wait "<regex>" [timeout_s]  attend que l'écran corresponde (défaut 90 s)
//   node tmux.mjs alive                       le processus du volet tourne-t-il encore ?
//   node tmux.mjs kill                        tue la session wally-h1 (et rien d'autre)
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MESURES, SANDBOX } from './lib.mjs';

const SERVER = ['-L', 'wally-spikes'];
const TARGET = 'wally-h1';
const tmux = (...args) => execFileSync('tmux', [...SERVER, ...args], { encoding: 'utf8' });
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
// L'écran d'accueil du CLI affiche l'e-mail du compte : on le masque dans les captures sauvegardées.
const redact = (s) => s.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '<email>');

function capture() {
  return tmux('capture-pane', '-t', TARGET, '-p', '-J', '-S', '-400');
}

const [cmd, ...rest] = process.argv.slice(2);
switch (cmd) {
  case 'start': {
    tmux('new-session', '-d', '-s', TARGET, '-x', '200', '-y', '50', '-c', SANDBOX, rest[0]);
    tmux('set-window-option', '-t', TARGET, 'remain-on-exit', 'on');
    console.log(`session ${TARGET} démarrée : ${rest[0]}`);
    break;
  }
  case 'submit': {
    tmux('send-keys', '-t', TARGET, '-l', rest[0]);
    await pause(800);
    tmux('send-keys', '-t', TARGET, 'Enter');
    console.log(`envoyé : ${rest[0]}`);
    break;
  }
  case 'key': {
    tmux('send-keys', '-t', TARGET, ...rest);
    console.log(`touches : ${rest.join(' ')}`);
    break;
  }
  case 'capture': {
    const screen = redact(capture());
    if (rest[0]) {
      const p = join(MESURES, `ecran-${rest[0]}.txt`);
      writeFileSync(p, screen);
      console.log(`(sauvé dans ${p})`);
    }
    console.log(screen.replace(/\n{3,}/g, '\n\n'));
    break;
  }
  case 'wait': {
    const re = new RegExp(rest[0], 'm');
    const deadline = Date.now() + Number(rest[1] ?? 90) * 1000;
    for (;;) {
      const screen = capture();
      if (re.test(screen)) {
        console.log(`OK : /${rest[0]}/ trouvé`);
        break;
      }
      if (Date.now() > deadline) {
        console.log(`TIMEOUT : /${rest[0]}/ absent. Écran :\n${redact(screen).replace(/\n{3,}/g, '\n\n')}`);
        process.exitCode = 1;
        break;
      }
      await pause(1000);
    }
    break;
  }
  case 'alive': {
    console.log(tmux('list-panes', '-t', TARGET, '-F', 'pane_dead=#{pane_dead} pid=#{pane_pid} cmd=#{pane_current_command}'));
    break;
  }
  case 'kill': {
    tmux('kill-session', '-t', TARGET);
    console.log(`session ${TARGET} tuée`);
    break;
  }
  default:
    console.log('usage : node tmux.mjs start|submit|key|capture|wait|alive|kill …');
}
