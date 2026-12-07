# Spike H1 : mode shell `!commande` via le SDK (7 déc. 2026)

Question : comment reproduire le `!cmd` du CLI dans Wally (commande exécutée côté Wally, sortie dans le chat,
visible de Claude, résumable) sans tour modèle inutile ? SDK `0.3.332`, CLI du terminal, modèle haiku, projet et
`CLAUDE_CONFIG_DIR` temporaires, `spikes/clean-env.sh`.

## Verdict

**Mécanisme retenu pour H2 : exécuter la commande dans le main, puis envoyer au run DEUX messages utilisateur
(`<bash-input>cmd</bash-input>`, puis `<bash-stdout>…</bash-stdout><bash-stderr>…</bash-stderr>`) avec
`shouldQuery: false`** (champ documenté de `SDKUserMessage`, « appended to the transcript without triggering an
assistant turn »). Mesuré :

- aucun appel au modèle : le CLI répond `system init` + `result success ""` avec `num_turns=0`, `duration_api_ms=0`,
  coût inchangé (~60 ms) ;
- le JSONL contient deux entrées `user` à contenu texte, de même forme que celles du terminal : `transcript.ts`
  les rend en item `command` (`name:'!'`, `args`, `output`) sans modification ;
- le modèle les voit au tour suivant (il cite `ZEBRE-4417`, y compris après fermeture du run puis `resume`) ;
- `priority:'next'` fonctionne aussi pendant un tour actif (voir pièges).

Le CLI ne gère PAS `!cmd` lui-même (scénario C) : le prompt `!echo X` est traité comme du texte, un tour modèle
complet part et Claude appelle l'outil Bash (permission, coût). L'alternative « message de contexte texte » (item 4)
n'a pas été mesurée : inutile puisque le mécanisme ci-dessus marche.

## 1. Ce que fait le CLI interactif (lecture seule de 4 JSONL réels, `exemples-jsonl.mjs`)

Un `!cmd` donne **deux entrées `user` consécutives**, chaînées (`parentUuid` = l'entrée précédente) :

1. `type:'user'`, `message.role:'user'`, `message.content` = **chaîne** `<bash-input>cmd</bash-input>` ;
2. idem, contenu = `<bash-stdout>…</bash-stdout><bash-stderr>…</bash-stderr>` (les deux balises toujours présentes,
   `stderr` vide le cas échéant).

Pas de `isMeta`, `userType:'external'`, pas d'`origin`. Elles sont **rejouées au modèle** : les `api-request-blob`
suivants contiennent `bash-input`, `bash-stdout` et `bash-stderr`. Pas de tour assistant entre les deux et le
prompt suivant. (Non testé : le TUI interactif lui-même ; la forme du JSONL suffit puisque `--resume` relit ce fichier.)

## 2. Message utilisateur envoyé par le SDK (scénarios `shell.mjs`)

| Scénario | Envoi | Tour modèle ? | JSONL | Modèle le voit ? |
|---|---|---|---|---|
| A | 2 messages, `shouldQuery:false` | **non** (`result ""`, 0 tour, 0 coût) | 2 entrées `user` comme le terminal | oui, aussi après `resume` (D) |
| B | 1 message `input\nstdout`, sans `shouldQuery` | **oui** (haiku répond « The command ran… ») | 1 entrée fusionnée + réponse | oui |
| C | prompt `!echo X` | **oui** + outil Bash | prompt texte, pas de `bash-*` | via l'outil |
| E | contexte texte | non exécuté | | |
| F | sortie piégée (balises dans la sortie) | non | 2 entrées | oui, mais rendu faux (voir pièges) |
| G `next` | 2 msgs `shouldQuery:false`, `priority:'next'` pendant un `sleep 8` | non (le tour en cours continue ; haiku ajoute « Sortie de `echo` : … » à sa réponse) | 2 pièces jointes `queued_command` (`prompt` = le texte envoyé, `source_uuid` = notre uuid), rendues en item `command` AVEC sortie | oui |
| G `later` | idem avec `priority:'later'` | un `result ""` après le tour | **UNE entrée fusionnée** `input\nstdout` après le tour | oui |

Rendu avec le vrai `buildTranscript` (`rendu.spec.ts`, `getSessionMessages`) : A et G-next donnent
`{kind:'command', name:'!', args:'echo ZEBRE-4417', output:'ZEBRE-4417'}` ; G-later donne la commande SANS sortie ;
F donne la commande sans sortie plus une `notice` parasite.

## Mécanisme pour H2

```ts
// src/main/shell.ts : exécution (spawn, cwd de la session, délai, troncature) puis, dans Run :
function injectShell(run: Run, cmd: string, out: { stdout: string; stderr: string }) {
  const esc = (s: string) => s.replace(/<(\/?)(bash-|local-command-|system-reminder|command-)/g, '<​$1$2')
  const common = { type: 'user', parent_tool_use_id: null, origin: { kind: 'human' }, shouldQuery: false,
    // pendant un tour : 'next' (absorbé à la frontière d'outil). Hors tour : pas de priority.
    ...(run.turnActive ? { priority: 'next' as const } : {}) }
  const msg = (text: string) => ({ ...common, uuid: randomUUID(), message: { role: 'user', content: text } })
  run.input.push(msg(`<bash-input>${esc(cmd)}</bash-input>`))
  run.input.push(msg(`<bash-stdout>${esc(out.stdout)}</bash-stdout><bash-stderr>${esc(out.stderr)}</bash-stderr>`))
}
```

L'item `command` provisoire (avant écriture du JSONL) vient de la fenêtre, comme `pendingPrompt` pour un prompt.

## Pièges

1. **Chaque message `shouldQuery:false` produit `system init` + `result success ""`** (2 par `!cmd`). La machine
   d'état de `Run` ne doit pas y voir un tour de Claude (pas d'item `turn`, pas de notification « terminé »,
   pas de tokens). Distinguer : `result` sans `assistant` précédent et `num_turns === 0`.
2. **Échappement** : `tagContent` ferme au PREMIER `</bash-stdout>` ; une sortie qui contient la balise (ou
   `<local-command-stdout>`, `<bash-input>`) tronque l'affichage et crée des items parasites (scénario F). Le terminal
   a la même faiblesse. Neutraliser les balises connues dans la sortie (zéro-largeur après `<`, comme ci-dessus) :
   côté modèle le texte reste lisible. Retirer aussi les séquences ANSI avant d'envoyer.
3. **Fusion en entrée unique** : `priority:'later'` (ou un message unique, scénarios B/G-later) écrit
   `input\nstdout` dans UNE entrée ; `transcript.ts` (l.485) lit `bash-input`, fait `continue` et **perd la sortie**.
   Si H2 n'utilise que `next`/aucune priorité, le cas ne se produit pas ; par sécurité, faire lire aussi `bash-stdout`
   dans la même entrée (test unitaire à ajouter).
4. **Pendant un tour** : `'next'` marche, jamais `'now'` (interrompt l'outil, LESSONS 7 déc.). Le CLI présente
   alors le message à Claude comme « The user sent a new message while you were working » : visible, légèrement
   trompeur, et Claude peut en parler dans sa réponse en cours (observé). Alternative sans effet sur le tour : refuser
   `!cmd` pendant un tour (à trancher avec Noah ; le terminal l'autorise).
5. **Troncature** : aucune côté CLI/SDK pour ces messages (toute la chaîne est rejouée au modèle à chaque tour).
   Plafonner côté Wally (suggestion : 30 000 caractères, comme l'outil Bash, avec marque « … sortie tronquée ») et
   séparer `stdout`/`stderr`.
6. **Résumable** : forme identique au terminal, donc `claude --resume` les relit comme les siennes (non testé en TUI).
   Wally n'écrit jamais dans le JSONL lui-même : tout passe par le run (donc `!cmd` indisponible si la session est
   tenue par le terminal ; sans run vivant, en ouvrir un d'abord comme pour un prompt, coût = démarrage de processus,
   pas d'appel API).
7. Permissions : rien à demander, c'est la commande de Noah.

## Fichiers

- `exemples-jsonl.mjs` : forme (sans contenu) des `!cmd` réels dans `~/.claude/projects`, lecture seule.
- `shell.mjs` : scénarios `A B C D F G <priority>` (`spikes/clean-env.sh node spikes/h-shell/shell.mjs A`).
  Le scénario `E` (texte de contexte) est écrit mais n'a pas été exécuté.
- `rendu.spec.ts` + `vitest.config.ts` : rend les sessions du spike avec le vrai `buildTranscript`
  (`SPIKE_DIRS=A=<dossier> npx vitest run -c spikes/h-shell/vitest.config.ts --silent=false`).
- `pieces.mjs` : affiche les pièces jointes `queued_command` d'un dossier de scénario.
