// H2 — Suit en direct le dossier projet d'une session Claude Code (~/.claude/projects/<slug>/)
// et journalise chaque ligne JSONL dès qu'elle est sur le disque, avec horodatage.
//
//   node suiveur-jsonl.mjs                       # dossier du sandbox h2 (attend sa création)
//   node suiveur-jsonl.mjs --cwd /un/projet      # dossier projet d'un autre cwd
//   node suiveur-jsonl.mjs --poll 20             # canal de référence : stat toutes les 20 ms
//
// Deux canaux de détection : chokidar 4 (celui de l'app) et un stat périodique. Le premier
// qui voit la croissance déclenche la lecture ; on note le retard de l'autre.
// Lecture incrémentale par offset ; une fin de fichier sans « \n » est gardée en tampon
// (événement « partiel ») et complétée à la lecture suivante.
import fs from 'node:fs';
import path from 'node:path';
import chokidar from 'chokidar';
import { PROJETS, SANDBOX, journal, maintenant, hms, slug, dormir } from './commun.mjs';

const args = process.argv.slice(2);
const opt = (nom, defaut) => {
  const i = args.indexOf(nom);
  return i === -1 ? defaut : args[i + 1];
};
const CWD = opt('--cwd', SANDBOX);
const DOSSIER = opt('--dossier', path.join(PROJETS, slug(CWD)));
const POLL_MS = Number(opt('--poll', 20));
const log = journal(opt('--journal', 'jsonl.ndjson'));
const rel = (abs) => path.relative(DOSSIER, abs);

const fichiers = new Map(); // abs -> état de lecture
const stats = { croissances: 0, lignes: 0, partiels: 0, nonJson: 0, retards: { chokidar: [], poll: [] }, premiers: { chokidar: 0, poll: 0 } };

function etat(abs) {
  let f = fichiers.get(abs);
  if (!f) {
    f = { offset: 0, reste: Buffer.alloc(0), n: 0, derniere: null, lecture: false, relire: false };
    fichiers.set(abs, f);
  }
  return f;
}

const court = (s, n = 8) => (typeof s === 'string' ? s.slice(-n) : s);

function resume(o) {
  const r = { type: o.type };
  if (o.subtype) r.subtype = o.subtype;
  if (o.uuid) r.uuid = court(o.uuid);
  if ('parentUuid' in o) r.parent = o.parentUuid ? court(o.parentUuid) : null;
  if (o.isSidechain) r.sidechain = true;
  if (o.agentId) r.agentId = o.agentId;
  if (o.sessionId) r.sid = o.sessionId.slice(0, 8);
  if (o.timestamp) r.ts = o.timestamp;
  if (o.toolUseID) r.toolUseID = court(o.toolUseID);
  if (o.parentToolUseID) r.parentToolUseID = court(o.parentToolUseID);
  const m = o.message;
  if (m && typeof m === 'object') {
    r.role = m.role;
    if (m.id) r.msgId = court(m.id);
    if (m.model) r.model = m.model;
    if ('stop_reason' in m) r.stop = m.stop_reason;
    const c = m.content;
    if (typeof c === 'string') r.blocs = [{ type: 'chaine', len: c.length, apercu: c.slice(0, 70) }];
    else if (Array.isArray(c)) {
      r.blocs = c.map((b) => {
        const x = { type: b.type };
        if (typeof b.text === 'string') { x.len = b.text.length; x.apercu = b.text.slice(0, 70); }
        if (typeof b.thinking === 'string') x.len = b.thinking.length;
        if (b.name) x.name = b.name;
        if (b.id) x.id = court(b.id);
        if (b.tool_use_id) x.toolUseId = court(b.tool_use_id);
        if (b.type === 'tool_result') x.len = JSON.stringify(b.content ?? '').length;
        if (b.type === 'tool_use') x.input = JSON.stringify(b.input ?? {}).slice(0, 120);
        return x;
      });
    }
  }
  if (o.toolUseResult && typeof o.toolUseResult === 'object') r.toolUseResult = Object.keys(o.toolUseResult).slice(0, 10);
  if (o.data && typeof o.data === 'object') r.data = { type: o.data.type, ...(o.data.hookEvent && { hook: o.data.hookEvent }), ...(o.data.hookName && { hookName: o.data.hookName }) };
  if (o.attachment && typeof o.attachment === 'object') r.attachment = o.attachment.type;
  if (typeof o.content === 'string') r.contenu = o.content.slice(0, 90);
  if (o.summary) r.summary = String(o.summary).slice(0, 70);
  if (o.operation) r.operation = o.operation;
  if (o.customTitle) r.customTitle = o.customTitle;
  if (o.level) r.level = o.level;
  r.cles = Object.keys(o);
  return r;
}

function texte(r) {
  const blocs = (r.blocs ?? []).map((b) => `${b.type}${b.name ? ':' + b.name : ''}${b.len !== undefined ? `(${b.len})` : ''}`).join(',');
  return [r.type, r.subtype, r.role, blocs, r.data?.type, r.attachment, r.operation, r.contenu && JSON.stringify(r.contenu.slice(0, 40))]
    .filter(Boolean).join(' ');
}

async function lire(abs, canal) {
  const f = etat(abs);
  if (f.lecture) { f.relire = true; return; }
  f.lecture = true;
  try {
    do {
      f.relire = false;
      let st;
      try { st = await fs.promises.stat(abs); } catch { return; }
      const t = maintenant();
      if (st.size < f.offset) {
        log({ evt: 'tronque', fichier: rel(abs), de: f.offset, a: st.size });
        console.log(`${hms(t)} TRONQUÉ ${rel(abs)} ${f.offset} -> ${st.size}`);
        f.offset = 0; f.reste = Buffer.alloc(0);
      }
      if (st.size === f.offset) {
        const d = f.derniere;
        if (d && d.taille === st.size && d.canal !== canal && d.autre === undefined) {
          d.autre = canal;
          const dt = Math.round((t - d.t) * 10) / 10;
          stats.retards[canal].push(dt);
          log({ evt: 'retard-canal', fichier: rel(abs), canal, dt });
        }
        continue;
      }
      // croissance
      const longueur = st.size - f.offset;
      const buf = Buffer.alloc(longueur);
      const fd = await fs.promises.open(abs, 'r');
      let lus;
      try { ({ bytesRead: lus } = await fd.read(buf, 0, longueur, f.offset)); } finally { await fd.close(); }
      const tLu = maintenant();
      f.offset += lus;
      f.derniere = { taille: f.offset, t, canal };
      stats.croissances++; stats.premiers[canal]++;
      const donnees = Buffer.concat([f.reste, buf.subarray(0, lus)]);
      const morceaux = [];
      let debut = 0;
      for (let i = 0; i < donnees.length; i++) {
        if (donnees[i] === 0x0a) { morceaux.push(donnees.subarray(debut, i)); debut = i + 1; }
      }
      f.reste = Buffer.from(donnees.subarray(debut));
      log({ evt: 'croissance', fichier: rel(abs), canal, octets: lus, taille: f.offset, lignesCompletes: morceaux.length, resteOctets: f.reste.length, lectureMs: Math.round((tLu - t) * 10) / 10 });
      if (f.reste.length > 0) {
        stats.partiels++;
        let jsonValide = false;
        try { JSON.parse(f.reste.toString('utf8')); jsonValide = true; } catch {}
        log({ evt: 'partiel', fichier: rel(abs), resteOctets: f.reste.length, jsonValideSansNewline: jsonValide });
        console.log(`${hms(t)} PARTIEL ${rel(abs)} : ${f.reste.length} octets sans \\n final (JSON valide : ${jsonValide})`);
      }
      for (const m of morceaux) {
        f.n++; stats.lignes++;
        const brut = m.toString('utf8');
        let o;
        try { o = JSON.parse(brut); } catch {
          stats.nonJson++;
          log({ evt: 'ligne-illisible', fichier: rel(abs), n: f.n, octets: m.length, debut: brut.slice(0, 80) });
          continue;
        }
        const r = resume(o);
        const lag = o.timestamp ? Math.round(t - Date.parse(o.timestamp)) : null;
        log({ evt: 'ligne', fichier: rel(abs), n: f.n, octets: m.length, canal, lagTimestamp: lag, ...r });
        console.log(`${hms(t)} ${rel(abs)}#${f.n} [${canal}${lag !== null ? ` +${lag}ms` : ''}] ${texte(r)}`);
      }
    } while (f.relire);
  } finally {
    f.lecture = false;
  }
}

function signal(abs, canal) {
  if (abs.endsWith('.jsonl')) lire(abs, canal).catch((e) => log({ evt: 'erreur', fichier: rel(abs), message: e.message }));
}

async function infosFichier(abs, evt) {
  let st; try { st = await fs.promises.stat(abs); } catch { return; }
  const x = { evt, fichier: rel(abs), octets: st.size };
  if (abs.endsWith('.json') && st.size < 4096) {
    try { x.contenu = JSON.parse(await fs.promises.readFile(abs, 'utf8')); } catch {}
  }
  log(x);
  console.log(`${hms(maintenant())} ${evt.toUpperCase()} ${rel(abs)} (${st.size} o)`);
}

// --- démarrage --------------------------------------------------------------------------
log({ evt: 'demarrage', dossier: DOSSIER, pollMs: POLL_MS });
console.log(`Suivi de ${DOSSIER}`);
if (!fs.existsSync(DOSSIER)) {
  console.log('… dossier absent, attente de sa création');
  while (!fs.existsSync(DOSSIER)) await dormir(20);
  log({ evt: 'dossier-projet-cree' });
  console.log(`${hms(maintenant())} DOSSIER PROJET CRÉÉ`);
}

const veilleur = chokidar.watch(DOSSIER, { ignoreInitial: false, atomic: false, alwaysStat: false });
veilleur
  .on('add', (abs) => { if (abs.endsWith('.jsonl')) { log({ evt: 'fichier-cree', fichier: rel(abs) }); console.log(`${hms(maintenant())} FICHIER CRÉÉ ${rel(abs)}`); signal(abs, 'chokidar'); } else infosFichier(abs, 'fichier-cree'); })
  .on('change', (abs) => { if (abs.endsWith('.jsonl')) signal(abs, 'chokidar'); else infosFichier(abs, 'fichier-modifie'); })
  .on('addDir', (abs) => { if (abs !== DOSSIER) { log({ evt: 'dossier-cree', fichier: rel(abs) }); console.log(`${hms(maintenant())} DOSSIER CRÉÉ ${rel(abs)}`); } })
  .on('unlink', (abs) => { log({ evt: 'fichier-supprime', fichier: rel(abs) }); console.log(`${hms(maintenant())} SUPPRIMÉ ${rel(abs)}`); })
  .on('error', (e) => log({ evt: 'erreur-chokidar', message: String(e) }));

setInterval(() => {
  for (const abs of fichiers.keys()) {
    fs.stat(abs, (err, st) => { if (!err && st.size !== fichiers.get(abs).offset) signal(abs, 'poll'); });
  }
}, POLL_MS);

const fin = () => {
  const med = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
  const p95 = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * 0.95))]; };
  const bilan = {
    evt: 'bilan', croissances: stats.croissances, lignes: stats.lignes, partiels: stats.partiels, nonJson: stats.nonJson,
    premierCanal: stats.premiers,
    retardChokidarSurPoll: { n: stats.retards.chokidar.length, mediane: med(stats.retards.chokidar), p95: p95(stats.retards.chokidar), max: Math.max(0, ...stats.retards.chokidar) },
    retardPollSurChokidar: { n: stats.retards.poll.length, mediane: med(stats.retards.poll), p95: p95(stats.retards.poll), max: Math.max(0, ...stats.retards.poll) },
    fichiers: Object.fromEntries([...fichiers].map(([abs, f]) => [rel(abs), { lignes: f.n, octets: f.offset, resteOctets: f.reste.length }])),
  };
  log(bilan);
  console.log(JSON.stringify(bilan, null, 2));
  veilleur.close().finally(() => process.exit(0));
};
process.on('SIGINT', fin);
process.on('SIGTERM', fin);
