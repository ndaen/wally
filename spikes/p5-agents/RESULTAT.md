# Spike phase 5, tâche 1 : mesures et séquences réelles des sous-agents

> 1er déc. 2026. SDK 0.3.332, CLI 2.1.333, modèle haiku, `permissionMode: 'default'` avec un
> `canUseTool` qui autorise tout, `CLAUDE_CONFIG_DIR` temporaire, lancement via `../clean-env.sh`.
> Enregistreur : `spikes/p4-runner/record.mjs` (scénarios `agents` et `arret`), réduction :
> `reduce.mjs`, copie de la session : `copy-session.mjs`, mesure de relecture : `m2-relecture.ts`.
> Journaux bruts : hors dépôt, dans un dossier temporaire de la session (non conservés).

## Verdict

| | Verdict | En bref |
|---|---|---|
| **M1** délai flux → fichier | **VERT** | p50 114 ms, p95 138 ms, max 139 ms (seuil : p95 < 1 s). Le fichier arrive toujours APRÈS le flux (jamais avant). |
| **M2** coût de relecture | **ORANGE** | Sessions ordinaires : 1 à 50 ms, boucle sans retard. Une session monstre (33 Mo + 87 Mo de sous-agents, 11 agents) dépasse les deux seuils (224 ms, p99 boucle 82 ms) : cache des sous-agents à faire en tâche 2. |
| **M3** arrêts | **VERT** | `stopTask` (Bash, agent), `interrupt()` sur un agent au premier plan et `close()` confirmés. `interrupt()` tue l'agent de premier plan mais ne le marque pas `stoppedByUser`. |

**Décision B confirmée** (contenu des agents lu dans `subagents/*.jsonl`, flux SDK réservé aux
`task_*`, `background_tasks_changed` et `stopTask`). Le repli « A minimal » n'est pas nécessaire. Condition :
cache des sous-agents par fichier en tâche 2.

## Consommation (quota)

6 sessions haiku, 17 tours utilisateur. `total_cost_usd` est cumulatif par session : la dernière valeur de
chaque session donne 0,0099 + 0,0064 + 0,0062 + 0,0035 + 0,0061 + 0,0069 = **environ 0,039 $** (la somme brute de tous les
`result`, qui compte plusieurs fois les mêmes tours, donnerait environ 0,1 $).

| Essai | Sessions | Tours (prompts / `result`) | Pourquoi |
|---|---|---|---|
| `agents` 1 | 1 | 1 / 2 | B n'a pas lancé d'agent de niveau 2 (il a exécuté `echo beta` lui-même) |
| `agents` 2 (retenu) | 1 | 1 / 2 | prompt de B imposé mot pour mot : niveau 2 obtenu |
| `arret` 1 | 1 | 3 / 5 | l'agent « de premier plan » est parti en arrière-plan (`run_in_background` omis) |
| `arret` 2 | 1 | 3 / 4 | idem ; en plus les `ticks-*` d'un essai précédent n'étaient pas effacés, mesure faussée |
| `arret` 3 | 1 | 3 / 5 | idem (`run_in_background` omis) |
| `arret` 4 (retenu, tour de correction) | 1 | 3 / 4 | Bash de fond d'abord, puis Agent avec `run_in_background: false` explicite : agent bien au premier plan |

## M1 : délai flux → fichier, par `uuid` de sous-agent

**Méthode.** `record.mjs` journalise l'heure de réception (`Date.now()`) de chaque message SDK
portant `parent_tool_use_id` et un `uuid` (type `sub`), et un guetteur (`fs.watch` récursif + sondage
50 ms sur le JSONL principal, `subagents/*.jsonl` et `*.meta.json`) note la première heure où chaque
`uuid` apparaît dans un `agent-*.jsonl` (type `uuid-file`) et chaque changement de taille (type `write`).
Seuls les messages `assistant`/`user` sont comparés (les `tool_progress` ne sont pas écrits).

| Session | uuid appariés | p50 | p95 | max | min | fichier avant flux |
|---|---|---|---|---|---|---|
| `agents` | 16 / 16 | 114 ms | 128 ms | 129 ms | 85 ms | 0 |
| `arret` (essai 4, retenu) | 8 / 8 | 129 ms | 139 ms | 139 ms | 101 ms | 0 |
| **Total** | **24 / 24** | **114 ms** | **138 ms** | **139 ms** | 85 ms | 0 |

- Tous les uuid du flux se retrouvent dans un fichier (aucun message de sous-agent perdu).
- Le délai est quasi constant (~100 à 130 ms) : c'est le CLI qui vide son tampon d'écriture ~100 ms après
  l'émission, plus la granularité de 50 ms de mon sondage. Ce n'est pas un retard qui s'accumule.
- Ajouter la chaîne de l'app : fenêtre de 100 ms de `ConversationWatcher` + relecture (M2) + IPC.
  Pour une session ordinaire, bout en bout < 400 ms, très loin du seuil de 1 s.
- Échantillon petit (24 uuid, tâches très courtes pour économiser le quota) ; le p95 est une
  indication, pas une garantie statistique. L'absence totale de valeur négative et le palier stable
  sont les vrais signaux.

## M2 : coût de relecture

**Méthode.** `m2-relecture.ts` reproduit la séquence de `SessionService.getConversation`
(`Promise.all([getSessionMessages(id, {dir, includeSystemMessages: true}), readSubagents(sessionDir)])` puis
`buildConversation`), avec le vrai code de `src/main/sessions/` (bundlé par rolldown : `./node_modules/.bin/rolldown spikes/p5-agents/m2-relecture.ts --format esm --platform node --external @anthropic-ai/claude-agent-sdk --file <dir>/m2.mjs`, `<dir>` devant résoudre `node_modules` ; lancé ensuite par `node <dir>/m2.mjs <configDir> <sessionId> <runs> [secondes débit]`). Les vraies sessions
sont copiées en lecture seule dans un `CLAUDE_CONFIG_DIR` temporaire ; aucun contenu n'est stocké ou
affiché, seulement des temps. 7 relectures par session (la première est « froide »).

| Session | Fichier principal | Sous-agents | Messages relus | Relecture p50 | max | dont SDK seul | dont `readSubagents` seul |
|---|---|---|---|---|---|---|---|
| fixture `agentsMulti` | 126 Ko | 4 agents, 0,3 Mo | 14 | 1 ms | 4 ms | 1 ms | 1 ms |
| (a) la plus longue (38,8 Mo) | 37 Mo | aucun | 7 | 44 ms | 59 ms | 42 ms | 0 ms |
| 17,5 Mo | 17 Mo | 1 agent (2 Mo) | 64 | 24 ms | 34 ms | — | — |
| 14,4 Mo | 14 Mo | 3 agents (1,3 Mo) | 119 | 23 ms | 38 ms | — | — |
| la plus longue AVEC sous-agents | 33 Mo | **11 agents, 87 Mo** | 388 | **224 ms** | 241 ms | 56 ms | **169 ms** |

- `getSessionMessages` ne charge que la branche courante (7 messages pour 38,8 Mo : l'historique avant une
  compaction est ignoré) : son coût suit le nombre de messages relus, pas la taille du fichier.
- Le coût qui dépasse les 150 ms vient de `readSubagents` : il relit et parse TOUS les agents à chaque
  relecture (169 ms pour 87 Mo). `buildConversation` ne coûte presque rien (0 à 4 ms).

**Rythme du watcher.** Simulation de `ConversationWatcher` (fenêtre fixe de 100 ms, un seul signal par
fenêtre) sur les écritures enregistrées de chaque session :

| Session | Écritures | Durée | Relectures provoquées | Moyenne | Max sur 1 s | Agents simultanés (max) |
|---|---|---|---|---|---|---|
| `agents` | 34 | 21,5 s | 19 | 0,89 /s | 3 /s | 2 agents (+ le fil principal) |
| `arret` (essai 4) | 27 | 41,4 s | 18 | 0,43 /s | 3 /s | 1 |

Les tâches étaient très courtes (un `echo`) : ces débits sont un plancher. Le plafond théorique du
watcher est 10 relectures/s. Pour « 3 agents actifs » j'ai donc testé le rythme mesuré (3/s, un agent
qui écrit en continu) et le plafond (10/s).

**Retard de boucle** (`monitorEventLoopDelay`, résolution 10 ms : la base à vide est ≈ 11 ms, ce n'est pas
du retard). Relectures enchaînées 15 s, une à la fois (comme `reloadWatched`) :

| Session | Rythme demandé | Relectures faites | p50 relecture | Retard boucle p99 | max |
|---|---|---|---|---|---|
| (a) 38,8 Mo | 3 /s | 46 (3,07/s) | 74 ms | 11,8 ms | 14 ms |
| (a) 38,8 Mo | 10 /s | 151 (10,07/s) | 48 ms | 11,4 ms | 12 ms |
| fixture | 10 /s | 101 (10,1/s) | 5 ms | 11,5 ms | 12 ms |
| avec 87 Mo de sous-agents | 3 /s | 46 | 235 ms | **85 ms** | 94 ms |
| avec 87 Mo de sous-agents | 10 /s | 68 (4,5/s, saturé) | 221 ms | **82 ms** | 89 ms |

**Conclusion.** Seuils respectés (relecture < 150 ms, p99 boucle < 50 ms) pour toute session sans sous-agents
énormes, y compris la plus longue de la machine. Dépassés pour la session à 87 Mo de sous-agents (les
sous-agents seuls pèsent 169 ms et bloquent la boucle ~85 ms). **Le cache des sous-agents est donc à faire
en tâche 2** : un cache par chemin, clé `taille + mtime`, qui réutilise la transcription parsée d'un agent
inchangé. Un seul agent grossit à la fois en général : ne relire que celui-là. Ses lignes ne sont que
ajoutées : relire seulement à partir de l'ancien offset serait un gain supplémentaire, mais non nécessaire
(un agent de 8 Mo se relit en ~15 ms). Un cache bien fait ramène cette session monstre à ~60 ms + 15 ms.

**Avec cache (tâche 2)** : `SubagentCache` (par chemin, clé taille + mtimeMs, réutilise entrées et meta), mesuré avec `CACHE=1` sur la même session (33 Mo + 87 Mo, 11 agents, copie jetable supprimée) : relecture chaude p50 **57-86 ms** (dont SDK ~55 ms, `readSubagents` 0 ms ; sans cache 221-237 ms), boucle à 3 /s : retard de boucle p99 **12,3 ms** (84 ms sans cache), à 10 /s : 151 relectures (10,07 /s, plus de saturation), p99 **14 ms** (base à vide ≈ 11 ms). Seuils (< 150 ms, p99 < 50 ms) respectés ; la 1re relecture (froide) reste ~245 ms.

## M3 : arrêts (ce que H5 n'avait pas mesuré)

Scénario `arret` (3 temps, une session). Tous les chiffres viennent de `arret.raw.jsonl`.

**(1) `stopTask(<task_id d'un agent de fond>)` dès 3 lignes dans `ticks-a`.**
- En 8 à 9 ms : `task_updated {status: 'killed', end_time}`, `task_notification {status: 'stopped'}` (summary = description de la
  tâche), `background_tasks_changed []`, puis l'appel rend `undefined`.
- Le fichier de l'agent reçoit un `tool_result` puis « [Request interrupted by user for tool use] » ;
  `.meta.json` : `stoppedByUser: true`, sans `finished`.
- Le CLI relance seul un tour (nouveau `system/init`, le modèle commente l'arrêt), 2 s plus tard `result` puis `idle`.
- `ticks-a` : 3 lignes avant, 3 lignes 4 s après ; aucun processus de la boucle ne survit.

**(2) Bash de fond + agent au PREMIER PLAN, puis `interrupt()` et `stopTask(<task_id du Bash>)`.**
Prompt : Bash `run_in_background: true` d'abord, puis Agent avec `run_in_background: false` écrit explicitement
(le modèle a bien passé `true` puis `false` : `tool_use` Bash `rib=true`, Agent `rib=false`). `task_started` de l'agent :
`is_backgrounded: false` ; `requestShape: "foreground"`. `interrupt()` est appelé 3,4 s plus tard, alors que la boucle de
l'agent (`ticks-c`, 2 lignes) tourne et que son Bash attend une permission accordée.
- `interrupt()` rend `{still_queued: []}` en 8 ms. Puis, en ordre : `tool_result` de l'Agent dans le fil principal,
  `task_updated {status: 'killed'}` + `task_notification {status: 'stopped'}` de l'AGENT (donc `interrupt()` tue l'agent de
  premier plan), `user` « [Request interrupted by user for tool use] » (dernière ligne du fichier de l'agent aussi).
- `stopTask(Bash)` (appelé juste après) : `task_updated {killed}`, `task_notification {stopped}`, `background_tasks_changed []`
  en 15 à 16 ms depuis l'appel, qui rend `undefined`. L'appel part à 7152 ms, avant les événements « agent tué »
  (7161-7164 ms) causés par `interrupt()` : dans `arret.json` ils suivent donc l'étape `stopTask`, et le rejeu
  de la tâche 3 doit se synchroniser sur `stopTask` à cet endroit (un test qui n'appelle que `interrupt()` resterait bloqué).
- Le tour se termine par `result/error_during_execution` puis `idle`, **sans tour relancé** (rien d'autre n'arrive).
- `ticks-c` figé à 2 lignes, `ticks-b` figé à 4 lignes sur 8 s, aucun processus ne survit.
- `.meta.json` de l'agent tué par `interrupt()` : `requestShape: "foreground"`, **ni `finished` ni `stoppedByUser`** (alors
  qu'un `stopTask` d'agent met `stoppedByUser: true`). L'état « arrêté » d'un agent de premier plan interrompu ne se lit donc que dans
  le flux (`task_updated killed`, notification `stopped`) ou dans la dernière ligne du fichier.
- Fixture : `arret.json` rejoue ce temps (`interrupt`, `stopTask` du Bash).

**(3) Agent de fond, puis `close()`.**
- Aucun message après l'appel `close()` (0 message entre `call-start close` et `end`) ; `end` arrive 2,0 s plus tard (le SDK attend la sortie du CLI).
- Lignes de `ticks-d` : 2 au moment de `close()`, **4 au `end`** (2 s plus tard), 4 encore 6 s après le `end` ; `pgrep` vide à la fin
  (aucune intervention de ma part). Dans l'essai précédent (non retenu) on a vu 2 au `close()`, 3 au `end`, puis **4 une fois le
  `end` passé** : la boucle d'un agent peut donc encore écrire après le `end` d'un `close()`. « Figé » et « processus disparus » ne se
  constatent qu'après un délai (≥ 6 s) : à prendre en compte dans le test réel de la tâche 7.
- Instantané des `.meta.json` après `close()` : l'agent en cours n'a NI `finished` NI `stoppedByUser` (comme H5) ; l'agent arrêté en (1) a
  `stoppedByUser`, l'agent de (2) n'a ni l'un ni l'autre. Un agent tué par `close()` ne se distingue d'un agent en cours que par le registre
  vivant : conforme à la décision du plan (`finish()` puis fichiers).

**Autres observations utiles pour les tâches 2 et 3.**
- **Règle : un `run_in_background` omis veut dire « de fond » pour ce CLI.** Trois essais où le modèle a appelé l'Agent sans
  `run_in_background` ont tous donné `task_started.is_backgrounded: true` (avant même le Bash de fond du même tour) ; avec `false` écrit
  explicitement, l'agent est au premier plan. Le statut de fond se lit dans `task_started.is_backgrounded` ou `meta.requestShape`,
  JAMAIS dans `input.run_in_background === true`. **Pour la tâche 4** : `src/renderer/src/chat/tools/AgentCard.tsx:69` et
  `src/renderer/src/chat/tools/cards.tsx:290` testent justement l'input ; à corriger alors (non modifié ici).
- Séquence réelle de l'agent au premier plan (A, B, B2) : `task_started` → `user` (prompt, `parent_tool_use_id`) →
  `task_progress` par outil → messages du sous-agent → `task_updated {completed}` → `task_notification {completed}` → `tool_result`
  de l'Agent dans le fil principal. Pas de `background_tasks_changed` pour un agent au premier plan.
- Agent de fond : `background_tasks_changed [agent]` PUIS `task_started {is_backgrounded: true}` (même ms), `tool_result`
  « async launched » aussitôt. **L'ordre des messages du sous-agent par rapport au `result` varie** : dans `agents`, l'agent de fond
  envoie tout (messages, `task_updated`, `task_notification`, `background_tasks_changed []`) AVANT le premier `result` ;
  dans `arret` c'est l'inverse (le `result` « LANCÉ » arrive d'abord, le sous-agent travaille après). Dans les deux cas : nouveau `init`,
  texte, dernier `result`, `idle`. **Le réducteur de la tâche 3 ne doit pas dépendre de cet ordre.**
- Le `task_id` d'un Bash lancé par un agent (`local_bash`, `parent_task_id` = l'agent, `is_backgrounded: false`) apparaît après ~2 à 4 s
  et se termine par sa propre `task_notification` avant celle de l'agent.
- Un `idle` isolé ne dit pas « fini » (confirmé) : fin réelle = `idle` stable 3 s ET `tasks` vide ; pour `agents`, 2 `result`.
- Haiku n'a pas lancé l'agent de niveau 2 sans consigne mot pour mot (B a exécuté Bash lui-même) : la fixture `agents.json` impose le prompt.

## Fichiers produits

- `tests/fixtures/runner/agents.json` (445 étapes) : 2 agents parallèles + niveau 2 + agent de fond, 2 `result`.
- `tests/fixtures/runner/arret.json` (432 étapes) : `interrupt` sur un agent au premier plan (+ `stopTask` du Bash), `stopTask` d'un agent de fond, `close`.
  Les trois temps sont joués dans cet ordre : (2) Bash + agent de premier plan, (1) agent de fond arrêté, (3) agent de fond puis `close`.
- `tests/fixtures/claude-home/…/9f9a4d05-e6c9-42c0-90b6-0d3205c435ab.jsonl` + `subagents/` (4 agents) et
  `tests/fixtures/messages/agents-multi.json` ; clé `agentsMulti` dans `tests/fixtures/sessions.ts`.
- Chaque `agent-*.jsonl` de la fixture garde les lignes `attachment:*` (dont `prompt_snapshot`, ~58 Ko, prompt système du CLI,
  sans CLAUDE.md : le dossier de config et le projet étaient vierges), comme les sessions de la phase 1 ; seules les lignes `api-request*` sont retirées.
