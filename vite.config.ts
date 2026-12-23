import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [sveltekit()],
  build: {
    // Svelte 5 が動く最低のブラウザに合わせる（https://svelte.dev/docs/svelte/browser-support）。
    // 指定しないと Vite の既定（Safari 16.4 以降など）になり、使える端末が減る。
    target: ['chrome96', 'edge96', 'firefox94', 'safari15.2']
  },
  test: {
    // *.test.ts を探して実行する。ブラウザは使わず Node 上で動かす。
    include: ['src/**/*.test.ts'],
    environment: 'node'
  }
});
