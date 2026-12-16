import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { tailscaleSyncPlugin } from './tailscale-media-plugin.js'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailscaleSyncPlugin()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    allowedHosts: true,
    cors: true,
    watch: {
      ignored: ['**/data/**', '**/*.json', '**/*.zip']
    }
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
    allowedHosts: true,
    cors: true
  }
})
