# Spike Q1 — questions à côté (`/btw`) — 16 déc. 2026

Script : `spikes/clean-env.sh node spikes/btw/btw.mjs` (réel, haiku, `CLAUDE_CONFIG_DIR` jetable,
SDK 0.3.332, 3 passes complètes ; ~35 s ; coût d'un run entier < 0,03 $). `KEEP=1` garde le dossier.

## Verdict

**Mécanisme retenu : `query.askSideQuestion(question, { signal })`** sur un objet `Query`
(méthode présente dans `sdk.mjs`, absente de `sdk.d.ts` : à typer à la main). Elle envoie la
requête de contrôle `side_question` au CLI, comme `/btw` au terminal.

| Cas | Résultat |
|---|---|
| (b1) run vivant, tour fini | réponse `{ response, synthetic:false }` en ~0,6 s |
| (b2/b3) **pendant un tour actif** | répond **en parallèle** (prouvé par b3 : réponse à ~2 s, tour principal fini 15 s plus tard ; b2, trop court, ne tranche pas) ; le tour finit en `result success` |
| (c) `Query` neuve sur `resume`, **aucun prompt envoyé** | marche aussi (~2 s, dont le démarrage du CLI) ; mais **écrit des métadonnées** dans le JSONL (piège 1) |
| (d) idem avec `persistSession:false` + `settings:{disableAllHooks:true}` + `strictMcpConfig:true` | marche, **aucun fichier nouveau ni modifié** (empreintes avant/après, 3 s d'attente) : **c'est le cas retenu sans run vivant** |
| (a1) `resume` + `forkSession:true` + `persistSession:false` | aucun nouveau fichier ; inutile : (d) suffit, sans fork |
| (a2) fonction `forkSession()` | **écrit un nouveau JSONL** dans `projects/` (copie de la conversation) : à écarter |

Le CLI émet un message `system` / `control_request_progress` (le `side_question` annoncé dans
`sdk.d.ts`) : il sert d'indicateur « ça réfléchit », pas de flux de texte. **La réponse arrive d'un
bloc** (pas de streaming de tokens) : le panneau de Q3 affiche un état d'attente puis le texte.

## Ce qui est écrit sur disque

- **La question et la réponse ne sont jamais écrites** dans la conversation : aucune ligne
  `user`/`assistant` ajoutée par `askSideQuestion`, en idle comme pendant un tour.
- Piège 1 : **sans `persistSession:false`, une `Query` sur `resume` ajoute des lignes de
  métadonnées au JSONL d'origine** (`last-prompt`, `mode`, `api-request-route`, dont `cost-state` à
  la fermeture). Pas de message, mais `mtime` bumpé. Avec `persistSession:false`, rien (cas d). Une
  première lecture du script attribuait ces lignes à a1 : erreur de timing (elles venaient de la
  fermeture de c), corrigée par le test isolé d.
- b1 : aucune écriture par `askSideQuestion` seule (un `ai-title` asynchrone peut apparaître après
  le premier tour : il est normal).
- Piège 2 : `forkSession()` (fonction) pollue `~/.claude/projects/` — le critère d'arrêt du plan
  (« fork jetable impossible sans polluer ») ne s'applique pas, puisqu'on n'a pas besoin de fork.

## Conséquences pour Q2/Q3

1. **Run vivant** (Wally en tient un) : `askSideQuestion` dessus, y compris pendant un tour.
2. **Pas de run vivant** : `Query` éphémère `resume: id`, `persistSession:false`, recette de la
   sonde du catalogue (`settingSources(trusted)`, `settings:{disableAllHooks:true}`,
   `strictMcpConfig:true` : sans elle, les hooks `SessionStart` et les MCP de l'utilisateur
   démarrent — le spike, en `settingSources:[]`, ne le voit pas), entrée en streaming jamais
   alimentée, `askSideQuestion`, `close()`. Le JSONL n'est pas touché.
3. **Session tenue par le terminal** : le plan prévoit un refus. Raison à reformuler : le spike
   n'a pas montré d'écriture en (d) ; le refus se justifie par prudence (deux processus sur la
   même session, registre) — à rediscuter avec Noah si on veut l'autoriser.
4. Annulation : `{ signal }` (`control_cancel_request`) ; `close()` pour une `Query` éphémère
   (erreur « Query closed before response received » à gérer).
5. Cas non vus : réponse `null`, `synthetic:true`, `refusalFallback`, demande de permission en
   attente pendant la question, deux questions simultanées. Affichage neutre pour `null`.
6. `history` inutile (le CLI utilise la conversation de la session).
7. Le run vivant se ferme après `idleCloseMs` : les deux chemins (1 et 2) sont nécessaires. Le CLI
   éphémère apparaît au registre avec Wally pour détenteur : la liste peut le montrer brièvement
   « vivant ».

## Piège du script (et de Q2)

`break` dans un `for await` sur la `Query` la **ferme** (« Query closed before response
received » sur toute requête de contrôle en cours). Un seul consommateur du flux, jamais de
`break` : voir `pump()` dans `btw.mjs`.
