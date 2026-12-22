# Spike S1 — branchement pour « éditer et renvoyer » (1.7.0) — 17 déc. 2026

Script : `spikes/clean-env.sh node spikes/edit/edit.mjs` (réel, haiku, `CLAUDE_CONFIG_DIR` jetable,
SDK 0.3.332, CLI 2.1.348, ~30 s, quelques cents). `KEEP=1` garde le dossier. Session source : 3 tours (le 2ᵉ lit un
fichier avec `Read`, donc `tool_use` + `tool_result`), un mot secret par tour (ALPHA, BRAVO, CHARLIE)
pour savoir ce que le fork « sait » encore. Le script demande la liste des mots : la preuve de la coupe est
l'**absence** de CHARLIE/DELTA, et le dump des JSONL ; « ALPHA/BRAVO présents » est une preuve faible.

## Verdict : faisable proprement, sans checkpointing

**Mécanisme retenu : `query({ prompt: texteÉdité, options: { resume: S, forkSession: true,
resumeSessionAt: <parentUuid du prompt>, resumeDropsTurn: <uuid du prompt> } })`.**

- **L'uuid à calculer = le `parentUuid` de l'entrée JSONL du prompt édité** (l'`id` du `TranscriptItem`
  `prompt` est l'uuid de cette entrée). C'est la dernière entrée de la chaîne qui précède le prompt,
  quelle qu'elle soit (observé : `assistant`, `attachment` ; règle du SDK : « accepts any chain UUID », « fork at the KEPT turn's last chain entry »). Pas besoin de chercher « le dernier assistant » ni
  de deviner où finit un `turn` : on lit l'entrée du prompt dans le JSONL et on prend son `parentUuid`.
- `resumeDropsTurn` = l'uuid du prompt : garde-fou fourni par le CLI, à garder (voir refus).

| Cas | Résultat |
|---|---|
| (b) fork @ `parentUuid` + `resumeDropsTurn` | **OK** : nouvelle session (id différent), le fork connaît ALPHA et BRAVO, **pas CHARLIE** (le tour édité est bien coupé) ; `result success` ; **JSONL source inchangé** (empreinte identique) ; le nouveau JSONL contient l'historique tronqué (tool_use/tool_result compris) + le nouveau prompt |
| (b2) idem sans `resumeDropsTurn` | OK aussi : le garde-fou n'est pas nécessaire au cas nominal, il protège des cas anormaux |
| (c) coupe trop tôt (tour 2 jeté en plus du tour 3) avec `resumeDropsTurn` = prompt 3 | **refusé** : d'abord un message `result` (`subtype: error_during_execution`, `is_error: true`, `errors[0]` = `Resume rejected by --resume-drops-turn: … range does not start with the declared turn prompt …`), puis le `for await` **lève** `Claude Code returned an error result: Resume rejected by …` ; source inchangée |
| (c2) coupe sur le prompt lui-même (uuid inclus) | refusé de même : il faut bien le **parent**, pas le prompt |
| (a) `forkSession(S, { upToMessageId: parentUuid })` puis `resume` du fork | OK (même résultat que (b)), mais en **deux étapes non atomiques** (le fichier est écrit à l'appel, le `resume` peut échouer et le laisser orphelin) et **sans garde-fou `resumeDropsTurn`** : écarté. Un fork (b) refusé ne laisse aucun fichier (5 `.jsonl` avant et après (e2)) |
| (d) premier prompt de la session | son `parentUuid` est `null` ; `resumeDropsTurn` sans point de reprise est refusé par le CLI (`--resume-drops-turn requires --resume-session-at`, processus sorti en code 1, pas de `result`). **Pas de fork possible : il n'y a rien à garder.** Le cas se traite comme une session neuve avec le texte édité (ou on n'offre pas « Modifier » sur le premier prompt : décision pour S2/S3) |
| (e) session avec compaction (`/compact`, puis tour 4) | OK : fork @ `parentUuid` du prompt 4 : succès, nouvelle session, DELTA absent, ALPHA/BRAVO/CHARLIE connus par le résumé de compaction, source inchangée. |
| (e2) éditer un prompt **antérieur** à la compaction (prompt 3, après `/compact` + tour 4) | **refusé** par le garde-fou : `result` `error_during_execution`, `errors[0]` = `Resume rejected by --resume-drops-turn: … range contains a compaction summary; entry 4 …` (+ l'exception) ; aucun nouveau fichier ; source inchangée. Cas **non supporté, mais refusé proprement** |

> **Correction (22 déc. 2026, `spikes/fork/RESULTAT.md`)** : aucun message suivi d'un autre tour n'a été testé ici, hors compaction (e2). `resumeDropsTurn`
> refuse dès que plus d'un tour est jeté : ne pas le passer, malgré le « mécanisme retenu » et le « garde-fou à garder » ci-dessus.

## Pièges pour S2 / S3

1. **Les prompts sont stockés en tableau de blocs** (`[{type:'text',text}]`, plus `image`), pas en
   chaîne : le repérage d'un prompt dans le JSONL ne doit pas se limiter à `content` de type string.
2. **Forme du refus** : d'abord un message `result` (`is_error`, `errors[0]` commençant par
   `Resume rejected by --resume-drops-turn:`, contrat de `sdk.d.ts`), puis une exception dont le message
   est préfixé de `Claude Code returned an error result: `. S2 détecte sur le `result`
   (`result.is_error && result.errors?.some((e) => e.startsWith('Resume rejected by --resume-drops-turn:'))`),
   traite l'exception qui suit comme la fin du même échec, et sur l'exception seule utilise `includes`, pas
   `startsWith`. Message d'interface clair (« la conversation a évolué, réessaie »), sans réessai : le refus
   est déterministe. En S3, garder le texte édité dans la barre après un refus.
3. **Pas de point de coupe** (`parentUuid === null`, premier prompt) : fork impossible. Le critère est
   `parentUuid`, pas « premier prompt » : des sessions réelles commencent par une commande slash
   (`system/local_command`) et ont donc un parent. À trancher avec Noah en S3 : « Modifier » absent sur
   ce prompt, ou nouvelle session vierge.
4. **Prompt antérieur à une compaction** : refusé par le CLI (e2). S3 grise « Modifier » avant la dernière
   `compact_boundary` ; S2 mappe le refus au même message.
5. **Fichiers non restaurés** : aucun checkpointing ; l'avis reste affiché dans l'UI (décision du plan).
6. Le fork réutilise la session source en lecture seule : aucun verrou terminal à poser sur la source,
   mais le **nouvel id** doit être pris pour la suite (recette de bascule de `service.ts:241`).
7. **Messages « steer » (1.2.0)** : leur forme dans le JSONL (prompt ou `queued_command`) n'a pas été
   vérifiée ; éditer l'un d'eux viserait le milieu d'un tour. À vérifier en S2 : l'exclure, ou compter sur
   le refus de `resumeDropsTurn`.
