/// <reference types="vitest" />
import { defineConfig, loadEnv, type ProxyOptions } from 'vite'
import react from '@vitejs/plugin-react'
import { localFolderPlugin } from './src/server/localFolder'
import { isCrossSite } from './src/server/requestGuard'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const target = process.env.COMFY_URL || env.COMFY_URL || 'http://127.0.0.1:8188'

  const targetOrigin = new URL(target).origin

  // Same object for `server` and `preview`: `vite preview` ignores server.proxy.
  // The '^' makes Vite read the key as a RegExp. A plain '/comfy' key is matched
  // with startsWith, so /comfyprompt would be proxied to ComfyUI's /prompt (R31).
  const proxy: Record<string, ProxyOptions> = {
    '^/comfy/': {
      target,
      changeOrigin: true,
      ws: true,
      rewrite: (path: string) => path.replace(/^\/comfy/, ''),
      // WebSocket upgrades never pass through middleware, so localFolderPlugin's
      // cross-site check cannot see them. Vite calls `bypass` with no `res` for an
      // upgrade; returning false makes it answer 404 and close without proxying.
      bypass: (req, res) => (!res && isCrossSite(req) ? false : undefined),
      configure: (proxyServer) => {
        // ComfyUI (0.31+) rejects any request whose Origin header does not match
        // its own host — 403 on every route, not just writes. `changeOrigin`
        // rewrites Host but leaves Origin as the browser set it, so we have to
        // rewrite Origin ourselves or nothing but the dev server's own assets load.
        const setOrigin = (req: { setHeader(name: string, value: string): void }) => {
          req.setHeader('origin', targetOrigin)
        }
        proxyServer.on('proxyReq', setOrigin)
        proxyServer.on('proxyReqWs', setOrigin)
      },
    },
  }

  return {
    plugins: [react(), localFolderPlugin()],
    server: { proxy },
    preview: { proxy },
    test: {
      environment: 'node',
      include: ['tests/unit/**/*.test.ts'],
    },
  }
})
