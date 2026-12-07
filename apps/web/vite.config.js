import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // Production is same-origin on Vercel; this mirrors that in local dev.
  server: { proxy: { '/api': 'http://localhost:4000' } },
})
