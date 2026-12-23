import { describe, it, expect } from 'vitest';
import { nip19 } from 'nostr-tools';
import { extractImages, isSafeUrl, parseNostrRefs, resolveTagRefs } from './nostrContent';

// isSafeUrl は「リンクとして安全に開いてよい URL か」を判定する。
// ユーザー投稿に javascript: などの危険な URL が混ざっても弾けることが大事
// （XSS の入口になるため）。ここはセキュリティ的に重要なテスト。
describe('isSafeUrl', () => {
  it('http / https は安全とみなす', () => {
    expect(isSafeUrl('http://example.com')).toBe(true);
    expect(isSafeUrl('https://example.com/path?a=1')).toBe(true);
  });

  it('javascript: スキームは危険なので false', () => {
    expect(isSafeUrl('javascript:alert(1)')).toBe(false);
  });

  it('data: スキームも false', () => {
    expect(isSafeUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
  });

  it('URL として壊れている文字列は false', () => {
    expect(isSafeUrl('not a url')).toBe(false);
  });
});

const ID = 'a'.repeat(64);
const quotesOf = (text: string, tags: string[][] = []) =>
  parseNostrRefs(text, undefined, tags).filter((s) => s.type === 'quote');

describe('parseNostrRefs のリレーヒント', () => {
  it('nevent のヒントを引用に持たせる', () => {
    const ne = nip19.neventEncode({ id: ID, relays: ['wss://a.example/'] });
    expect(quotesOf(`見て nostr:${ne}`)).toEqual([
      { type: 'quote', eventId: ID, relays: ['wss://a.example/'] }
    ]);
  });

  it('ヒントの無い note1 は q タグのヒントで補う', () => {
    const note = nip19.noteEncode(ID);
    const tags = [
      ['q', ID, 'wss://q.example/'],
      ['q', 'b'.repeat(64), 'wss://other.example/']
    ];
    expect(quotesOf(`nostr:${note}`, tags)).toEqual([
      { type: 'quote', eventId: ID, relays: ['wss://q.example/'] }
    ]);
  });

  it('nevent のヒントに q タグのヒントを重複なく足す', () => {
    const ne = nip19.neventEncode({ id: ID, relays: ['wss://a.example/'] });
    const tags = [
      ['q', ID, 'wss://a.example/'],
      ['q', ID, 'wss://q.example/']
    ];
    expect(quotesOf(`nostr:${ne}`, tags)[0]).toMatchObject({
      relays: ['wss://a.example/', 'wss://q.example/']
    });
  });

  it('ws(s) でない q タグのヒントは無視する', () => {
    const note = nip19.noteEncode(ID);
    expect(quotesOf(`nostr:${note}`, [['q', ID, 'https://example.com/']])[0]).toMatchObject({
      relays: []
    });
  });
});

describe('resolveTagRefs', () => {
  it('e タグのリレーヒントを nevent に含める', () => {
    const out = resolveTagRefs('#[0]', [['e', ID, 'wss://e.example/']]);
    expect(quotesOf(out)).toEqual([{ type: 'quote', eventId: ID, relays: ['wss://e.example/'] }]);
  });

  it('e タグにヒントが無ければヒント無しの nevent にする', () => {
    const out = resolveTagRefs('#[0]', [['e', ID, '']]);
    expect(quotesOf(out)).toEqual([{ type: 'quote', eventId: ID, relays: [] }]);
  });
});

describe('parseNostrRefs の URL の切り出し', () => {
  const parts = (text: string) =>
    parseNostrRefs(text).map((s) =>
      s.type === 'url' ? { url: s.url } : 'content' in s && s.content
    );

  it('直後の句読点・かっこから先を URL に含めない', () => {
    expect(parts('https://example.com/foo。次へ')).toEqual([
      { url: 'https://example.com/foo' },
      '。次へ'
    ]);
    expect(parts('（https://example.com/foo）です')).toEqual([
      '（',
      { url: 'https://example.com/foo' },
      '）です'
    ]);
    expect(parts('(https://example.com/a_(b)).')).toEqual([
      '(',
      { url: 'https://example.com/a_(b)' },
      ').'
    ]);
  });

  it('読点でつながった 2 つの URL を別々のリンクにする', () => {
    expect(parts('https://example.com/foo、https://example.com/bar')).toEqual([
      { url: 'https://example.com/foo' },
      '、',
      { url: 'https://example.com/bar' }
    ]);
  });

  it('日本語のパスはそのまま URL に含める', () => {
    expect(parts('https://ja.wikipedia.org/wiki/日本 です')).toEqual([
      { url: 'https://ja.wikipedia.org/wiki/日本' },
      ' です'
    ]);
  });
});

describe('extractImages', () => {
  it('画像・動画の URL を取り出し、本文から消す', () => {
    expect(
      extractImages('前 https://e.com/a.jpg 中 https://e.com/b.mp4?x=1\n\n\n\nhttps://e.com/c 後')
    ).toEqual({
      text: '前  中 \n\nhttps://e.com/c 後',
      urls: ['https://e.com/a.jpg'],
      videoUrls: ['https://e.com/b.mp4?x=1']
    });
  });

  it('続く文章や句読点を URL に含めない', () => {
    expect(extractImages('https://e.com/a.jpgを見て')).toMatchObject({
      text: 'を見て',
      urls: ['https://e.com/a.jpg']
    });
    expect(extractImages('（https://e.com/a.png）、https://e.com/b.png。')).toMatchObject({
      text: '（）、。',
      urls: ['https://e.com/a.png', 'https://e.com/b.png']
    });
    expect(extractImages('![](https://e.com/a.png)').urls).toEqual(['https://e.com/a.png']);
  });

  it('空白なしで並んだ画像を 1 枚ずつ取り出す', () => {
    expect(extractImages('https://e.com/a.jpghttps://e.com/b.jpg').urls).toEqual([
      'https://e.com/a.jpg',
      'https://e.com/b.jpg'
    ]);
  });

  it('拡張子の後ろに続きがあるページの URL は画像にしない', () => {
    const text = 'https://e.com/a.jpg/large https://e.com/a.jpg.html';
    expect(extractImages(text)).toEqual({ text, urls: [], videoUrls: [] });
  });

  it('空白の無い長い文字列でも処理時間が膨らまない', () => {
    const start = performance.now();
    extractImages('http://a.'.repeat(40_000));
    extractImages('https://a.jpg,'.repeat(20_000));
    // 以前は文字数の 2 乗で増え、この長さだと 10 秒以上かかっていた
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

describe('壊れた NIP-19 の参照', () => {
  it('長さの足りない note1 / npub1 は文字のまま出す', () => {
    // nip19.decode は note1・npub1 の中身の長さを確かめないため、短いものも作れてしまう
    const short = nip19.noteEncode('ab'.repeat(20));
    expect(parseNostrRefs(`nostr:${short}`)).toEqual([{ type: 'text', content: `nostr:${short}` }]);
    const npub = nip19.npubEncode('ab'.repeat(20));
    expect(parseNostrRefs(`nostr:${npub}`)).toEqual([{ type: 'text', content: `nostr:${npub}` }]);
  });
});
