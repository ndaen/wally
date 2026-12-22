# Spike F1 — « Repartir d'ici » (1.8.0) — 22 déc. 2026

Script : `spikes/clean-env.sh node spikes/fork/fork.mjs [a b c d e]` (réel, haiku, `CLAUDE_CONFIG_DIR` jetable, SDK 0.3.332,
CLI 2.1.355, ~3 min pour tout ; a, b et d rejoués après durcissement des assertions, c et e non). `KEEP=1` garde le dossier, `DUMP=1` montre les JSONL. Un mot secret par tour ; la
preuve de la coupe est le **JSONL du fork** (mots gardés, commande visée absente), confirmée par la réponse.
Dans tous les cas, forks réussis ou refusés, **la source garde le même hash** ; un refus ne crée aucun fichier.

## Verdict : faisable partout, avec une seule règle

```ts
query({ options: { resume: S, forkSession: true, title: <titre du fork>,
  ...(coupe ? { resumeSessionAt: <parentUuid de l'élément qui suit la réponse> } : {}) } })   // jamais resumeDropsTurn
```

| La réponse est suivie de… | Options | Mesuré |
|---|---|---|
| rien (dernière réponse) | pas de `resumeSessionAt` | a1 OK, tour interrompu compris (c1, c2) |
| un prompt | `resumeSessionAt` = `parentUuid` du prompt | a5, c1, c2 OK (a3 : OK aussi avec `resumeDropsTurn`) |
| `/commande` qui lance un tour | `parentUuid` de l'entrée `<command-name>` | b1 OK |
| commande locale (`/context`) | idem ; de préférence le parent de l'avertissement méta qui précède | b2 OK dans les deux cas |
| `!cmd` | `parentUuid` de l'entrée `<bash-input>` | b3 OK |

## `resumeDropsTurn` : à retirer, et « Modifier » (1.7) est touché

Le garde-fou n'accepte de jeter **qu'un seul tour**. Il refuse (`range contains a user entry not attributable to the
declared turn`) dès que la partie jetée contient :

- un tour de plus (a4, et b1/b2 suivies d'un tour) ;
- un `!cmd`, même seul : sa sortie est une 2ᵉ entrée `user` (b3) ;
- une compaction (a6, motif `range contains a compaction summary`).

**Conséquence sur la 1.7** : `run.ts` passe toujours `resumeDropsTurn`. « Modifier » un message qui n'est pas le dernier
est donc refusé par le CLI (mêmes options que a4), avec le message « la conversation a changé… ». Le spike `edit` et
`edit.real.spec.ts` n'ont testé que le dernier message. Constaté au niveau du CLI 2.1.355, pas rejoué dans l'app.
Sans l'option, la même coupe réussit (a5). Le garde-fou n'apporte rien ici : la source reste intacte et
l'utilisateur demande justement à écarter toute la suite.

Sans lui, couper **avant une compaction** marche aussi (a7). Wally le refuse aujourd'hui (`findBranchPoint`, `compacted`) :
ce refus n'est plus imposé par le CLI ; F2 le garde, le lever serait une décision de Noah.

## Titre : l'option `title`, sans attendre de « moment sûr »

- `title` au lancement du fork : le titre est écrit **dès `init`**, l'emporte sur celui de la source (renommée ou non),
  tient après la fin du tour, la fermeture et une reprise (fork complet), et après un 2ᵉ tour (coupe au milieu). La doc du SDK (« the resumed session's persisted
  title takes precedence ») ne vaut donc pas pour un fork.
- Un renommage manuel fait ensuite n'est pas écrasé par `title` (3ᵉ tour, fermeture, reprise).
- `renameSession` pendant le tour ou après le `result` tient aussi (le JSONL existe dès `init`, ~0,5 s) : repli possible.
- Sans titre, le fork reprend celui de la source.
- Non mesuré : `/clear` dans un run lancé avec `title`.

## Sous-agents : le détail ne suit pas le fork

Le CLI ne copie pas `<session>/subagents/`. Dans le fork, `getConversation` rend l'appel `Agent` avec son **résultat**, mais
`agents` est vide : pas de déroulé du sous-agent. C'est déjà vrai des branches de la 1.7. La source garde tout. Piste :
lire les sous-agents manquants chez la source, par le lien de `forks.json`.

## Pièges

1. L'entrée `<command-name>` d'une commande locale est précédée d'un message méta (`<local-command-caveat>`). Couper à son
   `parentUuid` le laisse en fin d'historique, juste avant le nouveau message : remonter à son parent. Seulement pour
   cet avertissement : d'autres entrées méta (corps d'une commande) appartiennent au tour gardé.
2. Des mots en suite logique (ALPHA, BRAVO…) sont complétés par haiku, et la description d'une commande de projet est
   visible du modèle : la première version du script y voyait de fausses fuites.
