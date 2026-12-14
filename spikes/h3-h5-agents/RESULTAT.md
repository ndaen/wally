# Spike H3 / H5 : sous-agents en direct, et arrêt réel

> 30 nov. 2026. SDK `@anthropic-ai/claude-agent-sdk` 0.3.332, CLI embarqué 2.1.332.
> Modèles : `claude-sonnet-5-5` pour H3 et pour H5 jusqu'à `stopTask`, puis `claude-haiku-5-5`
> (`abort`, Bash de fond + `close`) après la consigne d'économie de quota. Haiku a suivi les
> consignes d'agents sans problème. Coût estimé : environ 0,65 $ pour 17 sessions.
> Conditions : `cwd` = `~/wally-spike-sandboxes/h3/`, `settingSources: []` (ni hooks ni
> plugins de Noah, pour un arbre de processus lisible), `permissionMode: 'bypassPermissions'`
> (sandbox jetable), lancement via `../clean-env.sh node <script>`.

## Verdicts

| | Verdict | En bref |
|---|---|---|
| **H3** | **VERT** | Avec `forwardSubagentText: true`, tout le fil d'un sous-agent arrive en direct, avec `parent_tool_use_id` : prompt, texte, thinking, tool_use, tool_result. Les agents de fond continuent d'émettre après la fin du tour. L'imbrication marche (3 niveaux testés) et l'arbre se reconstruit à partir du flux seul. On retrouve les mêmes ids et les mêmes `uuid` dans `subagents/*.jsonl`. Restent deux trous mineurs et un piège côté historique (voir plus bas). |
| **H5** | **VERT** | `interrupt()` (par défaut), `stopTask()`, `abort()` et `close()` arrêtent vraiment les processus. L'écriture s'arrête aussitôt (une seule ligne de plus pour `abort`/`close`) et aucun processus ne survit sur 8 mesures. **Point à décider** : le comportement de Stop dépend de l'option `perTaskStopAffordance`. |

---

## H3 : sous-agents en direct

### Question

Que reçoit-on d'un sous-agent (outil `Agent`/`Task`) selon `forwardSubagentText` et
`includePartialMessages` ? Est-ce que ça arrive pendant qu'il travaille ? Un sous-agent
peut-il en lancer un autre, et comment chaque niveau est-il rattaché ? Que donnent les agents
de fond ? Qu'est-ce que l'historique (`listSubagents`, `getSubagentMessages`, fichiers) ajoute
ou retire, et peut-on recoller le direct et l'historique ?

### Méthode

| Script | Scénario |
|---|---|
| `h3-stream.mjs fwd=0\|1 part=0\|1 [think=1]` | Un sous-agent general-purpose au premier plan : une phrase, `sleep 4 && date`, un Read, une réponse. 4 combinaisons d'options, plus 2 avec thinking visible (`thinking: {type:'adaptive', display:'summarized'}`, effort high, petit calcul à raisonner). |
| `h3-nested.mjs` | Agent → agent → agent (3 niveaux, premier plan), `forwardSubagentText: true`. |
| `h3-background.mjs mode=stream\|string [sse=1]` | Un agent de fond (5 × `sleep 5 && date`), `agentProgressSummaries: true`. Entrée streaming gardée ouverte, ou prompt chaîne ; `sse=1` ajoute `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1`. |
| `h3-history.mjs <session> <journal>` | `listSubagents`, `getSubagentMessages`, fichiers `.jsonl` + `.meta.json` et `getSessionMessages`, comparés au journal du direct, uuid par uuid. Sorties : `logs/history-*.md`. |
| `h3-parallel-check.mjs` | Vérifie si `getSessionMessages` perd des messages (relecture seule, aucun appel au modèle). |
| `h5-stop.mjs bgbash-close` | Bash de fond (`run_in_background: true`) lancé par le fil principal. |

Chaque message du SDK est journalisé dans `logs/*.jsonl`, horodaté en ms depuis le départ, sous
forme abrégée : types de blocs, ids, 120 premiers caractères.

### Mesures brutes

**a) Sous-agent au premier plan.** Messages portant `parent_tool_use_id` = id de l'appel Agent.
Les instants sont en secondes ; la dernière colonne donne l'arrivée du `tool_result` de l'Agent
dans le fil principal.

| Variante | prompt (user) | texte | thinking | tool_use | tool_result | stream_event du sous-agent | fin de l'Agent |
|---|---|---|---|---|---|---|---|
| fwd=false, partial=false | 1 à 3,6 | — | — | 2 de 5,5 à 6,0 | 2 de 6,0 à 10,3 | — | 12,1 |
| fwd=true, partial=false | 1 à 3,4 | 2 de 4,6 à 11,1 | — | 2 de 5,0 à 5,5 | 2 de 5,5 à 10,1 | — | 11,2 |
| fwd=false, partial=true | 1 | — | — | 2 | 2 | **0** (36 sur le fil principal) | 13,4 |
| fwd=true, partial=true | 1 | 2 de 5,0 à 13,8 | — | 2 | 2 | **0** (36 sur le fil principal) | 13,9 |
| fwd=true + thinking résumé | 1 | 2 | 1 à 7,1 (215 car.) | 2 | 2 | 0 (44 sur le fil principal) | 14,0 |
| fwd=false + thinking résumé | 1 | — | — | 2 | 2 | — | 14,8 |

- Tout arrive **au fil de l'eau**, avant le retour de l'Agent ; le `sleep 4` se voit dans les écarts.
  La granularité est **le bloc** : un message `assistant` par bloc (texte, puis tool_use, avec le
  même `message.id`). Il n'y a **jamais** de `stream_event` (token par token) pour un sous-agent.
- Sans `display: 'summarized'`, le modèle n'expose pas de thinking : les blocs arrivent vides
  (`len 0`) ou ne viennent pas du tout.
- Ce qu'on reçoit même sans aucune option :
  - `task_started` (`task_type: local_agent`, `task_id`, `tool_use_id`, `spawn_depth`, `is_backgrounded`, `prompt`, `subagent_type`, `description`) ;
  - un `task_progress` par appel d'outil (`description` « Running … », `last_tool_name`, `usage`) ;
  - `task_updated {status: completed}` ;
  - `task_notification {status, summary, output_file, usage}`, où **summary = le texte final du sous-agent** ;
  - enfin le `tool_result` de l'Agent, avec un `tool_use_result` structuré (`status`, `agentId`, `totalToolUseCount`, `totalDurationMs`, `totalTokens`, `content`).
- Un Bash qui dure plus de 4 s environ devient lui aussi une tâche : `task_started {local_bash, parent_task_id: <agent>, is_backgrounded: false}`, puis `task_notification`.
- Le message `tool_progress` (heartbeat d'un Bash long) a pour `parent_tool_use_id` l'id de l'outil lui-même. Il faut l'écarter quand on construit l'arbre.
- `init` liste l'outil sous le nom `Task`, mais le modèle l'appelle `Agent` : accepter les deux.

**b) Imbrication** (`logs/h3-nested.jsonl`). Réponse finale : « FIN NIVEAU1 NIVEAU2 NIVEAU3 19:07:07 ».

```
Arbre reconstruit à partir de parent_tool_use_id SEUL :
- main
  - toolu_01ChNC… « Niveau 1 »  agent_id=ac2073c8…   task_started: spawn_depth 1
    - toolu_01XaAz… « Niveau 2 »  agent_id=a55e46c2…   spawn_depth 2, parent_task_id=ac2073c8…
      - toolu_01SUoU… « Niveau 3 »  agent_id=aee6cc98…   spawn_depth 3, parent_task_id=a55e46c2…
          (Bash local_bash bfwge5khl, parent_task_id=aee6cc98…)
```

- Le `parent_tool_use_id` d'un message du petit-enfant pointe vers le `tool_use` Agent émis par
  son **parent direct** (niveau 2). Ce `tool_use` est lui-même un message dont le
  `parent_tool_use_id` pointe vers l'appel du niveau 1. Il ne pointe jamais vers la racine.
- Tout arrive en direct : les messages du niveau 3 entre 9,1 et 15,9 s, avant le retour du niveau 2
  (15,9 s) puis du niveau 1 (18,8 s).

**c) Agents de fond** (`logs/h3-background-stream-sse.jsonl` : entrée streaming et `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1`)

| t (s) | Événement |
|---|---|
| 0,9 | `session_state_changed: running` |
| 3,3 | `background_tasks_changed` [agent], puis `task_started {is_backgrounded: true}`. Le tool_result vaut « Async agent launched successfully » (`tool_use_result.status: async_launched`, `outputFile`). |
| 4,5 | **`result` du tour (« LANCÉ »)**, sans `idle` |
| 5,1 → 39,4 | 16 messages du sous-agent (texte « Étape N », tool_use, tool_result), **tous après le `result`**, au fil de l'eau. Un `task_progress` par outil (5,3 / 13,0 / 19,5 / 26,3 / 32,9 s), plus un avec `summary` à 34,9 s (`agentProgressSummaries`). |
| 39,5 | `task_notification {completed, summary: "FOND 19:13:17 …", output_file}`, puis `background_tasks_changed []` |
| 39,6 | nouveau `system/init` : le CLI **relance seul un tour principal** pour traiter la notification |
| 41,5 | 2e `result`, puis `session_state_changed: idle` |

- **Sans la variable d'environnement, aucun `session_state_changed` n'arrive.** Mon chien de garde
  l'attendait, d'où un arrêt à 240 s ; les données avant cet arrêt restent valables (`logs/h3-background-stream.jsonl`).
- En prompt chaîne (`mode=string`), le déroulé est le même : 1er `result` à 4,3 s, sous-agent
  jusqu'à 38,9 s, tour de relance, 2e `result` à 40,3 s, puis le processus sort. Le SDK ferme
  stdin dès le 1er `result`, mais le CLI attend quand même la fin de l'agent de fond.
  **Une requête ne produit donc pas forcément un seul `result`.**
- Le prompt initial d'un agent de fond **n'est pas émis** dans le flux (il l'est pour un agent au
  premier plan). On le trouve dans `task_started.prompt` et dans le fichier.
- Bash de fond lancé par le fil principal (`logs/h5-bgbash-close.jsonl`) :
  - `task_started {local_bash, is_backgrounded: true}` et `background_tasks_changed` ;
  - un tool_result « Command running in background with ID … Output is being written to … » ;
  - **aucune sortie en direct**, ni task_progress ni message : il n'y a que le fichier de sortie ;
  - **`idle` arrive alors que le Bash tourne encore**, alors qu'avec un agent de fond l'état reste `running`.

**d) Direct et historique** (`logs/history-*.md`)

| Session | Agents | uuid communs | Seulement en direct | Seulement dans l'historique |
|---|---|---|---|---|
| imbrication | 3 | 12 sur 12 | 0 | 0 |
| agent de fond | 1 | 16 | 0 | 1 (le prompt initial, absent du flux) |
| thinking, fwd=true | 1 | 6 | **2** (tool_use Read et son résultat, lancés en parallèle) | 0 |
| fwd=false | 1 | 3 | **2** (idem) | 2 (les 2 textes non transmis) |

- **Les ids concordent partout** :
  - `agent_id` (présent sur chaque message du sous-agent) = `task_id` des événements = `toolUseResult.agentId` du fichier principal = nom du fichier `subagents/agent-<id>.jsonl` ;
  - `tool_use_id` = `toolUseId` du `.meta.json` ;
  - `parent_task_id` = `parentAgentId` ;
  - `spawn_depth` = `spawnDepth`.

  Les `uuid` des messages sont identiques en direct et dans le fichier. Tous les fichiers de
  sous-agents sont dans le même dossier `subagents/`, quel que soit leur niveau.
- Le `.meta.json` contient `{agentType, description, toolUseId, parentAgentId?, spawnDepth, requestShape: "foreground"|"background", model, finished: true}`.
  - Agent arrêté par `interrupt` ou `stopTask` : `stoppedByUser: true`, et la dernière ligne est « [Request interrupted by user for tool use] ».
  - Processus tué (`abort`, `close`) : **ni `finished` ni `stoppedByUser`**. On ne peut pas le distinguer d'un agent en cours.
- Le `output_file` d'un agent est un lien symbolique : `/private/tmp/claude-501/<slug>/<session>/tasks/<agentId>.output` → `subagents/agent-<id>.jsonl`.
- Le fichier principal n'a aucune ligne `isSidechain`. La fin d'un agent de fond y figure comme un
  message `user` portant `origin: {kind: "task-notification"}` et `turnOrigin: "task_notification"`,
  dont le contenu est `<task-notification><task-id>…<tool-use-id>…<status>…<result>…`. S'y ajoute
  une ligne `queue-operation`. La note du CLI précise : « the same task-id may notify more than once »,
  car un agent peut être relancé avec le même `task_id` et un nouveau `run_id`.
- Le JSONL d'un sous-agent contient aussi des lignes `attachment:*` et `api-request*`, qui ne passent
  pas dans le flux. L'affichage n'en a pas besoin.
- **Piège : `getSubagentMessages()` perd les appels d'outils parallèles.**
  - Deux `tool_use` d'un même message API forment une fourche dans la chaîne `parentUuid` : le 2e a pour parent le 1er, et chaque résultat a pour parent son appel.
  - La fonction (`CMe` dans `sdk.mjs`) remonte la chaîne linéairement depuis la dernière ligne et ne suit qu'une branche.
  - `getSessionMessages()` utilise un autre constructeur (`ap`/`JLe`, qui gère aussi la compaction). Il n'a **pas** été mesuré sur un cas ramifié : les 2 sessions relues étaient linéaires (`logs/parallel-check.txt`).

### Verdict H3 : VERT

- Le direct est complet avec `forwardSubagentText: true`, à la granularité du bloc.
- L'imbrication fonctionne et chaque niveau se rattache par `parent_tool_use_id`.
- Les agents de fond restent visibles en direct après la fin du tour.
- Le direct et l'historique se recollent sur des clés exactes : `uuid`, `agent_id`, `toolUseId`.
- Trous mineurs :
  1. pas de streaming token par token dans un sous-agent ;
  2. prompt d'un agent de fond absent du flux (pris dans `task_started.prompt`) ;
  3. pas de sortie en direct pour un Bash de fond (seulement son fichier de sortie).

### Conséquences pour la spec

1. **Options du runner** :
   - `forwardSubagentText: true` (indispensable) ;
   - `thinking: {type: 'adaptive', display: 'summarized'}`, faute de quoi le raisonnement repliable (23) reste vide ;
   - `includePartialMessages: true`, qui ne sert qu'au fil principal ;
   - `agentProgressSummaries: true`, facultatif (une ligne d'état environ toutes les 30 s) ;
   - `env: {…, CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '1'}` pour recevoir `session_state_changed`. Cette variable ne figure pas dans les Options, mais le SDK la traite.
2. **Construire l'arbre en direct.**
   - Un nœud = un `tool_use` nommé `Agent` ou `Task`, identifié par son id.
   - Chaque message `assistant`/`user` dont le `parent_tool_use_id` vaut X va sous le nœud X.
   - Un `tool_use` Agent trouvé sous X crée un enfant de X. C'est récursif, sans limite de profondeur observée.
   - On écarte `tool_progress` et `stream_event` de la structure.
   - On enrichit chaque nœud avec les événements `task_*`, via `agent_id` = `task_id` : statut, chrono (`usage.duration_ms`), étape (`task_progress.description`, `summary`), résumé final (`task_notification.summary`).
   - Le bandeau des tâches de fond (46) s'alimente avec `background_tasks_changed` : un état complet, à **remplacer** à chaque message, pas à reconstituer à partir des débuts et fins.
3. **Recoller avec l'historique** (réouverture d'une session, redémarrage de l'app).
   - Lire le JSONL principal, puis `subagents/*.meta.json` pour l'arbre (`toolUseId`, `parentAgentId`), puis `subagents/agent-*.jsonl` pour le contenu.
   - **Lire ces fichiers nous-mêmes, dans l'ordre des lignes**, en ne gardant que `user`/`assistant`. Ne pas passer par `getSubagentMessages()`, qui perd les appels parallèles.
   - Fusionner ensuite le direct par `uuid` : ce sont les mêmes, donc les doublons s'éliminent d'eux-mêmes.
   - Les messages `user` avec `origin.kind === "task-notification"` vont sur la carte désignée par `<tool-use-id>` (60). Il ne faut jamais les afficher comme des messages de Noah, comme le fait CloudCLI (défaut n° 5 de l'inventaire).
   - Statut tiré du `.meta.json` : `finished` donne « terminé », `stoppedByUser` donne « arrêté ». Si aucun des deux n'est présent, l'agent est soit en cours, soit interrompu par la mort du processus : à trancher avec H6 (session vivante ou non).
4. **Fin du travail.**
   - Un `result` ne marque pas la fin d'une requête : la fin d'un agent de fond relance un tour, y compris en prompt chaîne.
   - « Tout est fini » = `idle` (avec la variable d'environnement) **et** `background_tasks_changed` vide. `idle` seul ne suffit pas, puisqu'il arrive pendant un Bash de fond.
5. **Le repli prévu en §7 reste utile**, mais pour d'autres raisons : sessions du terminal (H2), réouverture après redémarrage, et les trous listés plus haut. Le direct d'une session pilotée par l'app n'en a pas besoin.

---

## H5 : arrêter pour de vrai

### Question

Pour `interrupt()`, `abortController.abort()`, `stopTask(taskId)` et la fin naturelle du tour : l'écriture
d'un agent de fond s'arrête-t-elle ? Reste-t-il des processus enfants ? Quels événements
reçoit-on ? Quelle est la recette fiable pour « arrêter cet agent » et pour « tout arrêter » ?

### Méthode

Script `h5-stop.mjs <mode> [model=haiku]`, en entrée streaming.

1. Le fil principal lance un **sous-agent de fond**, qui exécute au premier plan :
   `for i in $(seq 1 N); do date +%H:%M:%S >> ticks-<marqueur>.log; sleep 2; done`
   (N = 45, soit 90 s ; puis N = 20, soit 40 s, sous haiku).
2. Le fil principal lance ensuite lui-même une boucle `sleep 2` de 20 à 30 s, pour être occupé au moment de l'arrêt.
3. Dès que le fichier a 3 lignes, on prend un instantané `ps -o pid,ppid,pgid,stat,command` : descendants du script, plus tout processus portant le marqueur, pour repérer d'éventuels orphelins rattachés à launchd.
4. On applique l'action, puis on observe toutes les 2,5 s : lignes du fichier, processus, événements.
5. Enfin, `q.close()` de nettoyage et vérification finale.

Les kills de secours ne visent que nos propres pids. Ils n'ont jamais servi.

**Arbre avant l'action** : `node` (script) → `claude` du SDK (même groupe de processus que node) →
`/bin/zsh -c source ~/.claude/shell-snapshots/… eval 'for i …'`, **dans son propre groupe de
processus** (pgid = son pid, état `Ss`) → `sleep 2`. Le Bash du fil principal a la même structure.

### Mesures brutes

| Méthode | Horloge (lignes à l'action → à la fin) | Processus après l'action | Événements reçus | Journal |
|---|---|---|---|---|
| `interrupt()` par défaut, fil principal au repos | 3 → 3 | arbre 3 → 1 (CLI seul) dès le 1er relevé | réponse `{still_queued: []}`. `task_updated {killed}` et `task_notification {stopped}` pour l'agent, `background_tasks_changed []`, `idle`, `task_notification {stopped}` pour le Bash de l'agent. | `h5-interrupt-mainidle` |
| `interrupt()` par défaut, fil principal occupé | 3 → 3 | 5 → 1 | les mêmes, plus le Bash principal `stopped`, le tool_result « The user doesn't want to proceed… », le message « [Request interrupted by user for tool use] », `result error_during_execution` (`terminal_reason: aborted_tools`) et `idle`. | `h5-interrupt` |
| `interrupt()` avec `perTaskStopAffordance: true` | 3 → **10** en 15 s (l'horloge continue) | 5 → 3 (la boucle de l'agent continue) | seul le tour s'arrête (Bash principal `stopped`, `result error_during_execution`). **Pas d'`idle`** : l'état reste `running`. | `h5-interrupt-pta` |
| … puis `stopTask(agent)` 15 s plus tard | 10 → 10 | 3 → 1 | `task_updated {killed}`, `task_notification {stopped}` (l'agent, puis son Bash), `background_tasks_changed []`. Le fil principal repart ensuite seul pour un tour de relance (`running`, texte, `result`, `idle`). | idem |
| `stopTask(agent_id)` seul | 3 → 3 | 5 → 3 (le tour principal continue) | `task_updated {killed}`, `task_notification {stopped}` (l'agent, puis son Bash), `background_tasks_changed []`. Réponse en 8 ms. | `h5-stoptask-agent` |
| `stopTask(<id du Bash de l'agent>)` | 3 → 3 | Bash tué (code de sortie 137) | **l'agent survit** : il reçoit un tool_result d'erreur, écrit une conclusion et se termine (`task_notification {completed}`). | `h5-stoptask-bash` |
| `abortController.abort()` (haiku) | 3 → **4** | CLI sans enfants à +2,6 s, disparu à +5,1 s | l'itérateur lève « Claude Code process aborted by user » à +2,0 s. **Aucun** événement de tâche. | `h5-abort` |
| `close()` avec un Bash de fond vivant (haiku) | 3 → **4** | CLI disparu à +2,6 s | l'itérateur se termine sans erreur à +2,0 s. Aucun événement. | `h5-bgbash-close` |
| Fin naturelle du tour | l'agent va au bout | rien ne reste à la fin | voir H3 c) : `result`, l'agent de fond continue, tour de relance, 2e `result`. En prompt chaîne, le CLI ne sort qu'après. | `h3-background-*` |

- Sur les 7 runs H5 (8 arrêts mesurés) : **aucun survivant ni orphelin** (le marqueur est
  introuvable dans `ps` après coup). Les fichiers d'horloge sont restés figés à 3, 3, 10, 3, 3, 4 et
  4 lignes, et il ne restait plus aucun processus `claude` du SDK à la fin. Les processus ont été
  relevés toutes les 2,5 s : « après l'action » désigne le premier relevé, à +2,6 s.
- **Pourquoi `abort` et `close` laissent passer une ligne.** Le SDK ferme stdin, attend 2 s, envoie
  SIGTERM, puis SIGKILL 5 s plus tard (`ProcessTransport.close`, vérifié dans `sdk.mjs`). Tant
  qu'une tâche de fond est vivante, le CLI **ignore la fin de stdin** : il attend ses tâches, comme
  en prompt chaîne. C'est le SIGTERM qui l'arrête ; le CLI tue alors ses groupes de processus
  avant de sortir.
- `close()` et `abort()` passent par le même `transport.close()` (vérifié dans le code). Seule
  différence : `abort()` fait lever une erreur à l'itérateur. `close()` a été mesuré avec un Bash de
  fond, `abort()` avec un agent de fond.

### Verdict H5 : VERT

Chaque méthode arrête réellement les processus, sans orphelin.

- L'hypothèse « Stop arrête aussi les agents de fond » est **vraie par défaut** : le CLI choisit
  l'option sûre et `interrupt()` tue tout.
- Elle est **fausse si l'on déclare `perTaskStopAffordance: true`**, et c'est voulu : seul le tour
  s'arrête, et chaque agent s'arrête ensuite avec `stopTask`.

L'option est fixée pour toute la durée du processus (le premier client qui s'initialise l'emporte) :
on ne peut pas la changer d'un appel à l'autre.

### Recette fiable

- **Arrêter cet agent** : `query.stopTask(agent_id)`, où `agent_id` = `task_id` de `task_started`,
  également présent sur chaque message de l'agent.
  - Il tue l'agent et le Bash qu'il exécute.
  - Il émet `task_updated {killed}`, puis `task_notification {stopped}` pour l'agent puis pour son Bash, puis `background_tasks_changed`.
  - Le `.meta.json` passe à `stoppedByUser: true`.
  - Le tour principal n'est pas touché, mais il reçoit la notification : en streaming, il repart seul pour un tour et peut commenter.
  - Ne **pas** viser l'id du Bash : cela ne tue que la commande, et l'agent continue.
- **Stop / Échap** (barre de prompt) : `query.interrupt()`.
  - Avec `perTaskStopAffordance: true`, il arrête le tour et laisse vivre les agents de fond.
  - Sans cette option, il arrête tout : le tour, les agents de fond et leurs Bash.
- **Tout arrêter** :
  - avec `perTaskStopAffordance: true` : `interrupt()`, puis `stopTask(id)` pour chaque tâche du dernier `background_tasks_changed` ;
  - sans cette option : `interrupt()` seul suffit.

  Dans les deux cas, le processus reste vivant et la session peut continuer.
- **Fermer la session ou quitter l'app** : `query.close()`.
  - Tout meurt en 2 à 5 s, tâches de fond comprises.
  - **Aucun événement ne suit** : l'interface doit marquer elle-même toutes les cartes « arrêté » et vider le bandeau.
  - Sur disque, ces agents n'ont ni `finished` ni `stoppedByUser`.
  - À la sortie de Node, le SDK envoie aussi SIGTERM aux CLI qu'il suit.
- **Ne jamais tuer le CLI soi-même avec SIGKILL.** Ses commandes Bash tournent dans leurs propres
  groupes de processus et deviendraient orphelines. Le chemin SIGTERM du SDK les nettoie, comme on
  l'a constaté.

### Conséquences pour la spec

1. **§4 (61) et §7 H5** : à décider avec Noah (proposition de Claude).
   - Déclarer `perTaskStopAffordance: true`, puisque la carte d'agent a son propre bouton d'arrêt.
   - Stop ou Échap = arrêter le tour seulement.
   - « Tout arrêter » (dans le bandeau des tâches) = `interrupt()` puis `stopTask` pour chaque tâche vivante.

   Sinon, Stop tue tout et il devient impossible d'arrêter seulement le tour.
2. **Processus** : garder un processus CLI par session, en entrée streaming, tant que
   `background_tasks_changed` n'est pas vide. Fermer à la fin du tour tuerait les tâches de fond
   2 s plus tard (défaut n° 4 de CloudCLI).
3. Avant de fermer une session ou de quitter l'app avec des tâches vivantes, prévenir : « N agents en cours seront arrêtés ».
4. Le `sessions/model` doit prévoir l'état « interrompu » d'un agent sans `finished` ni `stoppedByUser`, qu'on ne peut trancher qu'avec H6.

---

## Surprises et pièges (candidats pour `LESSONS.md`)

1. `getSubagentMessages()` perd les appels d'outils parallèles (fourche de la chaîne `parentUuid`). Lire les JSONL soi-même.
2. `session_state_changed` n'arrive que si `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1` est défini. Avec un Bash de fond, `idle` arrive même si le Bash tourne encore.
3. `perTaskStopAffordance` change la sémantique d'`interrupt()` (option fixée pour toute la durée du processus).
4. Une requête peut produire plusieurs `result`, y compris en prompt chaîne : la fin d'un agent de fond relance un tour principal sans action de l'utilisateur.
5. Par défaut, le thinking arrive vide. Il faut `display: 'summarized'`.
6. L'outil est déclaré `Task` dans `init`, mais appelé `Agent` dans les `tool_use`.
7. Le CLI **bloque un `sleep N` nu au premier plan** (« Blocked: sleep 30 followed by… use Monitor »). Une boucle `for … sleep 2` passe. Bon à savoir pour les prochains spikes.
8. `abort()` et `close()` ne produisent aucun événement de fin de tâche : l'état affiché doit être remis à zéro par l'app.

## Non mesuré (par économie de quota, consigne du 30 nov.)

- Les modes `natural-string`, `endinput` et `close` (avec un agent de fond) de `h5-stop.mjs` existent mais n'ont pas tourné.
  - La fin naturelle est couverte par les runs H3 de fond, en streaming et en chaîne : stdin est fermé dès le 1er `result` et le CLI attend la fin de l'agent.
  - `close()` passe par le même chemin qu'`abort()` (code vérifié) et a été mesuré avec un Bash de fond.
- `stopTask` sur un Bash de fond du fil principal (très probablement identique : il figure dans `background_tasks_changed`).
- `interrupt()` avec `perTaskStopAffordance: true` pendant un agent **au premier plan** : d'après la doc, il fait partie du tour et devrait donc s'arrêter avec lui.
- `getSessionMessages()` sur un fil principal ramifié (plusieurs agents lancés en parallèle). À vérifier en phase 2 ou 5.
- Le cas d'un CLI bloqué plus de 5 s après le SIGTERM, qui recevrait donc un SIGKILL et laisserait des orphelins : jamais observé.
- Les settings de Noah (hooks, plugins) étaient désactivés (`settingSources: []`). La mécanique du SDK est la même, mais l'arbre de processus comptera en plus les hooks.

## Reproduire

```sh
cd ~/app-idea/wally/spikes/h3-h5-agents
../clean-env.sh node h3-stream.mjs fwd=1 part=1 think=1
../clean-env.sh node h3-nested.mjs
../clean-env.sh node h3-background.mjs mode=stream sse=1
../clean-env.sh node h3-history.mjs <sessionId> <nom-du-journal>     # ex. 44b4140d-… h3-nested
../clean-env.sh node h5-stop.mjs stoptask-agent model=haiku          # interrupt | interrupt-pta | stoptask-bash | abort | bgbash-close …
```

Les 17 sessions créées sont dans `~/.claude/projects/-Users-utilisateur-wally-spike-sandboxes-h3/`
(rien n'a été supprimé dans `~/.claude/`). Les fichiers d'horloge sont dans `~/wally-spike-sandboxes/h3/`.
