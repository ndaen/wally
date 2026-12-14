#!/usr/bin/env node
// Vérifie `<zip>.sig` avec la PUBLIC_KEY embarquée dans src/main/updater.ts.
// Usage : node scripts/verify-release.mjs <zip>
import { createPublicKey, verify } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const zip = process.argv[2]
if (!zip) {
  console.error('Usage : node scripts/verify-release.mjs <zip>')
  process.exit(2)
}
const pub = /PUBLIC_KEY = '([^']+)'/.exec(
  readFileSync(fileURLToPath(new URL('../src/main/updater.ts', import.meta.url)), 'utf8'),
)?.[1]
if (!pub) {
  console.error('PUBLIC_KEY introuvable dans src/main/updater.ts.')
  process.exit(1)
}
const key = createPublicKey({ key: Buffer.from(pub, 'base64'), format: 'der', type: 'spki' })
const sig = Buffer.from(readFileSync(`${zip}.sig`, 'utf8').trim(), 'base64')
if (!verify(null, readFileSync(zip), key, sig)) {
  console.error('La signature ne correspond pas à PUBLIC_KEY (src/main/updater.ts).')
  process.exit(1)
}
console.log('Signature vérifiée avec PUBLIC_KEY.')
