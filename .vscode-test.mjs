import { defineConfig } from '@vscode/test-cli';

export default defineConfig({
  tests: [
    {
      files: 'out/test/**/*.test.js',
      mocha: { ui: 'tdd', timeout: 20000 },
    },
  ],
  coverage: {
    includeAll: true, // count files that no test loads
    exclude: ['**/src/test/**', '**/out/test/**'],
    reporter: ['text', 'html', 'lcov', 'json-summary'],
  },
});
