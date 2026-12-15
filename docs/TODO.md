# TODO — wally

Plan de travail **en cours**. Les numéros entre parenthèses renvoient à `docs/cloudcli-inventaire.md`.
Un item = une action vérifiable ; un commit par tâche. La v1 et tous les plans terminés (sécurité,
`!shell`, steer + épingles, mise à jour auto, Linky, phases 0 à 6, `/clear`, export Markdown) sont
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

### Plan — Boutons « copier » et « ! » sur les commandes, version 1.5.2 (demande de Noah, 16 déc. 2026)

**Objectif** : livrer en **1.5.2** (correctif de confort, pas de nouvelle fonction du plan v2) : une commande affichée (code en ligne de type `npm run dev` ou bloc shell, dans le chat comme dans un `.md` ouvert en onglet) porte au survol deux boutons : copier dans le presse-papier, et pré-remplir la barre de prompt en `!commande` (jamais d'exécution directe).

**Décisions de Noah** : périmètre = **commandes seulement** (pas les noms de fichiers ni les identifiants) ; « ! » = **pré-remplir** la barre, sans exécuter ; boutons **au survol** (et au focus clavier).

**Contexte** : `src/renderer/src/chat/markdown/Markdown.tsx` (`code:` du Markdown, ~l.215, `INLINE_CODE` ; `Pre` → `CodeBlock`) sert le chat ET `viewer/MarkdownPreview.tsx`. `CodeBlock.tsx` a déjà un `CopyButton` (`chat/ui.tsx`). Barre de prompt : `composer/ComposerBar.tsx` (`shellInput`, brouillon `text`, `onQueueRestored(draftKey, …)` dans `composer/lib/queueRestore.ts` = modèle de bus d'événements) ; une seule `ComposerBar` est montée (`key={draftKey}` dans `PromptArea.tsx`), donc un bus module sans clé suffit, y compris depuis le viewer. Sandboxes : `npm run sandbox`. LESSONS : pas d'`innerHTML`, `navigator.clipboard` déjà employé.

**Tâches** :
- [x] **B1. Détection + bus (logique pure)** : `src/renderer/src/chat/lib/commandLike.ts` (`isCommand(text)` : une ligne, premier mot dans une liste d'exécutables courants `npm npx pnpm yarn node git brew cd ls cat curl gh docker make python pip claude…` ou chemin `./…`, jamais un chemin de fichier ni une URL seule ; `shellCommandOf(codeBlock, lang)` : langs `bash sh zsh shell console`, retire un `$ ` de tête) et `composer/lib/shellPrefill.ts` (bus : `requestShellPrefill(cmd)`, `onShellPrefill(listener)`, `hasShellTarget()` via `useSyncExternalStore`). `ComposerBar` s'abonne : si la saisie est vide, met `!commande`, focus, curseur en fin ; sinon notice « La barre contient déjà un brouillon » sans rien écraser ; verrouillée → pas d'abonné, donc pas de bouton « ! ». Vérif : tests unitaires (détection : positifs/négatifs, `$ `, multi-ligne refusé pour « ! ») + bus.
- [x] **B2. Boutons dans le rendu** : composant `CommandActions` (copier + « ! », visibles au survol/focus, `aria-label`, retour « Copié ») ; branché sur le code en ligne reconnu par `isCommand` (`Markdown.tsx`) et sur `CodeBlock` shell (copier existe déjà ; ajouter « ! » si une seule ligne). Copier pour une commande multi-ligne, « ! » seulement mono-ligne. Marche tel quel dans `MarkdownPreview`. Vérif : tests de rendu (`Markdown.test.ts`), bac à sable `viewer-sandbox` (tableau comme la capture de Noah) + capture dans `.claude/screenshots/playwright/`.
- [x] **B3. e2e + doc** : spec Playwright `_electron` (survol du code en ligne dans un `.md` ouvert, clic « ! » → la barre contient `!npm run dev`, rien d'exécuté ; clic copier) ; ligne dans le README / `docs/spec.md` §fonctions ; pas de bump ici (voir V). Vérif : typecheck, lint, `npm test`, `npm run test:e2e`.

  - Note B3 : la barre de prompt est cachée sur un onglet fichier ; `onShellPrefillRequested` (ChatPane) repasse sur le chat, focus après rendu. Reste connu : le « ! » apparaît aussi dans l'aperçu rapide (modale), où il remplit la barre derrière sans focus.

- [x] **V. Version 1.5.2** : bump `package.json` et `package-lock.json` → `1.5.2` (embarque aussi le commit `7e876e0` : confirmation native mise à jour et confiance, `author` neutre), commit ; Noah pousse `main`, approuve l'environnement `release`, lance `scripts/publish-draft.sh 1.5.2`.

**Questions ouvertes (tranchées par défaut, à corriger si besoin)** : brouillon non vide = refus avec avis (pas de remplacement) ; la liste d'exécutables est volontairement courte et extensible.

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

**Prochaine étape** : tâche Q1 de la 1.6.0 (ci-dessous). E1 faite.

#### Détail 1.6.0 — Export (51) + questions à côté (40) (décisions de Noah, 8 déc. 2026)

**Contexte** : l'export Markdown existe déjà (`src/renderer/src/lib/exportMarkdown.ts`, `conversationMarkdown`/`exportFileName` ; `App.tsx` ~l.304 `exportConversation('save'|'copy')`, ⌘K `export-save`, IPC `saveText` dans `src/shared/ipc.ts` / `src/preload/index.ts` / `src/main/index.ts`). Questions à côté : le SDK n'expose qu'un message de progression `side_question` (`sdk.d.ts` ~l.5645, /btw ~l.6125) mais pas de méthode ; `forkSession()` (~l.909), `persistSession:false` (~l.1962), `resumeSessionAt` existent. Décisions : export = **HTML autonome + JSON** en plus du Markdown ; question à côté = **panneau latéral éphémère** (raccourci ou `/btw`), jamais écrite dans le fil ; **spike d'abord**.

- [x] **E1. Export HTML + JSON (51)** : `src/renderer/src/lib/exportHtml.ts` (page autonome, CSS en ligne, thème clair/sombre, mêmes blocs que le Markdown : texte, outils, thinking, sous-agents repliés ; échapper tout contenu) et `exportJson.ts` (items du modèle `src/shared/model.ts`, sans champs internes) ; `exportFileName` prend l'extension ; `saveText` propose le format (filtres de la boîte native) ; `App.tsx` + ⌘K : « Exporter en HTML… », « Exporter en JSON… » à côté du Markdown ; menu d'export existant (`onExportMenu`) étendu. Vérif : tests unitaires (échappement, titres, conversation vide, blocs d'outils), ouverture du HTML dans Playwright (capture dans `.claude/screenshots/playwright/`), `npm test` + typecheck + lint.
- [ ] **Q1. Spike questions à côté** : `spikes/btw/` (+ `RESULTAT.md`) ; en réel avec haiku et un `CLAUDE_CONFIG_DIR` jetable (LESSONS) : (a) `forkSession` puis `query` du fork avec `persistSession:false` — le fork écrit-il un JSONL ? ; (b) la requête de contrôle `side_question` du CLI (/btw) via le flux du run vivant ; (c) comportement pendant un tour actif et coût. Livre : le mécanisme retenu, ses pièges (consigner dans `LESSONS.md`). Vérif : sessions d'origine intactes (JSONL inchangé), budget quota prévu avant.
- [ ] **Q2. Questions à côté — main** : `src/main/runner/aside.ts` (+ test) selon Q1 ; canal IPC `askAside`/événement de réponse en flux (`src/shared/ipc.ts`, `preload`, `main/index.ts`, types `src/shared/runner.ts`) ; refus propre si session tenue par le terminal ; annulation. Vérif : tests unitaires avec un double fidèle à la séquence réelle, test réel haiku (`runner.real.test.ts` ou fichier voisin), JSONL de la session non modifié.
- [ ] **Q3. Questions à côté — UI** : `/btw <question>` et raccourci dans `ComposerBar.tsx` ; panneau latéral éphémère (flux markdown, fermer = annule, rien dans la conversation) dans `src/renderer/src/components/` ; état dans `src/renderer/src/state/`. Vérif : bac à sable `composer-sandbox`, e2e Playwright `_electron`, recette réelle courte.
- [ ] **V. Version 1.6.0** : cocher 40 et 51 dans `docs/cloudcli-inventaire.md`, README, bump `package.json` → `1.6.0`, commit, (push de `main` par Noah → release automatique).

**Note E1** : le HTML affiche le texte de Claude brut (seuls les blocs ``` sont mis en forme, découpage maison). Piste : `renderToStaticMarkup(<Markdown remarkPlugins={[remarkGfm]}>)` (sans `rehype-raw`) pour gras/listes/tableaux. Le filtre de la boîte d'enregistrement suit l'extension du nom (`SAVE_FILTERS`, `src/main/index.ts`) ; pas de e2e dédié au HTML.

**Ordre et notes** : E1 et Q1 sont indépendantes ; chaque tâche = une session = un commit. Si Q1 montre que le fork jetable est impossible sans polluer `~/.claude/projects/`, s'arrêter et re-planifier Q2/Q3 avec Noah.
