import { defineConfig } from 'vite';

// Minimal Vite config. The whole app is static — Three.js + TypeScript.
export default defineConfig({
  server: {
    host: true,
    port: 5173,
  },
  build: {
    target: 'es2021',
    sourcemap: true,
  },
});
