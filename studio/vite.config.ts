import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const today = new Date();
const build = {
  version: (JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version?: string }).version ?? '',
  date: `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`,
  commit: (() => { try { return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return ''; } })(),
};

const vendorChunks = [
  { name: 'vendor-react', test: /node_modules[\/](?:react|react-dom|scheduler)[\/]/, priority: 30 },
  { name: 'vendor-flow', test: /node_modules[\/](?:@xyflow|d3-[a-z-]+|classcat|zustand|use-sync-external-store)[\/]/, priority: 20 },
  { name: 'canvas-cards', test: /[\\/]src[\\/]cards[\\/]/, priority: 10 },
];

export default defineConfig({
  plugins: [react()],
  base: './',
  define: { __FIELD_BUILD__: JSON.stringify(build) },
  server: { host: '127.0.0.1', port: 5178, strictPort: true, watch: { ignored: ['**/output/**', '**/.native-profile/**', '**/.cache/**'] } },
  build: {
    outDir: 'dist',
    assetsInlineLimit: (filePath) => /\.(?:woff2?|ttf|otf)$/i.test(filePath) ? false : undefined,
    cssTarget: 'chrome152',
    cssMinify: 'esbuild',
    rolldownOptions: { output: { codeSplitting: { groups: vendorChunks } } },
  },
});
