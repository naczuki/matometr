import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Subject } from 'rxjs';
import { get } from 'svelte/store';
import type { UserProfile } from '$lib/types';

const reqs: { authors: string[]; result: Subject<UserProfile> }[] = [];
vi.mock('$lib/services/NostrClient', () => ({
  fetchProfiles: (authors: string[]) => {
    const result = new Subject<UserProfile>();
    reqs.push({ authors, result });
    return result;
  }
}));

const { profiles, requestProfile } = await import('./profiles');

const pk = (n: number): string => n.toString(16).padStart(64, '0');
const profile = (n: number, name: string, createdAt = 1): UserProfile =>
  ({ pubkey: pk(n), npub: '', name, createdAt }) as UserProfile;

beforeEach(() => {
  vi.useFakeTimers();
  reqs.length = 0;
  profiles.set(new Map());
});
afterEach(() => vi.useRealTimers());

describe('requestProfile', () => {
  it('届いた分をまとめて反映し、新しい方の版を残す', () => {
    requestProfile(pk(1));
    requestProfile(pk(2));
    vi.advanceTimersByTime(60);
    expect(reqs.map((r) => r.authors)).toEqual([[pk(1), pk(2)]]);

    let updates = 0;
    const stop = profiles.subscribe(() => updates++);
    updates = 0;
    reqs[0].result.next(profile(1, '新', 5));
    reqs[0].result.next(profile(1, '旧', 3));
    reqs[0].result.next(profile(2, 'に'));
    vi.advanceTimersByTime(60);
    expect(updates).toBe(1);
    expect(get(profiles).get(pk(1))?.name).toBe('新');
    expect(get(profiles).get(pk(2))?.name).toBe('に');
    stop();
  });

  it('見つからなかった人は、しばらく問い合わせ直さない', () => {
    requestProfile(pk(3));
    vi.advanceTimersByTime(60);
    reqs[0].result.complete();
    requestProfile(pk(3));
    vi.advanceTimersByTime(1000);
    expect(reqs).toHaveLength(1);
    vi.advanceTimersByTime(60_000);
    requestProfile(pk(3));
    vi.advanceTimersByTime(60);
    expect(reqs).toHaveLength(2);
    reqs[1].result.complete();
  });

  it('形の違う公開鍵は混ぜず、人数が多いときは分けて問い合わせる', () => {
    requestProfile('xyz');
    for (let i = 100; i < 420; i++) requestProfile(pk(i));
    vi.advanceTimersByTime(60);
    expect(reqs.map((r) => r.authors.length)).toEqual([150, 150, 20]);
    for (const r of reqs) r.result.complete();
  });
});
