/**
 * Worker が返す応答に付けるセキュリティ関連のヘッダー。
 * 静的ファイルには Worker を通らないので、同じ値をルートの _headers にも書いている
 * （ずれていないことは securityHeaders.test.ts で確かめる）。
 *
 * - frame-ancestors / X-Frame-Options：他サイトの中に透明な枠で埋め込み、ログイン中の人に
 *   気づかれずに「ふぁぼ」などを押させる手口（クリックジャッキング）を防ぐ。
 * - script-src は付けていない。Nostr のブラウザ拡張（NIP-07）はページにスクリプトを差し込んで
 *   動くため、制限すると拡張によってはログインできなくなるおそれがある。
 */
export const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy': "frame-ancestors 'self'; object-src 'none'; base-uri 'self'",
  'X-Frame-Options': 'SAMEORIGIN',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin'
};

/** ヘッダーを足した応答を返す（元の応答のヘッダーは書き換えられないことがあるため作り直す）。 */
export function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(name)) headers.set(name, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}
