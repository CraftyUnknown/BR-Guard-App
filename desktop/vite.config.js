import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  root: here('./ui'),
  publicDir: here('../web/public'),
  base: './',
  build: { outDir: here('./build'), emptyOutDir: true, rollupOptions: { input: [here('./ui/index.html'), here('./ui/overlay.html'), here('./ui/danger.html')] } },
});
