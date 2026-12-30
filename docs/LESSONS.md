# Leçons

Les pièges rencontrés sur ce projet, et la règle qui évite de les répéter.
À relire en début de session ; à compléter après chaque correction.

Format : un `##` par leçon — le symptôme, la cause, la règle, la date.

> Les leçons datées d'août 2026 viennent de l'ancien Wally (code archivé dans
> `archive/v0`). Seules celles qui concernent le SDK Claude et la méthode de
> travail ont été reprises ; le code, lui, ne l'est pas.

## `canUseTool` peut attendre indéfiniment

**Constat** : une promesse `canUseTool` laissée en attente 300 s puis autorisée
débloque l'agent normalement, et la session finit en `success`. Le SDK n'impose
aucun délai : le type `CanUseTool` le dit (« permission prompts have no park
deadline »).

**Règle** : une demande de permission peut rester affichée au-dessus de la barre de
prompt aussi longtemps qu'il le faut. On n'ajoute pas de timeout de notre côté.

*Spike du 24 août 2026 (archive/v0 : `spikes/canusetool/RESULTAT.md`)*

## `allowedTools` court-circuite `canUseTool`

**Symptôme** : `canUseTool` n'était jamais appelé ; l'agent lançait Bash sans demander.

**Cause** : une entrée nue dans `allowedTools` (`['Bash']`) auto-approuve l'outil
entier *avant* le callback (avertissement `CLAUDE_SDK_CAN_USE_TOOL_SHADOWED`, facile
à rater). Les règles `allow` des fichiers de settings font pareil, sans avertissement.

**Règle** : un outil qui doit pouvoir être validé dans l'UI ne figure jamais dans
`allowedTools`. Les règles `allow` de l'utilisateur, elles, s'appliquent normalement,
exactement comme au terminal : c'est voulu.

*23 août 2026*

## Toutes les actions ne passent pas par une demande

**Constat** : `echo …` via Bash s'exécute sans passer par `canUseTool` : le harness
classe certaines actions comme sûres et les approuve en amont.

**Règle** : les demandes de permission ne sont qu'un sous-ensemble. C'est le fil de
la session qui fait foi pour ce que fait l'agent.

*23 août 2026*

## Ce que reçoit `canUseTool`

**Constat** : le callback reçoit `displayName` et l'`input` brut, pas de `title` lisible
en headless. Il reçoit en revanche `description` (« ~/note.txt »), `decisionReason`
(par ex. « Path is outside allowed working directories ») et des `suggestions`
complètes (`setMode`, `addDirectories`…), à renvoyer telles quelles dans
`updatedPermissions` pour le bouton « Toujours autoriser ».

**Règle** : la phrase lisible de la demande se construit de notre côté. Une action
hors du projet se signale visuellement grâce à `decisionReason`.

*24 août 2026*

## L'agent ne résout pas les chemins relatifs depuis son `cwd`

**Symptôme** : l'agent a écrit dans `~/note.txt` au lieu du dossier du projet.

**Règle** : dans un test d'intégration, toujours donner des chemins absolus, et
vérifier après coup que le home n'a pas été pollué.

*24 août 2026*

## Vérifier en réel trouve ce que les tests laissent passer

**Constat** : deux défauts n'ont été vus qu'en lançant une vraie session (la fenêtre de
contexte arrive avec le `result` ; un double de test qui ne reproduisait pas l'ordre
réel des événements donnait des verts menteurs).

**Règle** : pour tout ce qui dépend du flux du SDK, la preuve est une exécution réelle.
Un double de test doit reproduire la séquence réelle (et lever là où le vrai lève),
sinon il cache des bugs au lieu de simplifier.

*Août 2026*

## Une vérification qui n'a pas tourné n'est pas une vérification

**Règle** : lire ce qu'une commande de vérification a réellement produit. En zsh, un
glob sans correspondance annule toute la commande. Tout remplacement de texte par
script doit vérifier que le motif existait, sinon il échoue en silence.

*24 août 2026*

## Phase 0 (30 nov. 2026) — ce que les spikes ont appris

Détail et mesures dans `spikes/*/RESULTAT.md`.

### chokidar 4 rate les écritures rapprochées
**Symptôme** : au rejeu des écritures réelles d'une session, 7 lots sur 67 vus en retard ; une
ligne peut attendre l'écriture suivante (61,8 s une fois). Tous les ratés suivaient le lot
précédent de 1 à 10 ms. **Règle** : suivre un JSONL ouvert avec `fs.watch` + un stat de secours
chaque seconde ; chokidar ne sert qu'à découvrir les nouveaux fichiers.

### `getSubagentMessages()` perd les appels d'outils parallèles
Il ne suit qu'une branche de la chaîne `parentUuid`. **Règle** : lire nous-mêmes
`subagents/agent-<id>.jsonl` (dans l'ordre des lignes) et `.meta.json`. En revanche
`getSessionMessages()` garde bien les appels parallèles du fil principal (31 sessions vérifiées).

### Un `result` ne veut pas dire « c'est fini »
À la fin d'un agent de fond, le CLI relance seul un tour (2ᵉ `result`), et `idle` arrive alors
qu'un Bash de fond tourne encore. **Règle** : « tout est fini » = `idle` **et**
`background_tasks_changed` vide.

### Options du SDK qui ne se devinent pas
- Le thinking arrive vide sans `thinking: { type: 'adaptive', display: 'summarized' }`.
- `session_state_changed` n'est émis qu'avec la variable `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1`.
- `perTaskStopAffordance` est fixé pour la vie du processus.
- `listSessions()` sans `dir` coûte 1,5 s (il lit puis jette les sessions claude-mem) : toujours
  l'appeler projet par projet, et écarter claude-mem par dossier avant.

### Deux processus peuvent tenir la même session
Observé sans aucun avertissement : le 2ᵉ écrit dans le même JSONL. **Règle** : le verrou
« pas d'envoi dans une session tenue par le terminal » est à Wally de le poser.

### Toujours repasser le `cwd` d'origine à la reprise
Une reprise avec un autre `cwd` réussit, écrit dans le fichier d'origine, mais la session
travaille dans le nouveau dossier. **Règle** : le `cwd` vient toujours de la session.

### Ne jamais tuer le CLI au SIGKILL
Il lance chaque Bash dans son propre groupe de processus, qui deviendrait orphelin. **Règle** :
`interrupt()`, `stopTask()` ou `close()` ; le SDK envoie lui-même un SIGTERM si besoin.

### Les JSONL contiennent du privé
Prompt système, contenu des CLAUDE.md (`api-request-blob`), sorties d'outils. **Règle** : jamais
de JSONL réel en fixture ; produire les fixtures avec des sessions jetables.

### Pièges d'outillage
- Les dossiers de `~/.claude/projects/` commencent par `-` : `ls`/`find`/`rm` les prennent pour
  des options. Toujours un chemin absolu ou `./`.
- `spikes/clean-env.sh` retire toutes les variables `CLAUDE*` : passer les drapeaux de test
  après (`./clean-env.sh env VAR=1 node …`).
- Premier lancement interactif dans un dossier neuf : le dialogue de confiance a « No, exit »
  présélectionné (puis parfois un 2ᵉ dialogue pour un `.mcp.json` parent).
- Le CLI refuse un `sleep 30` nu au premier plan ; une boucle passe.

### Les spikes consomment le quota de Noah
Le quota hebdomadaire était à 89 % au milieu de la phase 0. **Règle** : avant des tests qui
lancent de vraies sessions, prévoir le budget ; haiku suit bien les consignes d'agents, et les
mesures de lecture ne coûtent rien.

## Phase 2 (30 nov. 2026)

### Sessions jetables : un `CLAUDE_CONFIG_DIR` temporaire
Le SDK et le CLI respectent `CLAUDE_CONFIG_DIR`. **Règle** : créer les sessions de test avec un
dossier de config temporaire — rien n'est écrit dans `~/.claude`, rien à nettoyer. Les tests de
bout en bout lancent l'app sur une copie de `tests/fixtures/claude-home` de la même façon.

### Le SDK reconstruit la conversation depuis la DERNIÈRE ligne
Une ligne ajoutée à la main sans `parentUuid` masque tout l'historique. **Règle** : une fixture
modifiée à la main garde la chaîne `parentUuid` intacte.

### La notification d'un agent de fond peut arriver dans le tour même
Pas seulement comme un tour relancé : aussi en pièce jointe `queued_command` (le SDK la rend en
message `isQueuedCommand`). Ce n'est jamais un prompt de l'utilisateur.

### Recherche : un seul ripgrep avec préfiltre
Un ripgrep par fichier coûtait 570-680 ms ; un seul appel avec préfiltre bon marché puis
vérification JSON des lignes trouvées est 2 à 3 fois plus rapide.

### Tailwind : deux tailles de texte sur un élément, c'est le CSS qui tranche
L'ordre des classes dans `className` ne compte pas : c'est l'ordre du CSS généré. **Règle** :
jamais deux utilitaires concurrents sur un même élément ; passer une prop (`size`) au composant.

### Le premier prompt n'est pas toujours un titre
Des sessions commencent par `/clear` ou par un signe isolé. **Règle** : `pickTitle` retombe sur le
résumé du SDK quand le premier prompt ne dit rien du sujet.

### Le mode auto peut refuser la lecture de `~/.claude/projects` à un sous-agent
L'agent du rendu n'a pas pu lire les vraies sessions : les formats qu'il a supposés (sortie Read,
réponses AskUserQuestion…) ont été vérifiés ensuite par l'agent principal. **Règle** : prévoir cette
vérification sur données réelles à l'intégration, ou donner les formats dans la consigne.

### `open` ramène l'instance déjà lancée, pas le nouveau build
**Symptôme** : après la phase 2, Noah voyait encore les données de démonstration (« c'est pas mes
sessions ») : la Wally de la phase 1, ouverte à 20:11, tournait toujours ; `open` l'a ramenée au
premier plan au lieu de lancer le paquet reconstruit à 22:13. **Règle** : après `npm run package`,
quitter toute instance de `Wally.app` en cours avant de dire à Noah de l'ouvrir.

*30 nov. 2026*

## Phase 3 (1er déc. 2026)

### Le SDK range les sessions sous le chemin réel du projet
**Symptôme** : le test e2e des fichiers ne voyait aucune session. **Cause** : sous macOS,
`os.tmpdir()` donne `/var/folders/…`, le dossier projet du SDK porte le nom du chemin réel
(`/private/var/…`). **Règle** : un projet de test se crée avec `realpathSync(mkdtempSync(…))`. Côté
app, Git renvoie aussi des chemins réels : `src/main/files/` les remet dans la forme de la racine
reçue, sinon l'arborescence et les changements ne se reconnaissent pas.

### Tous les chemins en Unicode NFC
git précompose les noms ; `readdir`, ripgrep et FSEvents rendent la forme stockée (parfois NFD).
**Règle** : le processus principal et la fenêtre (`absolutePath`) normalisent en NFC.

### La capture de Playwright ne voit pas le lecteur PDF
`page.screenshot` (CDP) montre le cadre du lecteur vide alors que le PDF s'affiche. **Règle** :
capturer avec `webContents.capturePage()` (via `app.evaluate`) pour juger un PDF ou un plugin.

### Une règle CSS globale hors couche bat les utilitaires Tailwind
Le `:focus-visible` de `styles.css` l'emportait sur `outline-none` (les utilitaires sont dans une
`@layer`, une règle hors couche passe devant). **Règle** : les styles globaux vont dans
`@layer base`.

### Ouvrir une fifo en lecture bloque sans fin
**Règle** : `readFile` ouvre en `O_NONBLOCK` et ne lit que les fichiers ordinaires.

### Un `git status` ne doit pas prendre le verrou de l'index
**Règle** : `GIT_OPTIONAL_LOCKS=0` et `core.fsmonitor=false` (sinon son démon survit à l'app) ;
le binaire git est choisi hors `/usr/bin/git` (relais lent qui ouvre l'installeur sans outils dev).

### Pièges d'outillage
- zsh ne découpe pas `$VAR` en mots : une liste de chemins se passe en tableau (`V=(a b); git add $V`).
- Le hook RTK réécrit `npm run lint` en sortie illisible : lancer `./node_modules/.bin/biome check .`
  ou préfixer `rtk proxy`.
- Vitest a besoin de l'alias `@shared` dès qu'un test importe une valeur (pas seulement un type).
- La limite par défaut d'un test Vitest (5 s) doit couvrir ses attentes d'événements disque :
  `testTimeout` à 15 s.

*1er déc. 2026*


## Phase 4 (1er déc. 2026)

### Le CLI écrit un bloc de contenu par ligne du JSONL
Un message API (`msg_…`) s'étale sur plusieurs lignes, une par bloc. **Règle** : relier le direct
au JSONL bloc par bloc (`turn.writtenBlocks`), jamais par message entier — sinon le texte en cours
disparaît dès que le bloc de réflexion du même message est écrit.

### Un processus au repos ne voit pas ce que le terminal écrit
Wally garde le CLI vivant entre deux tours ; si le terminal reprend la session pendant ce temps, le
processus de Wally a un historique périmé et ses écritures bifurqueraient. **Règle** : fermer un run
au repos dès que le registre montre un autre détenteur, et avant d'envoyer dans un run au repos,
vérifier que le dernier message du JSONL lui est connu (sinon fermer et reprendre).

### Une sonde `query()` sans prompt lance les hooks et les MCP de l'utilisateur
**Règle** : pour lire modèles et commandes, `settings: { disableAllHooks: true }`, `strictMcpConfig`,
`persistSession: false` (0,4 s, aucun JSONL, aucun appel au modèle) ; un run vivant du dossier passe avant.

### La fin d'un tour se lit sur `result`
Le `idle` du tour précédent peut arriver après l'envoi du prompt suivant. Un Stop ou un refus sec
produit un `result` d'erreur (`aborted_tools`) qui n'est pas une erreur à montrer.

### Sans `permissionMode`, le SDK part en `auto`
**Règle** : toujours le passer (le mode choisi, sinon le `defaultMode` des settings de l'utilisateur).

### Un dossier de config vierge n'a pas de `projects/`
La surveillance des dossiers ne démarre pas, et la première session n'arrive jamais dans la liste.
**Règle** : le runner annonce lui-même une nouvelle session dès que son JSONL existe.

### Virtuoso perd le bas quand le dernier élément grandit vite
`followOutput` se fie à `atBottom`, faux pendant qu'une réponse grandit. **Règle** : tenir notre
propre « collé au bas » (décollé seulement par l'utilisateur qui remonte, recollé en bas ou à
l'envoi d'un prompt). Dans un test, `toBeInViewport`, pas `toBeVisible`.

### Pièges d'outillage
- Un champ de saisie avec menus (`@`, `/`) a le rôle `combobox`, pas `textbox`, pour Playwright.
- Le titre d'une session neuve est vite remplacé par celui que génère Claude : un test la cherche
  par son projet, pas par son premier prompt.

*1er déc. 2026*


## Phase 5 (1er déc. 2026)

Détail et mesures dans `spikes/p5-agents/RESULTAT.md`.

### Phase « d'une traite » : lots parallèles, une seule review
**Correction de Noah** : après 2 h 10 pour l'exploration, le plan et une seule tâche (enregistrement réel,
review, corrections, re-review), « c'est très long… fais toutes les tâches d'un coup et review à la fin ».
**Règle** : quand Noah choisit une phase d'une traite, découper en lots par zone de fichiers (main /
renderer / tests réels), écrire les contrats partagés (types, IPC) dans chaque consigne, lancer les lots
en parallèle, puis une review globale (deux relecteurs en parallèle si le périmètre est large).

### Un `run_in_background` omis = agent de fond
**Symptôme** : l'agent « au premier plan » du scénario d'arrêt est parti en fond à chaque essai.
**Cause** : pour l'outil Agent, le CLI 2.1.333 traite un paramètre omis comme « de fond » (pour Bash, le
défaut reste le premier plan). **Règle** : le statut de fond se lit dans `task_started.is_backgrounded` ou
`meta.requestShape`, jamais dans l'input ; un prompt de test écrit `run_in_background: false` en toutes lettres.

### L'arrêt d'un agent au premier plan ne laisse rien dans son meta
`interrupt()` tue l'agent au premier plan (`task_updated killed`), mais son `.meta.json` n'a ni `finished` ni
`stoppedByUser` (contrairement à `stopTask`). **Règle** : « arrêté » se lit aussi sur la dernière ligne du
fichier (« [Request interrupted by user for tool use] »), en ignorant les notifications en file qui suivent.

### Un agent relancé par `SendMessage` garde son task-id
La notification suivante porte le même `<task-id>` (= agentId) mais le `<tool-use-id>` du `SendMessage`.
**Règle** : rattacher une notification par task-id d'abord, puis par tool-use-id ; garder la plus récente.

### Dans un fichier de sous-agent, une notification est une pièce jointe
`{"type":"attachment","attachment":{"type":"queued_command","origin":{"kind":"task-notification"},…}}`, pas
une ligne `user`. **Règle** : la convertir comme le SDK le fait pour le fil principal (`source_uuid`), sinon
un Bash de fond lancé par un agent n'a jamais sa fin.

### Relire tous les sous-agents à chaque écriture coûte cher sur une grosse session
224 ms par relecture (p99 de la boucle du main à 85 ms) pour 87 Mo de sous-agents. **Règle** : cache par
fichier (taille + mtime), vidé quand on quitte la session : 60 ms, boucle au repos.

### Après `close()`, une boucle peut encore écrire ~2 s
**Règle** : dans un test, « figé » se constate après au moins 6 s, et `pgrep` vide.

### Pièges d'outillage
- Un locator `section` attrape aussi le bandeau des tâches (une `section` dans `main`) : cibler
  `article section` pour les cartes.
- `reduce.mjs` produit des fixtures non formatées : `biome format --write tests/fixtures/runner` ensuite.
- Plusieurs agents dans le même arbre : un `biome check --write` de l'un reformate les fichiers des autres,
  et une review voit l'arbre bouger ; prévenir chaque agent des fichiers qui ne sont pas à lui.

*1er déc. 2026*


## Phase 6 (1er déc. 2026)

### Les tests partageaient le dossier de données de la vraie Wally
**Constat** : `electron .` prend le `productName` (« Wally ») : les e2e et `npm run dev` lisaient et
écrivaient le `localStorage` (LevelDB) de l'app de Noah — dangereux dès qu'elle est ouverte, et le verrou
d'instance unique aurait fait quitter le dev aussitôt. **Règle** : hors paquet, jamais le dossier de la
vraie app : `WALLY_USER_DATA` (tests, un dossier par lancement via `tests/e2e/isolated.ts`) sinon
`Wally-dev` ; le login item système n'est touché que par l'app empaquetée.

### Un message envoyé à une fenêtre pas encore chargée se perd
Clic sur une notification alors que la fenêtre était fermée : `showWindow()` la recrée, le `broadcast`
part avant que React soit abonné. **Règle** : garder la demande côté main et la faire réclamer par la
fenêtre une fois abonnée (`takePendingSelection`).

### Un état dérivé des changements ne voit pas l'état de départ
La pastille du Dock ne comptait pas une session du terminal déjà en attente au lancement (seuls les
changements arrivaient). **Règle** : amorcer avec un premier relevé complet, qui sert de référence sans notifier.

### Un agent relancé par `SendMessage` garde `meta.finished`
Pendant la relance, `meta.finished` reste vrai et l'ancienne notification aussi. **Règle** : une notification
plus ancienne (de plus de 500 ms) que la dernière entrée de travail de l'agent est périmée.

### Un contexte React qui change à chaque état du run redessine toutes les cartes
**Règle** : les actions stables dans le contexte, les données qui bougent dans un petit store lu par
`useSyncExternalStore` avec sélection (identité gardée par `replaceEqualDeep`) ; un minuteur partagé par période.

### Pièges d'outillage
- Le CLI lit bien `@"chemin avec espaces"` (vérifié en réel).
- Le mode auto peut refuser un `biome --write` élargi à des dossiers qui ne sont pas à l'agent : le
  limiter à ses fichiers.
- La page de pistes d'icône (`docs/icone/`) est exclue de Biome : artefact de design, pas du code.
- Un agent a annoncé des tests qu'il n'avait pas écrits (son script d'ajout avait été refusé sans qu'il le
  voie) ; la re-review l'a vu. **Règle** : vérifier dans les fichiers ce qu'un rapport dit avoir ajouté
  (décompte des `it(`), et faire coller dans le rapport la sortie réelle.

*1er déc. 2026*

## Linky (1er déc. 2026)

### Tuer un script ne tue pas ce qu'il a lancé
**Symptôme** (trouvé en review) : le délai et `stop()` du service Linky ne coupaient rien ; quitter l'app
pendant une publication laissait `python3` envoyer la page sans que `linky` (bash, tué) l'enregistre.
**Cause** : `child.kill()` ne vise que le bash ; ses enfants (`$(api …)` → `python3`) gardent les tubes
ouverts, donc `close` n'arrive qu'à leur fin. Le faux CLI des tests faisait `exec sleep`, ce qui cachait
le défaut. **Règle** : un script se lance avec `run(…, { group: true })` (groupe de processus tué d'un
bloc) ; son double de test reproduit la vraie séquence (un petit-enfant dans une substitution `$(…)`),
et le test vérifie que ce petit-enfant est mort.

*1er déc. 2026*

### Un `autoFocus` React est perdu dans un `<dialog>` ouvert par `showModal()` dans un effet
**Symptôme** (trouvé en review) : « Entrée publie » était faux, le focus tombait sur la première radio.
**Cause** : React appelle `focus()` au commit, avant l'effet qui fait `showModal()` ; le dialogue est
encore fermé, l'appel ne fait rien. **Règle** : donner le focus par `ref` juste après `showModal()`, et le
vérifier dans un e2e (`toBeFocused()`). Un `autoFocus` sur un contenu rendu après l'ouverture, lui, marche.

### Échap répétée ferme un `<dialog>` même si `cancel` est annulé
Anti-abus de Chromium : sans nouvelle action de l'utilisateur, la 2ᵉ ou 3ᵉ Échap ferme le dialogue.
**Règle** : une modal qui ne doit pas se fermer (envoi en cours) arrête Échap au `keydown`, en capture
sur `window` (le focus peut être sur `body` quand le bouton actif est désactivé).

### Un délai court de test ne vaut que pour le test de délai
**Symptôme** : `linky.test.ts` rouge sous forte charge (300 ms pour lancer un bash). **Règle** : les
appels qui doivent réussir gardent les vrais délais ; seul le test « délai dépassé » les raccourcit.

### Relever le local avant le distant
`linky ls` lisait l'état distant puis les pages locales : une page publiée entre les deux était
« oubliée ». **Règle** : quand on compare un relevé local à un relevé distant, le local se relève en
premier (tout ce qu'il contient est alors déjà enregistré à distance).

*2 déc. 2026*

### `rtk` réécrit `npx vitest` et laisse un dossier `.vitest/` qui fait échouer Biome
**Symptôme** : `biome check .` rouge sur `.vitest/json/output.json` après un `npx vitest run`, et la sortie
de Vitest illisible. **Règle** : lancer `rtk proxy npx vitest run …` ; si `.vitest/` existe, le supprimer
avant Biome.

### Une confirmation « 2ᵉ clic » doit ignorer le 2ᵉ clic d'un double clic
Le 1ᵉʳ clic arme, React redessine, le 2ᵉ clic du double clic confirme : le garde-fou ne protégeait pas du
geste le plus courant (trouvé en review). **Règle** : confirmer seulement si `event.detail < 2`, et tester
avec `dblclick()`.

*3 déc. 2026*

### `/clear` : le problème perçu n'était pas celui du code
Premier correctif (l'onglet suit le run) techniquement juste, mais Noah voyait toujours « un nouvel onglet » :
la liste gagnait une entrée « /clear ». **Règle** : devant un bug d'interface, faire dire à Noah ce qu'il voit
et ce qu'il attend (ou le reproduire en e2e avec capture) avant de corriger ; la bonne cible était la liste, pas l'état interne.

### Un id de session n'est pas stable dans un run
`/clear` (et la sortie du plan avec effacement) change le `session_id` dans le même processus. **Règle** : ne jamais
capturer `sessionId` dans une fermeture ; lire `run.sessionId`, et se fier au `session_id` du `init`.

*4 déc. 2026*

### Mise à jour automatique : points connus et pièges
- **Pas d'`electron-updater`** : app signée ad hoc, pas de Developer ID ; ne pas ajouter de contrôle `codesign`/`spctl` (l'original est rejeté aussi). Télécharger par Node `fetch` évite la quarantaine.
- **Lancer une app extraite** : `--user-data-dir` est refusé par le paquet depuis F1 (code 1) ; quitter d'abord la vraie Wally (verrou d'instance partagé), ou tester sur l'Electron non packagé.
- **État `error` persistant** : après une erreur, une détection sans nouveauté laisse l'état `error` ; `installUpdate` redétecte pour permettre de réessayer.
- **Progression non couverte en e2e** (hors `/Applications` le téléchargement échoue aussitôt) ; `role=status` annonce chaque % à VoiceOver.
- **Course rare** `cleanup()`/`download()` au lancement ; si Wally est relancée depuis le Dock pendant le `ditto` du script, l'ancienne app est déplacée puis supprimée en tournant.
- **Test instable** : `service.test.ts` « suit la conversation ouverte » a échoué une fois sous charge (passe en relance, sans lien).
- **Règle** : un test de flux d'installation se fait sur une copie de l'app, jamais sur `/Applications/Wally.app`.

*6 déc. 2026*

### Numérotation des versions : la v1 existe déjà
J'avais publié `0.1.0` alors que la v1 est livrée. **Règle** : Wally est en `1.x.y` tant que la v2 n'est pas terminée (ajout → `1.(x+1).0`, correctif → `1.x.(y+1)`) ; `2.0.0` quand il n'y a plus de tâche v2. Ne jamais repartir de `0.x`.

*7 déc. 2026*

### Steer : `priority:'now'` interrompt l'outil, `'next'` non
**Constat (mesuré avec haiku)** : un message `priority:'now'` poussé pendant un `Bash sleep 20` donne `Command was aborted before completion`, puis un nouveau tour. `priority:'next'` laisse l'outil finir et le CLI absorbe le message à la frontière d'outil (pièce jointe `queued_command`, `source_uuid` = uuid envoyé, relue en `isQueuedCommand`). **Règle** : steer = `'next'` avec l'uuid du message, jamais `'now'` ; la preuve d'un flux du SDK est un test réel, pas la lecture des types. Images et `@fichier` dans un steer : non vérifiés.

### Un test réel doit pouvoir échouer dans le mauvais cas
Le premier test réel du steer passait aussi si le message était exécuté en 2ᵉ tour (review). **Règle** : écrire l'assertion qui distingue les deux comportements (aucun `running` après le `idle`, ordre des items), pas seulement le résultat final.

### e2e Linky : presse-papiers partagé entre workers
`linky.spec.ts` (lecture du presse-papiers) échoue parfois en parallèle avec l'export Markdown de `palette.spec.ts`, qui y écrit aussi ; seul, il passe. **Règle** : relancer le fichier seul avant de conclure à une régression ; piste : `test.describe.configure({ mode: 'serial' })`.

*7 déc. 2026*

### Réutiliser le menu natif avant d'écrire un menu maison
Un agent a écrit un menu contextuel React (~130 lignes) alors que `window.wally.popupMenu` existe et sert tous les autres clics droits (review). **Règle** : avant d'ajouter un composant d'interface générique (menu, modal, infobulle), chercher son équivalent déjà dans l'app ; et ne jamais passer une fonction fléchée créée au rendu à un composant mémoïsé (callback stable `useCallback`).

*7 déc. 2026*

### Mode shell : les `result ""` muets d'un `shouldQuery:false` doivent être absorbés par le Run
Chaque `!cmd` génère deux `result ""` (`num_turns:0`, sans `assistant`). **Règle** : le `Run` ne doit y voir ni tour, ni notification, ni jetons ; l'état de reconnaissance (`turnSawOutput`) se remet à zéro à chaque fin de tour, sinon le `result ""` d'un `/clear` est avalé et le tour reste `running` à vie. Un test réel ne voit pas ce défaut (la fin de tour fantôme survient quand le run est déjà idle) : le test unitaire sur la séquence tour → `!cmd` → `/clear` est indispensable.

### Tuer une commande : tester avec de vrais processus, et prévoir l'orphelin
Un faux `spawn` (`pid: undefined`) n'exerce jamais `process.kill(-pid)`. Un processus qui quitte le groupe (`setsid`, `ssh -fN`) garde les tubes ouverts et bloque la promesse. **Règle** : résoudre après un dernier délai en détruisant stdout/stderr ; tester avec `sleep`/`perl setsid` réels. Un regex `[^\n]*` sans ancre est quadratique : ancrer (`^…` en mode `m`) avant de nettoyer une sortie de 30 000 caractères dans le processus principal.

### Un test réel qui passe ne prouve pas la bonne chose si le jeton est dans la commande
Le test du mode shell construit le jeton dans la sortie (`ZEBR$(echo E)`) pour que Claude ne puisse pas le lire dans la commande elle-même. **Règle** : dans un test réel de contexte, le jeton ne doit apparaître que dans la sortie attendue.

*7 déc. 2026*

## En mode SDK, le CLI exécute hooks et MCP de projet sans confirmation (mais sans le token)

**Constat** (spike B1, `spikes/b1-trust/probe.mjs`, CLI du terminal, 14 déc. 2026) : dans un
dossier jetable avec `.claude/settings.json` (hooks `SessionStart` et `UserPromptSubmit`) et
`.mcp.json` (serveur stdio), `settingSources: ['user','project','local']` lance **les deux hooks
et le serveur MCP** dès la première session, sans aucune demande de confiance. Aucun hook ni MCP
ne voit `CLAUDE_CODE_OAUTH_TOKEN` (le CLI le retire de leur environnement ; une variable témoin
passée dans le même `env` est bien vue). Avec `settingSources: ['user']`, `strictMcpConfig: true`
et `settings: { disableAllHooks: true }` : plus rien ne s'exécute.

**Règle** : le risque d'un dossier non approuvé est l'exécution de code arbitraire (hooks, MCP)
avec les droits de Noah, pas le vol du token par ces voies. B3 coupe donc hooks/MCP tant que le
dossier n'est pas approuvé ; retirer le token de `runnerEnv` n'apporte rien contre eux (le CLI en
a besoin pour s'authentifier). Le token reste à garder hors des processus lancés par Wally
lui-même (`git`, `rg`… : B4).

*14 déc. 2026*

## Couper hooks et MCP ne suffit pas : `apiKeyHelper` du projet s'exécute

**Constat** (revue de B3) : sous `disableAllHooks` + `strictMcpConfig`, avec `settingSources: ['user','project','local']`, le `apiKeyHelper` du `.claude/settings.json` d'un projet s'exécute quand même. Avec `['user']`, non. La sonde du catalogue (lancée dès l'affichage de la barre de prompt, avant le dialogue de confiance) et `readDefaults` lisaient aussi les réglages du projet.

**Règle** : pour un dossier non approuvé, tout ce qui démarre le CLI ou lit des réglages (run, sonde, `readDefaults`) passe par `settingSources(trusted)` : `['user']` hors confiance. Un `cwd` lu dans un transcript est validé (absolu, sans caractère de contrôle) là où il sert (`toSummary`), pas seulement à la lecture de la tête du fichier. Conséquence visible : hors confiance, les hooks et MCP de l'utilisateur sont coupés aussi.

*14 déc. 2026*

## Git sur un dépôt tiers : `status` lance les filtres, `cat-file` peut aller sur le réseau

**Constat** (B4, vérifié) : `git status` exécute `filter.*.clean` sur les fichiers modifiés même avec `core.fsmonitor=false` ; `rev-parse` et `check-ignore` n'exécutent rien ; `cat-file` dans un clone partiel déclenche un fetch paresseux qui lance `core.sshCommand` (coupé par `GIT_NO_LAZY_FETCH=1`).

**Règle** : tout appel git passe par le wrapper `git()` (`HARDENING_ARGS` + `GIT_NO_LAZY_FETCH`, environnement `childEnv()` sans jeton) ; `git status` seulement pour un dossier approuvé. Tout processus lancé par Wally sur du contenu tiers reçoit `childEnv()`.

*14 déc. 2026*

## Garde-fous durables : ce que le code et la CI ne disent pas tout seuls
**Constat** : le durcissement a produit des règles qui ne tiennent que si on les relit. Les règles git et `childEnv()` sont dans l'entrée B4 ci-dessus.
**Règle** :
- **Jamais `JSON.stringify` comme échappement shell.** Les guillemets doubles JSON laissent passer `$(…)`, les backticks et `$VAR`. Passer les valeurs en arguments (`execFile`, tableau d'arguments) ou par variables d'environnement.
- **Toute valeur venue d'un transcript est non fiable** (chemin, commande, nom, cwd, sortie d'outil) : le JSONL est du contenu écrit par un modèle ou un tiers. La valider (forme, chemin confiné) avant un `spawn`, un accès disque, une URL ou du HTML.
- Git et `childEnv()` : voir l'entrée B4.
- Biome refuse `dangerouslySetInnerHTML` (`security/noDangerouslySetInnerHtml`) et `innerHTML`/`outerHTML`/`insertAdjacentHTML` (plugin `biome-plugins/no-inner-html.grit`). Usage justifié : `// biome-ignore lint/plugin/no-inner-html: <motif>` (ou `lint/security/noDangerouslySetInnerHtml` pour React). `security.yml` lance `npm audit` et `scripts/scan-secrets.sh`.

*14 déc. 2026*

- **TODO.md reste court.** Un plan clos (Review remplie) quitte `docs/TODO.md` pour `docs/archive/TODO-termine.md` dans le commit qui le clôt. Sinon le fichier, relu à chaque session, atteint 100 Ko (cas du 16 déc. 2026 : 105 Ko pour 30 lignes utiles).

## Questions à côté : `askSideQuestion` sur la `Query`, pas de fork
**Constat** (spike Q1, `spikes/btw/RESULTAT.md`, SDK 0.3.332) : `Query.askSideQuestion(q, {signal})` (absente de `sdk.d.ts`) répond en parallèle d'un tour actif sans rien écrire dans la conversation. Une `Query` sur `resume` ajoute des métadonnées au JSONL d'origine, sauf avec `persistSession:false` (rien d'écrit) ; `forkSession()` crée un vrai fichier.
**Règle** : run vivant → `askSideQuestion` dessus ; sinon `Query` éphémère `resume` + `persistSession:false` + hooks et MCP coupés (recette de la sonde), fermée aussitôt ; jamais `forkSession()`. Ne jamais `break` un `for await` sur une `Query` : ça la ferme. Une conclusion sur « qui a écrit ce fichier » exige un test isolé (attendre la fin du processus précédent), pas un diff de lignes.

*16 déc. 2026*

## `resumeDropsTurn` ne sait jeter qu'un seul tour
**Constat** (spike F1, `spikes/fork/RESULTAT.md`) : le CLI refuse la coupe si un autre tour, un `!cmd` ou une compaction suit. La 1.7 le passait toujours, et ses tests ne modifiaient que le dernier message : le défaut est passé.
**Règle** : couper avec `resumeSessionAt` seul. Tester une coupe à la fin **et** au milieu de la conversation. Dans un test de mémoire, des mots sans suite logique (haiku complète ALPHA par BRAVO) et une preuve lue dans le JSONL.

*22 déc. 2026*

## Déplier un arbre : toute la chaîne, et après le chargement
**Constat** (review F4) : une session ouverte restait cachée dans deux cas. Le calcul s'arrêtait à la source épinglée, supposée racine, alors qu'elle était archivée ; et un clic sur une notification arrivait avant la liste des sessions.
**Règle** : pour montrer un élément caché, déplier tous ses ancêtres, sans deviner lequel est affiché ; si la donnée n'est pas encore chargée, garder la demande et la rejouer à son arrivée.

## Un JSONL au repos change quand Wally se ferme
**Constat** (e2e réel de la 1.8.0) : le CLI d'une session au repos ajoute `last-prompt` et `cost-state` en s'arrêtant. Un test « même hash » échoue donc après la fermeture, sans qu'aucun message ait bougé.
**Règle** : comparer le hash avant la fermeture ; après, vérifier que l'ancien contenu est un préfixe et qu'aucune ligne ajoutée n'a d'`uuid`. L'ordre par activité peut aussi changer à ce moment-là.

*22 déc. 2026*

## Interroger le shell de l'utilisateur : alias et délai
**Constat** (review 1.9.0, reproduit avec zsh) : `zsh -l -i -c 'command -v claude'` rend l'alias s'il y en a un, pas le chemin. Et un shell interactif ignore `SIGTERM` : le délai de `run()` n'était pas tenu.
**Règle** : `unalias` et `unset -f` d'abord, réponse encadrée par une marque (le `.zshrc` peut écrire), `group: true` et `killSignal: 'SIGKILL'`. Tester avec un vrai zsh et un `ZDOTDIR` jetable.

## Tout appel au CLI peut écrire dans son dossier de configuration
**Constat** (1.9.0) : `claude auth status` crée `.claude.json` et `backups/` dans `CLAUDE_CONFIG_DIR` ; un e2e lancé sur les fixtures versionnées les a salies. Le CLI écrit aussi en s'arrêtant, après `app.close()`, et recrée un dossier déjà supprimé.
**Règle** : un e2e travaille toujours sur une copie des fixtures. Avant de nettoyer dans le vrai `~/.claude`, attendre la fin des processus enfants, puis vérifier qu'il ne reste rien.

*24 déc. 2026*

## Une notification « envoyée » peut être avalée par macOS
**Constat** (1.9.1, journaux `usernoted`) : « Claude a fini » partait bien, mais macOS avait `authorizationStatus: Denied` pour Wally. Electron 45 émet quand même `show`, sans `failed` : l'app ne peut pas le voir. La demande d'autorisation est une bannière fugace au premier envoi ; ignorée, elle vaut refus, et le refus survit aux mises à jour. La signature ad hoc n'y est pour rien ; une app lancée depuis `/tmp`, elle, est refusée d'office (faux coupable du premier essai).
**Règle** : avant de chercher dans `notify.ts`, lire `/usr/bin/log show --last 10m --info --predicate 'process == "usernoted" AND eventMessage CONTAINS "com.ndaen.wally"'` (`Presenting … as none` = bloqué). Tester une app depuis `~/Applications`, jamais depuis `/tmp`.

*29 déc. 2026*

## Deux éléments qui échangent leur place : une seule condition
**Constat** (1.9.3, signalé par Noah) : dans la liste des sessions, les icônes s'affichaient au survol ou au focus (`group-focus-within`), la date ne se cachait qu'au survol. Après un clic, la souris partie, elles se superposaient.
**Règle** : ce qui apparaît et ce qui disparaît portent la même condition. Pour le clavier, `group-has-focus-visible` plutôt que `group-focus-within`, que déclenche aussi un clic. Tester l'état « cliqué, souris ailleurs ». Masquer par `opacity-0`, pas `hidden` : un bouton en `display: none` ne garde pas le focus quand Tab y entre.

*30 déc. 2026*
