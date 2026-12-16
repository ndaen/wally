# TODO — wally

Plan de travail **en cours**. Les numéros entre parenthèses renvoient à `docs/cloudcli-inventaire.md`.
Un item = une action vérifiable ; un commit par tâche. La v1 et tous les plans terminés (sécurité,
`!shell`, steer + épingles, mise à jour auto, Linky, phases 0 à 6, `/clear`, export Markdown, boutons commandes 1.5.2) sont
dans `docs/archive/TODO-termine.md` : à consulter seulement pour retrouver une décision ou une preuve.
**Quand un plan est clos, le déplacer dans l'archive** (cf. LESSONS).

---

## Architecture en une page (fil rouge de toutes les phases)

```
Processus principal (Node, Electron)                 Fenêtre (React)
├─ sessions/liste     SDK listSessions par projet     ├─ Barre des sessions
├─ sessions/suivi     fs.watch + registre terminal    ├─ Onglets : Chat | fichiers…
├─ sessions/model     SDK + sous-agents → modèle ◄─┐  ├─ Chat (messages, cartes, agents)
├─ runner             Agent SDK (query, resume)   │   ├─ Barre de prompt + demandes
├─ files              arbo, lecture, git status   │   └─ Colonne fichiers + changements
└─ ipc                pont typé (preload)  ───────┴──► événements normalisés
```

**Décision structurante** : un seul modèle de conversation (`sessions/model`), alimenté
par deux sources : la relecture via le SDK et les fichiers des sous-agents (historique, sessions du terminal) et le flux du
SDK (sessions pilotées par l'app). Les deux produisent les mêmes événements, avec les
sous-agents en arbre récursif par `parent_tool_use_id`. C'est ce qui évite le défaut de
CloudCLI (affichage reconstruit après coup, sur un seul niveau).

---

---

## En cours

### Plan v2 — ordre de livraison (validé par Noah, 8 déc. 2026)

**Objectif** : livrer le reste de la v2 de `docs/spec.md` (§ « v2 probable ») dans l'ordre des dépendances, une version par ligne, de 1.6.0 à 2.0.0.

**Contexte** : départ à 1.5.0. Nouvelle fonction → `1.(x+1).0` ; on passe à `2.0.0` quand toutes les tâches de la v2 sont faites. Les numéros renvoient à `docs/cloudcli-inventaire.md`. Chaque version suit le cycle : plan détaillé en session (explorer, planifier), une tâche par session, un commit par tâche, puis bump de version.

**Versions** (hypothèse : 4 versions avant la 2.0.0 ; à ajuster) :
- [ ] **1.6.0 — Export (51) + questions à côté (40)** : petits et indépendants ; l'export est en lecture seule ; les questions à côté prolongent steer (1.2.0).
- [ ] **1.7.0 — Éditer et renvoyer un message (42)** : premier branchement de conversation ; spike SDK d'abord (`resumeSessionAt` ou équivalent).
- [ ] **1.8.0 — Forks (14)** : réutilise le mécanisme de branchement de la 1.7.
- [ ] **1.9.0 — Workflows (59)** : le plus flou ; spike + mini-spec avant toute tâche de code.
- [ ] **2.0.0 — Accès depuis le téléphone (94)** : serveur, authentification, autre interface ; taille d'un projet à part.

**Coupes si moins de versions** (dans cet ordre) : 1) le téléphone sort de la v2 et devient un projet à part ; 2) les workflows passent en v3 ; 3) l'export glisse vers la version suivante si la 1.6 est trop chargée.

**Prochaine étape** : tâche V de la 1.6.0 (ci-dessous). E1, Q1, Q2 et Q3 faites.

#### Détail 1.6.0 — Export (51) + questions à côté (40) (décisions de Noah, 8 déc. 2026)

**Contexte** : l'export Markdown existe déjà (`src/renderer/src/lib/exportMarkdown.ts`, `conversationMarkdown`/`exportFileName` ; `App.tsx` ~l.304 `exportConversation('save'|'copy')`, ⌘K `export-save`, IPC `saveText` dans `src/shared/ipc.ts` / `src/preload/index.ts` / `src/main/index.ts`). Questions à côté : le SDK n'expose qu'un message de progression `side_question` (`sdk.d.ts` ~l.5645, /btw ~l.6125) mais pas de méthode ; `forkSession()` (~l.909), `persistSession:false` (~l.1962), `resumeSessionAt` existent. Décisions : export = **HTML autonome + JSON** en plus du Markdown ; question à côté = **panneau latéral éphémère** (raccourci ou `/btw`), jamais écrite dans le fil ; **spike d'abord**.

- [x] **E1. Export HTML + JSON (51)** : `src/renderer/src/lib/exportHtml.ts` (page autonome, CSS en ligne, thème clair/sombre, mêmes blocs que le Markdown : texte, outils, thinking, sous-agents repliés ; échapper tout contenu) et `exportJson.ts` (items du modèle `src/shared/model.ts`, sans champs internes) ; `exportFileName` prend l'extension ; `saveText` propose le format (filtres de la boîte native) ; `App.tsx` + ⌘K : « Exporter en HTML… », « Exporter en JSON… » à côté du Markdown ; menu d'export existant (`onExportMenu`) étendu. Vérif : tests unitaires (échappement, titres, conversation vide, blocs d'outils), ouverture du HTML dans Playwright (capture dans `.claude/screenshots/playwright/`), `npm test` + typecheck + lint.
- [x] **Q1. Spike questions à côté** : `spikes/btw/` (+ `RESULTAT.md`) ; en réel avec haiku et un `CLAUDE_CONFIG_DIR` jetable (LESSONS) : (a) `forkSession` puis `query` du fork avec `persistSession:false` — le fork écrit-il un JSONL ? ; (b) la requête de contrôle `side_question` du CLI (/btw) via le flux du run vivant ; (c) comportement pendant un tour actif et coût. Livre : le mécanisme retenu, ses pièges (consigner dans `LESSONS.md`). Vérif : sessions d'origine intactes (JSONL inchangé), budget quota prévu avant.
- [x] **Q2. Questions à côté — main** : `src/main/runner/aside.ts` (+ test) selon Q1 ; canal IPC `askAside`/réponse d'un bloc (invoke), indicateur « en cours » via `control_request_progress` (`src/shared/ipc.ts`, `preload`, `main/index.ts`, types `src/shared/runner.ts`) ; refus propre si session tenue par le terminal ; annulation. Vérif : tests unitaires avec un double fidèle à la séquence réelle, test réel haiku (`runner.real.test.ts` ou fichier voisin), JSONL de la session non modifié.
- [x] **Q3. Questions à côté — UI** : `/btw <question>` et raccourci dans `ComposerBar.tsx` ; panneau latéral éphémère (attente puis markdown, fermer = annule, rien dans la conversation) dans `src/renderer/src/components/` ; état dans `src/renderer/src/state/`. Vérif : bac à sable `composer-sandbox`, e2e Playwright `_electron`, recette réelle courte.
- [x] **V. Version 1.6.0** : cocher 40 et 51 dans `docs/cloudcli-inventaire.md`, README, bump `package.json` → `1.6.0`, commit, (push de `main` par Noah → release automatique).

**Note Q3** : fait. `/btw <question>` (+ ⌥↵) dans `ComposerBar`, `state/aside.ts` (`useAside`, annule à la fermeture/au démontage), `components/AsidePanel.tsx` (panneau `fixed` à droite, liens de fichiers actifs), Échap dans la barre ferme le panneau avant d'arrêter Claude ; refusé dans un brouillon (avis) et sur une session verrouillée. Vérifié : e2e réel `tests/e2e/aside.real.spec.ts`, bac à sable, recette manuelle de Noah sur `Wally.app`. Non traité (suggestions de review) : panneau ancré dans la colonne du chat plutôt que `fixed` (recouvre Fichiers), question perdue si erreur (barre déjà vidée), pièces jointes ignorées sans avis, pas d'e2e déterministe de l'annulation, modèle de la session non transmis (`model?` dans `AsideRequest`). Piège : le singleton d'instance fait quitter `dist/…/Wally.app` en silence (code 0) si Wally est déjà ouvert.

**Note Q2** : fait (`aside.ts`, `service.askAside`/`cancelAside`, IPC `askAside`/`cancelAside`, types `AsideRequest`/`AsideAnswer` dans `shared/runner.ts`). Pas d'événement `control_request_progress` : l'invoke en attente est l'indicateur « en cours » (la réponse arrive d'un bloc ; annulée : `{ text: null }`). Pour Q3 : le CLI jetable prend le modèle par défaut des réglages, pas celui de la session (option : `model?` dans `AsideRequest`) ; non traité : test unitaire du chemin run vivant, question sur run au repos en réel, fermeture pour inactivité pendant la question (erreur « La session s'est arrêtée »).

**Note Q1** (`spikes/btw/RESULTAT.md`) : mécanisme = `Query.askSideQuestion(question, {signal})`, en parallèle d'un tour actif, rien dans la conversation, réponse d'un bloc (pas de flux de tokens ; `control_request_progress` = indicateur « en cours »). Sans run vivant : `Query` éphémère `resume` + `persistSession:false` + recette de la sonde (hooks/MCP coupés), puis `close()` : JSONL intact. Pas de `forkSession()`. Pas de `break` dans le `for await`. Reste non testé : permission en attente, deux questions simultanées. Le critère d'arrêt du plan ne se déclenche pas.

**Note E1** : le HTML affiche le texte de Claude brut (seuls les blocs ``` sont mis en forme, découpage maison). Piste : `renderToStaticMarkup(<Markdown remarkPlugins={[remarkGfm]}>)` (sans `rehype-raw`) pour gras/listes/tableaux. Le filtre de la boîte d'enregistrement suit l'extension du nom (`SAVE_FILTERS`, `src/main/index.ts`) ; pas de e2e dédié au HTML.

**Ordre et notes** : E1 et Q1 sont indépendantes ; chaque tâche = une session = un commit. Si Q1 montre que le fork jetable est impossible sans polluer `~/.claude/projects/`, s'arrêter et re-planifier Q2/Q3 avec Noah.
