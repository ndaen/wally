// Outils partagés des spikes H2/H6 (jetables, pas du code de l'app).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);

export const HOME = os.homedir();
export const DOSSIER_SPIKE = path.dirname(new URL(import.meta.url).pathname);
export const JOURNAL = path.join(DOSSIER_SPIKE, 'journal');
export const SANDBOX = path.join(HOME, 'wally-spike-sandboxes', 'h2');
export const REGISTRE = path.join(HOME, '.claude', 'sessions');
export const PROJETS = path.join(HOME, '.claude', 'projects');
export const TMUX = ['-L', 'wally-spikes'];
export const CIBLE_TMUX = 'wally-h2';

// Horloge commune à tous les scripts (même machine) : epoch en ms, au dixième.
export const maintenant = () => Math.round((performance.timeOrigin + performance.now()) * 10) / 10;
export const hms = (t) => new Date(t).toISOString().slice(11, 23);

// Le dossier projet du CLI : chaque caractère non alphanumérique devient « - ».
export const slug = (cwd) => cwd.replace(/[^a-zA-Z0-9]/g, '-');

export function journal(nom) {
  fs.mkdirSync(JOURNAL, { recursive: true });
  const fichier = path.join(JOURNAL, nom);
  return (evt) => {
    const ligne = JSON.stringify({ t: maintenant(), ...evt });
    fs.appendFileSync(fichier, ligne + '\n');
    return ligne;
  };
}

export const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

// --- Registre ~/.claude/sessions/<pid>.json -------------------------------------------
// On ne lit QUE les <pid>.json : les <pid>.<hash>.key sont des secrets, et le dossier
// contient d'autres fichiers (.fleetview-heartbeat…).
export const estFichierRegistre = (nom) => /^\d+\.json$/.test(nom);

// Le CLI réécrit le fichier en place : une lecture peut tomber sur un JSON déchiré.
// Le CLI lui-même relit après un court délai (option rejectTornLiveRecord) ; on fait pareil.
export async function lireEnregistrement(fichier, { essais = 3, pauseMs = 40, surDechire } = {}) {
  for (let i = 0; i < essais; i++) {
    let brut;
    try {
      brut = await fs.promises.readFile(fichier, 'utf8');
    } catch (e) {
      if (e.code === 'ENOENT') return null; // disparu entre readdir et read
      throw e;
    }
    try {
      return JSON.parse(brut);
    } catch {
      surDechire?.({ fichier: path.basename(fichier), essai: i + 1, octets: brut.length });
      await dormir(pauseMs);
    }
  }
  return null;
}

// Même commande que le CLI (procStart) : LC_ALL=C TZ=UTC ps -o lstart= -p <pid>, trimé.
export async function debutProcessus(pid) {
  try {
    const { stdout } = await execFileP('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], {
      env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' },
      timeout: 1000,
    });
    return stdout.trim() || undefined;
  } catch {
    return undefined; // ps sort en 1 quand le pid n'existe pas
  }
}

export function pidVivant(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM'; // existe mais pas à nous
  }
}

// Vivant ET même processus que celui qui a écrit l'enregistrement (protège du pid recyclé).
export async function etatVie(rec) {
  if (!pidVivant(rec.pid)) return 'mort';
  if (!rec.procStart) return 'vivant-non-prouve';
  const debut = await debutProcessus(rec.pid);
  if (debut === undefined) return 'mort';
  return debut === rec.procStart ? 'vivant' : 'pid-recycle';
}

// Copie de la classification du CLI (fonction ro() du binaire 2.1.332).
export function surface(rec) {
  if (rec.kind !== undefined && rec.kind !== 'interactive') return 'background';
  switch (rec.entrypoint) {
    case 'claude-desktop':
    case 'claude-desktop-3p':
    case 'local-agent':
      return 'desktop';
    case 'claude-vscode':
      return 'vscode';
    default:
      return rec.tmux !== undefined ? 'tmux' : 'terminal';
  }
}

// LA recette : quelles sessions sont tenues en ce moment par un processus Claude Code vivant ?
// Renvoie une Map sessionId -> { pid, status, waitingFor, surface, ... } (le plus récent gagne,
// les processus non interactifs passent devant, comme dans cBt() du CLI).
export async function sessionsTenues({ surDechire } = {}) {
  let noms = [];
  try {
    noms = (await fs.promises.readdir(REGISTRE)).filter(estFichierRegistre);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  const tenues = new Map();
  const ecartes = [];
  for (const nom of noms) {
    const rec = await lireEnregistrement(path.join(REGISTRE, nom), { surDechire });
    if (!rec || typeof rec.sessionId !== 'string') {
      ecartes.push({ nom, raison: 'illisible' });
      continue;
    }
    if (rec.parkedJobId !== undefined) {
      ecartes.push({ nom, raison: 'session confiée à un job de fond (parkedJobId)' });
      continue;
    }
    if (rec.spare === true) {
      ecartes.push({ nom, raison: 'processus de réserve (spare) sans session' });
      continue;
    }
    const vie = await etatVie(rec);
    if (vie !== 'vivant') {
      ecartes.push({ nom, raison: `orphelin (${vie})`, sessionId: rec.sessionId });
      continue;
    }
    const info = {
      pid: rec.pid,
      sessionId: rec.sessionId,
      cwd: rec.cwd,
      status: rec.status,
      waitingFor: rec.waitingFor,
      statusUpdatedAt: rec.statusUpdatedAt,
      kind: rec.kind,
      entrypoint: rec.entrypoint,
      surface: surface(rec),
      name: rec.name,
    };
    const deja = tenues.get(rec.sessionId);
    const rang = (r) => (r.kind !== undefined && r.kind !== 'interactive' ? 1 : 0);
    if (
      !deja ||
      rang(info) > rang(deja) ||
      (rang(info) === rang(deja) && (info.statusUpdatedAt ?? 0) > (deja.statusUpdatedAt ?? 0))
    ) {
      tenues.set(rec.sessionId, info);
    }
  }
  return { tenues, ecartes };
}
