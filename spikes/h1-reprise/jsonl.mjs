// Inspection des JSONL de la sandbox H1 (et seulement d'elle).
//
//   node jsonl.mjs list                              fichiers du dossier projet (taille, lignes, empreinte)
//   node jsonl.mjs snap <label> <sessionId>          copie brute hors dépôt + mesures/snap-<label>.json
//   node jsonl.mjs diff <labelAvant> <sessionId> <label>
//        compare la copie <labelAvant> au fichier actuel : ajout pur ? nouvelles entrées ? -> mesures/<label>.json
//   node jsonl.mjs show <sessionId>                  synthèse de toutes les entrées du fichier
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  isAppendOnly,
  listProject,
  readLines,
  saveMesure,
  SNAPSHOTS,
  sessionFile,
  snapshot,
  summarizeFile,
} from './lib.mjs';

const [cmd, ...r] = process.argv.slice(2);
if (cmd === 'list') {
  console.log(JSON.stringify(listProject(), null, 2));
} else if (cmd === 'snap') {
  const [label, id] = r;
  const s = snapshot(label, id);
  saveMesure(`snap-${label}.json`, { ...s, project: listProject() });
  console.log(JSON.stringify(s, null, 2));
} else if (cmd === 'diff') {
  const [labelAvant, id, label] = r;
  const copy = join(SNAPSHOTS, `${labelAvant}--${id}.jsonl`);
  if (!existsSync(copy)) throw new Error(`copie absente : ${copy}`);
  const before = readLines(copy).length;
  const after = snapshot(`${label}`, id);
  const all = summarizeFile(sessionFile(id));
  const out = {
    label,
    sessionId: id,
    linesBefore: before,
    linesAfter: after.lines,
    appendOnly: isAppendOnly(copy, sessionFile(id)),
    newEntries: all.slice(before),
    sessionIdsInFile: [...new Set(readLines(sessionFile(id)).map((l) => JSON.parse(l).sessionId))],
    project: listProject(),
  };
  saveMesure(`${label}.json`, out);
  console.log(JSON.stringify(out, null, 2));
} else if (cmd === 'show') {
  console.log(JSON.stringify(summarizeFile(sessionFile(r[0])), null, 2));
} else {
  console.log('usage : node jsonl.mjs list|snap|diff|show …');
}
