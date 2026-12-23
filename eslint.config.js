import js from '@eslint/js';
import ts from 'typescript-eslint';
import svelte from 'eslint-plugin-svelte';
import globals from 'globals';
import svelteConfig from './svelte.config.js';

export default [
  js.configs.recommended,
  ...ts.configs.recommended,
  ...svelte.configs['flat/recommended'],
  {
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node
      }
    }
  },
  {
    files: ['**/*.svelte'],
    languageOptions: {
      parserOptions: {
        parser: ts.parser,
        // Svelte 4 の書き方への警告を外す設定（onwarn）を lint にも効かせる
        svelteConfig
      }
    }
  },
  {
    ignores: ['build/', '.svelte-kit/', 'dist/', '.wrangler/']
  }
];
