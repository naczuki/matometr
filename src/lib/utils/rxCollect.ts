import type { Observable, Subscription } from 'rxjs';

/**
 * Observable から最後の値を一度だけ取り出す。
 * complete・error・タイムアウトいずれの場合も fallback を resolve に渡す。
 */
export function collectObservable<T>(
  obs: Observable<T>,
  fallback: T,
  timeoutMs = 8000
): Promise<T> {
  return new Promise((resolve) => {
    let value: T = fallback;
    // 購読した時点で complete まで進むこともあるので、sub は後から入る前提で扱う
    let sub: Subscription | null = null;
    const timer = setTimeout(finish, timeoutMs);
    function finish(): void {
      clearTimeout(timer);
      sub?.unsubscribe();
      resolve(value);
    }
    sub = obs.subscribe({
      next: (v) => (value = v),
      complete: finish,
      error: finish
    });
  });
}
