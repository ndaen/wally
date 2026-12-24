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

### Plan 1.9.0 — installable par des amis, `npx wally-app` (validé par Noah, 24 déc. 2026)

**Contexte**

Noah veut faire tester Wally à quelques amis, gratuitement (pas de compte Apple Developer), avec une commande qui installe l'app sans blocage au premier lancement. Aujourd'hui il faut compiler depuis les sources, et l'app suppose par endroits la configuration de Noah (jeton OAuth, CLI à un chemin connu, pastille « N »).

**Résultat attendu** : un ami sur Mac Apple Silicon, avec Node et Claude Code connecté à son compte (Pro, Max…), tape `npx wally-app`, l'app s'ouvre et il discute avec Claude. S'il manque quelque chose, Wally lui dit quoi faire.

**Décisions de Noah (24 déc. 2026)**
- Test entre amis, pas de grand public : l'interface **reste en français**, traduction plus tard.
- Paquet npm **`wally-app`** (libre le 24 déc.) ; l'app garde le nom `Wally`.
- Bedrock, Vertex, Foundry : **écartés** (Wally ne transmet pas leurs variables, le README le dit).
- Pas de message à Anthropic.
- Pas d'écran de connexion dans Wally : la connexion passe par Claude Code. Wally détecte et guide, sans jamais lire ni stocker d'identifiant.

**Déjà vérifié** : avec un environnement minimal comme celui du Dock et sans jeton, `claude auth status` répond connecté (`claude.ai`) en 0,15 s. Avec une configuration vierge, il répond `loggedIn: false` et sort en code 1. Reste à prouver : un vrai échange dans Wally sans jeton.

#### Tâches (dans l'ordre, un commit chacune)

Pour chacune : vérification, review `epcc-reviewer`, commit. Enchaînées sans arrêt, sauf vraie décision ou blocage.

#### - [x] 1. Prouver que Wally marche sans jeton
- Nouveau `tests/e2e/login.real.spec.ts` (seulement avec `WALLY_E2E_REAL=1`, haiku, un message court) : Electron non packagé, PATH minimal du Dock, **sans** `CLAUDE_CODE_OAUTH_TOKEN`, connexion classique de Noah, dossier jetable. La session de test est supprimée ensuite ; rien d'autre n'est touché dans `~/.claude`.
- Second cas, configuration vierge : relever le texte et le code d'erreur exacts, pour la tâche 2.
- Modèles : `tests/e2e/runner.spec.ts`, `tests/e2e/isolated.ts`.
- **Si l'échange échoue** : diagnostic d'abord, la suite en dépend.

#### - [x] 2. Trouver Claude Code et connaître l'état de la connexion
- `src/main/diagnostic.ts` :
  - le chemin du CLI devient relisible (aujourd'hui une constante calculée au démarrage) ;
  - si aucun chemin connu n'existe, le demander au shell de l'utilisateur (`command -v claude`, délai de 5 s, `userShell` de `src/main/shell.ts`, `childEnv()`) : couvre nvm, Volta, etc. Le résultat doit être un chemin absolu existant ;
  - lire `claude auth status` avec `runnerEnv`, depuis le dossier personnel, délai de 10 s, JSON lu même en code 1.
- `src/shared/ipc.ts` : `Diagnostic.auth: 'connected' | 'disconnected' | 'unknown'`. Ni email ni organisation ne quittent le processus principal. `unknown` (vieux CLI, délai dépassé) n'affiche aucune alerte.
- `src/main/index.ts`, `sessions/service.ts`, `runner/service.ts`, `files/service.ts` : lire le chemin courant, pour qu'une installation faite pendant que Wally tourne soit prise en compte.
- `src/main/runner/run.ts` : le message `authentication_failed` et « Not logged in » deviennent « Claude Code n'est pas connecté : lance `claude auth login` dans un terminal ».
- Tests unitaires : états connecté, déconnecté, JSON illisible, délai, CLI trouvé par le shell, sortie de shell polluée.

#### - [x] 3. Guider au premier lancement
- Nouveau `src/renderer/src/components/ClaudeSetupBanner.tsx`, sous la barre de titre comme `UpdateBanner.tsx`. **Non bloquant** : les sessions restent lisibles.
  - CLI introuvable : commande d'installation officielle (relue dans la doc au moment de l'écrire), « Copier », lien vers la doc.
  - Non connecté : `claude auth login`, « Copier ».
  - Dans les deux cas : « Vérifier à nouveau » ; revérification au retour dans la fenêtre tant que ce n'est pas réglé.
- Un seul état partagé (`state/diagnostic.ts`) pour la bannière, le voyant de `SessionsSidebar.tsx` (« Claude prêt » / « Non connecté » / « CLI introuvable ») et `SettingsDialog.tsx`.
- Pastille « N » de `chat/items.tsx` : icône utilisateur neutre.
- e2e avec un faux CLI (`WALLY_CLAUDE_CLI`) : absent, déconnecté puis connecté après « Vérifier à nouveau ». Captures relues. Adapter les e2e existants si la bannière les gêne.

#### - [x] 4. L'installateur `npx wally-app`
- Nouveau dossier `installer/` : `package.json` (`wally-app`, `bin`, `files`, `engines: node >=20`, **aucune dépendance, aucun `postinstall`**), `cli.mjs`, `install.mjs`, `README.md`.
- Déroulé :
  1. Vérifier macOS 13 ou plus et Apple Silicon (y compris un Node x86 sous Rosetta).
  2. Lire la dernière release GitHub de `ndaen/wally`. Même version ou plus récente déjà installée : l'ouvrir et s'arrêter. Wally ouverte dans une version plus ancienne : demander de la quitter.
  3. Télécharger zip et `.sig` (HTTPS, hôtes GitHub seulement, plafonds de taille, progression).
  4. **Vérifier la signature ed25519 avant toute extraction**, puis l'identifiant et la version de l'app.
  5. Copier à côté puis échanger dans `/Applications`, avec retour arrière en cas d'échec ; ouvrir Wally.
- Mêmes règles que `src/main/updater.ts` et l'échange de `scripts/install-app.sh`. Un test impose que `PUBLIC_KEY` et `BUNDLE_ID` soient identiques des deux côtés.
- Pas de `sudo` : `/Applications` non inscriptible donne un message clair. Le script ne contourne aucune protection de macOS : un téléchargement par Node ne pose simplement pas la quarantaine des navigateurs.
- L'installateur prend toujours la dernière release : rien à republier sur npm à chaque version de Wally.
- Tests : signature fausse ou absente, mauvais hôte, mauvaise version, échec d'échange, mauvais Mac. Puis essai réel avec la release 1.8.0 **vers un dossier temporaire, jamais `/Applications/Wally.app`**, `codesign --verify`, absence de quarantaine, et `npm pack` pour contrôler le contenu.

#### - [x] 5. Documentation et version 1.9.0
- `README.md` : installation par `npx wally-app` en premier, compilation ensuite ; prérequis (Mac Apple Silicon, macOS 13+, Node 20+, Claude Code connecté) ; connexions prises en charge ; clé API définie seulement dans le terminal non vue depuis le Dock ; Bedrock/Vertex/Foundry non pris en charge ; désinstallation ; « projet indépendant, non affilié à Anthropic ». Corriger `WALLY_CLAUDE_CLI`, ignorée dans l'app installée.
- `CLAUDE.md` (installateur et sa publication), `docs/TODO.md` (plan, puis archive), `docs/LESSONS.md` si besoin.
- `package.json` et lockfile en 1.9.0.

#### - [ ] 6. Publication (avec Noah)
Je m'arrête ici : ces actions sont publiques ou demandent ses comptes.
1. Noah donne son accord pour pousser `main` (avec `99d6d07`, encore local).
2. Il approuve l'environnement `release` sur GitHub, puis lance `scripts/publish-draft.sh 1.9.0`.
3. Il crée un compte npm si besoin, puis `npm login` et `npm publish` depuis `installer/`.
4. Je vérifie `npx wally-app` depuis npm, puis je lui donne un message prêt à envoyer aux amis.

#### Notes de réalisation (24 déc. 2026)
- Prouvé : un tour de haiku dans Wally sans jeton, connexion classique et PATH du Dock (`login.real.spec.ts`).
- Prouvé : l'installateur, depuis le paquet `npm pack`, installe la 1.8.0 publiée dans un dossier temporaire en 16 s ; `codesign --verify` passe, aucune quarantaine.
- **Pas encore prouvé** : l'ouverture sur un autre Mac. `spctl` répond « rejected » (signature ad hoc) ; c'est attendu et sans effet sans quarantaine sur le Mac de Noah, mais seul l'essai d'un ami le confirmera.
- Ajouté à la review : le CLI est recherché avant chaque démarrage de session ; message distinct quand la connexion vient d'un jeton.

#### Vérification d'ensemble

`export PATH=/opt/homebrew/bin:$PATH`, puis `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:e2e`, le test réel de la tâche 1 et `npm run release -- --dry-run`.

**À tester à la main (Noah)**
- Mise à jour 1.8.0 → 1.9.0 depuis Wally, puis une conversation normale.
- Un nouveau compte macOS sur son Mac : bannière, connexion, premier message. `/Applications` étant partagé entre comptes, cela ne teste pas l'installation elle-même.
- **Un ami avec un autre Mac** : `npx wally-app` de bout en bout. C'est la seule vraie preuve que macOS ne bloque pas l'app ailleurs ; à faire avec une personne avant d'envoyer aux autres.

#### Limites connues

- `npx` demande Node : un ami qui a installé Claude Code sans Node devra l'installer.
- Un Mac d'entreprise peut refuser une app sans signature Apple.
- Les règles d'Anthropic sur les abonnements dans les outils tiers restent une zone grise.

#### Hors périmètre

Traduction anglaise, Mac Intel, Linux, Windows, signature Apple, fournisseurs cloud, accès téléphone (94).

---

### Plan v2 — ordre de livraison (validé par Noah, 8 déc. 2026)

**Objectif** : livrer le reste de la v2 de `docs/spec.md` (§ « v2 probable ») dans l'ordre des dépendances, une version par ligne, de 1.6.0 à 2.0.0.

**Contexte** : départ à 1.5.0. Nouvelle fonction → `1.(x+1).0` ; on passe à `2.0.0` quand toutes les tâches de la v2 sont faites. Les numéros renvoient à `docs/cloudcli-inventaire.md`. Chaque version suit le cycle : plan détaillé en session (explorer, planifier), une tâche par session, un commit par tâche, puis bump de version.

**Versions** (hypothèse : 4 versions avant la 2.0.0 ; à ajuster) :
- [x] **1.6.0 — Export (51) + questions à côté (40)** : petits et indépendants ; l'export est en lecture seule ; les questions à côté prolongent steer (1.2.0).
- [x] **1.7.0 — Éditer et renvoyer un message (42)** : premier branchement de conversation ; spike SDK d'abord (`resumeSessionAt` ou équivalent).
- [x] **1.8.0 — Forks (14)** : réutilise le mécanisme de branchement de la 1.7.
- **Workflows (59)** : repoussés en v3 (décision de Noah, 24 déc. 2026). À reprendre par un spike : ce que le CLI transmet en direct et garde sur le disque.
- [ ] **2.0.0 — Accès depuis le téléphone (94)** : serveur, authentification, autre interface ; taille d'un projet à part.

**Coupes si moins de versions** (dans cet ordre) : 1) le téléphone sort de la v2 et devient un projet à part ; 2) les workflows passent en v3 ; 3) l'export glisse vers la version suivante si la 1.6 est trop chargée.

**Prochaine étape** : publier la 1.9.0 (plan ci-dessus, tâche 6), puis 2.0.0, accès depuis le téléphone (94), à cadrer avec Noah (dans Wally ou projet à part). Les 1.6.0 à 1.8.0 sont publiées et archivées.
