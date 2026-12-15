import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    environmentMatchGlobs: [['tests/panel/**', 'happy-dom']],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov', 'json-summary'],
      include: ['src/**/*.ts'],
      exclude: ['src/**/index.html', 'src/demo/**', 'src/**/*.d.ts'],
      thresholds: {
        lines: 80,
        'src/core/**': {
          lines: 90,
          branches: 85,
        },
        'src/bridge/**': {
          lines: 80,
        },
        'src/panel/modules/**/{state,controller}.ts': {
          lines: 75,
        },
      },
    },
  },
});
