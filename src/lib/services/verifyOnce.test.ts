import { describe, it, expect } from 'vitest';
import { finalizeEvent, generateSecretKey } from 'nostr-tools';
import type { NostrEvent } from 'nostr-tools';
import { verifyOnce } from './verifyOnce';

const key = generateSecretKey();
// リレーから届いたとき（JSON を読み直したとき）と同じ、素のオブジェクトにする
const received = (ev: NostrEvent, patch: Partial<NostrEvent> = {}): NostrEvent => ({
  ...(JSON.parse(JSON.stringify(ev)) as NostrEvent),
  ...patch
});

describe('verifyOnce', () => {
  const ev = finalizeEvent({ kind: 1, created_at: 1, tags: [], content: 'こんにちは' }, key);

  it('正しいイベントは何度でも通る', () => {
    expect(verifyOnce(received(ev))).toBe(true);
    expect(verifyOnce(received(ev))).toBe(true);
  });

  it('検証済みの id と署名をかたって中身を差し替えたものは通さない', () => {
    expect(verifyOnce(received(ev))).toBe(true);
    expect(verifyOnce(received(ev, { content: '改ざん' }))).toBe(false);
    expect(verifyOnce(received(ev, { pubkey: 'a'.repeat(64) }))).toBe(false);
    expect(verifyOnce(received(ev, { tags: [['p', 'x']] }))).toBe(false);
  });

  it('検証済みの id でも署名が違えば通さない', () => {
    expect(verifyOnce(received(ev))).toBe(true);
    expect(verifyOnce(received(ev, { sig: '0'.repeat(128) }))).toBe(false);
  });

  it('形の崩れたイベントは例外を投げずに false', () => {
    expect(verifyOnce(received(ev, { content: undefined as unknown as string }))).toBe(false);
    expect(verifyOnce({})).toBe(false);
  });
});
