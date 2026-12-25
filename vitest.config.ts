import path from 'path';
import { fileURLToPath } from 'url';
import { defineConfig } from 'vitest/config';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
    },
  },
  test: {
    environment: 'node',
    include: [
      'src/lib/quant/__tests__/**/*.test.ts',
      'src/components/charts/chartPolish.test.ts',
      'src/components/charts/lightweightAdapter.test.ts',
      'src/components/charts/zoomPersistence.test.ts',
      'src/components/terminal/watchlistSearch.test.ts',
      'src/lib/terminal/workspace-flow.test.ts',
      'src/lib/export/backup-bundle.test.ts',
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      include: ['src/lib/quant/**/*.ts'],
      exclude: [
        'src/lib/quant/**/*.test.ts',
        'src/lib/quant/__tests__/**',
        'src/lib/quant/types.ts',
      ],
    },
  },
});
