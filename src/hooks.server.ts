/**
 * OGP 動的注入。SSR は使わない（ssr=false の SPA）ため、ここではコンポーネントの
 * サーバーレンダリングはせず、SPA シェル HTML の <head> メタタグだけを差し替える。
 *
 * /<naddr>・/<npub>（未prerenderの動的ルート）は Worker 上で handle が走る。
 * リレーからまとめ／プロフィールを取得できたら og:* / twitter:* / <title> を注入する。
 * 取得不可・対象外はそのまま（汎用 OGP）。クローラーは注入後の <head> を読む。
 */
import type { Handle } from '@sveltejs/kit';
import { cachedOgForUrl, injectOgIntoHtml, isBrowserNavigation } from '$lib/server/og';
import type { OgData } from '$lib/server/og';
import { edgeCache } from '$lib/server/edgeCache';
import { withSecurityHeaders } from '$lib/server/securityHeaders';

// 人がブラウザで開いたときに OGP を待つ上限。キャッシュに有れば間に合い、無ければ待たない。
const BROWSER_OG_WAIT_MS = 50;

type CfPlatform = { ctx?: { waitUntil(promise: Promise<unknown>): void } };

export const handle: Handle = async ({ event, resolve }) => {
  // リレーへの問い合わせ（キャッシュに無ければ最大 3 秒）は、ページの組み立てと並行して進める
  const ogPromise = cachedOgForUrl(event.url, edgeCache()).catch(() => null);
  const response = withSecurityHeaders(await resolve(event));

  let og: OgData | null;
  if (isBrowserNavigation(event.request)) {
    // OGP を読むのはクローラーだけなので、人には待たせずにページを返す。問い合わせは裏で最後まで
    // 進めてキャッシュに入れておく（この直後に URL が共有されたときに速く返せる）。
    (event.platform as CfPlatform | undefined)?.ctx?.waitUntil(ogPromise);
    og = await Promise.race([
      ogPromise,
      new Promise<null>((r) => setTimeout(() => r(null), BROWSER_OG_WAIT_MS))
    ]);
  } else {
    og = await ogPromise;
  }

  if (!og) return response;
  if (!(response.headers.get('content-type') ?? '').includes('text/html')) return response;

  const html = injectOgIntoHtml(await response.text(), og);
  const headers = new Headers(response.headers);
  headers.delete('content-length'); // 本文長が変わるため除去
  return new Response(html, { status: response.status, headers });
};
