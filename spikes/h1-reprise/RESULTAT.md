# Spike H1 : reprise croisée terminal ⇄ SDK

> 30 nov. 2026, de 19 h 03 à 19 h 16. SDK `@anthropic-ai/claude-agent-sdk@0.3.332`, Claude Code 2.1.332,
> modèle `haiku` (`claude-haiku-5-5`). Sandbox `~/wally-spike-sandboxes/h1/`, dont les sessions vont dans
> `~/.claude/projects/-Users-utilisateur-wally-spike-sandboxes-h1/`.

## Verdict en bref

| Sens | Verdict | En une ligne |
|---|---|---|
| Terminal (CLI interactif) → SDK | **VERT** | `resume` reprend la session, le modèle a l'historique, même ID, même fichier. |
| SDK → terminal (`claude --resume <id>`, interactif et `-p`) | **VERT**, avec une réserve **ORANGE** | La reprise par ID fonctionne parfaitement. Mais le sélecteur `/resume` du terminal **masque** les sessions créées par le SDK : c'est un choix voulu du CLI. |
| Fichiers JSONL | **VERT** | Un seul fichier `<id>.jsonl`, toujours écrit à la suite. Après chacune des 9 reprises, l'ancien contenu est resté identique octet par octet. La chaîne `parentUuid` est intacte. |
| CLI embarqué ou CLI de Noah | identiques aujourd'hui | C'est le même binaire (même sha256). Recommandation : **le CLI de Noah par défaut, l'embarqué en secours** (voir §6). |

## Question

1. Une session créée dans le **CLI interactif** (le vrai terminal) se reprend-elle avec le SDK
   (`query({ prompt, options: { resume, cwd } })`), avec l'historique ?
2. Une session créée par le **SDK** se reprend-elle dans le CLI interactif (`claude --resume <id>`) et en
   `claude -p --resume <id>`, avec l'historique ?
3. Où vont les lignes : même fichier ou nouveau fichier / nouvel ID ? Effet de `forkSession` ? Quelles
   entrées chaque côté ajoute-t-il ?
4. CLI embarqué par le SDK (défaut) ou `pathToClaudeCodeExecutable: '/Users/utilisateur/.local/bin/claude'` :
   versions, compatibilité, lequel retenir.

## Méthode

- Tous les processus claude ou SDK sont lancés via `../clean-env.sh` (token injecté, variables `CLAUDE*` de
  la session parente retirées).
- **CLI interactif** : `tmux -L wally-spikes`, session `wally-h1` (200×50), piloté par `tmux.mjs`
  (`send-keys`, `capture-pane`), avec `remain-on-exit` pour lire l'écran après `/exit`. Les écrans sont dans
  `mesures/ecran-*.txt` (e-mail masqué).
- **SDK** : `sdk-query.mjs` lance un tour avec `cwd` = la sandbox, `model: 'haiku'`, sans `settingSources`
  (défaut du SDK : toutes les sources, comme le CLI ; `init` montre bien les plugins et MCP de Noah),
  `permissionMode` non fourni (donc `auto`, celui des réglages de Noah), sans `canUseTool`. Le prompt est
  passé en chaîne, sauf B1 qui utilise une `AsyncIterable` (mode « app »).
- Après chaque écriture : copie brute du JSONL (hors dépôt, dans le scratchpad), puis vérification
  « ajout pur » (le nouveau fichier commence octet pour octet par l'ancien) et synthèse des entrées ajoutées.
  Les synthèses sont dans `mesures/*.json`.
- Le test de mémoire : un code unique par session (`WALLY-H1-A`, `-B`, `-F`), puis « Quel code t'ai-je
  donné ? ». Aucun outil n'a été appelé, le code ne se trouve dans aucun fichier : la seule source possible
  est l'historique.
- `chaine.mjs` vérifie à la fin, pour chaque fichier, qui a écrit chaque tour, et que la chaîne
  `parentUuid` a une racine, zéro parent introuvable et zéro embranchement.
- Coût : 11 tours SDK ou `-p` pour environ 0,13 USD (estimation du SDK), plus 2 tours interactifs.

## Mesures brutes

### 1. Terminal → SDK : session A `1a9908c4-2813-4906-908a-8f22060f1034`

| Étape | Écrivain | Lignes | Ajout pur | Même ID | Réponse |
|---|---|---|---|---|---|
| A1–A3 création, `claude --model haiku` dans tmux, puis `/exit` | `cli` 2.1.332 | 0 → 40 (445 Ko) | — | — | « OK » |
| A4 SDK `resume`, CLI embarqué | `sdk-ts` 2.1.332 | 40 → 58 | oui | oui | « WALLY-H1-A » |
| A5 SDK `resume`, `pathToClaudeCodeExecutable` = CLI de Noah | `sdk-ts` 2.1.332 | 58 → 67 | oui | oui | « WALLY-H1-A » |
| A6 SDK `resume` + `forkSession: true` | `sdk-ts` 2.1.332 | 67 → 67 (original intact) | oui | **non** : nouvel ID `01ea7593…` | « WALLY-H1-A » |
| E1 SDK **0.3.300** + CLI de Noah 2.1.332 | `sdk-ts` 2.1.332 | 67 → 75 | oui | oui | « WALLY-H1-A » |
| E2 SDK 0.3.300 + **son CLI embarqué 2.1.300** | `sdk-ts` 2.1.300 | 75 → 85 | oui | oui | « WALLY-H1-A » |
| E3 `claude -p --resume` (terminal, 2.1.332) | `sdk-cli` 2.1.332 | 85 → 102 | oui | oui | « Je n'ai que le code WALLY-H1-A dans cette conversation. » |
| G1 SDK `resume` avec un **autre `cwd`** (`h1/autre`) | `sdk-ts` 2.1.332 | 102 → 114 | oui | oui | « WALLY-H1-A » |

Premier lancement interactif dans un dossier neuf : le dialogue de confiance arrive avec **« No, exit »
présélectionné** (il faut ↓ puis Entrée). Ensuite vient l'approbation d'un `.mcp.json` trouvé au-dessus de
la sandbox (serveur shadcn ; j'ai gardé le choix par défaut, « Continue without »). Le SDK ne présente ni
l'un ni l'autre. À la sortie, le CLI affiche `claude --model haiku --resume 1a9908c4-…`.

### 2. SDK → terminal : session B `a439a72e-caa9-4a3a-8544-a7ba6e70c89c`

| Étape | Écrivain | Lignes | Ajout pur | Même ID | Réponse |
|---|---|---|---|---|---|
| B1 création par le SDK (prompt en `AsyncIterable`) | `sdk-ts` 2.1.332 | 0 → 31 (238 Ko) | — | — | « OK » |
| B2 `claude --resume <id>` **interactif** (tmux) | `cli` 2.1.332 | 31 → 57 | oui | oui | « WALLY-H1-B » (écran `ecran-B2-reponse.txt`) |
| B3 `claude -p --resume <id> --output-format json` | `sdk-cli` 2.1.332 | 57 → 73 | oui | oui (`session_id` du result) | « WALLY-H1-B » |
| D1 SDK 0.3.332 + CLI **2.1.330** (`pathToClaudeCodeExecutable`) | `sdk-ts` 2.1.330 | 73 → 89 | oui | oui | « WALLY-H1-B » |

À l'ouverture (B2), le terminal affiche l'historique écrit par le SDK, sans dialogue particulier. Il annonce
au tour suivant « 1 agent type available · 5 skills available » : ce sont des briques internes réservées au
mode interactif, absentes de la session SDK (voir §4).

### 3. Où vont les lignes

- **Toujours le même fichier** `~/.claude/projects/<slug>/<sessionId>.jsonl`, écrit à la suite, avec le même
  `sessionId`. Après chacune des 9 reprises (3 surfaces : `cli`, `sdk-cli`, `sdk-ts` ; 3 versions : 2.1.300,
  .330 et .332), l'ancien contenu est resté identique octet par octet : aucune ligne réécrite.
- **Chaîne** : le premier `user` d'un nouvel écrivain a pour `parentUuid` la dernière entrée de chaîne du
  précédent. Par exemple, le prompt SDK de A4 pointe sur le `system/turn_duration` du terminal. Bilan final
  de `chaine.mjs` : A (114 lignes) et B (89 lignes) ont chacune 1 racine, 0 orphelin et 0 embranchement.
- **`forkSession: false` (défaut)** : même ID, même fichier. **`forkSession: true`** : nouvel ID et
  nouveau fichier (55 lignes) contenant **une copie complète** de l'historique, avec **les mêmes `uuid`** ;
  le `sessionId` et l'`entrypoint` sont réécrits (le prompt d'origine du terminal y devient `sdk-ts`).
  L'original reste intact (67 → 67 lignes). Il n'y a pas de champ « forkedFrom » : l'ancien ID ne subsiste
  que dans `session_id` / `requestSessionId` de certaines entrées copiées.
- **Reprise avec un autre `cwd`** (G1) : le CLI retrouve la session quel que soit le dossier et écrit dans
  le fichier **d'origine**. Aucun dossier projet `…-h1-autre` n'est créé. En revanche, la session tourne
  alors dans `h1/autre` : les nouvelles entrées portent `cwd: …/h1/autre`. **Un même JSONL peut donc
  mélanger plusieurs `cwd`.**
- Autre écriture observée : un dossier `memory/` vide dans le dossier projet (mémoire automatique).

### 4. Différences de format CLI / SDK (2.1.332)

Un seul échange (un prompt, une réponse) pèse déjà 240 à 450 Ko : en plus des messages, le JSONL contient
`api-request-blob` (le prompt système complet, **contenu des CLAUDE.md compris**), des `attachment`
(listes de skills, d'outils différés, d'agents…) et des métadonnées.

| Point | CLI interactif | `claude -p` | SDK TS |
|---|---|---|---|
| `entrypoint` des lignes | `cli` | `sdk-cli` | `sdk-ts` |
| `queue-operation` enqueue/dequeue avant chaque prompt | non | oui | oui |
| `data-flow-*` | oui | oui | non |
| `derived-from` (`{via: "resume"}`) | à la reprise B2 | à la reprise B3, pas à E3 | jamais |
| `file-history-snapshot`, `system/turn_duration` | oui | non | non (pas de checkpoints sans `enableFileCheckpointing`) |
| `mode` / `permission-mode` en tête de session | oui | non (en fin de tour, parfois) | non (en fin de tour, parfois) |
| Contenu du prompt `user` | chaîne | chaîne | **tableau de blocs `text`** si le prompt est une chaîne, chaîne avec l'`AsyncIterable` de B1 |
| Clés propres au `user` | `origin`, `dataFlowOn` | `dataFlowOn`, `rowSource`, `sentAtMs` | `rowSource`, `sentAtMs` |
| Titre `ai-title` généré | oui | oui | oui (« Code WALLY-H1-B ») |
| Briques internes chargées | + skills `artifact-*`, `ship-local`, `steward` ; agent `claude-code-guide` ; outils `Artifact`, `AskUserQuestion`, `SendFeedback` | absentes (3 `tool_removal` à la reprise de B) | absentes (sans `canUseTool` dans nos runs) |

Points communs utiles au parseur :
- chaque bloc de réponse (thinking, texte) est une ligne `assistant` distincte, chaînée par `parentUuid` ;
- les métadonnées sont **ré-écrites en fin de fichier** : `last-prompt` et `cost-state` à chaque passage,
  `ai-title`, `mode` et `permission-mode` souvent. Le titre se lit donc dans la fin du fichier ;
- entre 2.1.300 et 2.1.332, les écarts de format sont **uniquement des ajouts** : `rowSource`, `sentAtMs` et
  `turnPromptId` sur `user`, `madeBy` et `promptCacheRequested` sur `assistant`, `echoWireToolInputs` et
  `thread` sur `api-request`. Aucun type ni champ n'a été retiré.

### 5. Le sélecteur `/resume` du terminal masque les sessions du SDK

- `claude --resume` sans ID (écran `ecran-C1-selecteur-resume.txt`) ne liste **que** la session A, née au
  terminal. B (créée par le SDK, pourtant reprise ensuite au terminal) et le fork n'y figurent pas. La
  recherche « H1-B » répond « No sessions match "H1-B" » (`ecran-C3-…`).
- La cause se lit dans le binaire 2.1.332 : en construisant la liste, le CLI lit les 64 premiers et les 64
  derniers Ko du fichier (`Buffer.allocUnsafe(kS)`, `kS=65536`), prend le **premier** `entrypoint` du début
  (à défaut, celui de la fin), et écarte la session si c'est `sdk-cli`,
  `sdk-ts` ou `sdk-py` (`if(!a&&Lpa(i.head,i.tail))return null`). C'est **voulu et documenté** dans
  `sdk.d.ts`, à propos de `ListSessionsOptions.includeProgrammatic` : « IDE session pickers pass `false` for
  parity with terminal `/resume` ».
- Conséquences : une session **née dans l'app** n'apparaît pas dans `/resume` au terminal, mais se reprend
  avec `claude --resume <id>`. Une session née au terminal puis reprise dans l'app **reste visible** (son
  premier `entrypoint` est `cli`). Même règle, très probablement, pour `claude --continue` (non testé).
- Contournement testé (F1) : `env: { ...process.env, CLAUDE_CODE_ENTRYPOINT: 'wally' }`, valeur que le SDK
  ne remplace que si elle est absente. La session est alors **visible** dans le sélecteur
  (`ecran-F2-…`), mais le CLI **change de comportement** : 29 outils au lieu de 26, `Artifact` en plus. C'est
  non documenté et fragile ; je ne le retiens pas sans décision de Noah.

### 6. CLI embarqué ou CLI de Noah

**Versions** :

| | CLI embarqué (`@anthropic-ai/claude-agent-sdk-darwin-arm64@0.3.332`) | CLI de Noah (`~/.local/bin/claude`) |
|---|---|---|
| `--version` | 2.1.332 | 2.1.332 (lien vers `~/.local/share/claude/versions/2.1.332`) |
| sha256 | `5b8214f8f082f318…` | `5b8214f8f082f318…` (identique) |
| Taille, signature | 383 795 280 octets, Team ID Q6L2SF6YDW, signé le 24 nov. 2026 | identiques |
| `claude_code_version` dans `init` | 2.1.332 | 2.1.332 |
| Avertissements SDK, stderr | aucun | aucun |
| Mises à jour | figé avec la version du SDK de l'app | mises à jour automatiques (2.1.330, .331 et .332 présents) |

**Aucun problème de compatibilité aujourd'hui** : c'est le même binaire. Seule la **dérive dans le temps**
pose question, et elle va vite : le SDK et le CLI sortent presque chaque jour (0.3.327 le 17 nov., 0.3.332
le 24 nov.). Mesures de dérive :

| Test | Simule | Résultat |
|---|---|---|
| D1 : SDK 0.3.332 + CLI 2.1.330 | CLI plus ancien que le SDK, qui relit un JSONL plus récent | OK |
| E1 : SDK **0.3.300** (14 oct.) + CLI de Noah 2.1.332 | l'app vieille de 6 semaines avec le CLI de Noah à jour (32 versions d'écart) | OK, aucun avertissement |
| E2 : SDK 0.3.300 + son CLI embarqué 2.1.300 | l'app vieille de 6 semaines avec son CLI embarqué, qui reprend une session écrite par 2.1.332 | OK |
| E3 : `claude -p` 2.1.332 sur les lignes écrites par 2.1.300 | le terminal relit ce qu'a écrit le vieux CLI de l'app | OK |

Ce que dit le SDK lui-même (`sdk.mjs`) : avec `pathToClaudeCodeExecutable`, les messages d'erreur exigent un
CLI **« at least the bundled version »**. Un CLI plus ancien que le SDK peut refuser `settings`,
`disallowedTools` ou les MCP passés par la requête `initialize` (« update Claude Code if it is older than
this Agent SDK »). Un CLI **plus récent** est donc le sens prévu. Autre point : `mcpServers` +
`pathToClaudeCodeExecutable` sans `mcpServersDelivery` déclenche l'avertissement
`CLAUDE_SDK_MCP_SERVERS_ARGV_DEPRECATED`.

**Recommandation : le CLI de Noah par défaut, l'embarqué en secours.**
1. L'app promet « exactement les mêmes sessions que le terminal » (principe 1, fonction 83). Le même binaire
   donne le même comportement, les mêmes correctifs, le même format JSONL et la même lecture des réglages,
   plugins et hooks que le terminal, sans reconstruire l'app à chaque version quotidienne. Avec
   l'embarqué, l'app ferait tourner un Claude Code en retard de plusieurs semaines sur le terminal.
2. Le sens de dérive qui en découle (CLI ≥ SDK) est celui que le SDK supporte, et il a tenu sur 32 versions
   (E1).
3. Garde-fou en quelques lignes : si `~/.local/bin/claude` est absent, ou si sa version est inférieure à
   celle du CLI embarqué (la version `init.claude_code_version` ou `claude --version`, comparée à
   l'embarqué), on retombe sur l'embarqué. Le SDK numérote 0.3.N pour le CLI 2.1.N ; c'est une
   convention observée, non documentée : comparer les sorties `--version`.
4. Passer le **chemin du lien** (`~/.local/bin/claude`), pas sa cible résolue : les mises à jour changent le
   lien et finissent par supprimer les vieilles versions. Le passer en **absolu** : une app lancée depuis
   le Dock n'a pas `~/.local/bin` dans son `PATH`.

## Verdict

- **H1 sens 1 (terminal → SDK) : VERT.**
- **H1 sens 2 (SDK → terminal) : VERT** pour la reprise par ID (interactif et `-p`), **ORANGE** pour la
  découverte : invisible dans le sélecteur `/resume` du terminal.
- **JSONL : VERT.** Une session = un fichier, toujours écrit à la suite par tous les côtés, toutes versions
  confondues. Le principe 1 de la spec tient.
- **CLI** : identiques aujourd'hui. Utiliser celui de Noah par défaut, avec l'embarqué en secours.

## Conséquences pour la spec

1. **§5, ligne « Session commencée ou reprise dans l'app »** : à préciser. Elle se reprend au terminal avec
   `claude --resume <id>`, **pas via le sélecteur `/resume`**, qui masque les sessions nées dans l'app.
   L'app doit donc offrir une action « Reprendre au terminal » qui copie `cd <cwd> && claude --resume <id>`
   (ou ouvre Terminal avec). Le contournement `CLAUDE_CODE_ENTRYPOINT` est à soumettre à Noah, et n'est pas
   recommandé.
2. **Runner (phase 4)** :
   - toujours passer `resume: <id>` **avec le `cwd` d'origine de la session**, lu dans le JSONL. Sinon la
     reprise réussit mais Claude travaille dans le mauvais dossier ;
   - laisser `forkSession` à `false` pour « Reprendre » (les forks sont en v2) ;
   - `settingSources` omis suffit à charger CLAUDE.md, plugins, MCP et hooks comme au terminal ;
   - le mode SDK n'a pas les briques internes de l'interactif. **Vérifier en phase 4 qu'`AskUserQuestion`
     (fonction 28) est disponible quand `canUseTool` est fourni** : il était absent de nos sessions SDK,
     lancées sans `canUseTool`.
3. **CLI** : `pathToClaudeCodeExecutable: path.join(os.homedir(), '.local/bin/claude')` avec le garde-fou
   du §6. Si l'embarqué est gardé en secours dans le `.app`, il pèse 384 Mo par architecture et doit être
   sorti de l'asar (`asarUnpack` du paquet `@anthropic-ai/claude-agent-sdk-darwin-arm64` : le SDK le lance
   avec `spawn`, qui ne peut pas exécuter un binaire dans une archive asar ; à vérifier en phase 1).
   Mettre à jour le SDK de l'app régulièrement pour garder un petit écart.
4. **Parseur et indexeur (phase 2)** :
   - accepter les deux formes de contenu `user` : chaîne ou tableau de blocs ;
   - ignorer proprement les nombreux types qui ne sont pas des messages : `attachment`, `api-request*`,
     `queue-operation`, `mode`, `permission-mode`, `atis-latch`, `cost-state`, `data-flow-*`,
     `derived-from`, `file-history-snapshot`, `last-prompt`, `ai-title` ;
   - tolérer les champs inconnus (le format grossit par ajouts) ;
   - les `uuid` ne sont **pas uniques entre sessions** (un fork les recopie) : clé `(sessionId, uuid)` ;
   - lire le titre dans la **fin** du fichier et le projet dans le chemin ou le premier `cwd` (le `cwd`
     peut changer en cours de session) ;
   - `entrypoint` dit qui a écrit chaque tour (terminal `cli`, `-p` `sdk-cli`, app `sdk-ts`) : de quoi
     afficher la provenance d'un tour.
5. **Fixtures** : ne jamais committer un JSONL réel tel quel. Même une session jetable contient le prompt
   système et le contenu des CLAUDE.md (`api-request-blob`). Il faut les nettoyer ou les générer.
6. **Scan (phase 0, item mesure)** : les fichiers sont gros pour peu de conversation (240 à 570 Ko ici). Le
   CLI lui-même ne lit que les 64 premiers et les 64 derniers Ko de chaque fichier pour sa liste ; même
   stratégie à mesurer.
7. À noter pour plus tard : le SDK expose `listSessions({ dir, includeProgrammatic })`, `getSessionInfo`
   et `renameSession` (qui ajoute une entrée `custom-title`), utiles pour l'indexeur et pour « Renommer »
   (fonction 11).

## Reproduire

```sh
cd ~/app-idea/wally/spikes/h1-reprise
# Terminal → SDK
../clean-env.sh node tmux.mjs start "$HOME/app-idea/wally/spikes/clean-env.sh $HOME/.local/bin/claude --model haiku"
../clean-env.sh node tmux.mjs key Down; ../clean-env.sh node tmux.mjs key Enter   # confiance : « Yes, I trust »
../clean-env.sh node tmux.mjs submit "Retiens le code WALLY-H1-A et réponds juste OK."
../clean-env.sh node tmux.mjs submit "/exit"; ../clean-env.sh node tmux.mjs kill   # l'ID s'affiche à la sortie
../clean-env.sh node sdk-query.mjs --label A4 --resume <id> --prompt "Quel code t'ai-je donné ?" --expect WALLY-H1-A
# Variantes : --exe ~/.local/bin/claude | --fork | --stream | --cwd <dossier> | --sdk <autre sdk.mjs> | --entrypoint <valeur>
# SDK → terminal
../clean-env.sh node sdk-query.mjs --label B1 --stream --prompt "Retiens le code WALLY-H1-B et réponds juste OK."
../clean-env.sh node tmux.mjs start "$HOME/app-idea/wally/spikes/clean-env.sh $HOME/.local/bin/claude --model haiku --resume <id>"
(cd ~/wally-spike-sandboxes/h1 && ~/app-idea/wally/spikes/clean-env.sh ~/.local/bin/claude -p --resume <id> --output-format json "Le code ?")
# Inspection
node jsonl.mjs list | snap <label> <id> | diff <labelAvant> <id> <label> | show <id>
node chaine.mjs
```

Fichiers : `lib.mjs` (helpers), `sdk-query.mjs` (un tour SDK et ses mesures), `tmux.mjs` (pilote du CLI
interactif), `jsonl.mjs` (instantanés et différences), `chaine.mjs` (synthèse finale), `mesures/`
(synthèses JSON et écrans). Les copies brutes des JSONL sont restées hors du dépôt.
