import { describe, it, expect, vi } from 'vitest';

// 送信まわり（リレー接続）は使わないので読み込まない
vi.mock('./nostrCore', () => ({ sendToRelays: vi.fn() }));
vi.mock('./nostrFetch', () => ({ fetchUserWriteRelays: vi.fn() }));

import { extractHashtags } from './nostrPublish';

describe('extractHashtags', () => {
  it('ハッシュタグを小文字・重複なしで取り出す', () => {
    expect(extractHashtags('公開しました！\n#まとめたー #Nostr #nostr')).toEqual([
      'まとめたー',
      'nostr'
    ]);
  });

  it('後ろの句読点・かっこを含めない', () => {
    expect(extractHashtags('（#まとめたー）、#nostr。')).toEqual(['まとめたー', 'nostr']);
  });

  it('URL の #fragment はハッシュタグにしない', () => {
    expect(extractHashtags('https://example.com/#top https://example.com/a?b=#c')).toEqual([]);
  });
});
