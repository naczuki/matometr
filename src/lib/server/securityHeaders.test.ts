import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { SECURITY_HEADERS, withSecurityHeaders } from './securityHeaders';

describe('セキュリティ関連のヘッダー', () => {
  it('静的ファイル用の _headers と同じ値になっている', () => {
    const lines = readFileSync('_headers', 'utf8')
      .split('\n')
      .filter((l) => l.startsWith('  '))
      .map((l) => l.trim());
    expect(lines).toEqual(Object.entries(SECURITY_HEADERS).map(([k, v]) => `${k}: ${v}`));
  });

  it('元の応答の状態・本文・ヘッダーを保ったまま足す', async () => {
    const original = new Response('x', { status: 404, headers: { vary: 'Sec-Fetch-Dest' } });
    const res = withSecurityHeaders(original);
    expect(res.status).toBe(404);
    expect(await res.text()).toBe('x');
    expect(res.headers.get('vary')).toBe('Sec-Fetch-Dest');
    expect(res.headers.get('x-frame-options')).toBe('SAMEORIGIN');
  });

  it('本文の無いリダイレクトにも付けられる', () => {
    const res = withSecurityHeaders(
      new Response(null, { status: 302, headers: { location: 'https://e.com/i.png' } })
    );
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('https://e.com/i.png');
  });
});
