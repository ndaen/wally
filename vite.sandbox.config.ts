import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

/**
 * Serveur Vite du seul renderer, sans Electron (`npm run sandbox`) : il sert les bacs à sable de
 * développement, comme `src/renderer/viewer-sandbox.html`, dans un navigateur ordinaire.
 * Mêmes alias et plugins que le renderer de `electron.vite.config.ts` ; aucun effet sur le build.
 *
 * Seule différence : un navigateur ne connaît pas le protocole `wally-file:` de l'app. `@shared/files`
 * y est remplacé par une version dont `fileUrl` passe par le serveur Vite (`/@fs/…`), pour que les
 * images relatives des Markdown d'exemple s'affichent.
 */
export default defineConfig({
  root: resolve('src/renderer'),
  resolve: {
    alias: [
      { find: /^@shared\/files$/, replacement: resolve('src/renderer/src/viewer/sandbox/files.ts') },
      { find: '@shared', replacement: resolve('src/shared') },
    ],
  },
  plugins: [react(), tailwindcss()],
  server: { host: '127.0.0.1', port: 5180 },
})
