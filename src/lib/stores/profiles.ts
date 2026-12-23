import { writable, get } from 'svelte/store';
import type { UserProfile } from '$lib/types';
import { HEX_64 } from '$lib/utils/hex';
import { fetchProfiles } from '$lib/services/NostrClient';

export const profiles = writable<Map<string, UserProfile>>(new Map());

// 短い間に来た要求を 1 つにまとめる時間（ms）
const REQUEST_WINDOW = 50;
// 1 つの REQ に入れる人数の上限。多すぎると、リレー側の件数の上限で一部しか返ってこない。
const MAX_AUTHORS_PER_REQ = 150;
// 届いたプロフィールをまとめて画面へ渡す間隔（ms）。store を更新するたびに画面上の全カードが
// 計算し直されるので、1 件ごとには更新しない。
const APPLY_INTERVAL = 50;
// 見つからなかった人を、次に問い合わせるまでの時間（ms）
const NOT_FOUND_TTL = 60_000;

const pending = new Set<string>();
const queue = new Set<string>();
const notFoundUntil = new Map<string, number>();
let requestTimer: ReturnType<typeof setTimeout> | null = null;

let received: UserProfile[] = [];
let applyTimer: ReturnType<typeof setTimeout> | null = null;

export function requestProfile(pubkey: string): void {
  // 形の違う公開鍵が 1 つでも混ざると、リレーが REQ ごと拒否して他の人の分まで取れなくなる
  if (!HEX_64.test(pubkey)) return;
  if (pending.has(pubkey) || get(profiles).has(pubkey)) return;
  if (Date.now() < (notFoundUntil.get(pubkey) ?? 0)) return;
  pending.add(pubkey);
  queue.add(pubkey);
  if (requestTimer) clearTimeout(requestTimer);
  requestTimer = setTimeout(flush, REQUEST_WINDOW);
}

function applyReceived(): void {
  if (applyTimer) clearTimeout(applyTimer);
  applyTimer = null;
  if (received.length === 0) return;
  const batch = received;
  received = [];
  profiles.update((m) => {
    for (const profile of batch) {
      const existing = m.get(profile.pubkey);
      // 複数リレーから kind:0 が届いた場合、created_at が最も新しいものを採用する
      if (!existing || (profile.createdAt ?? 0) >= (existing.createdAt ?? 0)) {
        m.set(profile.pubkey, profile);
      }
    }
    return m;
  });
  for (const profile of batch) pending.delete(profile.pubkey);
}

function flush(): void {
  requestTimer = null;
  const pubkeys = [...queue];
  queue.clear();
  for (let i = 0; i < pubkeys.length; i += MAX_AUTHORS_PER_REQ) {
    fetchChunk(pubkeys.slice(i, i + MAX_AUTHORS_PER_REQ));
  }
}

function fetchChunk(pubkeys: string[]): void {
  const finish = (): void => {
    applyReceived();
    const known = get(profiles);
    for (const pk of pubkeys) {
      pending.delete(pk);
      if (!known.has(pk)) notFoundUntil.set(pk, Date.now() + NOT_FOUND_TTL);
    }
  };
  fetchProfiles(pubkeys).subscribe({
    next: (profile) => {
      received.push(profile);
      applyTimer ??= setTimeout(applyReceived, APPLY_INTERVAL);
    },
    error: finish,
    complete: finish
  });
}
