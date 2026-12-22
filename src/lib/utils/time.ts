/**
 * <time datetime> に入れる ISO 形式の日時。
 * 投稿の created_at は誰でも自由に書けるので、日付として表せない値なら undefined を返す
 * （そのまま toISOString() を呼ぶと例外になり、画面の描画が止まる）。
 */
export function isoTime(unixSeconds: number): string | undefined {
  const d = new Date(unixSeconds * 1000);
  return isNaN(d.getTime()) ? undefined : d.toISOString();
}

const UNKNOWN_TIME = '日時不明';

export function timeAgo(unixSeconds: number): string {
  const diff = Math.floor(Date.now() / 1000) - unixSeconds;
  if (diff < 60) return 'たった今';
  if (diff < 3600) return `${Math.floor(diff / 60)}分前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}時間前`;
  if (diff < 86400 * 2) return '昨日';
  if (diff < 86400 * 7) return `${Math.floor(diff / 86400)}日前`;
  const d = new Date(unixSeconds * 1000);
  if (isNaN(d.getTime())) return UNKNOWN_TIME;
  const now = new Date();
  const yearPrefix = d.getFullYear() !== now.getFullYear() ? `${d.getFullYear()}年` : '';
  return `${yearPrefix}${d.getMonth() + 1}月${d.getDate()}日`;
}

export function formatAbsoluteTime(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  if (isNaN(d.getTime())) return UNKNOWN_TIME;
  const now = new Date();
  const pad = (n: number): string => String(n).padStart(2, '0');
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const month = `${d.getMonth() + 1}/${d.getDate()}`;
  if (d.getFullYear() !== now.getFullYear()) {
    return `${d.getFullYear()}/${month} ${time}`;
  }
  return `${month} ${time}`;
}
