# Spec v1 — app desktop pour les sessions Claude Code

> Statut : **validée par Noah le 30 nov. 2026** (décisions au §8). Rédigée à partir de la maquette
> (https://image-coffee-33784424.figma.site/, capture : `maquette.png`), de l'inventaire CloudCLI
> (`cloudcli-inventaire.md`) et des réponses de Noah.
> Nom : **Wally**. On repart de zéro : l'ancien code (août 2026) est archivé dans la branche
> `archive/v0` (tag `v0-archive`), et on ne s'en sert pas.

## 1. En une phrase

Une app Mac qui affiche **exactement les mêmes sessions Claude Code que le terminal**, mais lisibles :
texte mis en forme, fichiers ouvrables en onglets, liens cliquables, sous-agents visibles. Ce n'est pas un terminal.

## 2. Principes

1. **Une seule source de vérité : `~/.claude/projects/`.** Une session commencée au terminal apparaît dans l'app. Une session commencée dans l'app se reprend au terminal avec `claude --resume`. L'app ne garde pas de copie des conversations.
2. **Le chat d'abord.** Les fichiers s'ouvrent à côté du chat, jamais à sa place.
3. **Tout ce qui pilote Claude passe par la barre de prompt** : modèle, effort, mode de permission, pièces jointes, commandes, réponses aux demandes de Claude.
4. **Les sous-agents sont des citoyens de première classe** : visibles en direct, imbriqués, arrêtables. C'est le point où CloudCLI échoue (voir la fin de l'inventaire).
5. **Simple** : mono-utilisateur, local, pas de compte, pas de serveur à lancer.

## 3. Écran (d'après la maquette)

```
┌──────────────┬───────────────────────────────────────────┬──────────────┐
│ Sessions     │ Titre de session · branche · ~/chemin     │ Files        │
│ [Recherche⌘K]│ ┌ [Chat] [auth.ts ×] [README.md ×] ─────┐  │ arborescence │
│ ● Session 1  │ │                                       │  │ du projet    │
│   projet · 2m│ │  messages, cartes d'outils,           │  │ de la session│
│ ○ Session 2  │ │  cartes de sous-agents                │  │              │
│   ...        │ │                                       │  ├──────────────┤
│              │ └───────────────────────────────────────┘  │ Changes (2)  │
│ Archivées ⚙  │ [ demandes de Claude au-dessus de la barre ]│ M auth.ts    │
│              │ [ barre de prompt : modèle·mode·@·/·📎·⏹ ] │ branche      │
└──────────────┴───────────────────────────────────────────┴──────────────┘
```

- **Colonne gauche, les sessions** : liste **plate**, de la plus récente à la plus ancienne, tous projets confondus. Chaque ligne affiche le titre, le nom du projet, une date relative et une pastille d'état (en cours dans l'app, en cours au terminal, attend ta réponse, terminée). Recherche ⌘K, nouvelle session (choix du dossier), Archivées, Réglages.
- **Centre, onglets façon IDE** : l'onglet **Chat** est toujours le premier et ne se ferme pas. Chaque fichier ouvert ajoute un onglet après lui.
- **Aperçu rapide** : la barre espace (ou ⌥-clic) sur un fichier l'ouvre dans une **modal**, sans créer d'onglet.
- **Colonne droite, les fichiers** : arborescence du projet de la session, fichiers modifiés (Git, en lecture seule) et branche courante. Les deux colonnes latérales se replient.

## 4. Fonctions de la v1

Les numéros renvoient à `cloudcli-inventaire.md`. C'est la proposition de Claude, que Noah n'a pas contestée le 30 nov. Elle reste ajustable avant le début de chaque phase.

**Interface entièrement en français.**

### Sessions
- Découverte de toutes les sessions, y compris celles du terminal, et mise à jour live de la liste (1, 2).
- **Sessions automatiques** (lancées par des scripts en `claude -p`, `entrypoint` `sdk-cli`, ex. 115 sessions de career-ops en deux semaines) : **masquées par défaut**, un interrupteur « Sessions automatiques » les affiche. Les sessions créées par Wally restent toujours visibles.
- Liste plate des sessions récentes (4) ; projet affiché sur chaque ligne, sans regroupement par dossier.
- **Les sessions de claude-mem (`*claude-mem-observer*`) sont masquées.** Elles représentent 1 491 des 1 652 sessions présentes sur ton Mac.
- Pastilles d'état (5, 17), y compris « en cours dans le terminal ».
- Recherche sur les titres et dans le contenu des conversations (7).
- Renommer, archiver, désarchiver une session (11, 12) — écrit au même endroit que le `/rename` du terminal, donc visible des deux côtés ; désactivé pour une session en cours au terminal. Titre affiché : le `/rename` ou le titre généré par Claude, sinon le **premier** prompt (19).
- Historique disponible : celui que le CLI garde sur le disque. `cleanupPeriodDays` passé de 14 à **30 jours** le 30 nov. 2026 (choix de Noah).
- Reprendre n'importe quelle session (18).

### Chat
- Streaming (20). Markdown riche : tableaux, code coloré, bouton copier, Mermaid (21).
- **Commandes** (ajout 1.5.2) : au survol d'une commande (code en ligne ou bloc shell), « copier » et « ! » (pré-remplit la barre en `!commande`, sans exécuter ; jamais d'écrasement d'un brouillon).
- Raisonnement repliable (23).
- Cartes d'outils lisibles : Read avec extrait, Edit/Write avec diff, Bash avec sortie, Grep, Todo, Web (24), regroupées quand elles se suivent (26).
- **Tout chemin de fichier ou URL est cliquable** (52) : un fichier s'ouvre dans un onglet, une URL dans le navigateur.
- Longues conversations fluides (virtualisation, 53). Copier un message (50).
- Compaction affichée sur une ligne (44).

### Barre de prompt (tout passe par elle)
- Modèle et effort (32), mode de permission default / acceptEdits / plan / auto, mémorisé par projet (31).
- Pièces jointes images et fichiers (34), `@` pour mentionner un fichier (35), `/` pour les commandes et les skills (36).
- Stop et Échap (37). Les messages tapés pendant un tour partent en file d'attente (38).
- Historique des prompts avec ↑/↓ (48). Brouillon gardé par session (49).
- Jauge de contexte et d'usage (45). Indicateur d'activité (47).
- **Au-dessus de la barre**, les demandes de Claude : permission Autoriser / Refuser / Toujours (27), questions AskUserQuestion (28), validation du plan (30).

### Sous-agents (les deux affichages)
- **Carte dépliable dans le chat** (57) : type, prompt, modèle, statut, chrono et étapes **en direct**, prose comprise. Les sous-agents imbriqués s'affichent dans la carte de leur parent (58).
- **Panneau « Agents »** qui s'ouvre depuis la carte ou depuis le bandeau des tâches de fond (46) : la liste des agents de la session (en cours, terminés), avec le fil complet de chacun, imbriqués compris.
- Fin de tâche rattachée à la bonne carte (60). Arrêter un agent ou tout arrêter, ce qui arrête **réellement** le processus (61).

### Fichiers
- Arborescence avec recherche (62).
- Onglets de fichiers avec coloration, **en lecture seule** : aucune édition dans l'app (64 en lecture, 65).
- Markdown : rendu par défaut, HTML compris (désinfecté, comme sur GitHub), bascule vers la source (66). Aperçu des images et des PDF (67). Images distantes en `https:` seulement.
- « Formater » : un fichier compressé (JSON sur une ligne, JS minifié…) s'affiche indenté ; le fichier n'est jamais modifié (retour de Noah, 1er déc. 2026).
- Fichiers modifiés de la session, avec leur diff (70, lecture seule).

### Divers
- Palette ⌘K : sessions, fichiers, actions (97).
- Notifications du bureau quand Claude attend une réponse ou a fini (92).
- Thème sombre de la maquette (98, sans thème clair en v1).
- Respect de CLAUDE.md, des hooks, des agents, des skills et des MCP de l'utilisateur, exactement comme au terminal (83).

### Après la v1 : Linky (ajouté le 2 déc. 2026, facultatif)
- Publier un dossier ou une page `.html` / `.htm` avec la CLI `linky` (sans elle, rien n'apparaît) : clic
  droit dans la colonne Fichiers ou sur un lien de fichier du chat, bouton « Publier » de l'onglet, ⌘K.
- Une modal règle la durée, le mot de passe (généré) et le domaine ; l'URL est copiée. Une page déjà en
  ligne pour le chemin se met à jour (`push`) ou se retire (`rm`, avec confirmation). Le reste de la
  gestion des pages (liste complète, domaines) reste dans la CLI.
- Les fichiers du projet restent en lecture seule : Wally n'y écrit rien.

### Hors v1 (plus tard, ou jamais)
- **v2 probable** : steer (39), questions à côté (40), éditer et renvoyer un message (42), export (51), forks (14), épingles (13), accès depuis le téléphone (94, c'est la partie « futur Wally »).
- **v3** : workflows (59), repoussés le 24 déc. 2026.
- **Exclu** : terminal intégré (77), gestion MCP, skills et permissions dans l'UI (79–82 : le CLI le fait déjà), Git complet (71–76), autres agents comme Codex ou Cursor (84–88), TaskMaster, plugins, comptes et login, API REST, voix.

## 5. Sessions terminal ↔ app (vérifié en phase 0)

| Situation | Comportement |
|---|---|
| Session terminée au terminal | Visible dans l'app, reprise possible depuis l'app : même fichier, écrit à la suite, historique intact (H1). L'app repasse toujours le dossier d'origine de la session. |
| Session **en cours** au terminal | Détectée par le registre `~/.claude/sessions/<pid>.json` que tient chaque processus Claude Code (H6). Badge « dans le terminal » avec son état : travaille, **attend ta réponse** (permission, question, menu), en pause. Suivi **en direct, message par message**, avec 0,1 à 0,3 s de retard : le CLI n'écrit pas mot à mot (H2). **Lecture seule** : le CLI n'empêche pas deux écrivains sur une même session, c'est Wally qui verrouille. |
| Session commencée ou reprise dans l'app | Même fichier que le CLI, reprise possible au terminal avec son ID. Le sélecteur `/resume` du terminal ne liste pas les sessions nées dans l'app (choix de Claude Code pour les sessions programmatiques) → bouton **« Reprendre au terminal »** qui copie `cd <dossier> && claude --resume <id>`. |
| Session compactée | **Comme le terminal** (choix de Noah) : le résumé de compaction, dépliable, puis la suite. L'historique d'avant la compaction n'est pas affiché en v1. |

## 6. Choix technique (décidé par Claude, Noah est client)

**Electron + React + TypeScript, avec le Claude Agent SDK officiel dans le processus principal.**

Pourquoi :
- **Le SDK officiel n'existe qu'en TypeScript et en Python.** Il gère les permissions (`canUseTool`), la reprise de session, le streaming des sous-agents et l'interruption. Electron l'embarque directement. En Swift ou en Tauri, il faudrait un processus Node à côté, donc deux runtimes à faire dialoguer.
- **L'essentiel de l'interface est du texte riche** : Markdown, code coloré, diffs, éditeur. C'est le terrain naturel du web (CodeMirror, Shiki). En SwiftUI, il faudrait tout refaire ou passer par une WebView de toute façon.
- **L'authentification par token marche déjà** : le SDK lance le CLI avec l'environnement, et le LaunchAgent mis en place le 27 nov. fournit `CLAUDE_CODE_OAUTH_TOKEN` aux apps lancées depuis le Dock.
- **Plus tard, le téléphone** : le cœur (sessions, runs, agents) reste séparé de l'UI, ce qui permettra d'exposer le même front en web via Tailscale sans réécrire.
- Le prix à payer est une app plus lourde en mémoire qu'une app native. Pour un outil de dev ouvert toute la journée, c'est acceptable ; c'est aussi le choix de l'app Claude officielle et de CloudCLI Desktop.

Briques retenues après la phase 0 :
- **CLI** : celui du terminal de Noah (`/Users/ndaen/.local/bin/claude`, chemin absolu car l'app lancée du Dock n'a pas `~/.local/bin` dans son PATH), le CLI embarqué par le SDK en secours.
- **Lecture des sessions** : les fonctions du SDK (`listSessions` projet par projet, `getSessionInfo`, `getSessionMessages`, `renameSession`, `archiveSession`), sans lecteur maison ni base de données ; plus un petit lecteur maison pour les **sous-agents** (`subagents/*.jsonl` + `.meta.json`, car `getSubagentMessages` perd les appels parallèles). claude-mem est écarté par dossier avant toute lecture.
- **Direct** : `query()` avec `forwardSubagentText`, le thinking résumé, `perTaskStopAffordance` (Stop = le tour, comme Échap ; « Tout arrêter » = `stopTask` sur chaque tâche). Un seul moteur de rendu pour l'historique et le direct, fusionnés par `uuid`. Le direct ne porte que le fil principal en cours d'écriture et les tâches (`task_*`, `background_tasks_changed`) : le **contenu des sous-agents vient toujours de leurs fichiers**, écrits ~0,1 s après le flux (phase 5, `spikes/p5-agents/RESULTAT.md`), ce qui donne le même affichage pour les sessions du terminal et après un rechargement.
- **Suivi des fichiers** : `fs.watch` sur chaque JSONL suivi + un stat de secours chaque seconde (chokidar rate des écritures rapprochées, il ne sert qu'à découvrir les nouveaux fichiers) ; registre `~/.claude/sessions/` pour les sessions du terminal.
- **Recherche** : ripgrep dans les JSONL, puis vérification des lignes trouvées. Pas d'index en v1.
- **Interface** : Vite, React, Tailwind ; CodeMirror 6 en lecture seule ; Shiki ; react-markdown avec GFM et Mermaid.
- **État propre à Wally** (mode par projet, modèle et effort choisis, brouillons) : le `localStorage` de la fenêtre, persisté dans le dossier de l'app. L'historique ↑/↓ vient des prompts de la session. **Pas de SQLite.**

## 7. Hypothèses — verdicts de la phase 0 (30 nov. 2026)

Détail et mesures dans `spikes/*/RESULTAT.md`.

| # | Hypothèse | Verdict |
|---|---|---|
| H1 | Reprise croisée terminal ⇄ SDK | 🟢 Dans les deux sens, même fichier, historique intact. Réserve : sélecteur `/resume` du terminal (voir §5). |
| H2 | Suivre en direct une session du terminal | 🟢 Au grain du message (écritures groupées toutes les 100 ms), 0 ligne partielle. Rien n'est écrit pendant qu'un outil tourne ou qu'une permission attend. |
| H3 | Sous-agents en direct et imbriqués | 🟢 Fil complet en direct avec `forwardSubagentText`, imbrication sur 3 niveaux, agents de fond compris ; ids identiques en direct et dans les fichiers. |
| H4 | `canUseTool` attend la réponse de l'UI | 🟢 Prouvée le 24 août 2026 (300 s), aucun délai imposé par le SDK. |
| H5 | Stop arrête vraiment | 🟢 `interrupt()` / `stopTask()` / `close()`, aucun orphelin sur 8 arrêts. |
| H6 | Détecter une session en cours au terminal | 🟢 Registre `~/.claude/sessions/<pid>.json` : statut `busy` / `waiting` (+ ce qui est attendu) / `idle` en moins de 0,1 s ; vie du processus vérifiée par `kill(pid,0)` + date de démarrage. |
| H7 | Le SDK suffit pour lire les sessions | 🟠 Oui pour la liste (150-200 ms par projet), la conversation et les écritures partagées ; non pour l'historique d'avant compaction, le détail des sous-agents et la recherche (compléments au §6). |

## 8. Décisions de Noah (30 nov. 2026)

1. **Pas de regroupement par dossier** : une liste plate des sessions récentes suffit.
2. **Fichiers** : onglets façon IDE après l'onglet Chat, ou aperçu en modal. **Lecture seule.**
3. **Sous-agents** : carte dépliable et/ou panneau, au choix de Claude ; la spec retient les deux.
4. **Pilotage de Claude** (modèle, mode, demandes) : tout se passe autour de la barre de prompt.
5. **Pas de terminal intégré** : l'app montre les mêmes sessions que le terminal, mises en forme, avec des liens cliquables.
6. **Nom Wally, même dossier**, ancien code supprimé (archivé dans `archive/v0`) et jamais réutilisé.
7. **Interface en français.**
8. **Technique laissée à Claude** (Noah est client) : voir §6.
9. **Sessions compactées** : comme le terminal (résumé puis la suite).
10. **Sessions automatiques** (`claude -p` de scripts) : masquées par défaut, avec un interrupteur.
11. **Rétention** : 30 jours (`cleanupPeriodDays`, réglage modifié le 30 nov. 2026).
