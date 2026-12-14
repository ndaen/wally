/**
 * L'environnement des processus que Wally lance lui-même (`git`, ripgrep, `ps`, `linky`) : celui de
 * l'app, sans le jeton Claude. Seul le CLI de Claude en a besoin ; un outil qui exécuterait du code du
 * dépôt qu'il lit (filtre, hook, programme de configuration) ne doit pas pouvoir le lire.
 */
const SECRET_KEYS = ['CLAUDE_CODE_OAUTH_TOKEN']

export function childEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env = { ...base }
  for (const key of SECRET_KEYS) delete env[key]
  return env
}
