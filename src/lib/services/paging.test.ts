import { describe, it, expect } from 'vitest';
import { nextPageCursor } from './paging';

const m = (o: Record<string, number>) => new Map(Object.entries(o));

describe('nextPageCursor', () => {
  it('どのリレーもフルページ未満なら取り切り（null）', () => {
    expect(nextPageCursor(m({ a: 3, b: 99 }), m({ a: 10, b: 5 }), 100, undefined)).toBeNull();
  });

  it('リレーから何も返らなければ取り切り（null）', () => {
    expect(nextPageCursor(m({}), m({}), 100, undefined)).toBeNull();
  });

  it('フルページを返したリレーの最古値までしか進めない（過疎リレーの古い値に引っ張られない）', () => {
    // a はフルページで最古 500、b は過疎で最古 10。b の 10 まで飛ぶと a の 10〜500 を取りこぼす。
    expect(nextPageCursor(m({ a: 100, b: 5 }), m({ a: 500, b: 10 }), 100, undefined)).toBe(500);
  });

  it('フルページのリレーが複数あれば、その最古値のうち最も新しいもの', () => {
    expect(nextPageCursor(m({ a: 100, b: 100 }), m({ a: 500, b: 300 }), 100, undefined)).toBe(500);
  });

  it('カーソルが進まないときは 1 秒戻して必ず終わる', () => {
    expect(nextPageCursor(m({ a: 100 }), m({ a: 700 }), 100, 700)).toBe(699);
  });
});
