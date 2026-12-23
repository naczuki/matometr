import { createRxOneshotReq } from 'rx-nostr';
import { EMPTY, Observable, timer, takeUntil } from 'rxjs';
import type { Subscriber, Subscription } from 'rxjs';
import type { NostrEvent } from 'nostr-tools';
import { HEX_64 } from '$lib/utils/hex';
import { getClient } from './nostrCore';

type Packet = { event: NostrEvent; from: string };

// 段階取得の 1 段あたりの上限。rx-nostr の eoseTimeout は他の購読のイベント受信でも
// リセットされるため、応答しないリレーがあると段が閉じず次の段へ進めないことがある。
export const STAGE_LIMIT_MS = 6_000;

// まとめを開くと投稿カードが一斉に取得を始める。1 枚ずつ REQ を出すと、同時に開ける購読数の
// 少ないリレー（relay.primal.net は 20）で順番待ちになるため、短い間に来た id を 1 つの REQ に
// まとめて既定リレーに問い合わせる。
const BATCH_WINDOW_MS = 20;
const BATCH_MAX_IDS = 100;

interface Batch {
  waiters: Map<string, Set<Subscriber<Packet>>>;
  timer: ReturnType<typeof setTimeout>;
  sub: Subscription | null;
}

let open: Batch | null = null;

function send(batch: Batch): void {
  clearTimeout(batch.timer);
  if (open === batch) open = null;
  const ids = [...batch.waiters.keys()];
  if (ids.length === 0) return;
  batch.sub = getClient()
    .use(createRxOneshotReq({ filters: { ids, limit: ids.length } }))
    .pipe(takeUntil(timer(STAGE_LIMIT_MS)))
    .subscribe({
      next(packet) {
        const found = batch.waiters.get(packet.event.id);
        if (!found) return;
        batch.waiters.delete(packet.event.id);
        for (const s of found) {
          s.next(packet);
          s.complete();
        }
        closeIfDone(batch);
      },
      error(err) {
        for (const set of batch.waiters.values()) for (const s of set) s.error(err);
        batch.waiters.clear();
      },
      complete() {
        // 最後まで見つからなかった id は、何も流さずに終える
        for (const set of batch.waiters.values()) for (const s of set) s.complete();
        batch.waiters.clear();
      }
    });
  // 購読した時点で全部見つかっていたとき
  closeIfDone(batch);
}

function closeIfDone(batch: Batch): void {
  if (batch.waiters.size === 0) batch.sub?.unsubscribe();
}

/** 既定リレーから id の投稿を 1 件取得する。無ければ何も流さず complete する。 */
export function fetchByIdBatched(id: string): Observable<Packet> {
  // 形の違う id が 1 つでも混ざると、リレーが REQ ごと拒否して他の投稿まで取れなくなる
  if (!HEX_64.test(id)) return EMPTY;
  return new Observable<Packet>((subscriber) => {
    if (!open) {
      const created: Batch = {
        waiters: new Map(),
        timer: setTimeout(() => send(created), BATCH_WINDOW_MS),
        sub: null
      };
      open = created;
    }
    const batch = open;
    const set = batch.waiters.get(id) ?? new Set();
    set.add(subscriber);
    batch.waiters.set(id, set);
    if (batch.waiters.size >= BATCH_MAX_IDS) send(batch);

    return () => {
      const current = batch.waiters.get(id);
      if (!current?.delete(subscriber) || current.size > 0) return;
      batch.waiters.delete(id);
      closeIfDone(batch);
    };
  });
}

// リレーヒントは投稿ごとに違うリレーを指しうるので、同時に問い合わせる件数を抑える
// （大量の投稿がそれぞれ別のリレーを指すまとめを開いても、接続が一度に膨らまないように）。
const MAX_HINT_QUERIES = 8;
let activeHintQueries = 0;
const waitingHintQueries: (() => void)[] = [];

/** source の購読を、同時に MAX_HINT_QUERIES 件までに抑える。空きが無ければ順番を待つ。 */
export function limitHintQueries<T>(source: Observable<T>): Observable<T> {
  return new Observable<T>((subscriber) => {
    let inner: Subscription | null = null;
    let holding = false;
    const start = (): void => {
      holding = true;
      activeHintQueries++;
      inner = source.subscribe(subscriber);
    };
    if (activeHintQueries < MAX_HINT_QUERIES) start();
    else waitingHintQueries.push(start);

    return () => {
      const i = waitingHintQueries.indexOf(start);
      if (i >= 0) waitingHintQueries.splice(i, 1);
      if (!holding) return;
      holding = false;
      inner?.unsubscribe();
      activeHintQueries--;
      waitingHintQueries.shift()?.();
    };
  });
}
