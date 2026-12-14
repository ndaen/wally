# Spike H2 + H6 — les sessions qui tournent dans le terminal

> 30 nov. 2026 · Claude Code **2.1.332** · Agent SDK 0.3.332 · macOS (Darwin 27, Apple Silicon) · modèle haiku.
> Coût : une session interactive (8 prompts, un `/compact`, un prompt depuis un 2ᵉ processus), un `claude -p`,
> une requête SDK. La session principale a coûté 0,023 $ (ligne `cost-state`).
> Journaux bruts : `journal/` · mesures recalculables avec `node analyse.mjs` (sortie : `journal/analyse.md`).

## En bref

| # | Verdict | En une phrase |
|---|---|---|
| **H6** | 🟢 **vert** | `~/.claude/sessions/<pid>.json` est un registre fiable et rapide : présent tant que le processus vit (sauf `kill -9`), `sessionId` à jour en ~100 ms (`/clear`, `/resume`), et un **statut** `busy` / `waiting` (+ `waitingFor`) / `idle` écrit *avant* que le terminal ne se redessine. |
| **H2** | 🟢 **vert, au grain du message** | On suit le JSONL ~0,1 à 0,3 s derrière le terminal, mais **pas mot à mot** : réflexion et texte arrivent d'un bloc quand le message de l'assistant est fini. Rien n'est écrit pendant qu'un outil tourne ni pendant une demande de permission. |
| ⚠️ | piège | **chokidar 4 rate ~10 % des écritures du CLI** (celles qui suivent la précédente de moins de 10 ms) : la ligne attend alors l'écriture suivante, parfois la fin du tour suivant. Suivre un JSONL avec `fs.watch` sur le fichier + un filet de sécurité. |

---

## H6 — Détecter qu'une session tourne dans un terminal

### Question

Peut-on savoir, de façon fiable et sans heuristique, qu'une session (`sessionId`) est en ce moment ouverte
dans un processus Claude Code (terminal ou autre), avec son état ? Que se passe-t-il au lancement, à la
sortie (propre, Ctrl+C, signal, `kill -9`), après `/clear` ou `/resume`, et pour `-p`, le SDK, etc. ?

### Méthode

1. **Analyse statique du binaire** `~/.local/share/claude/versions/2.1.332` (JS embarqué, lisible) :
   enregistrement (`$Y`, écrit `<pid>.json`, suppression sur `process.on("exit")` et au nettoyage),
   mise à jour (`Tn` : relit, fusionne, réécrit en place), statut (`z3 = {running:"busy",
   requires_action:"waiting", idle:"idle"}`), test « session tenue par un autre processus » (`cBt`),
   classification (`ro` : background / desktop / vscode / tmux / terminal), balayage des orphelins (`zXn`).
   Les chaînes citées permettent de retrouver le code (`node` + `Buffer.indexOf`, cf. `bingrep` dans l'historique).
2. **Mesure dynamique** : `registre.mjs` scrute le dossier toutes les 50 ms (+ `fs.watch`), journalise
   apparitions, champs modifiés, disparitions, lectures déchirées, et la mort des pid (100 ms) ; `act.mjs`
   horodate chaque touche envoyée à la session tmux ; `ecran.mjs` capture l'écran toutes les 100 ms.
   Scénarios : session interactive complète, puis un lancement par mode de sortie, `--resume` simple et
   double, `claude -p`, `query()` du SDK (`sdk-registre.mjs`).

### Mesures brutes

**Contenu d'un enregistrement** (session interactive dans tmux) :

```json
{"pid":89271,"sessionId":"ee9bceb8-…","cwd":"/Users/utilisateur/wally-spike-sandboxes/h2","startedAt":1796062315651,
 "procStart":"Mon Nov 30 18:11:34 2026","version":"2.1.332","peerProtocol":1,"peerFeatures":[…],
 "kind":"interactive","entrypoint":"cli","pidDomain":"darwin","tmux":"wally-h2:@1.%1",
 "messagingSocketPath":"/tmp/cc-socks/89271.sock","name":"h2-4e","nameSource":"derived",
 "status":"idle","updatedAt":…,"statusUpdatedAt":…}
```

- `startedAt` = heure de l'**enregistrement** ; `procStart` = début du processus selon
  `LC_ALL=C TZ=UTC ps -o lstart= -p <pid>` (trimé) : c'est ce que le CLI compare pour écarter un pid recyclé.
- Champs facultatifs vus ou lus dans le code : `waitingFor`, `needs` (phrase lisible), `jobId` (session de fond),
  `parkedJobId` (session confiée à un job de fond), `spare` (processus de réserve sans session),
  `tmux` (`session:@fenêtre.%pane`), `bridgeSessionId`, `hostSessionId`, `agent`, `logPath`, `formerNames`.
- Pas de battement : `updatedAt` ne bouge qu'aux changements. **La fraîcheur ne prouve rien, seul le pid le fait.**
- Le dossier contient aussi `<pid>.<hash>.key` (secrets, jamais lus) et peut contenir `.fleetview-heartbeat` (vu dans le code).
- 0 lecture déchirée sur 52 lectures de fichiers juste créés ou réécrits (le CLI réécrit en place et prévoit
  pourtant une relecture après un court délai : `rejectTornLiveRecord`).

**Apparition du fichier** (délai depuis le lancement) :

| Lancement | Délai | Statut |
|---|---|---|
| 1ᵉʳ lancement dans un dossier neuf | **après les dialogues** (confiance, puis `.mcp.json` d'un dossier parent) : 144 ms après la dernière touche, rien avant | absent → `idle` +340 ms |
| Interactif, sans dialogue (×6) | 519 à 824 ms | absent → `idle` +172 à +239 ms |
| `claude -p` | 677 ms | absent → `busy` +33 ms |
| SDK `query()` (Node compris) | 1 024 ms | absent → `idle` +26 ms, puis `busy` |

Le `sessionId` est inscrit **avant** que le JSONL n'existe : le fichier de conversation n'est créé qu'au premier prompt.

**Sortie** :

| Mode | Fichier supprimé | Processus mort | Orphelin ? |
|---|---|---|---|
| `/exit` | +54 ms | ~0,6 à 0,8 s après l'action | non |
| Ctrl+C ×2 | +37 ms (après le 2ᵉ) | +817 ms | non |
| `kill -TERM` | +12 ms | +1 012 ms | non |
| `kill -HUP` (fenêtre fermée) | +12 ms | +969 ms | non |
| **`kill -9`** | **non** | +17 ms | **oui** : fichier présent, pid mort ; supprimé **10 s plus tard par un autre processus Claude Code** (balayage `[sessionRegistry] sweep` : supprime les `<pid>.json` dont le pid est mort et le `pidDomain` identique, journalise « Prior session exited uncleanly ») |

À la sortie propre, le fichier disparaît **avant** la mort du processus, et le CLI écrit encore deux ou
trois lignes dans le JSONL juste après (`cost-state`, `file-history-snapshot`, jusqu'à +114 ms).

**Statut** (12 prompts) :

| Événement | Mesure |
|---|---|
| Entrée (prompt, ou réponse à un dialogue) → `busy` | 54 à 118 ms (médiane ~90 ms) |
| Demande de permission (Write) → `waiting`, `waitingFor: "permission prompt"` | écrit **22 ms avant** que le dialogue soit dessiné |
| AskUserQuestion → `waiting`, `waitingFor: "input needed"` | écrit 27 ms avant le dialogue |
| Sélecteur `/resume` ouvert → `waiting`, `waitingFor: "dialog open"` | écrit 14 ms avant |
| Fin de tour → `idle` | écrit 24 à 92 ms **avant** la ligne « … for Ns · done » à l'écran |
| `statusUpdatedAt` → détection par l'observateur (fs.watch + 50 ms) | 8 à 45 ms |
| Agent de fond (outil Agent) | `busy` pendant **tout** le travail de l'agent (26,8 → 38,9 s), alors que le tour principal s'est terminé à 29,9 s |

Valeurs de `waitingFor` dans le code : catégorie *permission* = `permission prompt`, `sandbox request`,
`worker request`, `goal proposal` ; catégorie *question* = `input needed` ; `dialog open` = un menu est
ouvert (pas une demande de Claude).

**`sessionId` dans un même processus** :

| Action | Registre | JSONL |
|---|---|---|
| `/clear` | nouveau `sessionId` 62 ms après Entrée | **nouveau fichier créé aussitôt** (la commande `/clear` y est consignée) ; l'ancien reçoit une ligne `cost-state` |
| `/resume` (sélecteur) | `waiting` / `dialog open` pendant le choix, puis `sessionId` repris 109 ms après Entrée | le fichier **existant** de la session reprise est complété (pas de copie ni de fork) ; la session quittée reçoit `cost-state` |
| `/compact` | inchangé | même fichier, ligne `system/compact_boundary` puis le résumé : **pas de rotation** |
| `claude --resume <id>` | le `sessionId` repris est inscrit dès l'apparition | fichier existant complété |
| `claude -c` | vu sur une session réelle de Noah : nouveau pid, **même** `sessionId` que le processus précédent | — |
| **Deux processus `--resume` sur la même session** | **les deux enregistrements portent le même `sessionId`**, aucun avertissement | le prompt envoyé depuis le 2ᵉ processus est écrit **dans le même fichier** |

**Distinguer les origines** (`kind` × `entrypoint`) :

| Origine | `kind` | `entrypoint` | Vu |
|---|---|---|---|
| CLI interactif dans un terminal | `interactive` | `cli` (+ `tmux` si dans tmux) | ✅ |
| `claude -p` | `interactive` (!) | `sdk-cli` | ✅ |
| Agent SDK TypeScript (donc Wally lui-même) | `interactive` | `sdk-ts` | ✅ |
| Session de fond (job du démon du CLI, processus hébergé par `claude --bg-pty-host`) | `bg` (+ `jobId`) | `cli` | ✅ sur la machine de Noah |
| Session confiée à un job de fond | `interactive` + `parkedJobId` | `cli` | ✅ (à ignorer : le job tient la session) |
| Processus de réserve, sans session réelle | `bg` + `spare: true` | — | ✅ (à ignorer) |
| Claude Desktop / VS Code / autres | — | `claude-desktop`, `claude-desktop-3p`, `local-agent` / `claude-vscode` / `mcp`, `remote`, `ssh-remote`, `sdk-py`, `claude-in-teams`, `claude-code-github-action` | code seulement (non testé) |

`kind` vaut `interactive` par défaut et seulement `bg`, `daemon` ou `daemon-worker` sinon (variable
`CLAUDE_CODE_SESSION_KIND`) : **c'est `entrypoint` qui distingue le terminal du `-p` et du SDK.**

### Verdict H6 : 🟢 vert

La détection est fiable, sans heuristique, et aussi rapide que le terminal lui-même. Le seul trou
(`kill -9` ou crash) se ferme avec un test de vie du pid.

### La recette (code : `commun.mjs` → `sessionsTenues()`, essai : `node registre.mjs --une-fois`)

1. Surveiller `~/.claude/sessions/` (`fs.watch` sur le dossier + relecture complète toutes les 1 à 2 s).
   Ne lire que les noms `^\d+\.json$`.
2. `JSON.parse` ; en cas d'échec, relire après ~40 ms (réécriture en place).
3. Écarter `spare: true` et les enregistrements qui ont un `parkedJobId`.
4. **Vivant** = `process.kill(pid, 0)` ne lève pas `ESRCH` **et** `LC_ALL=C TZ=UTC ps -o lstart= -p <pid>`
   (trimé) est égal à `procStart`. Sinon : orphelin (pid mort) ou pid recyclé → ignorer.
5. Le `sessionId` de l'enregistrement vivant est la session tenue **maintenant** (il change sans changer de pid).
   Retrouver le JSONL par `sessionId` dans l'index (`~/.claude/projects/*/<sessionId>.jsonl`), pas par `cwd`.
6. Une session peut être tenue par **plusieurs** processus : garder une liste (le CLI classe les non
   interactifs d'abord, puis le `statusUpdatedAt` le plus récent).
7. Origine : `kind ≠ interactive` → arrière-plan ; `entrypoint` `cli` → terminal (`tmux` présent → tmux) ;
   `sdk-cli` → `claude -p` ; `sdk-ts`/`sdk-py` → une app SDK (Wally si le **ppid est le processus principal
   de Wally**) ; `claude-desktop*`/`local-agent` → Claude Desktop ; `claude-vscode` → VS Code.
8. Pastille : `busy` → en cours (agents de fond compris) ; `waiting` + catégorie *permission* ou *question*
   → **attend ta réponse** ; `waiting` + `dialog open` → menu ouvert au terminal ; `idle` → ouverte, au repos ;
   statut absent (les 0,2 à 0,3 premières secondes) → ouverte.

### Cas limites

- **`kill -9` / crash** : fichier orphelin, balayé par un autre processus Claude Code à un moment non maîtrisé
  (10 s ici ; sans autre session ouverte, il reste jusqu'au prochain lancement). Le test du point 4 suffit.
- **Pid recyclé** : couvert par `procStart`.
- **Session ouverte mais encore vide** : enregistrée avant son premier prompt, sans JSONL.
- **`/clear` et `/resume` dans le même processus** : le badge suit l'enregistrement, pas le pid.
- **Deux écrivains** : le CLI n'empêche pas deux processus d'ouvrir la même session ; leurs écritures se
  mélangent dans le même JSONL.
- **Les sessions pilotées par Wally apparaissent aussi** (`entrypoint: sdk-ts`) : les reconnaître (ppid ou
  `sessionId` que Wally pilote) pour ne pas leur coller le badge « dans le terminal ».
- **Format interne** (`peerProtocol: 1`, champs récents comme `status`/`waitingFor`) : coder défensivement
  (champ absent → « ouverte » ; `kind` inconnu → arrière-plan).
- **Claude Desktop** : non testé (on n'a pas lancé l'app de Noah) ; la classification vient du code du CLI.

### Conséquences pour la spec

- §7 : **H6 verte**. La piste « processus `claude` + cwd + fraîcheur du JSONL » du TODO est remplacée par le
  registre. La fraîcheur du JSONL ne sert plus qu'en secours, si un enregistrement n'a pas de `status`.
- §3 / §4 (pastilles) : on peut afficher pour une session du terminal les mêmes états que pour une session de
  l'app, y compris **« attend ta réponse (permission / question) »**, avec l'origine (terminal, tmux, fond,
  Desktop, VS Code, `-p`). La notification du bureau (92) peut se déclencher pour une session du terminal.
- §5 (verrou) : le CLI ne verrouille rien, **c'est à Wally de refuser** l'envoi et la reprise d'une session
  tenue par un processus vivant qui n'est pas le sien (`sessionsTenues()` avant chaque `resume` / envoi).

---

## H2 — Suivre en direct une session du terminal en lisant son JSONL

### Question

Délai entre l'action à l'écran et la ligne sur le disque, granularité (message entier ou streaming),
lignes partielles, ordre, ce qui est écrit pendant un outil et pendant une demande de permission,
sous-agents, fichiers créés à côté.

### Méthode

- **Analyse statique** : la file d'écriture du transcript (`enqueueWrite` → `scheduleDrain`) se vide
  **toutes les 100 ms** (`FLUSH_INTERVAL_MS=100`) ; chaque vidage concatène toutes les lignes en attente d'un
  fichier et les écrit en **un seul `appendFile`** (morceaux de 100 Mio max). Après un crash en pleine écriture,
  le prochain écrivain ajoute d'abord un `\n` (`sealTornTailOnNextAppend`) : une ligne illisible peut donc
  rester au milieu d'un fichier.
- **`suiveur-jsonl.mjs`** (le suiveur demandé) : chokidar 4 sur `~/.claude/projects/<slug>/` (récursif),
  lecture incrémentale par offset, fin sans `\n` gardée en tampon (événement « partiel »), troncature gérée,
  plus un canal de référence (stat toutes les 20 ms) pour mesurer chokidar. Il a tourné pendant toute la
  session interactive, avec `ecran.mjs` (écran toutes les 100 ms) et `act.mjs` (touches horodatées).
- Scénario (haiku, `--permission-mode default`) : texte long sans outil ; `sleep 8 && echo termine` ;
  Write (permission, attente de 24 s) ; AskUserQuestion (attente de 16 s) ; sous-agent (ls + sleep 4) ;
  `seq 1 60000` (sortie volumineuse) ; `/compact` ; `/clear` ; `/resume` ; `/exit`.
- **Observateurs de fichiers** : `bench-watch.mjs` (écrivain dans un autre processus, canaux indépendants) et
  `rejeu.mjs` (rejoue les mêmes octets, par les mêmes lots, au même rythme que la vraie session, sans modèle).

### Mesures brutes

**Création des fichiers** : le dossier projet, `memory/` et `<sessionId>.jsonl` naissent au **premier prompt**
(121 à 175 ms après Entrée), pas au lancement.

**Prompt → ligne `user` sur le disque** : 141 à 272 ms (médiane ~165 ms, 8 prompts).

**Granularité, le tour du texte long** (1 583 caractères, sans outil) :

| Heure | À l'écran | Dans le JSONL |
|---|---|---|
| 21,910 | Entrée | — |
| 22,069 → 30,705 | spinner « thinking » (compteur de tokens) | rien |
| 30,805 → 32,819 | le texte défile progressivement, puis « Worked for 10s · done » | rien |
| **32,905** | — | ligne `thinking` (bloc fini à 30,672, **gardé 2,2 s**) + ligne `text` entière + `turn_duration`, dans la même écriture |

Une ligne par bloc de contenu (`thinking`, `text`, `tool_use`), avec le même `message.id`, mais **tous les
blocs d'un message de l'assistant sont écrits ensemble, quand le message est fini**. Aucun streaming mot à mot.

**Premier affichage d'un texte à l'écran → ligne sur le disque** (10 réponses) : 1 à 130 ms pour les réponses
courtes ; **609 ms** quand le texte précède un `tool_use` dans le même message (attente de la fin du message) ;
**2 100 ms** pour le texte long (durée du défilement). Écart `timestamp` de la ligne → détection : médiane
121 ms (185 lignes sur 203 sous 250 ms).

**Pendant un outil, une permission, une question** :

| Situation | Ce qui est écrit |
|---|---|
| L'assistant appelle un outil | la ligne `tool_use` dès la fin du message, **avant l'exécution et avant toute décision de permission** (Write : `tool_use` sur le disque pendant que le dialogue s'affiche) |
| Bash `sleep 8` en cours | **rien pendant 9 s** ; `tool_result` 135 ms après la fin de la commande |
| Demande de permission affichée 24 s | **rien** ; `tool_result` ~260 ms après l'autorisation |
| AskUserQuestion affichée 16 s | **rien** ; la question et ses options sont déjà dans l'`input` du `tool_use` |
| Fin de tour | `system/turn_duration` sur le disque entre -28 et +87 ms autour du résumé « … for Ns · done » à l'écran |

**Écritures** : 85 écritures pour 362 lignes (médiane 3 lignes par écriture, max 24 ; plus grosse écriture
309 Ko). **0 ligne partielle**, 0 ligne illisible, 0 troncature (et 0 lecture partielle dans les bancs, lignes
de 300 Ko comprises). **Ordre** : sur 5 fichiers, chaque `parentUuid` désigne une ligne déjà écrite (163 lignes
avec parent, 0 référence en avant).

**Sous-agent** (l'outil Agent l'a lancé **en arrière-plan**, comportement par défaut en 2.1.332) :
- `<sessionId>/subagents/agent-<id>.meta.json` écrit de façon atomique (fichier `.tmp.*` puis renommage) au
  lancement, réécrit à la fin : `{"agentType":"general-purpose","description":…,"toolUseId":"toolu_…",
  "spawnDepth":1,"requestShape":"background","model":…,"finished":true}` (`toolUseId` et `spawnDepth` donnent
  l'imbrication) ;
- `agent-<id>.jsonl` écrit **en direct**, même cadence (6 écritures, 33 lignes en 9 s) ;
- le tour principal se termine 1,3 s après le lancement de l'agent ; à la fin de l'agent, le JSONL principal reçoit
  `queue-operation` (`enqueue` d'une `<task-notification>` avec task-id, tool-use-id, output-file, puis
  `dequeue`), un message `user` qui porte le résultat, puis la réponse finale.

**Fichiers créés à côté** : `<sessionId>/tool-results/<id>.txt` (sortie de `seq`, 349 Ko) écrit **avant** la
ligne `tool_result`, qui ne contient que `<persisted-output>` avec le chemin et un aperçu de 2 Ko ;
`memory/` dans le dossier projet ; hors du dossier projet : `~/.claude/file-history/<sessionId>/` (après le
Write), `~/.claude/session-env/<sessionId>/` ; dans le sandbox : `.claude/settings.local.json` (refus du MCP).

**Poids et types de lignes** : 1,06 Mo pour cette session de 8 prompts. Une quarantaine de types de lignes
(sous-types d'`attachment` compris), dont une dizaine seulement servent au chat. Les plus lourdes : `attachment/prompt_snapshot` (129 Ko), `api-request-shape`
(85 Ko), `api-request-blob` (prompt système de 56 Ko recopié à chaque début de session), `skill_listing` (60 Ko).
Utiles à Wally : `user`, `assistant` (`thinking`/`text`/`tool_use`), `tool_result`, `system/turn_duration`
(fin de tour), `system/compact_boundary`, `system/local_command`, `queue-operation` (agents de fond),
`ai-title` (`{"aiTitle":"Phares de Bretagne"}`), `last-prompt`, `permission-mode`, `cost-state`.

**Observateurs de fichiers** (délai écriture → détection) :

| Essai | chokidar 4 | `fs.watch(fichier)` | `fs.watch(dossier, récursif)` | stat 20 ms |
|---|---|---|---|---|
| Banc, écritures rapprochées (30 à 200 ms), ×2 | médiane 0,4 ms, mais **~5 % vues seulement à l'écriture suivante** (max 175 à 201 ms) | max 3,1 ms | médiane 11,6 ms, max 35 ms | max 20,5 ms |
| Banc, chokidar seul | 10 sur 150 en retard (max 45 ms) | — | — | — |
| Banc, pauses de 0,5 à 1,5 s | 0 sur 40 en retard | — | — | — |
| **Rejeu du motif réel** (67 lots), ×2 | **7 lots sur 67 en retard** (372 à 2 001 ms = à l'écriture suivante, pauses plafonnées à 2 s) | max 16 ms | — | max 22 ms |
| Session réelle | 23 écritures sur 85 vues d'abord par le stat, dont 14 sans signal chokidar ensuite (raté, ou signal absorbé pendant une lecture du suiveur : d'où le rejeu) ; la pire aurait attendu **61,8 s**, jusqu'au prompt suivant | — | — | — |

Les 8 lots ratés au rejeu avaient tous été écrits **1 à 10 ms après le lot précédent** du même fichier
(8 ratés sur 19 lots rapprochés, 0 sur 47 lots espacés de 30 ms ou plus). Cause probable : le filtre de
chokidar (*throttle* de 5 ms par fichier et comparaison atime/mtime, `esm/handler.js` l. 349-387). Le CLI écrit
justement souvent deux lots à quelques ms d'intervalle, notamment en fin de tour (message, puis `last-prompt`,
`ai-title`, `mode`…).

### Verdict H2 : 🟢 vert, au grain du message

Le direct est possible et assez rapide (~0,1 à 0,3 s derrière le terminal pour chaque message terminé),
l'ordre est garanti et les lignes arrivent entières. Les limites sont celles du format, pas du suivi :
- **pas de streaming mot à mot** : une longue réponse (et sa réflexion) apparaît d'un coup à la fin,
  avec un retard égal à la durée de son défilement dans le terminal ;
- **pas de sortie d'outil en direct** : entre `tool_use` et `tool_result`, le fichier est muet.

### Conséquences pour la spec et l'affichage live dans Wally

- §5 : « visible en direct, en lecture seule » se précise en **« message par message »**. Combiner le registre et le JSONL :
  - `busy` et dernière ligne `user`/`tool_result` → indicateur « Claude écrit dans le terminal… » (la réponse arrivera d'un bloc) ;
  - `tool_use` sans `tool_result` → carte d'outil « en cours » (sortie à la fin) ;
  - `waiting` → afficher en lecture seule la demande en attente, tirée de l'`input` du dernier `tool_use`
    (commande, fichier, question et options), avec « réponds dans le terminal ».
- §6 / phase 2 (`sessions/watcher`) : **ne pas suivre un JSONL avec les événements `change` de chokidar.**
  Utiliser `fs.watch` sur chaque fichier suivi (session ouverte et ses `subagents/*.jsonl`) avec un stat de
  secours toutes les ~1 s ; garder chokidar (ou `fs.watch` récursif) seulement pour **découvrir** les nouveaux
  fichiers et dossiers. Lecture par offset, fin incomplète gardée en tampon, ligne illisible ignorée.
- Phase 2 (`sessions/model`) : tolérer les types inconnus et ignorer les lignes lourdes de rejeu
  (`api-request*`, `prompt_snapshot`, `data-flow-records`…) ; titre = dernier `ai-title` ; fin de tour =
  `turn_duration` ; agents de fond = `queue-operation` + `subagents/*.meta.json` (`toolUseId`, `spawnDepth`) ;
  sorties tronquées = `tool-results/`. Un fichier pèse vite 1 Mo : l'index ne doit pas tout parser (tâche
  « scan complet » de la phase 0).
- Continuer à lire le fichier ~2 s après la disparition du processus qui le tient (lignes écrites à la sortie).
- Pour l'agent de H1 et la spec : `/clear` crée un **nouveau** fichier, `/resume` et `--resume` complètent
  l'**existant**, `/compact` reste dans le même fichier.

---

## Fichiers du spike

| Fichier | Rôle |
|---|---|
| `commun.mjs` | horloge, journaux, lecture tolérante du registre, test de vie (`procStart`), **`sessionsTenues()` = la recette H6** |
| `registre.mjs` | observateur du registre (`--une-fois` : applique la recette et affiche les sessions tenues) |
| `suiveur-jsonl.mjs` | **le suiveur JSONL** (chokidar + stat 20 ms, offset, tampon de fin de ligne) |
| `ecran.mjs`, `act.mjs`, `lancer.sh` | capture d'écran tmux, envoi de touches horodatées, lancement de claude dans tmux depuis l'environnement propre |
| `sdk-registre.mjs` | une session SDK apparaît-elle dans le registre ? |
| `bench-watch.mjs`, `rejeu.mjs` | délais des observateurs de fichiers (banc synthétique, rejeu du motif réel) |
| `analyse.mjs` | croise les journaux → `journal/analyse.md` |
| `journal/` | journaux bruts (NDJSON), sorties console, résultats des bancs |

Reproduire : lancer `registre.mjs`, `suiveur-jsonl.mjs` et `ecran.mjs` en fond depuis ce dossier, puis
`./lancer.sh wally-h2 --permission-mode default` et piloter avec `node act.mjs <étiquette> --texte "…" --entree`.
Tout processus claude passe par `../clean-env.sh` (déjà fait par `lancer.sh`).

Effets de bord laissés : le sandbox `~/wally-spike-sandboxes/h2/` (dossier approuvé dans la config du CLI),
5 sessions dans `~/.claude/projects/-Users-utilisateur-wally-spike-sandboxes-h2/`, `file-history` et `session-env`
de la session principale. Aucun processus ne tourne, aucun fichier orphelin dans `~/.claude/sessions/`.
