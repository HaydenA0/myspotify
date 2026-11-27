import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  envDir: '..', // read the project-root .env
  server: {
    host: '127.0.0.1', // Spotify only allows loopback IPs, not "localhost"
    proxy: { '/api': 'http://127.0.0.1:4321' },
  },
})
