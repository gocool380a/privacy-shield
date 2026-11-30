import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// Chrome extension (MV3). Output folder is loadable via chrome://extensions → Load unpacked.
export default defineConfig({
  root: resolve(__dirname, 'extension'),
  envDir: __dirname,
  base: './',
  publicDir: resolve(__dirname, 'extension/public'),
  build: {
    outDir: resolve(__dirname, 'dist-extension'),
    emptyOutDir: true,
    target: 'es2022',
    modulePreload: false,
    rollupOptions: { input: { sidepanel: resolve(__dirname, 'extension/sidepanel.html') } },
  },
});
