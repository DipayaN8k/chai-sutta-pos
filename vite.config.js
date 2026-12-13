import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  root: 'client',
  plugins: [react()],
  // Fonts must stay as files: the content security policy refuses data: fonts.
  build: { outDir: 'dist', emptyOutDir: true, assetsInlineLimit: 0 },
  // For `npx vite` while editing screens; the API runs with `npm start`.
  server: { proxy: { '/api': 'http://127.0.0.1:3000' } },
})
