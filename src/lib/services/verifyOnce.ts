import { getEventHash, verifyEvent } from 'nostr-tools';
import type { NostrEvent } from 'nostr-tools';

// 署名の検証は 1 回で数ミリ秒かかる。同じイベントは既定リレーの数だけ届くので、検証に通った
// イベントの id と署名を覚えておき、2 回目からは署名の計算を省く。
// id は本文・作者・タグなどのハッシュなので、id が中身と一致すること（ハッシュの計算）は
// 毎回確かめる。これで、検証済みの id をかたって中身だけ差し替えたイベントは通らない。
const MAX_REMEMBERED = 5_000;
const verified = new Map<string, string>();

export function verifyOnce(event: unknown): boolean {
  const ev = event as NostrEvent;
  if (verified.has(ev.id) && verified.get(ev.id) === ev.sig) {
    try {
      return getEventHash(ev) === ev.id;
    } catch {
      return false; // 形の崩れたイベント
    }
  }
  if (!verifyEvent(ev)) return false;
  verified.set(ev.id, ev.sig);
  if (verified.size > MAX_REMEMBERED) {
    // Map は入れた順に並ぶので、先頭が一番古い
    verified.delete(verified.keys().next().value as string);
  }
  return true;
}
