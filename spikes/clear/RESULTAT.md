# Spike `/clear` (4 déc. 2026)

`spikes/clean-env.sh node spikes/clear/clear.mjs` — vrai run streaming (haiku), prompt → `/clear` → prompt.

**Le run continue sur le nouvel id, dans le même processus**, sans relance :

```
system init           session_id=9be9bdab   (initial)
result success "ok1"
→ /clear
conversation_reset    session_id=9be9bdab   (type de premier niveau, porte new_conversation_id)
system init           session_id=30d50baa   (nouvel id)
result success ""     session_id=30d50baa   (le tour /clear se termine, résultat vide)
→ prompt suivant → init + assistant + result, tous en 30d50baa
```

- Deux JSONL dans `projects/<projet>/` : `9be9bdab….jsonl` et `30d50baa….jsonl`.
- Le `sessionId` imposé à la création n'est donc plus celui du run après un `/clear`.
- `conversation_reset` est documenté dans `sdk.d.ts` (« mount a fresh transcript under new_conversation_id ») ;
  il est aussi émis pour la sortie du plan mode avec effacement du contexte (`reason`).
- Conséquence pour Wally : `Run.sessionId` doit devenir mutable, `RunnerService.runs` re-clé, et le
  renderer basculer la sélection. Pas besoin de `resume`.
