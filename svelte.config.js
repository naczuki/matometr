import adapter from '@sveltejs/adapter-cloudflare';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

/**
 * 画面の部品は Svelte 4 の書き方のままで、Svelte 5 では非推奨の警告が大量に出る。
 * 新しい書き方へ直し終わるまで、この警告だけを出さない（ほかの警告は今までどおり出す）。
 * 直し終わった種類から順に外していく。
 */
const LEGACY_SYNTAX_WARNINGS = [
  'action_deprecated',
  'class_directive_deprecated',
  'event_directive_deprecated',
  'legacy_mode_deprecated',
  'script_context_deprecated',
  'slot_element_deprecated'
];

/** @type {import('@sveltejs/kit').Config} */
const config = {
  preprocess: vitePreprocess(),
  // ビルドと npm run check に効く
  compilerOptions: {
    warningFilter: (warning) => !LEGACY_SYNTAX_WARNINGS.includes(warning.code)
  },
  // npm run lint（eslint-plugin-svelte）に効く
  onwarn: (warning, defaultHandler) => {
    if (!LEGACY_SYNTAX_WARNINGS.includes(warning.code)) defaultHandler(warning);
  },
  kit: {
    // Cloudflare Workers + Static Assets。出力は .svelte-kit/cloudflare/（_worker.js＋assets）。
    // SSR は使わず（src/routes/+layout.ts の ssr=false）、OGP の動的注入だけ
    // src/hooks.server.ts の handle で行う。base パスは廃止（ルート配信）。
    adapter: adapter(),
    prerender: {
      handleUnseenRoutes: 'ignore'
    }
  }
};

export default config;
