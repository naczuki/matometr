import { nip19 } from 'nostr-tools';
import { getRepostedEvent } from 'nostr-tools/nip18';
import { DEFAULT_RELAYS_JP } from '$lib/stores/relays';
import type { Note } from '$lib/types';
import { HEX_64 } from './hex';

// author はリポスト元の作者（p タグ、NIP-18）。無ければ undefined。
export function resolveRepostTarget(
  note: Note
): { eventId: string; relay: string; author?: string } | null {
  if (note.kind !== 6 && note.kind !== 16) return null;
  let targetId = '';
  let relay = '';
  let author: string | undefined;
  for (const tag of note.tags) {
    if (tag[0] === 'e' && tag[1] && HEX_64.test(tag[1])) {
      targetId = tag[1];
      relay = tag[2] ?? '';
    }
    if (tag[0] === 'p' && !author && tag[1] && HEX_64.test(tag[1])) author = tag[1];
  }
  if (!targetId) return null;
  return { eventId: targetId, relay, author };
}

/**
 * リポスト（kind:6 / kind:16）の content に入っている元の投稿（NIP-18）。
 * JSON として読めて、id が e タグと一致し、署名が正しいときだけ返す。
 * content が空・壊れている・改ざんされている場合は null（e タグからリレーで取得する）。
 */
export function embeddedRepostedNote(repost: Note): Note | null {
  if (repost.kind !== 6 && repost.kind !== 16) return null;
  try {
    const ev = getRepostedEvent({
      id: repost.id,
      pubkey: repost.pubkey,
      created_at: repost.createdAt,
      kind: repost.kind,
      tags: repost.tags,
      content: repost.content,
      sig: ''
    });
    if (!ev || !Array.isArray(ev.tags) || typeof ev.content !== 'string') return null;
    return {
      id: ev.id,
      pubkey: ev.pubkey,
      content: ev.content,
      createdAt: ev.created_at,
      tags: ev.tags,
      kind: ev.kind
    };
  } catch {
    return null;
  }
}

/**
 * タイムラインに出すリポストか。まとめに収録できる投稿（kind:1 と kind:1 起点の kind:1111）の
 * リポストに限る。kind:16 は `k` タグで元の種類が分かるときはそれで絞る（無ければ取得後に判定）。
 */
export function isEmbeddableRepost(note: Note): boolean {
  if (!resolveRepostTarget(note)) return false;
  if (note.kind === 6) return true;
  const k = note.tags.find((t) => t[0] === 'k')?.[1];
  return k === undefined || k === '1' || k === '1111';
}

/**
 * kind:1 を起点とする NIP-22 コメント（kind:1111）か。
 * 一部クライアントが kind:1 への返信を kind:1111 で出すため、これだけはまとめに収録できる。
 * 判定はルートの種別（`K` タグ）で行い、スレッド内のコメントへの返信（`k`=1111）も含める。
 */
export function isKind1Comment(note: Note): boolean {
  return note.kind === 1111 && note.tags.some((t) => t[0] === 'K' && t[1] === '1');
}

/**
 * まとめに収録できる投稿か。kind:1 と、kind:1 を起点とする kind:1111 のみ。
 * 追加モーダルの候補一覧・ID 貼り付けはこの条件で絞り込む。
 */
export function isEmbeddableNote(note: Note): boolean {
  return note.kind === 1 || isKind1Comment(note);
}

/**
 * 返信先（親）イベント id を解決する。
 * - kind:1 は NIP-10：`reply` マーカー優先 → `root` マーカー → マーカー無し旧式は末尾 `e` タグ。
 *   （nostter / lumilumi と同じ規約）
 * - kind:1 起点の kind:1111 は NIP-22：小文字 `e` タグが親。
 * - それ以外（リポスト等）は対象外。
 */
export function resolveReplyParentId(note: Note): string | null {
  if (isKind1Comment(note)) {
    const parent = note.tags.find((t) => t[0] === 'e' && t[1] && HEX_64.test(t[1]));
    return parent ? parent[1] : null;
  }
  if (note.kind !== 1) return null;
  const eTags = note.tags.filter((t) => t[0] === 'e' && t[1] && HEX_64.test(t[1]));
  if (eTags.length === 0) return null;
  const reply = eTags.find((t) => t[3] === 'reply');
  if (reply) return reply[1];
  const root = eTags.find((t) => t[3] === 'root');
  if (root) return root[1];
  return eTags[eTags.length - 1][1];
}

/**
 * 閲覧注意（NIP-36 の content-warning タグ）の理由。
 * タグが無ければ null、タグはあるが理由が書かれていなければ空文字。
 */
export function contentWarningReason(tags: string[][]): string | null {
  const tag = tags.find((t) => t[0] === 'content-warning');
  if (!tag) return null;
  return tag[1] ?? '';
}

export function parseNostrInput(raw: string): string | null {
  const m = raw.trim().match(/(nevent1[a-z0-9]+|note1[a-z0-9]+)/);
  if (!m) return null;
  try {
    const decoded = nip19.decode(m[1]);
    if (decoded.type === 'nevent') return `nostr:${m[1]}`;
    // note1 は中身の長さが確かめられないまま返ってくるので、ここで確かめる
    if (decoded.type === 'note' && HEX_64.test(decoded.data)) {
      const nevent = nip19.neventEncode({ id: decoded.data, relays: [DEFAULT_RELAYS_JP[0]] });
      return `nostr:${nevent}`;
    }
  } catch {
    /* invalid bech32 */
  }
  return null;
}

export function eventIdFromNevent(neventStr: string): string | null {
  const m = neventStr.match(/nostr:(nevent1[a-z0-9]+)/);
  if (!m) return null;
  try {
    const decoded = nip19.decode(m[1]);
    if (decoded.type === 'nevent') return decoded.data.id;
  } catch {
    /* invalid */
  }
  return null;
}

/** nevent のリレーヒント。無い・解釈できない場合は空配列。 */
export function relaysFromNevent(neventStr: string): string[] {
  const m = neventStr.match(/nostr:(nevent1[a-z0-9]+)/);
  if (!m) return [];
  try {
    const decoded = nip19.decode(m[1]);
    if (decoded.type === 'nevent') return decoded.data.relays ?? [];
  } catch {
    /* invalid */
  }
  return [];
}

/** nevent に含まれる作者の pubkey。無い・解釈できない場合は undefined。 */
export function authorFromNevent(neventStr: string): string | undefined {
  const m = neventStr.match(/nostr:(nevent1[a-z0-9]+)/);
  if (!m) return undefined;
  try {
    const decoded = nip19.decode(m[1]);
    if (decoded.type === 'nevent') return decoded.data.author;
  } catch {
    /* invalid */
  }
  return undefined;
}

export function shortNpubFromPubkey(pubkey: string): string {
  if (!pubkey) return '…';
  try {
    const npub = nip19.npubEncode(pubkey);
    return npub.slice(0, 8) + '…' + npub.slice(-4);
  } catch {
    return pubkey.slice(0, 8) + '…';
  }
}

export function shortNpub(npub: string | undefined): string {
  if (!npub) return '…';
  return npub.slice(0, 8) + '…' + npub.slice(-4);
}

export function externalNoteUrl(nevent: string): string {
  return `https://nostter.app/${nevent}`;
}

export function externalNpubUrl(npub: string): string {
  return `https://nostter.app/${npub}`;
}

export function neventFor(note: Note, relays: string[] = []): string {
  try {
    return `nostr:${nip19.neventEncode({
      id: note.id,
      author: note.pubkey,
      relays: relays.length > 0 ? relays.slice(0, 1) : undefined
    })}`;
  } catch {
    return `nostr:${nip19.noteEncode(note.id)}`;
  }
}
