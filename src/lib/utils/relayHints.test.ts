import { describe, it, expect } from 'vitest';
import { MAX_RELAY_HINTS, safeRelayHints } from './relayHints';

describe('safeRelayHints', () => {
  it('wss:// の公開リレーはそのまま通し、重複は 1 つにする', () => {
    expect(safeRelayHints(['wss://a.example/', 'wss://a.example', 'wss://b.example/x'])).toEqual([
      'wss://a.example/',
      'wss://b.example/x'
    ]);
  });

  it('wss:// 以外・壊れた URL は除く', () => {
    expect(
      safeRelayHints(['ws://a.example/', 'https://a.example/', 'not a url', '', 'javascript:1'])
    ).toEqual([]);
    expect(safeRelayHints(undefined)).toEqual([]);
  });

  it('閲覧者の端末や家庭内ネットワークを指すものは除く', () => {
    expect(
      safeRelayHints([
        'wss://localhost/',
        'wss://foo.localhost/',
        'wss://127.0.0.1/',
        'wss://192.168.1.1:8080/',
        'wss://0x7f.1/',
        'wss://[::1]/',
        'wss://router.local/'
      ])
    ).toEqual([]);
  });

  it('大量に書かれていても上限までしか返さない', () => {
    const many = Array.from({ length: 1000 }, (_, i) => `wss://r${i}.example/`);
    expect(safeRelayHints(many)).toHaveLength(MAX_RELAY_HINTS);
  });
});
