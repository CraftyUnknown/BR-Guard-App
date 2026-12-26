import { defineConfig } from 'vite';

export default defineConfig({
  root: 'web',
  base: './',
  build: { outDir: '../dist', emptyOutDir: true },
  server: { proxy: { '/ws': { target: 'ws://localhost:8080', ws: true }, '/downloads.json': 'http://localhost:8080', '/download/': 'http://localhost:8080', '/ticket': 'http://localhost:8080', '/push-key': 'http://localhost:8080' } },
});
