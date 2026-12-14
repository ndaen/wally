import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

const alias = { '@shared': resolve('src/shared') }

export default defineConfig({
  main: {
    resolve: { alias },
  },
  preload: {
    resolve: { alias },
    build: {
      // Le preload d'une fenêtre « sandbox » doit être en CommonJS.
      rollupOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs' } },
    },
  },
  renderer: {
    resolve: { alias },
    plugins: [react(), tailwindcss()],
    build: {
      // `mermaid-frame.html` : l'iframe sans réseau où Mermaid fait sa mise en page.
      rollupOptions: {
        input: {
          index: resolve('src/renderer/index.html'),
          'mermaid-frame': resolve('src/renderer/mermaid-frame.html'),
        },
      },
    },
  },
})
