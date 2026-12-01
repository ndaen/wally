// Envoie une action à la session tmux du spike et l'horodate dans journal/actions.ndjson.
//
//   node act.mjs <etiquette> --texte "mon prompt" --entree   # tape le texte, pause, puis Entrée
//   node act.mjs <etiquette> --touches C-c C-c               # touches tmux brutes
//   node act.mjs <etiquette> --note                          # simple repère dans le journal
//
// L'heure journalisée « entree » est celle de l'envoi de la touche Entrée (= soumission).
import { execFileSync } from 'node:child_process';
import { TMUX, CIBLE_TMUX, journal, maintenant, hms, dormir } from './commun.mjs';

const args = process.argv.slice(2);
const etiquette = args[0];
const opt = (nom) => {
  const i = args.indexOf(nom);
  return i === -1 ? undefined : args[i + 1];
};
const CIBLE = opt('--cible') ?? CIBLE_TMUX;
const log = journal('actions.ndjson');
const tmux = (...a) => execFileSync('/opt/homebrew/bin/tmux', [...TMUX, 'send-keys', '-t', CIBLE, ...a]);

if (!etiquette) { console.error('usage : node act.mjs <etiquette> [--texte …] [--entree] [--touches …] [--note]'); process.exit(1); }

if (args.includes('--note')) {
  const t = log({ evt: 'note', etiquette, detail: opt('--detail') });
  console.log(`${hms(JSON.parse(t).t)} NOTE ${etiquette}`);
}
const texte = opt('--texte');
if (texte !== undefined) {
  tmux('-l', texte);
  log({ evt: 'texte', etiquette, texte });
  await dormir(Number(opt('--pause') ?? 600));
}
if (args.includes('--entree')) {
  const t0 = maintenant();
  tmux('Enter');
  log({ evt: 'entree', etiquette, tAvantEnvoi: t0 });
  console.log(`${hms(t0)} ENTRÉE ${etiquette}`);
}
const i = args.indexOf('--touches');
if (i !== -1) {
  const suite = args.slice(i + 1);
  const fin = suite.findIndex((a) => a.startsWith('--'));
  const touches = fin === -1 ? suite : suite.slice(0, fin); // s'arrête à l'option suivante
  for (const k of touches) {
    const t0 = maintenant();
    tmux(k);
    log({ evt: 'touche', etiquette, touche: k, tAvantEnvoi: t0 });
    console.log(`${hms(t0)} TOUCHE ${etiquette} ${k}`);
    if (touches.length > 1) await dormir(Number(opt('--entre') ?? 250));
  }
}
