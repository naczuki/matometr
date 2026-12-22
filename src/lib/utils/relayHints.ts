/** 1 件の投稿につき問い合わせるリレーヒントの上限。 */
export const MAX_RELAY_HINTS = 5;

// 閲覧者の端末や家庭内ネットワークを指すホスト。IP アドレス直書きも含めて接続しない。
const LOCAL_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home.arpa'];

function isPublicHost(hostname: string): boolean {
  if (hostname.startsWith('[')) return false; // IPv6
  if (/^\d+(\.\d+){3}$/.test(hostname)) return false; // IPv4（URL が正規化した形）
  if (!hostname.includes('.')) return false; // localhost など
  return !LOCAL_SUFFIXES.some((s) => hostname.endsWith(s));
}

/** リレーの URL として使える形か（ws:// か wss://）。 */
export function isRelayUrl(value: string): boolean {
  try {
    return /^wss?:$/.test(new URL(value).protocol);
  } catch {
    return false;
  }
}

/**
 * 他人のイベント（nevent・naddr・q / e タグ・NIP-65 のリレーリスト）に書かれたリレーのうち、
 * 接続してよいものだけを返す。
 *
 * リレーヒントは誰でも好きなだけ書けるので、そのまま使うと「開いただけで大量のサーバーへ
 * 接続させるまとめ」を作れてしまう。wss:// の公開ホストだけに絞り、重複を除いて件数を抑える。
 */
export function safeRelayHints(
  relays: readonly string[] | undefined,
  max = MAX_RELAY_HINTS
): string[] {
  const result = new Set<string>();
  for (const raw of relays ?? []) {
    if (result.size >= max) break;
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      continue;
    }
    if (url.protocol !== 'wss:' || url.username || url.password) continue;
    if (!isPublicHost(url.hostname)) continue;
    url.hash = '';
    result.add(url.href);
  }
  return [...result];
}
