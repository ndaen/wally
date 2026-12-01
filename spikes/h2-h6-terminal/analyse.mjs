// Croise les journaux (actions, écran, registre, JSONL) et sort les mesures du RESULTAT.md.
//   node analyse.mjs
import fs from 'node:fs';
import path from 'node:path';
import { JOURNAL, hms } from './commun.mjs';

const lire = (nom) => {
  const f = path.join(JOURNAL, nom);
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
};
const actions = lire('actions.ndjson');
const ecran = lire('ecran.ndjson').filter((e) => e.evt === 'ecran');
const registre = [...lire('registre.ndjson'), ...lire('registre-sorties.ndjson')].sort((a, b) => a.t - b.t);
const jsonl = lire('jsonl.ndjson');
const lignes = jsonl.filter((e) => e.evt === 'ligne');
const croissances = jsonl.filter((e) => e.evt === 'croissance');
const ms = (x) => (x === undefined || x === null ? '—' : `${Math.round(x)} ms`);
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
const action = (etiq, evt) => actions.find((a) => a.etiquette === etiq && (!evt || a.evt === evt));
const tAction = (etiq) => {
  const a = action(etiq, 'entree') ?? actions.find((x) => x.etiquette === etiq && x.evt === 'touche' && x.touche === 'Enter') ?? action(etiq, 'touche') ?? action(etiq);
  return a?.tAvantEnvoi ?? a?.t;
};
const premierEcran = (apres, pred, avant = Infinity) => ecran.find((e) => e.t >= apres && e.t <= avant && e.changements.some(([, l]) => pred(l)));
const dernierEcran = (apres, avant, pred) => [...ecran].reverse().find((e) => e.t >= apres && e.t <= avant && e.changements.some(([, l]) => pred(l)));
const regApres = (t, pred) => registre.find((e) => e.t >= t && e.evt === 'modifie' && pred(e.champs));

console.log('## Registre : délais des changements de statut\n');
console.log('| Étape | Action (heure) | Statut lu dans le registre | Délai action → statut | statusUpdatedAt → détection |');
console.log('|---|---|---|---|---|');
const etapes = [
  ['p1-texte', 'busy'], ['p2-bash-long', 'busy'], ['p3-write', 'busy'], ['p3-autoriser', 'busy'],
  ['p4-question', 'busy'], ['p4-repondre', 'busy'], ['p5-sous-agent', 'busy'], ['p6-gros-resultat', 'busy'],
  ['compact', 'busy'], ['p7-apres-clear', 'busy'], ['p8-repris', 'busy'], ['b6-prompt-B', 'busy'],
];
for (const [etiq, statut] of etapes) {
  const t = tAction(etiq);
  if (!t) continue;
  const r = regApres(t, (c) => c.status && c.status[1] === statut);
  const su = r?.champs.statusUpdatedAt?.[1];
  console.log(`| ${etiq} | ${hms(t)} | ${statut} à ${r ? hms(r.t) : '—'} | ${ms(r && r.t - t)} | ${ms(r && su && r.t - su)} |`);
}

console.log('\n## Registre : attente d\'une réponse (dialogue affiché à l\'écran vs registre)\n');
console.log('| Cas | Dialogue visible à l\'écran | `waiting` dans le registre (statusUpdatedAt) | Écart écran → registre |');
console.log('|---|---|---|---|');
for (const [etiq, motif, libelle] of [
  ['p3-write', (l) => l.includes('Do you want to create'), 'permission (Write)'],
  ['p4-question', (l) => l.includes('Tu préfères rouge ou bleu'), 'question (AskUserQuestion)'],
  ['resume', (l) => l.includes('Resume session'), 'sélecteur /resume'],
]) {
  const t = tAction(etiq);
  const e = premierEcran(t, motif);
  const r = regApres(t, (c) => c.status && c.status[1] === 'waiting');
  const su = r?.champs.statusUpdatedAt?.[1];
  console.log(`| ${libelle} | ${e ? hms(e.t) : '—'} | ${r ? `${hms(su)} (waitingFor « ${r.champs.waitingFor?.[1]} »)` : '—'} | ${ms(e && su && su - e.t)} |`);
}

console.log('\n## Fin de tour : résumé « … for Ns · done » à l\'écran, `idle` dans le registre, ligne `system/turn_duration` dans le JSONL\n');
console.log('| Tour | Résumé affiché à l\'écran | idle (statusUpdatedAt) | turn_duration sur le disque | Écran → idle | Écran → JSONL |');
console.log('|---|---|---|---|---|---|');
const dejaVu = (chaine, avant) => ecran.some((e) => e.t < avant && e.changements.some(([, l]) => l.includes(chaine)));
for (const etiq of ['p1-texte', 'p2-bash-long', 'p3-autoriser', 'p4-repondre', 'p5-sous-agent', 'p6-gros-resultat', 'p7-apres-clear', 'p8-repris']) {
  const t = tAction(etiq);
  const r = regApres(t, (c) => c.status && c.status[1] === 'idle');
  if (!r) continue;
  const su = r.champs.statusUpdatedAt?.[1];
  let resume = null;
  for (const e of ecran) {
    if (e.t < t || e.t > su + 3000) continue;
    const m = e.changements.map(([, l]) => l.match(/\S+ for \d+s · done \d\d:\d\d/)?.[0]).find((x) => x && !dejaVu(x, t));
    if (m) { resume = e; break; }
  }
  // le dernier turn_duration du tour (un agent de fond relance un sous-tour après la fin du premier)
  const td = lignes.find((l) => l.t >= Math.max(t, su - 2000) && l.type === 'system' && l.subtype === 'turn_duration' && !l.fichier.includes('/subagents/'));
  console.log(`| ${etiq} | ${resume ? hms(resume.t) : '—'} | ${hms(su)} | ${td ? hms(td.t) : '—'} | ${ms(resume && su - resume.t)} | ${ms(resume && td && td.t - resume.t)} |`);
}

console.log('\n## Registre : apparitions, disparitions, morts de processus\n');
for (const e of registre) {
  if (['apparu', 'disparu', 'processus-mort', 'vie', 'dechire'].includes(e.evt)) {
    const extra = e.evt === 'apparu' ? `kind=${e.rec.kind} entrypoint=${e.rec.entrypoint} sessionId=${e.rec.sessionId.slice(0, 8)} status=${e.rec.status}` : e.evt === 'vie' ? `${e.de} -> ${e.a}` : e.evt === 'disparu' ? `pid encore vivant=${e.pidEncoreVivant}` : '';
    console.log(`- ${hms(e.t)} ${e.evt} ${e.nom ?? ''} ${extra}`);
  }
}
console.log(`- lectures déchirées du registre (JSON invalide pendant une réécriture) : ${registre.filter((e) => e.evt === 'dechire').length}`);
const notes = actions.filter((a) => a.evt === 'note' || a.evt === 'touche' || a.evt === 'entree').filter((a) => /^(b\d|exit|clear|resume|c\d)/.test(a.etiquette));
console.log('\nActions de référence :');
for (const a of notes) console.log(`- ${hms(a.tAvantEnvoi ?? a.t)} ${a.etiquette}${a.touche ? ' ' + a.touche : ''}${a.detail ? ' (' + a.detail + ')' : ''}`);

console.log('\n## Registre : apparition du fichier après le lancement\n');
console.log('| Lancement | Heure | Fichier apparu | Délai | status initial → premier status |');
console.log('|---|---|---|---|---|');
for (const etiq of ['lancement-1', 'b1-lancement', 'b2-lancement', 'b3-lancement', 'b4-lancement', 'b5-resume-lancement', 'b6-double-resume', 'c1-print', 'c2-sdk-debut']) {
  const t = tAction(etiq);
  const ap = registre.find((e) => e.t >= t && e.evt === 'apparu');
  if (!ap) continue;
  const st = registre.find((e) => e.t >= ap.t && e.evt === 'modifie' && e.nom === ap.nom && e.champs.status);
  console.log(`| ${etiq} | ${hms(t)} | ${ap.nom} à ${hms(ap.t)} (${ap.rec.entrypoint}) | ${ms(ap.t - t)} | ${ap.rec.status ?? 'absent'} → ${st ? `${st.champs.status[1]} (+${Math.round(st.t - ap.t)} ms)` : '—'} |`);
}
console.log('\n(lancement-1 : le délai inclut les dialogues de confiance et MCP ; le fichier est apparu 144 ms après la dernière touche.)');

console.log('\n## Registre : sortie du processus\n');
console.log('| Mode de sortie | Action | Fichier supprimé | Processus mort | Fichier orphelin ? |');
console.log('|---|---|---|---|---|');
for (const [libelle, etiq, quelle] of [
  ['/exit', 'exit', 0], ['Ctrl+C ×2', 'b1-ctrl-c', 1], ['kill -TERM', 'b2-sigterm', 0], ['kill -HUP', 'b3-sighup', 0],
  ['kill -9', 'b4-sigkill', 0], ['/exit (B)', 'b6-exit-B', 0], ['/exit (A)', 'b6-exit-A', 0],
]) {
  const as = actions.filter((a) => a.etiquette === etiq && a.evt !== 'texte'); // la touche Entrée, pas la frappe du texte
  const a = as[quelle] ?? as[0];
  if (!a) continue;
  const t = a.tAvantEnvoi ?? a.t;
  const dis = registre.find((e) => e.t >= t && e.evt === 'disparu');
  const mort = registre.find((e) => e.t >= t && e.nom === (dis?.nom ?? e.nom) && (e.evt === 'processus-mort' || (e.evt === 'vie' && e.a === 'mort')) && (!dis || e.t - dis.t < 30_000));
  const orphelin = mort && (!dis || dis.t > mort.t + 500);
  console.log(`| ${libelle} | ${hms(t)} | ${dis ? `${hms(dis.t)} (+${Math.round(dis.t - t)} ms)` : '—'} | ${mort ? `${hms(mort.t)} (+${Math.round(mort.t - t)} ms)` : '— (non suivi)'} | ${orphelin ? `oui, supprimé par un autre processus Claude Code à +${Math.round((dis.t - t) / 1000)} s` : 'non'} |`);
}

console.log('\n## JSONL : prompt → ligne `user` sur le disque\n');
console.log('| Prompt | Entrée | Ligne user détectée | Délai |');
console.log('|---|---|---|---|');
for (const etiq of ['p1-texte', 'p2-bash-long', 'p3-write', 'p4-question', 'p5-sous-agent', 'p6-gros-resultat', 'p7-apres-clear', 'p8-repris']) {
  const t = tAction(etiq);
  const l = lignes.find((x) => x.t >= t && x.type === 'user' && x.blocs?.[0]?.type === 'chaine');
  console.log(`| ${etiq} | ${hms(t)} | ${l ? hms(l.t) : '—'} | ${ms(l && l.t - t)} |`);
}

console.log('\n## JSONL : texte de l\'assistant, premier affichage à l\'écran vs ligne sur le disque\n');
console.log('| Fichier#ligne | Taille du texte | 1er affichage écran | Ligne sur le disque | Écran → disque | `timestamp` → disque |');
console.log('|---|---|---|---|---|---|');
const norm = (s) => s.replace(/[#*`_>]/g, '').replace(/\s+/g, ' ').trim();
for (const l of lignes) {
  if (l.type !== 'assistant' || !l.blocs?.some((b) => b.type === 'text')) continue;
  if (l.fichier.includes('/subagents/')) continue; // le texte d'un sous-agent n'est pas rendu tel quel à l'écran
  const b = l.blocs.find((x) => x.type === 'text');
  const extrait = norm(b.apercu ?? '').split(' ').slice(0, 4).join(' ');
  if (extrait.length < 4) continue;
  // la réponse ne peut s'afficher qu'après l'envoi de la requête : on exclut ainsi le prompt en cours de frappe
  const requete = [...lignes].reverse().find((x) => x.fichier === l.fichier && x.n < l.n && x.type === 'api-request');
  // la 1re ligne d'une réponse porte la puce « ⏺ » : évite de confondre avec le prompt affiché
  const e = premierEcran(requete ? requete.t - 300 : l.t - 60_000, (x) => x.includes('⏺') && norm(x).includes(extrait), l.t + 5_000);
  console.log(`| ${l.fichier.slice(0, 8)}…#${l.n} | ${b.len} car. | ${e ? hms(e.t) : '—'} | ${hms(l.t)} | ${ms(e && l.t - e.t)} | ${ms(l.lagTimestamp)} |`);
}

console.log('\n## JSONL : granularité des écritures\n');
const parFichier = new Map();
for (const c of croissances) {
  const k = c.fichier.includes('/subagents/') ? 'sous-agent' : 'principal';
  const a = parFichier.get(k) ?? []; a.push(c); parFichier.set(k, a);
}
for (const [k, a] of parFichier) {
  const nb = a.map((c) => c.lignesCompletes);
  console.log(`- ${k} : ${a.length} écritures détectées, ${nb.reduce((x, y) => x + y, 0)} lignes, ${med(nb)} ligne(s) par écriture en médiane (max ${Math.max(...nb)}), plus grosse écriture ${Math.max(...a.map((c) => c.octets))} octets`);
}
const lags = lignes.filter((l) => typeof l.lagTimestamp === 'number').map((l) => l.lagTimestamp);
console.log(`- écart \`timestamp\` de la ligne → détection : médiane ${ms(med(lags))}, ${lags.filter((x) => x <= 250).length}/${lags.length} sous 250 ms (les gros écarts sont des blocs gardés jusqu'à la fin du message : thinking, attachments)`);
console.log(`- lignes partielles (fin de lecture sans \\n) : ${jsonl.filter((e) => e.evt === 'partiel').length} ; lignes illisibles : ${jsonl.filter((e) => e.evt === 'ligne-illisible').length} ; troncatures : ${jsonl.filter((e) => e.evt === 'tronque').length}`);
const tailles = lignes.map((l) => l.octets).sort((x, y) => y - x);
console.log(`- plus grosses lignes : ${tailles.slice(0, 5).map((x) => `${Math.round(x / 1024)} Ko`).join(', ')}`);

console.log('\n## JSONL : types de lignes rencontrés\n');
const types = new Map();
for (const l of lignes) {
  const k = [l.type, l.subtype ?? l.attachment ?? (l.blocs?.map((b) => b.type).join('+'))].filter(Boolean).join(' / ');
  const v = types.get(k) ?? { n: 0, max: 0 }; v.n++; v.max = Math.max(v.max, l.octets); types.set(k, v);
}
for (const [k, v] of [...types].sort((a, b) => b[1].n - a[1].n)) console.log(`- ${k} : ${v.n} (max ${Math.round(v.max / 1024)} Ko)`);

console.log('\n## JSONL : ordre (parentUuid)\n');
const fichiers = [...new Set(lignes.map((l) => l.fichier))];
for (const f of fichiers) {
  const vus = new Set(); let avec = 0; let enAvance = 0; let horsFichier = 0;
  const idx = new Map(lignes.filter((l) => l.fichier === f && l.uuid).map((l) => [l.uuid, l.n]));
  for (const l of lignes.filter((x) => x.fichier === f)) {
    if (l.parent) { avec++; if (!vus.has(l.parent)) { if (idx.has(l.parent)) enAvance++; else horsFichier++; } }
    if (l.uuid) vus.add(l.uuid);
  }
  console.log(`- ${f.slice(0, 60)} : ${avec} lignes avec parent, ${enAvance} parent écrit APRÈS l'enfant, ${horsFichier} parent absent du fichier`);
}

console.log('\n## Détection : chokidar vs stat 20 ms (session réelle)\n');
const premiers = { chokidar: 0, poll: 0 };
for (const c of croissances) premiers[c.canal]++;
const retards = jsonl.filter((e) => e.evt === 'retard-canal');
console.log(`- croissances vues d'abord par chokidar : ${premiers.chokidar}, par le stat 20 ms : ${premiers.poll}`);
console.log(`- quand le stat était premier, chokidar a suivi dans ${retards.filter((r) => r.canal === 'chokidar').length} cas (médiane ${ms(med(retards.filter((r) => r.canal === 'chokidar').map((r) => r.dt)))})`);
let sansSuite = [];
for (const c of croissances.filter((x) => x.canal === 'poll')) {
  const suivi = retards.find((r) => r.canal === 'chokidar' && r.fichier === c.fichier && r.t >= c.t && r.t - c.t < 1000);
  if (suivi) continue;
  const suivante = croissances.find((x) => x.fichier === c.fichier && x.t > c.t);
  sansSuite.push(suivante ? suivante.t - c.t : Infinity);
}
console.log(`- sans signal chokidar pour cette taille (raté, ou absorbé pendant une lecture en cours) : ${sansSuite.length} ; délai jusqu'à l'écriture suivante du même fichier (ce qu'aurait attendu un suiveur chokidar seul) : ${sansSuite.map((x) => (x === Infinity ? 'jamais' : `${(x / 1000).toFixed(1)} s`)).join(', ')}`);
