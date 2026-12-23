import { describe, it, expect, vi, afterEach } from 'vitest';
import { NEVER, Subject, concat, of, throwError } from 'rxjs';
import { collectObservable } from './rxCollect';

afterEach(() => vi.useRealTimers());

describe('collectObservable', () => {
  it('購読した時点で完了する Observable でも最後の値を返す', async () => {
    await expect(collectObservable(of(1, 2, 3), 0)).resolves.toBe(3);
  });

  it('エラーのときは、それまでに届いた最後の値を返す', async () => {
    const obs = concat(
      of(1),
      throwError(() => new Error('x'))
    );
    await expect(collectObservable(obs, 0)).resolves.toBe(1);
  });

  it('終わらないときは時間切れで返し、購読も止める', async () => {
    vi.useFakeTimers();
    const subject = new Subject<number>();
    const result = collectObservable(subject, 0, 1000);
    subject.next(5);
    vi.advanceTimersByTime(1000);
    await expect(result).resolves.toBe(5);
    expect(subject.observed).toBe(false);
  });

  it('完了したら時間切れ用のタイマーを残さない', async () => {
    vi.useFakeTimers();
    await collectObservable(of(1), 0);
    expect(vi.getTimerCount()).toBe(0);
    void collectObservable(NEVER, 0);
    expect(vi.getTimerCount()).toBe(1);
  });
});
