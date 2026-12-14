#!/usr/bin/env node
// Signe un fichier (le zip de release) : écrit `<fichier>.sig` (signature ed25519 de 64 octets,
// en base64). Usage : node scripts/sign-release.mjs <fichier> [clé-privée.pem]
// WALLY_RELEASE_KEY remplace le chemin par défaut ~/.config/wally/release-ed25519.pem.
import { createPrivateKey, sign } from 'node:crypto'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const file = process.argv[2]
const keyPath =
  process.argv[3] ?? process.env.WALLY_RELEASE_KEY ?? join(homedir(), '.config/wally/release-ed25519.pem')
if (!file) {
  console.error('Usage : node scripts/sign-release.mjs <fichier> [clé-privée.pem]')
  process.exit(2)
}
let mode
try {
  mode = statSync(keyPath).mode & 0o777
} catch {
  console.error(`Clé privée introuvable : ${keyPath} (node scripts/gen-release-key.mjs).`)
  process.exit(1)
}
if (mode & 0o077) {
  console.error(`Droits trop larges sur ${keyPath} (${mode.toString(8)}) : chmod 600.`)
  process.exit(1)
}
const key = createPrivateKey(readFileSync(keyPath))
const signature = sign(null, readFileSync(file), key)
writeFileSync(`${file}.sig`, `${signature.toString('base64')}\n`)
console.log(`Signature : ${file}.sig`)
