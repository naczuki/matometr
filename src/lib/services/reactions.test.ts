import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Subject } from 'rxjs';
import type { Note } from '$lib/types';

type Packet = { event: { id: string; created_at: number }; from: string };
const pages: Subject<Packet>[] = [];

vi.mock('./nostrCore', () => ({
  getClient: () => ({
    use: () => {
      const page = new Subject<Packet>();
      pages.push(page);
      return page;
    }
  }),
  toNote: (e: { id: string; created_at: number }) => ({ id: e.id, createdAt: e.created_at })
}));
vi.mock('rx-nostr', () => ({ createRxOneshotReq: (o: unknown) => o }));

const { openReactions } = await import('./reactions');

beforeEach(() => {
  vi.useFakeTimers();
  pages.length = 0;
});
afterEach(() => vi.useRealTimers());

const packet = (i: number): Packet => ({
  event: { id: `ev${i}`, created_at: 1000 - i },
  from: 'wss://x/'
});

describe('openReactions', () => {
  it('続けて届いた分は 1 回にまとめて渡し、重複は除く', () => {
    const calls: Note[][] = [];
    const handle = openReactions('a', (events) => calls.push(events));
    handle.setVisible(true);
    vi.advanceTimersByTime(100);
    calls.length = 0;

    for (let i = 0; i < 50; i++) pages[0].next(packet(i));
    pages[0].next(packet(0));
    expect(calls).toHaveLength(0);
    vi.advanceTimersByTime(100);
    expect(calls.map((c) => c.length)).toEqual([50]);

    pages[0].next(packet(50));
    pages[0].complete();
    // 完了したら待たずに、残りの分も含めて渡す
    expect(calls.map((c) => c.length)).toEqual([50, 51]);
    vi.advanceTimersByTime(1000);
    expect(calls).toHaveLength(2);
    handle.close();
  });

  it('途中で閉じて開き直しても、届いていた分は失われない', () => {
    const first = openReactions('b', () => {});
    first.setVisible(true);
    vi.advanceTimersByTime(100);
    pages[0].next(packet(1));
    first.close();

    let replayed: Note[] = [];
    openReactions('b', (events) => (replayed = events)).close();
    expect(replayed.map((n) => n.id)).toEqual(['ev1']);
  });

  it('取得に失敗したら、間隔をあけてから試し直す', () => {
    const handle = openReactions('c', () => {});
    handle.setVisible(true);
    vi.advanceTimersByTime(100);
    expect(pages).toHaveLength(1);
    pages[0].error(new Error('x'));
    vi.advanceTimersByTime(4_000);
    expect(pages).toHaveLength(1);
    vi.advanceTimersByTime(2_000);
    expect(pages).toHaveLength(2);
    handle.close();
  });
});
