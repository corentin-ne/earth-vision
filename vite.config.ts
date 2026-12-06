import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

// BUNDLE_MAP=path/to/world.map builds that world into the app (see io/bundled.ts). Never set on the
// public builds: the file ships inside the app for anyone who has it.
const bundle = process.env.BUNDLE_MAP;
const bundleKey = bundle ? `${basename(bundle)}:${statSync(bundle).size}:${Math.round(statSync(bundle).mtimeMs)}` : '';

// `base: './'` keeps every asset URL relative, so the same build works at a
// domain root, in a sub-folder (e.g. GitHub Pages) or wrapped in a desktop shell.
export default defineConfig({
  base: './',
  // The app's own version, to compare with the latest release on GitHub (see io/updates.ts).
  define: { __APP_VERSION__: JSON.stringify(version), __BUNDLED_WORLD__: JSON.stringify(bundleKey) },
  plugins: [
    react(),
    {
      name: 'bundled-world',
      apply: 'build',
      generateBundle() {
        if (bundle) this.emitFile({ type: 'asset', fileName: 'bundled.map', source: readFileSync(bundle) });
      },
    },
    VitePWA({
      registerType: 'autoUpdate',
      // Registered from main.tsx, and only on the web: the Android app ships its files already.
      injectRegister: null,
      includeAssets: ['favicon.svg', 'icon-192.png', 'icon-512.png'],
      manifest: {
        name: 'Earth Vision — World Builder',
        short_name: 'Earth Vision',
        description: 'Build and reshape your own world: countries, regions, flags and cities on a 3D globe.',
        theme_color: '#1d2433',
        background_color: '#dfeef8',
        display: 'standalone',
        orientation: 'any',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
        ],
      },
      workbox: {
        // Everything the map needs ships with the app, so it works fully offline.
        globPatterns: ['**/*.{js,mjs,css,html,svg,png,webp,pbf,json,ico,webmanifest,woff2}'],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
      },
    }),
  ],
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      output: {
        // Big, rarely-changing libraries get their own files so app updates don't re-download them.
        manualChunks(id) {
          if (!id.includes('node_modules')) return;
          if (id.includes('maplibre-gl')) return 'maplibre';
          if (/[\\/](react|react-dom|scheduler|zustand)[\\/]/.test(id)) return 'react';
          // One file per library: the home screen then loads only the few it uses, and the
          // geometry libraries wait for the editor.
          const m = /node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+)/.exec(id);
          const pkg = m ? m[1].replace(/^@/, '').replace(/[\\/]/g, '-') : 'vendor';
          if (/^(turf-|polyclip|polylabel|robust-predicates|splaytree|bignumber|topojson|point-in-polygon|rbush|quickselect|earcut)/.test(pkg)) return 'geo';
          if (pkg.startsWith('capacitor-')) return 'capacitor';
          return 'vendor-' + pkg;
        },
      },
    },
  },
});
