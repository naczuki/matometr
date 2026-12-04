import { describe, it, expect } from 'vitest';
import { nip19, finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools';
import {
  resolveReplyParentId,
  resolveRepostTarget,
  isKind1Comment,
  isEmbeddableNote,
  relaysFromNevent,
  authorFromNevent,
  contentWarningReason,
  embeddedRepostedNote,
  isEmbeddableRepost
} from './nostr';
import type { Note } from '$lib/types';

const ID_A = 'a'.repeat(64);
const ID_B = 'b'.repeat(64);
const ID_C = 'c'.repeat(64);

function note(partial: Partial<Note>): Note {
  return {
    id: 'f'.repeat(64),
    pubkey: '1'.repeat(64),
    content: '',
    createdAt: 0,
    tags: [],
    kind: 1,
    ...partial
  };
}

describe('resolveReplyParentId', () => {
  it('returns reply-marked e tag over root', () => {
    const n = note({
      tags: [
        ['e', ID_A, '', 'root'],
        ['e', ID_B, '', 'reply']
      ]
    });
    expect(resolveReplyParentId(n)).toBe(ID_B);
  });

  it('falls back to root marker when no reply marker', () => {
    const n = note({ tags: [['e', ID_A, '', 'root']] });
    expect(resolveReplyParentId(n)).toBe(ID_A);
  });

  it('uses the last e tag for legacy (unmarked) tags', () => {
    const n = note({
      tags: [
        ['e', ID_A],
        ['e', ID_B],
        ['e', ID_C]
      ]
    });
    expect(resolveReplyParentId(n)).toBe(ID_C);
  });

  it('returns null when there are no e tags', () => {
    expect(resolveReplyParentId(note({ tags: [['p', '2'.repeat(64)]] }))).toBeNull();
  });

  it('returns null for non kind:1 events', () => {
    const n = note({ kind: 6, tags: [['e', ID_A]] });
    expect(resolveReplyParentId(n)).toBeNull();
  });

  it('ignores malformed e tag ids', () => {
    const n = note({ tags: [['e', 'not-hex']] });
    expect(resolveReplyParentId(n)).toBeNull();
  });

  it('returns lowercase e tag for kind:1111 comment rooted at kind:1', () => {
    const n = note({
      kind: 1111,
      tags: [
        ['E', ID_A, '', '1'.repeat(64)],
        ['K', '1'],
        ['e', ID_B, '', '1'.repeat(64)],
        ['k', '1111']
      ]
    });
    expect(resolveReplyParentId(n)).toBe(ID_B);
  });

  it('returns null for kind:1111 comment rooted at other kinds', () => {
    const n = note({
      kind: 1111,
      tags: [
        ['K', '30023'],
        ['e', ID_B],
        ['k', '30023']
      ]
    });
    expect(resolveReplyParentId(n)).toBeNull();
  });
});

describe('isKind1Comment', () => {
  it('accepts kind:1111 whose root kind is 1', () => {
    expect(
      isKind1Comment(
        note({
          kind: 1111,
          tags: [
            ['K', '1'],
            ['k', '1']
          ]
        })
      )
    ).toBe(true);
  });

  it('accepts replies to comments within a kind:1 thread', () => {
    expect(
      isKind1Comment(
        note({
          kind: 1111,
          tags: [
            ['K', '1'],
            ['k', '1111']
          ]
        })
      )
    ).toBe(true);
  });

  it('rejects kind:1111 rooted at other kinds or without K tag', () => {
    expect(isKind1Comment(note({ kind: 1111, tags: [['K', '30023']] }))).toBe(false);
    expect(isKind1Comment(note({ kind: 1111, tags: [['k', '1']] }))).toBe(false);
  });

  it('rejects non-1111 kinds', () => {
    expect(isKind1Comment(note({ kind: 1, tags: [['K', '1']] }))).toBe(false);
  });
});

describe('isEmbeddableNote', () => {
  it('accepts kind:1 and kind:1111 rooted at kind:1', () => {
    expect(isEmbeddableNote(note({ kind: 1 }))).toBe(true);
    expect(isEmbeddableNote(note({ kind: 1111, tags: [['K', '1']] }))).toBe(true);
  });

  it('rejects other kinds', () => {
    for (const kind of [6, 16, 20, 30023]) {
      expect(isEmbeddableNote(note({ kind }))).toBe(false);
    }
    expect(isEmbeddableNote(note({ kind: 1111, tags: [['K', '30023']] }))).toBe(false);
  });
});

describe('relaysFromNevent', () => {
  it('returns relay hints of a nevent', () => {
    const nevent = nip19.neventEncode({
      id: ID_A,
      relays: ['wss://a.example/', 'wss://b.example/']
    });
    expect(relaysFromNevent(`nostr:${nevent}`)).toEqual(['wss://a.example/', 'wss://b.example/']);
  });

  it('returns an empty array when the nevent has no hints', () => {
    const nevent = nip19.neventEncode({ id: ID_A });
    expect(relaysFromNevent(`nostr:${nevent}`)).toEqual([]);
  });

  it('returns an empty array for invalid input', () => {
    expect(relaysFromNevent('nostr:nevent1invalid')).toEqual([]);
    expect(relaysFromNevent('')).toEqual([]);
  });
});

describe('authorFromNevent', () => {
  it('returns the author of a nevent', () => {
    const nevent = nip19.neventEncode({ id: ID_A, author: ID_B });
    expect(authorFromNevent(`nostr:${nevent}`)).toBe(ID_B);
  });

  it('returns undefined when the nevent has no author', () => {
    const nevent = nip19.neventEncode({ id: ID_A });
    expect(authorFromNevent(`nostr:${nevent}`)).toBeUndefined();
  });

  it('returns undefined for invalid input', () => {
    expect(authorFromNevent('nostr:nevent1invalid')).toBeUndefined();
  });
});

describe('resolveRepostTarget', () => {
  it('returns the reposted event with its relay hint and author', () => {
    const n = note({
      kind: 6,
      tags: [
        ['e', ID_A, 'wss://r.example/'],
        ['p', ID_B]
      ]
    });
    expect(resolveRepostTarget(n)).toEqual({
      eventId: ID_A,
      relay: 'wss://r.example/',
      author: ID_B
    });
  });

  it('leaves author undefined without a p tag', () => {
    const n = note({ kind: 6, tags: [['e', ID_A]] });
    expect(resolveRepostTarget(n)).toEqual({ eventId: ID_A, relay: '', author: undefined });
  });

  it('returns null for non-repost kinds', () => {
    expect(resolveRepostTarget(note({ kind: 1, tags: [['e', ID_A]] }))).toBeNull();
  });
});

describe('contentWarningReason：閲覧注意（content-warning タグ）', () => {
  it('タグが無ければ null', () => {
    expect(contentWarningReason([])).toBeNull();
    expect(contentWarningReason([['t', 'content-warning']])).toBeNull();
  });

  it('理由が書かれていればその文字列', () => {
    expect(contentWarningReason([['content-warning', 'ネタバレ']])).toBe('ネタバレ');
  });

  it('タグはあるが理由が無ければ空文字（閲覧注意ではある）', () => {
    expect(contentWarningReason([['content-warning']])).toBe('');
    expect(contentWarningReason([['content-warning', '']])).toBe('');
  });
});

describe('embeddedRepostedNote', () => {
  const sk = generateSecretKey();
  const original = finalizeEvent(
    { kind: 1, created_at: 1700000000, tags: [], content: 'hello' },
    sk
  );
  const repostOf = (content: string, kind = 6, id = original.id): Note =>
    note({
      kind,
      content,
      tags: [
        ['e', id, 'wss://relay.example'],
        ['p', getPublicKey(sk)]
      ]
    });

  it('returns the signed original from content', () => {
    const got = embeddedRepostedNote(repostOf(JSON.stringify(original)));
    expect(got).toMatchObject({
      id: original.id,
      pubkey: original.pubkey,
      content: 'hello',
      createdAt: 1700000000,
      kind: 1
    });
  });

  it('also reads kind:16', () => {
    expect(embeddedRepostedNote(repostOf(JSON.stringify(original), 16))?.id).toBe(original.id);
  });

  it('returns null for empty or broken content', () => {
    expect(embeddedRepostedNote(repostOf(''))).toBeNull();
    expect(embeddedRepostedNote(repostOf('{not json'))).toBeNull();
  });

  it('returns null when the content was tampered with', () => {
    const forged = { ...original, content: 'forged' };
    expect(embeddedRepostedNote(repostOf(JSON.stringify(forged)))).toBeNull();
  });

  it('returns null when the id does not match the e tag', () => {
    expect(embeddedRepostedNote(repostOf(JSON.stringify(original), 6, ID_A))).toBeNull();
  });

  it('returns null for non-repost kinds', () => {
    expect(embeddedRepostedNote(note({ kind: 1, content: JSON.stringify(original) }))).toBeNull();
  });
});

describe('isEmbeddableRepost', () => {
  it('accepts kind:6 with an e tag', () => {
    expect(isEmbeddableRepost(note({ kind: 6, tags: [['e', ID_A]] }))).toBe(true);
  });

  it('rejects reposts without a valid e tag', () => {
    expect(isEmbeddableRepost(note({ kind: 6, tags: [] }))).toBe(false);
  });

  it('accepts kind:16 of kind:1 / 1111 or without k tag', () => {
    expect(
      isEmbeddableRepost(
        note({
          kind: 16,
          tags: [
            ['e', ID_A],
            ['k', '1']
          ]
        })
      )
    ).toBe(true);
    expect(
      isEmbeddableRepost(
        note({
          kind: 16,
          tags: [
            ['e', ID_A],
            ['k', '1111']
          ]
        })
      )
    ).toBe(true);
    expect(isEmbeddableRepost(note({ kind: 16, tags: [['e', ID_A]] }))).toBe(true);
  });

  it('rejects kind:16 of other kinds', () => {
    expect(
      isEmbeddableRepost(
        note({
          kind: 16,
          tags: [
            ['e', ID_A],
            ['k', '30023']
          ]
        })
      )
    ).toBe(false);
  });

  it('rejects non-repost kinds', () => {
    expect(isEmbeddableRepost(note({ kind: 1, tags: [['e', ID_A]] }))).toBe(false);
  });
});
