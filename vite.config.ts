import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'fs'
import path from 'path'

// Check if we are building for Android / Capacitor dynamically
const isAndroid = 
  process.env.BUILD_TARGET === 'android' || 
  process.env.npm_lifecycle_event === 'mobile' ||
  process.env.npm_lifecycle_event === 'build:apk' ||
  process.argv.includes('--android');

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    react(),
    (() => {
      let resolvedOutDir = path.resolve('dist');
      let resolvedPublicDir = path.resolve('public');
      const shouldSkipPublicEntry = (relPosix: string): boolean => {
        if (!relPosix) return false;
        if (relPosix === 'downloads' || relPosix.startsWith('downloads/')) return true;
        if (relPosix === 'assets/aistudio' || relPosix.startsWith('assets/aistudio/')) return true;
        if (relPosix.startsWith('tesseract/')) {
          const base = path.posix.basename(relPosix);
          if (base.endsWith('.wasm')) return true;
          if (base.startsWith('tesseract-core') && !base.includes('-lstm.wasm.js')) return true;
        }
        return false;
      };
      const copyPublicSelectively = (srcDir: string, destDir: string, prefix: string = '') => {
        if (!fs.existsSync(srcDir)) return;
        for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
          const relPosix = prefix ? `${prefix}/${entry.name}` : entry.name;
          if (shouldSkipPublicEntry(relPosix)) continue;
          const srcPath = path.join(srcDir, entry.name);
          const destPath = path.join(destDir, entry.name);
          if (entry.isDirectory()) {
            fs.mkdirSync(destPath, { recursive: true });
            copyPublicSelectively(srcPath, destPath, relPosix);
          } else if (entry.isFile()) {
            fs.mkdirSync(path.dirname(destPath), { recursive: true });
            fs.copyFileSync(srcPath, destPath);
          }
        }
      };
      return {
        name: 'exclude-heavy-public-downloads-from-dist',
        configResolved(config: any) {
          if (config?.build?.outDir) {
            resolvedOutDir = path.resolve(config.root || process.cwd(), config.build.outDir);
          }
          if (config?.publicDir && typeof config.publicDir === 'string') {
            resolvedPublicDir = config.publicDir;
          }
        },
        closeBundle() {
          try {
            // Selectively copy public/ assets directly into outDir WITHOUT ever touching
            // public/downloads/*.apk|*.exe|*.msi, public/assets/aistudio/*, or unused tesseract wasm binaries.
            if (resolvedPublicDir && fs.existsSync(resolvedPublicDir)) {
              copyPublicSelectively(resolvedPublicDir, resolvedOutDir);
            }
          } catch (err) {
            console.error('[vite] Selective public copy failed:', err);
            throw err;
          }
        }
      };
    })()
  ],
  base: './', // Relative path for universal support across Web, CDN, Android, and Desktop (Tauri)
  optimizeDeps: {
    entries: ['index.html'],
    esbuildOptions: {
      target: 'safari12',
    },
  },
  esbuild: {
    target: 'safari12',
  },
  server: {
    host: '0.0.0.0',
    port: 3000,
    hmr: false,
    watch: {
      ignored: [
        '**/android/**',
        '**/dist/**',
        '**/.puppeteer/**',
        '**/wauth/**',
        '**/downloads/**',
        '**/public/downloads/**',
        '**/public/tesseract/**',
        '**/src-tauri/**',
        '**/electron/**',
        '**/*.cjs',
        '**/*.xlsx',
        '**/*.bat',
        '**/*.txt',
        '**/database*.json',
        '**/backups/**',
        '**/uploads/**',
        '**/logs/**',
        '**/pgdata/**',
        '**/pgsql/**',
        '**/exports/**',
        '**/public/assets/**',
        '**/*.json',
        '**/*.sql',
        '**/*.pdf',
        '**/*.zip',
        '**/*.patch'
      ],
    },
  },
  build: {
    target: 'safari12',
    outDir: 'dist',
    emptyOutDir: true,
    copyPublicDir: false,
    chunkSizeWarningLimit: 5000,
    reportCompressedSize: false,
    sourcemap: false,
    rollupOptions: {
      maxParallelFileOps: process.env.VITE_BUILD_LOW_RAM === '1' ? 1 : 2,
      output: {
        manualChunks(id) {
          const norm = id.replace(/\\/g, '/');
          if (!norm.includes('/node_modules/')) return;
          if (/\/node_modules\/(react|react-dom|scheduler)\//.test(norm)) return 'vendor-react';
          if (/\/node_modules\/lucide-react\//.test(norm)) return 'vendor-icons';
          if (/\/node_modules\/(recharts|recharts-scale|react-smooth|d3-[^/]+|victory-vendor)\//.test(norm)) return 'vendor-charts';
          if (/\/node_modules\/(framer-motion|motion|motion-dom|motion-utils)\//.test(norm)) return 'vendor-motion';
          if (/\/node_modules\/(quill|react-quill|quill-[^/]+|parchment)\//.test(norm)) return 'vendor-editor';
          if (/\/node_modules\/xlsx\//.test(norm)) return 'vendor-xlsx';
          if (/\/node_modules\/exceljs\//.test(norm)) return 'vendor-exceljs';
          if (/\/node_modules\/(docx|docxtemplater|mammoth|pizzip)\//.test(norm)) return 'vendor-docx';
          if (/\/node_modules\/(jspdf|jspdf-autotable|pdf-lib|pdfjs-dist)\//.test(norm)) return 'vendor-pdf';
          if (/\/node_modules\/tesseract\.js\//.test(norm)) return 'vendor-ocr';
          if (/\/node_modules\/@zxing\//.test(norm)) return 'vendor-barcode';
          if (/\/node_modules\/(firebase|@firebase)\//.test(norm)) return 'vendor-firebase';
        },
      },
    },
  },
})

