import tseslint from 'typescript-eslint';

// The same rules the old tslint.json had. Semicolons are left to Prettier.
// To go stricter, extend tseslint.configs.recommended.
export default [
  {
    files: ['src/**/*.ts', 'test/**/*.ts', 'scripts/**/*.mts'],
    languageOptions: { parser: tseslint.parser },
    plugins: { '@typescript-eslint': tseslint.plugin },
    linterOptions: { reportUnusedDisableDirectives: 'off' },
    rules: {
      curly: 'warn',
      eqeqeq: 'warn',
      'no-throw-literal': 'warn',
      '@typescript-eslint/no-redeclare': 'warn',
      '@typescript-eslint/no-unused-expressions': 'warn'
    }
  }
];
