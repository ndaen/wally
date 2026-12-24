import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

// Vitest pour les tests unitaires uniquement ; les tests de bout en bout (tests/e2e) sont à Playwright.
export default defineConfig({
  // Le même alias que electron.vite.config.ts : les modules testés importent des valeurs de `@shared`.
  resolve: { alias: { '@shared': resolve('src/shared') } },
  test: {
    include: ['src/**/*.test.ts', 'installer/*.test.mjs'],
    // Les tests de suivi attendent des événements disque (`waitFor`, 3 à 5 s chacun au plus), parfois
    // deux par test : la limite par défaut (5 s) les faisait échouer sur une machine chargée.
    testTimeout: 15_000,
  },
})
