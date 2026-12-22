import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Observable, Subject } from 'rxjs';

type Packet = { event: { id: string }; from: string };
type Req = { filters: { ids: string[]; limit: number } };
// 既定リレーへの REQ を記録し、テストから応答を流せるようにする
const reqs: { ids: string[]; relay: Subject<Packet> }[] = [];

vi.mock('./nostrCore', () => ({
  getClient: () => ({
    use: (req: Req) => {
      const relay = new Subject<Packet>();
      reqs.push({ ids: req.filters.ids, relay });
      return relay;
    }
  })
}));
vi.mock('rx-nostr', () => ({ createRxOneshotReq: (o: unknown) => o }));

const { fetchByIdBatched, limitHintQueries, STAGE_LIMIT_MS } = await import('./noteLoader');

const id = (n: number): string => n.toString(16).padStart(64, '0');
const watch = <T>(obs: Observable<T>) => {
  const log: unknown[] = [];
  const sub = obs.subscribe({
    next: (v) => log.push((v as unknown as Packet).event?.id ?? v),
    complete: () => log.push('complete'),
    error: () => log.push('error')
  });
  return { log, sub };
};

beforeEach(() => {
  vi.useFakeTimers();
  reqs.length = 0;
});
afterEach(() => vi.useRealTimers());

describe('fetchByIdBatched', () => {
  it('短い間に来た id を 1 つの REQ にまとめ、それぞれの呼び出し側に返す', () => {
    const a = watch(fetchByIdBatched(id(1)));
    const b = watch(fetchByIdBatched(id(2)));
    const a2 = watch(fetchByIdBatched(id(1)));
    vi.advanceTimersByTime(50);
    expect(reqs.map((r) => r.ids)).toEqual([[id(1), id(2)]]);

    reqs[0].relay.next({ event: { id: id(1) }, from: 'wss://x/' });
    // 別のリレーから同じ投稿が届いても 1 回だけ
    reqs[0].relay.next({ event: { id: id(1) }, from: 'wss://y/' });
    expect(a.log).toEqual([id(1), 'complete']);
    expect(a2.log).toEqual([id(1), 'complete']);
    expect(b.log).toEqual([]);
    expect(reqs[0].relay.observed).toBe(true);

    // 全部見つかったら、残りのリレーの応答を待たずに購読を閉じる
    reqs[0].relay.next({ event: { id: id(2) }, from: 'wss://x/' });
    expect(b.log).toEqual([id(2), 'complete']);
    expect(reqs[0].relay.observed).toBe(false);
  });

  it('見つからなかった id は何も流さずに終える（リレーの応答完了・時間切れ）', () => {
    const a = watch(fetchByIdBatched(id(1)));
    vi.advanceTimersByTime(50);
    reqs[0].relay.complete();
    expect(a.log).toEqual(['complete']);

    const b = watch(fetchByIdBatched(id(2)));
    vi.advanceTimersByTime(50 + STAGE_LIMIT_MS);
    expect(b.log).toEqual(['complete']);
  });

  it('id が多いときは 100 件ごとに分ける', () => {
    for (let i = 0; i < 250; i++) watch(fetchByIdBatched(id(i)));
    vi.advanceTimersByTime(50);
    expect(reqs.map((r) => r.ids.length)).toEqual([100, 100, 50]);
  });

  it('形の違う id は REQ に混ぜない', () => {
    const bad = watch(fetchByIdBatched('xyz'));
    watch(fetchByIdBatched(id(1)));
    vi.advanceTimersByTime(50);
    expect(bad.log).toEqual(['complete']);
    expect(reqs.map((r) => r.ids)).toEqual([[id(1)]]);
  });

  it('待っている人がいなくなったら REQ を出さない・途中でも閉じる', () => {
    watch(fetchByIdBatched(id(1))).sub.unsubscribe();
    vi.advanceTimersByTime(50);
    expect(reqs).toHaveLength(0);

    const a = watch(fetchByIdBatched(id(1)));
    vi.advanceTimersByTime(50);
    a.sub.unsubscribe();
    expect(reqs[0].relay.observed).toBe(false);
  });
});

describe('limitHintQueries', () => {
  it('同時に動くのは 8 件までで、終わった分だけ次が始まる', () => {
    const sources = Array.from({ length: 12 }, () => new Subject<number>());
    const watched = sources.map((s) => watch(limitHintQueries(s)));
    const running = () => sources.filter((s) => s.observed).length;
    expect(running()).toBe(8);

    sources[0].complete();
    expect(watched[0].log).toEqual(['complete']);
    expect(running()).toBe(8);

    // 順番待ちのまま要らなくなったものは、始めずに飛ばす
    watched[9].sub.unsubscribe();
    sources[1].error(new Error('x'));
    expect(sources[9].observed).toBe(false);
    expect(sources[10].observed).toBe(true);

    for (const w of watched) w.sub.unsubscribe();
    expect(running()).toBe(0);
    // 全部片付いたあとも、空きが正しく戻っている
    const again = Array.from({ length: 9 }, () => new Subject<number>());
    const w2 = again.map((s) => watch(limitHintQueries(s)));
    expect(again.filter((s) => s.observed)).toHaveLength(8);
    for (const w of w2) w.sub.unsubscribe();
  });
});
