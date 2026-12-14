#!/usr/bin/env node
// Génère la paire ed25519 qui signe les releases de Wally.
// Usage : node scripts/gen-release-key.mjs [chemin-de-la-clé-privée]
// La clé privée reste hors du dépôt et hors de GitHub (défaut ~/.config/wally/release-ed25519.pem,
// droits 600). Le script refuse d'écraser une clé existante et n'affiche que la clé publique,
// à coller dans PUBLIC_KEY de src/main/updater.ts.
import { generateKeyPairSync } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const target = process.argv[2] ?? join(homedir(), '.config/wally/release-ed25519.pem')
if (existsSync(target)) {
  console.error(`Refus d'écraser ${target} : déplace-la d'abord si tu veux vraiment la remplacer.`)
  process.exit(1)
}
const { publicKey, privateKey } = generateKeyPairSync('ed25519')
mkdirSync(dirname(target), { recursive: true, mode: 0o700 })
// `wx` : échoue si le fichier apparaît entre-temps ; le mode est posé à la création.
writeFileSync(target, privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 })
console.log(`Clé privée : ${target} (droits 600)`)
console.log(
  `Clé publique (SPKI DER, base64) : ${publicKey.export({ type: 'spki', format: 'der' }).toString('base64')}`,
)
