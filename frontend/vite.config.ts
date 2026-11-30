import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // the mock layer reads ../samples/cards/*.json (read-only)
  server: { fs: { allow: ['..'] } },
})
