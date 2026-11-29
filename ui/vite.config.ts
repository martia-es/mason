/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  // Where services/catalog listens. `MASON_API_URL=http://localhost:8765 npm run dev:api`
  const env = loadEnv(mode, process.cwd(), '')
  return {
    plugins: [react()],
    server: {
      // Anchored on purpose: a bare '/api' would also swallow the UI routes under '/apis/...'.
      proxy: { '^/api/': { target: env.MASON_API_URL || 'http://localhost:8000', rewrite: (p: string) => p.replace(/^\/api/, '') } },
    },
    test: { environment: 'jsdom', setupFiles: ['./src/test/setup.ts'], css: false },
  }
})
