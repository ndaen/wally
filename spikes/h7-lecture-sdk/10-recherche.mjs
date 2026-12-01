// H7 — 5. Recherche plein texte : combien coûte une recherche naïve dans les JSONL hors claude-mem ?
// Le SDK n'a pas de recherche. Méthodes comparées : grep BSD, ripgrep (celui embarqué dans le CLI),
// scan Node brut, scan Node « JSON » (préfiltre texte puis vérification dans les seuls blocs lisibles),
// et passage par getSessionMessages. N'écrit que des temps et des comptes (jamais de texte trouvé).
// Usage : ../clean-env.sh node 10-recherche.mjs <etiquette>
import { readdirSync, readFileSync, existsSync, writeFileSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { homedir } from 'node:os';

const etiquette = process.argv[2] ?? 'run';
const PROJECTS = join(homedir(), '.claude', 'projects');
const RG = join(homedir(), '.local', 'share', 'claude', 'versions', '2.1.332'); // ripgrep embarqué (argv0 = rg)
const TERMES = ['README', 'Mermaid', 'zzqxw-introuvable-h7'];
const ms = (t0) => +(performance.now() - t0).toFixed(1);

const fichiers = [];
for (const d of readdirSync(PROJECTS, { withFileTypes: true })) {
  if (!d.isDirectory() || d.name.includes('claude-mem-observer')) continue;
  const base = join(PROJECTS, d.name);
  for (const e of readdirSync(base, { withFileTypes: true })) {
    if (e.isFile() && e.name.endsWith('.jsonl')) fichiers.push(join(base, e.name));
    if (e.isDirectory() && existsSync(join(base, e.name, 'subagents'))) {
      for (const f of readdirSync(join(base, e.name, 'subagents'))) if (f.endsWith('.jsonl')) fichiers.push(join(base, e.name, 'subagents', f));
    }
  }
}
const octets = fichiers.reduce((s, f) => s + statSync(f).size, 0);
const out = { etiquette, fichiers: fichiers.length, mio: Math.round(octets / 1048576), termes: {} };

// Texte « lisible » d'une entrée : prompts, réponses, raisonnement, entrées d'outils, résultats texte.
function texteLisible(e) {
  if (e.type !== 'user' && e.type !== 'assistant') return '';
  const c = e.message?.content;
  if (typeof c === 'string') return c;
  if (!Array.isArray(c)) return '';
  let t = '';
  for (const b of c) {
    if (b?.type === 'text') t += b.text + '\n';
    else if (b?.type === 'thinking') t += (b.thinking ?? '') + '\n';
    else if (b?.type === 'tool_use') t += JSON.stringify(b.input ?? {}) + '\n';
    else if (b?.type === 'tool_result') t += (typeof b.content === 'string' ? b.content : (b.content ?? []).filter((x) => x?.type === 'text').map((x) => x.text).join('\n')) + '\n';
  }
  return t;
}

for (const terme of TERMES) {
  const r = {};
  const bas = terme.toLowerCase();

  let t0 = performance.now();
  const g = spawnSync('/usr/bin/grep', ['-l', '-i', '-F', terme, ...fichiers], { encoding: 'utf8', maxBuffer: 1 << 26 });
  r.grepBSD = { ms: ms(t0), fichiers: g.stdout.split('\n').filter(Boolean).length };

  t0 = performance.now();
  const rg = spawnSync(RG, ['-l', '-i', '-F', terme, ...fichiers], { encoding: 'utf8', argv0: 'rg', maxBuffer: 1 << 26 });
  r.ripgrep = rg.error ? { erreur: String(rg.error) } : { ms: ms(t0), fichiers: rg.stdout.split('\n').filter(Boolean).length };

  t0 = performance.now();
  let brut = 0;
  for (const f of fichiers) { const s = (await readFile(f, 'utf8')).toLowerCase(); if (s.includes(bas)) brut++; }
  r.nodeBrut = { ms: ms(t0), fichiers: brut };

  t0 = performance.now();
  let json = 0, lignesParsees = 0;
  for (const f of fichiers) {
    const s = await readFile(f, 'utf8');
    let trouve = false;
    for (const l of s.split('\n')) {
      if (!l || !l.toLowerCase().includes(bas)) continue; // préfiltre : on ne parse que les lignes candidates
      lignesParsees++;
      try { if (texteLisible(JSON.parse(l)).toLowerCase().includes(bas)) { trouve = true; break; } } catch { /* ligne en cours d'écriture */ }
    }
    if (trouve) json++;
  }
  r.nodeJson = { ms: ms(t0), fichiers: json, lignesParsees, fauxPositifsDuScanBrut: brut - json };
  out.termes[terme] = r;
}

// Passage par le SDK : getSessionMessages sur toutes les sessions listées hors claude-mem (sans sous-agents).
const sdk = await import('@anthropic-ai/claude-agent-sdk');
const sessions = (await sdk.listSessions()).filter((s) => !(s.cwd ?? '').includes('claude-mem'));
let t0 = performance.now();
const textes = [];
for (const s of sessions) {
  const msgs = await sdk.getSessionMessages(s.sessionId, { dir: s.cwd });
  textes.push(msgs.map((m) => texteLisible({ type: m.type, message: m.message })).join('\n').toLowerCase());
}
out.sdkChargerToutesLesSessions = { ms: ms(t0), sessions: sessions.length, mioTexteLisible: +(textes.reduce((s, t) => s + t.length, 0) / 1048576).toFixed(1) };
t0 = performance.now();
out.sdkChercherDansLeTexteEnMemoire = { ms: ms(t0) };
for (const terme of TERMES) out.sdkChercherDansLeTexteEnMemoire[terme] = textes.filter((t) => t.includes(terme.toLowerCase())).length;
out.sdkChercherDansLeTexteEnMemoire.ms = ms(t0);
out.maxRssMo = +(process.resourceUsage().maxRSS / 1024).toFixed(1);

writeFileSync(join(import.meta.dirname, 'mesures', `10-recherche-${etiquette}.json`), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
