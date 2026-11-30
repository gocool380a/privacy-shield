import { defineConfig } from 'vite';

// Hosted web app (deployed to Firebase Hosting).
export default defineConfig({
  build: { outDir: 'dist', target: 'es2022' },
});
