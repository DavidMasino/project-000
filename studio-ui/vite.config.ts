// Deterministic Mission Studio build: fixed file names, zero plugins, output committed in lib/studio-assets/.
// Every path is absolute, so the output is identical from the repo root and from studio-ui/.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const UI_DIR = path.dirname(fileURLToPath(import.meta.url));
// Preact is redistributed inside vendor.js, so its full MIT notice must travel with it.
const PREACT_LICENSE = fs.readFileSync(path.resolve(UI_DIR, 'node_modules/preact/LICENSE'), 'utf8').trim();
const PREACT_MIT_BANNER = `/*!\nPreact\n\n${PREACT_LICENSE}\n*/`;

export default defineConfig({
  root: UI_DIR,
  publicDir: path.resolve(UI_DIR, 'public'),
  base: '/assets/',
  esbuild: { jsx: 'automatic', jsxImportSource: 'preact' },
  build: {
    outDir: path.resolve(UI_DIR, '../lib/studio-assets'),
    emptyOutDir: true,
    minify: false,
    cssCodeSplit: false,
    sourcemap: false,
    assetsInlineLimit: 0,
    rollupOptions: {
      input: {
        app: path.resolve(UI_DIR, 'src/main.tsx'),
        'theme-init': path.resolve(UI_DIR, 'src/theme-init.ts'),
      },
      output: {
        entryFileNames: '[name].js',
        chunkFileNames: '[name].js',
        assetFileNames: (asset) => (asset.names.some((n) => n.endsWith('.css')) ? 'app.css' : '[name][extname]'),
        manualChunks: (id) => (id.includes('/node_modules/preact/') ? 'vendor' : undefined),
        banner: (chunk) => (chunk.name === 'vendor' ? PREACT_MIT_BANNER : ''),
      },
    },
  },
});
