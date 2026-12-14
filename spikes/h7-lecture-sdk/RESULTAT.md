# H7 — Le SDK suffit-il pour LIRE les sessions ?

> Spike du 30 nov. 2026. SDK `@anthropic-ai/claude-agent-sdk` 0.3.332, CLI Claude Code 2.1.332,
> Node 26.10 (arm64), MacBook M3 Pro 18 Go. Lecture seule sur les sessions de Noah : aucune écriture
> ailleurs que sur deux sessions jetables du bac à sable `~/wally-spike-sandboxes/h7/`.
> Les fichiers de `mesures/` ne contiennent que des comptes, des durées, des tailles, des types et des IDs
> tronqués (sauf les deux sessions jetables).

## Question

Wally peut-il s'appuyer sur les fonctions de lecture du SDK (`listSessions`, `getSessionInfo`,
`getSessionMessages`, `listSubagents`, `getSubagentMessages`) et ses fonctions d'écriture légère
(`renameSession`, `archiveSession`/`unarchiveSession`, `tagSession`) plutôt que d'écrire son propre
lecteur de JSONL ? Avec quelles performances sur le vrai volume de Noah, et quels trous ?

## Méthode

| Script | Ce qu'il mesure |
|---|---|
| `01-liste.mjs` | `listSessions()` complet (premier appel du processus, puis second), pagination, `includeProgrammatic:false`, liste par projet (`dir`), `getSessionInfo`, champs remplis, tri, filtre claude-mem. Lancé « à froid » (tout premier passage sur les fichiers) puis à chaud. |
| `02-diagnostic-exclusions.mjs`, `03-diagnostic-hors-claude-mem.mjs` | Pourquoi des fichiers sont absents de la liste (rejoue les règles internes du SDK, booléens seulement). |
| `04-scan-maison.mjs` | Scan maison minimal (tête + queue de chaque fichier, claude-mem sauté par nom de dossier) contre les variantes du SDK. |
| `05-choisir-sessions.mjs` | Repère par la structure des sessions variées : la plus longue, compactées, avec sous-agents, images, sorties persistées. |
| `06-conversation.mjs` | `getSessionMessages` : temps, pagination, forme des messages, couverture du fichier (rejoué avec `CLAUDE_CODE_DISABLE_PRECOMPACT_SKIP=1`). |
| `07-sous-agents.mjs` | `listSubagents` / `getSubagentMessages` sur les 25 sessions qui ont un dossier `subagents/` : forme, rattachement, imbrication. |
| `08-ecriture-session-jetable.mjs` | Sur une session jetable : direct ⇄ historique, `renameSession`, `tagSession`, `archiveSession`, reprise par le CLI, `/rename` et `--name` du CLI, `unarchiveSession`, branche (`resumeSessionAt`), compaction (`/compact`). |
| `09-direct-vs-historique.mjs` | Direct ⇄ historique champ par champ, avec thinking, Read et Bash. |
| `10-recherche.mjs` | Recherche plein texte : grep BSD, ripgrep, scan Node brut, scan Node « JSON », passage par le SDK. |
| `11-include-programmatic.mjs` | Vérification demandée par le coordinateur (info du spike H1) : `includeProgrammatic` absent / `true` / `false`, par entrypoint, sur toutes les sessions des bacs à sable. |

**Appels au modèle** : deux sessions jetables haiku (`8d8b40e1` pour les écritures, `7b51a0ab` pour le
direct ⇄ historique champ par champ), soit 7 exécutions au total : 2 `query()` initiales, 3 appels du CLI
(dont un `/rename`, commande locale), une reprise en branche et un `/compact`. Toutes sont passées avant la
consigne de quota. Toutes les autres mesures sont en lecture seule, sans appel au modèle.

Lecture des sources du SDK (`sdk.mjs`, minifié) pour expliquer les comportements observés.
Le cache disque de macOS ne peut pas être vidé sans sudo (`purge` refusé) : « à froid » = premier
passage sur les fichiers depuis le début du spike. La machine était chargée par les autres spikes.

## Mesures brutes

### Corpus (30 nov., 19 h)

1 598 JSONL de sessions à la racine des dossiers projets (505 Mo au total), dont **1 438 claude-mem** (tous dans
le seul dossier `-Users-utilisateur--claude-mem-observer-sessions`, `cwd` = `~/.claude-mem/observer-sessions`,
221 Mo) et 160 à 175 autres selon l'heure (les autres spikes en créaient pendant les mesures). Hors claude-mem :
234 JSONL sessions + sous-agents = 303 Mio. 8 sessions dépassent 5 Mio, 5 ont une compaction, 17 ont des
sous-agents, 18 des images.

**Purge du CLI** : `cleanupPeriodDays: 14` dans `~/.claude/settings.json`. La session la plus ancienne encore
sur disque a été modifiée le 16 nov. (14 jours) : le CLI efface tout ce qui n'a pas bougé depuis deux semaines.

### 1. La liste

| Mesure | Résultat |
|---|---|
| `listSessions()` complet, à froid | **1 492 ms**, 154 sessions renvoyées |
| `listSessions()` complet, à chaud (3 essais) | 1 532 à 1 939 ms : pas plus rapide à chaud, le coût est du CPU (parse), pas du disque |
| Mémoire | 45 Mo de RSS après l'import du SDK (94 ms), 146 Mo après la liste complète, pic 170 à 204 Mo |
| Pagination `limit:50` / `limit:50, offset:50` / `offset:1000` | 328-360 ms / 642-725 ms / 1 429-1 516 ms. Même ordre que sans pagination. Le SDK fait `stat` sur tout, trie par mtime, puis lit par lots de 32 : les fichiers claude-mem intercalés coûtent quand même |
| `includeProgrammatic:false` | 150-168 ms, mais **24 à 26 sessions seulement** : retire 130 à 140 vraies sessions de Noah (entrypoint `sdk-cli` 122, `sdk-ts` 18, contre `cli` 32) |
| **`includeProgrammatic` par défaut** (script 11, 180 sessions) | Sans option = `true` : 180 sessions (`sdk-cli` 123, `sdk-ts` 28, `cli` 28, `wally` 1), **identique à `includeProgrammatic:true`**. Avec `false` : 29 (`cli` + `wally`). Les 25 sessions des bacs à sable (h1, h2, h3, h7), créées par le SDK pour la plupart, sont **toutes** dans la liste par défaut. Le d.ts et le code le confirment (`includeProgrammatic ?? true`) : `false` sert à la parité avec le `/resume` du terminal |
| Entrypoint personnalisé | Le SDK ne pose `CLAUDE_CODE_ENTRYPOINT=sdk-ts` que si l'environnement transmis n'en a pas. Une session d'entrypoint `wally` (bac à sable h1) **n'est pas « programmatique »** : visible même avec `includeProgrammatic:false` |
| **`listSessions({dir})`, un appel par projet** (12 à 16 projets) | **152 à 198 ms**, exactement les mêmes sessions que l'appel complet |
| `getSessionInfo(id)` | ~1 ms par session (170 fichiers en 169-218 ms), identique à `listSessions`, mais garde les sessions « continuées » (voir plus bas) |
| Tri | Décroissant par `lastModified` (= mtime du fichier) : correct |
| **Scan maison** tête + queue 64 Kio, claude-mem sauté par nom | **111-116 ms** (16 Kio : 31-49 ms) ; `readdir` 5 ms ; `stat` seul 2 ms |
| Maison ⇄ SDK | Mêmes titres, `cwd` et branches sur 163/163. Il manque 2 sessions au scan maison : des sessions réduites à une commande slash, que le SDK titre avec le nom de la commande |

**Champs réellement remplis** (165 sessions) : `summary` 165, `firstPrompt` 164, `cwd` 165, `gitBranch` 165,
`lastModified` 165, `createdAt` 165, `fileSize` 165, `customTitle` 37, `archived` 0, `tag` 0.

- `customTitle` = le dernier `custom-title` (`/rename`, `--name`, `renameSession`), sinon le dernier **`ai-title`
  (titre généré par Claude)**. Noah n'a aucun `custom-title` : ses 37 titres sont tous des titres IA.
- `summary` = titre, sinon le **dernier** prompt (`last-prompt`), sinon le premier (200 caractères max), comme
  le sélecteur `/resume`. Mesuré : 37 titres, 126 derniers prompts, 0 premier prompt ; le dernier prompt diffère
  du premier dans 19 sessions.
- `createdAt` diffère de notre lecture du premier `timestamp` dans 14 sessions sur 163 (sans importance pour la liste).

**Ce que `listSessions` écarte, et pourquoi** (règles internes du SDK, identiques au `/resume` du terminal) :

| Écartées | Cause |
|---|---|
| 1 438 claude-mem | Tous leurs messages utilisateur sont `isMeta: true` (4 152 sur 4 152) : pas de prompt affichable, donc pas de résumé, donc exclues. **Implicite et fragile** : si claude-mem changeait de format, elles réapparaîtraient. |
| 3 grosses sessions (3,2 Mo et 11,8 Mo du terminal, 1,9 Mo du SDK) | Entrée `continued-in` en fin de fichier : la session a été forkée, et sa continuation (qui commence par `derived-from` et contient la conversation) est listée à sa place. |
| 1 petite session | `continued-in` vers une session absente, et aucun message. |
| 3 sessions de 2 à 49 Kio | Aucun message utilisateur (sessions vides). |

Autres règles vues dans le code : un prompt qui commence par une balise `<…>` ou par « [Request interrupted
by user » ne compte pas ; une session réduite à une commande slash prend le nom de la commande ; une
session sidechain est ignorée ; un `cwd` déplacé (`relocated`) est suivi ; un titre trop loin de la fin est
relu dans le sidecar `<session>/custom-title.json`.

### 2. La conversation

`getSessionMessages` reconstruit la chaîne `parentUuid` **depuis la dernière feuille** et ne renvoie que des
messages `user`/`assistant` (+ `system` avec `includeSystemMessages`).

| Session | Taille | Entrées user/assistant du fichier | Rendus | Temps (complet / page de 50) | Poids JSON |
|---|---|---|---|---|---|
| La plus longue, sans compaction | 18,6 Mo | 521 | 511 (10 `isMeta` absents) | 44-99 ms / 59 ms | 6,7 Mo, dont 5,7 Mo d'images base64 |
| Compactée, > 5 Mio | 9,7 Mo | 589 | **193** (394 d'avant compaction absents) | 27-41 ms / 35 ms | 1,0 Mo |
| Compactée, < 5 Mio | 4,1 Mo | 303 | **160** (140 d'avant compaction absents) | 12-22 ms / 18 ms | 0,4 Mo |
| Compactée, avec 5 sous-agents | 6,8 Mo | 512 | **288** (220 d'avant compaction absents) | 19-31 ms / 28 ms | 1,2 Mo |
| Avec image | 0,6 Mo | 37 | 35 | 3-6 ms | 81 Ko |
| Avec sortie persistée | 0,8 Mo | 14 | 14 | 2-3 ms | 45 Ko |

- **Compaction** : seul ce qui suit la **dernière** compaction est rendu, quelle que soit la taille. La frontière
  de compaction a `parentUuid: null` (le lien est dans `logicalParentUuid`), donc la chaîne s'arrête là.
  `CLAUDE_CODE_DISABLE_PRECOMPACT_SKIP=1` ne change rien : résultats identiques, il ne touche que la lecture
  des fichiers de plus de 5 Mio. Le premier prompt d'une session compactée n'est jamais rendu.
- **Résumé de compaction** : rendu comme message `user` avec `isCompactSummary: true` et `is_meta: true`
  (10 à 11 Ko de texte). C'est le seul repère fiable de la compaction côté SDK.
- **Messages système** (`includeSystemMessages`) : rendus avec **`message: undefined`**. Le sous-type
  (`compact_boundary`, `turn_duration`, `local_command`, `away_summary`, `stop_hook_summary`,
  `informational`), le texte et `compactMetadata` sont perdus. Il ne reste que `type: 'system'`, `uuid` et `timestamp`.
- **Branches** : seule la branche de la dernière feuille est rendue. Test réel (une reprise à un message
  antérieur via `resumeSessionAt`) : 13 entrées user/assistant dans le fichier, 6 rendues, 7 de la branche
  abandonnée invisibles.
- **Images** : renvoyées en base64 dans le message (`image` dans le contenu utilisateur ou dans un `tool_result`).
- **Sorties volumineuses** (`tool-results/`) : le `tool_result` rendu est le résumé `<persisted-output>`
  (~2,2 Ko : aperçu et chemin absolu `…/<session>/tool-results/<id>.txt`, qui existe). Le SDK ne va pas lire le fichier.
- **Autres entrées du JSONL** jamais rendues : `attachment`, `queue-operation` (sauf les prompts mis en file,
  reconstitués en `user` avec `isQueuedCommand`, sous un uuid absent du fichier), `ai-title`, `last-prompt`,
  `file-history-*`, `api-request*`, `data-flow-*`, `cost-state`, `mode`, `permission-mode`, `agent-name`, `tools-used`…
- **Pagination** (`limit`/`offset`) : correcte, mais le fichier est relu et la chaîne reconstruite à chaque appel.
  Une page coûte presque autant que tout.

**Forme d'un message rendu** : `type`, `uuid`, `session_id`, `message`, `parent_tool_use_id`, `parent_agent_id`,
**`timestamp`** (toujours présent, alors que le type `SessionMessage` ne le déclare pas), et selon les cas
`is_meta`, `isCompactSummary`, `isQueuedCommand`, `isCompletedLocalCommand`, `origin`, `tool_result_meta`.
Le `message` assistant est l'objet complet de l'API (`model`, `id`, `content`, `stop_reason`, `usage`…), avec
**un seul bloc par message** et un `message.id` partagé par les blocs d'une même réponse. Blocs vus : `text`,
`thinking`, `tool_use`, `tool_result` (contenant `string`, `text`, `image`, `document`, `tool_reference`).

**Direct (`query()`) ⇄ historique, sur la même session** (scripts 08 et 09) :

| | Direct | Historique |
|---|---|---|
| `uuid` | identique | identique |
| `message.content` (thinking, tool_use, tool_result, text) | identique | identique |
| `message.stop_reason` | `null` (en cours de flux) | renseigné |
| `message.usage` | partiel | complet (+ `output_tokens_details`, `server_tool_use`, `iterations`) |
| `parent_tool_use_id` | identique | identique |
| `tool_use_result` (sortie structurée : `{type,file}` pour Read ; `{stdout,stderr,interrupted,isImage,noOutputExpected}` pour Bash) | présent | **absent** |
| `request_id`, `wire_tool_inputs`, `thinking_duration_ms`, `thinking_display`, `tool_result_meta` | présents | absents |
| `parent_agent_id` | absent | présent |
| Le prompt de l'utilisateur | **pas renvoyé** (c'est l'entrée) | présent |
| `system/init`, `status`, `rate_limit_event`, `thinking_tokens`, `session_title_changed`, `result` | présents | absents (pas des messages de conversation) |
| Frontière de compaction | `system/compact_boundary` avec `compact_metadata` et `logical_parent_uuid` | `system` sans sous-type (`message: undefined`) |
| Résumé de compaction | `user` avec `isReplay` et `isSynthetic` | même uuid, `user` avec `isCompactSummary` et `is_meta` |

### 3. Les sous-agents

| Mesure | Résultat |
|---|---|
| `listSubagents` | 25 sessions (dont des bacs à sable des autres spikes) en 39 ms au total ; 44 sous-agents listés sur 46 présents sur disque |
| `getSubagentMessages` | 3 301 messages en 338 ms (sur 3 536 entrées user/assistant brutes : les `isMeta` sont filtrés, les prompts mis en file reconstitués) |
| Forme | La même que `getSessionMessages`, `timestamp` compris |
| **Rattachement** | Pour 3 301 messages sur 3 301, `parent_tool_use_id` = l'id du `tool_use` **`Agent`** du parent (= `toolUseId` du `meta.json`). Dans la session principale, le `tool_result` de cet `Agent` cite l'`agentId` (40 sur 40 rendus) |
| **Imbrication** | Profondeurs 2 et 3 (bac à sable H3) : `parent_agent_id` = l'agent parent (= `parentAgentId` du `meta.json`), à chaque niveau. Les transcriptions imbriquées sont rangées **à plat** dans le même `subagents/` |
| Session principale | Aucun message de sous-agent n'y figure (`parent_tool_use_id` toujours `null`) |

Trous :
- `listSubagents` **ignore les liens symboliques**. Or, quand le CLI forke une session (`continued-in` /
  `derived-from`), la transcription d'un sous-agent de la copie est un lien symbolique vers celle de
  l'originale. Ce sous-agent est invisible depuis la session continuée (`getSubagentMessages` renvoie `[]`).
- Un dossier `subagents/` orphelin (le JSONL principal effacé par la purge) n'est plus accessible.
- Le `meta.json` (`agentType`, `description`, `model`, `spawnDepth`, `parentAgentId`, `finished`, `stoppedByUser`)
  **n'est pas exposé** par le SDK.
- Le `tool_use` `Agent` parent peut être avant la compaction (2 cas sur 44) : il n'est alors pas dans la session rendue.

### 4. Écriture partagée avec le CLI (session jetable `8d8b40e1`, bac à sable h7)

| Action | Où c'est écrit | Effet |
|---|---|---|
| `renameSession` | Une ligne `{"type":"custom-title","customTitle":…,"sessionId":…}` ajoutée au JSONL. Pas de sidecar | `listSessions`/`getSessionInfo` le reflètent aussitôt (`customTitle` et `summary`) |
| `tagSession` | Une ligne `{"type":"tag","tag":…,"sessionId":…}` ajoutée au JSONL | Reflété aussitôt (`tag`) |
| `archiveSession` | Sidecar `<projet>/<session>/archived.json` = `{"archived":true,"at":…,"by":"sdk"}`. **JSONL inchangé** | `archived: true` aussitôt |
| `unarchiveSession` | Même sidecar, `archived:false` | `archived: false` |
| Le CLI reprend la session (`claude -p --resume <id>`) | Même fichier (pas de nouvelle session) ; le CLI **réécrit lui-même** `archived.json` en `{"archived":false,"by":"cli"}` | Titre et tag conservés ; la session sort des archives, comme l'annonce la doc |
| `/rename` du CLI (fonctionne en `-p`) | **Même ligne `custom-title`** que le SDK, plus une ligne `agent-name` et le sidecar `custom-title.json` (`{"customTitle":…,"by":"user","at":…}`) | `getSessionInfo` le voit |
| `claude --resume <id> --name …` | Ligne `custom-title` (sidecar non mis à jour) | Le dernier titre écrit l'emporte |

À chaque exécution, le CLI (y compris celui que lance le SDK) **ré-ajoute en fin de fichier** `custom-title`,
`ai-title`, `tag` et `agent-name`. Le titre reste ainsi dans les 64 derniers Kio que lit la liste.
Non testé : renommer depuis Wally une session **en cours** au terminal. Le CLI risque de ré-écrire son propre
titre en sortant ; cohérent avec la lecture seule prévue au §5.

### 5. Recherche plein texte (le SDK n'en a pas)

Corpus : 235 JSONL hors claude-mem, sous-agents compris, 303 Mio. Deux passages, en millisecondes :

| Méthode | « README » (fréquent) | « Mermaid » (rare) | Terme absent |
|---|---|---|---|
| grep BSD (`/usr/bin/grep -l -i -F`) | 1 054-1 300 | 8 414-9 348 | 5 104-7 033 |
| **ripgrep** (celui embarqué dans le CLI) | **33-34** | **48-98** | **32-42** |
| Node, scan brut (lecture + `includes`) | 1 180-1 431 | 1 647-1 684 | 968-1 446 |
| Node, scan « JSON » (préfiltre + vérification dans le texte lisible) | 1 107-1 329 | 1 781-1 862 | 1 091-1 663 |
| SDK : charger les 174 sessions (`getSessionMessages`), puis chercher en mémoire | 922 ms de chargement (9,7 Mio de texte lisible, pic RSS 352-464 Mo) puis 13-16 ms pour les trois termes | | |

- Le préfiltre brut a beaucoup de faux positifs : « README » est trouvé dans 211 fichiers, mais dans le texte lisible
  (prompts, réponses, raisonnement, entrées et résultats d'outils) de **73** seulement. Le reste vient des
  pièces jointes, des rappels système et des blobs de requêtes. Vérifier les seules lignes candidates ne coûte presque
  rien : 645 lignes parsées pour « README ».
- Le « terme absent » est trouvé dans 1 fichier : la session parente de ce spike, qui enregistre mes propres
  appels d'outils.
- Passer par le SDK rate l'avant-compaction et les sous-agents (43 sessions pour « README » contre 73 fichiers).

## Verdict : 🟠 ORANGE

**Le SDK suffit pour l'essentiel, sans lecteur JSONL maison complet, mais pas pour tout.**

- 🟢 **Liste** : correcte et à parité avec le `/resume` du terminal (sessions vides, continuées, sans prompt,
  commandes slash, titres IA, sidecars). Mais il ne faut **jamais appeler `listSessions()` sans `dir`** : 1,5 à
  1,9 s, dont presque tout part dans les 1 438 fichiers claude-mem qu'il lit pour les jeter. Appelé **projet par projet**
  (claude-mem sauté par nom de dossier), il prend ~180 ms pour 165 sessions, puis ~1 ms par session modifiée
  (`getSessionInfo`). **Pas de cache nécessaire** à ce volume.
- 🟢 **Écritures** : `renameSession`, `tagSession`, `archiveSession`/`unarchiveSession` écrivent exactement ce
  qu'écrit le CLI. Le CLI les voit, et gère lui-même la sortie d'archive.
- 🟢 **Sous-agents** : l'arbre se reconstruit avec `parent_tool_use_id` et `parent_agent_id`, imbrication comprise.
  Deux trous à combler : le `meta.json` non exposé et les liens symboliques ignorés.
- 🟢 **Un seul moteur de rendu** pour l'historique et le direct : mêmes `uuid`, mêmes blocs `content`, même
  `parent_tool_use_id`. On fusionne par `uuid`.
- 🔴 **Historique complet des sessions compactées** : le SDK ne rend que ce qui suit la dernière compaction,
  comme le terminal à la reprise. Les lignes système (durées, sorties de commandes locales, métadonnées de
  compaction) et les sorties structurées des outils (`toolUseResult`) de l'historique sont perdues, alors qu'elles
  sont dans le JSONL.
- 🟠 **Recherche** : absente du SDK. Pas besoin d'index en v1 : ripgrep parcourt les 303 Mio en 30 à 100 ms,
  à condition de revérifier en JSON les lignes trouvées.

## Conséquences pour la spec et l'architecture

**À décider avec Noah**

1. **Rétention** : avec `cleanupPeriodDays: 14`, Wally ne montrera que deux semaines d'historique, archives
   comprises (le principe 1 interdit de garder une copie). Pour un historique plus long, monter ce réglage
   (par ex. 90 ou 365) dans `~/.claude/settings.json`.
2. **Sessions compactées** (5 sur 162, mais ce sont les plus longues). Deux options :
   - (a) **Comportement du terminal à la reprise** : la suite de la conversation, avec une ligne
     « Conversation compactée » tirée du message `isCompactSummary`. Rien à écrire, SDK seul.
   - (b) **Historique complet avec une ligne de compaction** (ce que suggère la fonction 44 de la spec) : un petit
     lecteur qui suit `logicalParentUuid` d'une frontière à la précédente et recolle les segments.
   - Recommandation : (a) en v1. Pendant une session pilotée par l'app, ce qui précède la compaction reste à
     l'écran, puisqu'on l'a reçu en direct. Prévoir (b) si Noah le demande.
3. **Titre affiché** : `summary` du SDK (titre, sinon **dernier** prompt, comme `/resume`) ou « titre, sinon premier
   prompt » comme l'écrit le TODO. Les deux champs sont disponibles. Recommandation : `summary`, pour la parité
   avec le terminal.

**Spec §4 et §6**

4. **claude-mem** : garder un filtre explicite par **nom de dossier** (`*claude-mem-observer*`, `cwd`
   `~/.claude-mem/observer-sessions`), appliqué *avant* toute lecture. Le masquage implicite du SDK est un effet de
   bord (messages `isMeta`) et coûte 1,3 s par liste. `includeProgrammatic:false` est inutilisable : il cache
   85 % des sessions de Noah, et cacherait toutes celles créées par Wally (`sdk-ts`). Garder la valeur par défaut
   (`true`).
   - Corollaire pour H1 et le principe 1 : `false` reproduit le `/resume` du terminal, qui cache donc les sessions
     `sdk-*`. Si Wally passe `env: { …, CLAUDE_CODE_ENTRYPOINT: 'wally' }` à `query()`, ses sessions ne sont plus
     « programmatiques » et devraient apparaître dans le sélecteur du terminal. À confirmer en réel par H1 :
     `claude --resume <id>` marche dans tous les cas.
5. **Renommer / archiver** (11, 12) : passer par le SDK. Désactiver ces actions sur une session en cours au
   terminal, en cohérence avec le §5.
6. **Recherche** (7) : titres en mémoire ; contenu via **ripgrep** (paquet `@vscode/ripgrep`, ou le `rg`
   embarqué dans le CLI avec `argv0: 'rg'`), puis vérification JSON des lignes trouvées. **Pas d'index SQLite en v1.**
7. **SQLite** : inutile pour l'index de la liste (§6, et `sessions/indexer` dans le TODO). Ne reste que pour les
   préférences de Wally (brouillons, mode par projet…), qu'un simple fichier JSON pourrait aussi porter.

**Architecture (TODO, « Architecture en une page »)**

8. `sessions/indexer` → `readdir` de `~/.claude/projects` (claude-mem exclu), `cwd` lu dans la tête d'un fichier par
   projet, `listSessions({ dir, includeWorktrees:false })` par projet au démarrage, puis `getSessionInfo(id, { dir })`
   à chaque événement chokidar. Le SDK n'a pas de surveillance de fichiers : chokidar reste nécessaire.
9. `sessions/model` → alimenté par `getSessionMessages` (historique) et `query()` (direct), **fusion par `uuid`**.
   Le rendu :
   - s'appuie sur `message.content` et `parent_tool_use_id`, jamais sur `tool_use_result`, absent de l'historique
     (les diffs Edit se calculent depuis l'entrée du `tool_use`) ;
   - masque les `is_meta` (résumés, contenus de skills) ;
   - tire la ligne de compaction de `isCompactSummary` ;
   - ignore les `system` sans sous-type ;
   - affiche les `isQueuedCommand` comme des prompts.

   Le prompt envoyé n'est pas renvoyé en direct : Wally l'affiche lui-même. Le SDK accepte un `uuid` sur le
   `SDKUserMessage` envoyé, ce qui devrait permettre de le réconcilier avec le fichier (à vérifier en phase 4).
   Les images arrivent en base64 (jusqu'à 5,7 Mo par session) : les remplacer par une référence avant l'IPC.
10. Sous-agents → `listSubagents` + `getSubagentMessages`. Wally lit lui-même les `meta.json` (type, description,
    modèle, terminé, arrêté) et suit les liens symboliques de `subagents/`. `listSubagents` ne les voit pas.
11. Sorties persistées → le résumé `<persisted-output>` donne le chemin. Lire `tool-results/<id>.txt` quand
    l'utilisateur déplie.

## Pièges rencontrés (à reporter dans LESSONS.md si validé)

- `clean-env.sh` retire **toutes** les variables `CLAUDE*`, y compris un drapeau de test comme
  `CLAUDE_CODE_DISABLE_PRECOMPACT_SKIP`. Le passer après le nettoyage : `./clean-env.sh env VAR=1 node …`.
- Les dossiers de `~/.claude/projects/` commencent par `-` : `ls`, `find` et `du` les prennent pour des options
  (comptes faux, sans erreur visible). Toujours préfixer par `./` ou passer par Node.
- `rg` dans le shell est une fonction qui lance le binaire du CLI sous le nom `rg`. Depuis Node :
  `spawn(binaireClaude, args, { argv0: 'rg' })`.
- La session Claude Code qui pilote un spike enregistre les appels d'outils du spike. L'exclure des mesures,
  sinon elle fausse les comptes et les recherches.
