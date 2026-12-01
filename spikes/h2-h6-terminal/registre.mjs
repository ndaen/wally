// H6 — Observe ~/.claude/sessions/<pid>.json et journalise apparitions, changements de
// champs, disparitions, lectures déchirées et morts de processus, avec horodatage.
//
//   node registre.mjs                    # observe (filtre : cwd dans le sandbox h2)
//   node registre.mjs --filtre /chemin   # autre préfixe de cwd
//   node registre.mjs --une-fois         # applique la recette de détection et affiche le résultat
//
// Lecture seule : ne lit jamais les fichiers .key, ne touche à rien dans ~/.claude.
import fs from 'node:fs';
import path from 'node:path';
import {
  REGISTRE, SANDBOX, journal, maintenant, hms, estFichierRegistre,
  pidVivant, etatVie, sessionsTenues,
} from './commun.mjs';

const args = process.argv.slice(2);
const opt = (nom, defaut) => {
  const i = args.indexOf(nom);
  return i === -1 ? defaut : args[i + 1];
};

if (args.includes('--une-fois')) {
  const { tenues, ecartes } = await sessionsTenues({
    surDechire: (d) => console.error('lecture déchirée, relecture', d),
  });
  const filtre = opt('--filtre', null);
  const garde = (cwd) => !filtre || (cwd ?? '').startsWith(filtre);
  console.log(`Sessions tenues par un processus vivant : ${tenues.size}`);
  for (const s of tenues.values()) {
    if (!garde(s.cwd)) { console.log(`  (masquée hors filtre) pid=${s.pid} surface=${s.surface} status=${s.status}`); continue; }
    console.log(`  ${s.sessionId}  pid=${s.pid}  surface=${s.surface}  kind=${s.kind}  entrypoint=${s.entrypoint}  status=${s.status}${s.waitingFor ? ` (${s.waitingFor})` : ''}  cwd=${s.cwd}`);
  }
  for (const e of ecartes) console.log(`  écarté ${e.nom} : ${e.raison}`);
  process.exit(0);
}

const FILTRE = opt('--filtre', SANDBOX);
const POLL_MS = Number(opt('--poll', 50));
const log = journal(opt('--journal', 'registre.ndjson'));

const suivis = new Map(); // nom -> { brut, rec, vie }
const apresDisparition = new Map(); // pid encore vivant quand son fichier a disparu -> nom
let ignores = new Set();
let scanEnCours = false;
let scanDemande = false;

const diff = (a, b) => {
  const champs = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) champs[k] = [a[k], b[k]];
  }
  return champs;
};

async function scan(declencheur) {
  if (scanEnCours) { scanDemande = true; return; }
  scanEnCours = true;
  try {
    let noms = [];
    try { noms = (await fs.promises.readdir(REGISTRE)).filter(estFichierRegistre); } catch {}
    const presents = new Set(noms);
    for (const nom of noms) {
      if (ignores.has(nom)) continue;
      let brut;
      try { brut = await fs.promises.readFile(path.join(REGISTRE, nom), 'utf8'); } catch { continue; }
      const avant = suivis.get(nom);
      if (avant && avant.brut === brut) continue;
      let rec;
      try { rec = JSON.parse(brut); } catch {
        log({ evt: 'dechire', nom, octets: brut.length, declencheur });
        continue; // relu au prochain tour
      }
      if (!avant) {
        if (!(rec.cwd ?? '').startsWith(FILTRE)) { ignores.add(nom); continue; }
        suivis.set(nom, { brut, rec, vie: 'non-verifie' });
        const l = log({ evt: 'apparu', nom, declencheur, rec });
        console.log(`${hms(JSON.parse(l).t)} APPARU ${nom} sessionId=${rec.sessionId} status=${rec.status} kind=${rec.kind} entrypoint=${rec.entrypoint}`);
      } else {
        const champs = diff(avant.rec, rec);
        avant.brut = brut; avant.rec = rec;
        const l = log({ evt: 'modifie', nom, declencheur, champs });
        const lisible = Object.entries(champs)
          .filter(([k]) => k !== 'updatedAt' && k !== 'statusUpdatedAt')
          .map(([k, [x, y]]) => `${k}: ${JSON.stringify(x)} -> ${JSON.stringify(y)}`).join(' ; ');
        console.log(`${hms(JSON.parse(l).t)} MODIFIÉ ${nom} ${lisible || '(horodatages seuls)'}`);
      }
    }
    for (const [nom, s] of suivis) {
      if (presents.has(nom)) continue;
      suivis.delete(nom);
      const vivant = pidVivant(s.rec.pid);
      if (vivant) apresDisparition.set(s.rec.pid, nom); // on note ensuite l'heure de sa mort
      const l = log({ evt: 'disparu', nom, declencheur, pid: s.rec.pid, sessionId: s.rec.sessionId, dernierStatus: s.rec.status, pidEncoreVivant: vivant });
      console.log(`${hms(JSON.parse(l).t)} DISPARU ${nom} (pid encore vivant : ${vivant})`);
    }
    // un fichier ignoré qui disparaît puis réapparaît (pid recyclé) doit être réexaminé
    ignores = new Set([...ignores].filter((n) => presents.has(n)));
  } finally {
    scanEnCours = false;
    if (scanDemande) { scanDemande = false; setImmediate(() => scan('relance')); }
  }
}

// Mort des processus suivis (le fichier peut survivre : orphelin).
async function verifierVies() {
  for (const [pid, nom] of apresDisparition) {
    if (pidVivant(pid)) continue;
    apresDisparition.delete(pid);
    const l = log({ evt: 'processus-mort', nom, pid, apres: 'disparition du fichier' });
    console.log(`${hms(JSON.parse(l).t)} PROCESSUS MORT ${nom} (fichier déjà supprimé)`);
  }
  for (const [nom, s] of suivis) {
    // ps n'est relancé que si nécessaire : un pid déjà prouvé vivant le reste tant que kill(0) passe.
    if (s.vie === 'vivant' && pidVivant(s.rec.pid)) continue;
    const vie = await etatVie(s.rec);
    if (vie !== s.vie) {
      const l = log({ evt: 'vie', nom, pid: s.rec.pid, de: s.vie, a: vie });
      console.log(`${hms(JSON.parse(l).t)} VIE ${nom} ${s.vie} -> ${vie}`);
      s.vie = vie;
    }
  }
}

log({ evt: 'demarrage', filtre: FILTRE, pollMs: POLL_MS });
console.log(`Observation de ${REGISTRE} (filtre cwd : ${FILTRE}, scrutation ${POLL_MS} ms)`);
try {
  fs.watch(REGISTRE, () => scan('fs.watch'));
} catch (e) {
  console.error('fs.watch indisponible :', e.message);
}
setInterval(() => scan('poll'), POLL_MS);
setInterval(verifierVies, 100);
await scan('initial');
process.on('SIGTERM', () => { log({ evt: 'arret' }); process.exit(0); });
process.on('SIGINT', () => { log({ evt: 'arret' }); process.exit(0); });
