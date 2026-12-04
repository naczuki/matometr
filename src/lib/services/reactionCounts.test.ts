import { describe, it, expect, vi } from 'vitest';
import { Observable, firstValueFrom } from 'rxjs';

// 偽のリレー群。各リレーは保持しているイベントを filter（#a / until / limit）に従って
// 新しい順に返す。limit を付けない問い合わせはリレー既定の上限（MAX）で打ち切る。
type Ev = { id: string; created_at: number; tags: string[][] };
const MAX = 500;
const relays = new Map<string, Ev[]>();
const reqLog: Record<string, unknown>[] = [];

vi.mock('./nostrCore', () => ({
  getClient: () => ({
    use: (req: { filters: Record<string, unknown> }) =>
      new Observable<{ event: Ev; from: string }>((s) => {
        const f = req.filters as { '#a': string[]; until?: number; limit?: number };
        reqLog.push(f);
        for (const [url, evs] of relays) {
          const hits = evs
            .filter((e) => f['#a'].includes(e.tags[0][1]))
            .filter((e) => f.until === undefined || e.created_at <= f.until)
            .sort((a, b) => b.created_at - a.created_at)
            .slice(0, Math.min(f.limit ?? MAX, MAX));
          for (const event of hits) s.next({ event, from: url });
        }
        s.complete();
      })
  }),
  toNote: vi.fn(),
  withRelays: vi.fn(),
  HEX_64: /^[0-9a-f]{64}$/
}));
vi.mock('rx-nostr', () => ({
  createRxOneshotReq: (o: unknown) => o,
  uniq: () => (x: unknown) => x
}));

const { fetchReactionCounts, fetchReactionsForMatome } = await import('./nostrFetch');

const A1 = '30023:pk:one';
const A2 = '30023:pk:two';
const make = (prefix: string, a: string, n: number, from: number): Ev[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `${prefix}${i}`,
    created_at: from - i,
    tags: [['a', a]]
  }));

describe('まとめのリアクション数：リレーの上限で打ち切られず最後まで数える', () => {
  it('リレーの既定上限（500件）を超えても全件数え、複数リレーの重複は 1 回だけ数える', async () => {
    relays.clear();
    reqLog.length = 0;
    const many = make('x', A1, 700, 10_000); // A1 に 700 件
    const few = make('y', A2, 30, 5_000); // A2 に 30 件
    relays.set('wss://busy/', [...many, ...few]);
    // 過疎リレー：一部だけ重複して持つ（古いイベント）
    relays.set('wss://sparse/', [...many.slice(650), ...few.slice(0, 10)]);

    const counts = await firstValueFrom(
      fetchReactionCounts([
        { pubkey: 'pk', dTag: 'one' },
        { pubkey: 'pk', dTag: 'two' }
      ])
    );
    expect(counts.get(A1)).toBe(700);
    expect(counts.get(A2)).toBe(30);
    // limit を明示して問い合わせている
    expect(reqLog.every((f) => f.limit === 100)).toBe(true);
  });

  it('単体のまとめでも全件数える', async () => {
    relays.clear();
    relays.set('wss://busy/', make('z', A1, 1234, 50_000));
    const r = await firstValueFrom(fetchReactionsForMatome('pk', 'one', null));
    expect(r).toEqual({ count: 1234, myFaved: false });
  });

  it('対象が空なら空の Map', async () => {
    const counts = await firstValueFrom(fetchReactionCounts([]));
    expect(counts.size).toBe(0);
  });
});
