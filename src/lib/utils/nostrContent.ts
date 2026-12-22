import { nip19 } from 'nostr-tools';
import { HEX_64 } from './hex';
import { safeRelayHints } from './relayHints';
import { URL_CHAR, URL_SOURCE, trimUrlEnd } from './url';

export type TextSegment = { type: 'text'; content: string };
export type MentionSegment = { type: 'mention'; pubkey: string };
// relays は引用先のリレーヒント（表示時、既定リレーに無ければここに問い合わせる）。
export type QuoteSegment = { type: 'quote'; eventId: string; relays: string[] };
export type NaddrSegment = { type: 'naddr'; naddr: string };
export type UrlSegment = { type: 'url'; url: string };
export type EmojiSegment = { type: 'emoji'; shortcode: string; url: string };
export type ContentSegment =
  | TextSegment
  | MentionSegment
  | QuoteSegment
  | NaddrSegment
  | UrlSegment
  | EmojiSegment;

export function isSafeUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

export function buildEmojiMap(tags: string[][]): Map<string, string> {
  const map = new Map<string, string>();
  for (const tag of tags) {
    const [k, shortcode, url] = tag;
    if (k === 'emoji' && shortcode && url && isSafeUrl(url)) map.set(shortcode, url);
  }
  return map;
}

// 1 つの URL として見る長さの上限。空白の無い長い文字列でも処理時間が文字数に比例するようにする。
const MAX_MEDIA_URL = 4096;
const MEDIA_URL_RE = new RegExp(`https?://${URL_CHAR}{1,${MAX_MEDIA_URL}}`, 'gi');
// 拡張子の直後が URL の終わりとみなせる場合だけ画像・動画とする
// （/foo.jpg/large や /foo.jpg.html のようなページの URL を画像扱いしない）。
const MEDIA_EXT_RE =
  /\.(?:(jpe?g|png|gif|webp)|(mp4|webm|mov|m4v))(?:(?![\w\-./%&])|(?=https?:\/\/))/i;

/**
 * 本文から画像・動画の URL を取り出す（本文からは消す）。
 * 投稿の本文は誰でも自由に書けるので、どんな文字列でも処理時間が長さに比例するようにしてある。
 */
export function extractImages(content: string): {
  text: string;
  urls: string[];
  videoUrls: string[];
} {
  const videoUrls: string[] = [];
  const urls: string[] = [];
  let rest = '';
  let lastIndex = 0;
  MEDIA_URL_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = MEDIA_URL_RE.exec(content)) !== null) {
    const candidate = trimUrlEnd(match[0]);
    const ext = MEDIA_EXT_RE.exec(candidate);
    if (!ext) continue;
    const extEnd = ext.index + ext[0].length;
    const hasQuery = /[?#]/.test(candidate[extEnd] ?? '');
    const url = hasQuery ? candidate : candidate.slice(0, extEnd);
    (ext[2] ? videoUrls : urls).push(url);
    rest += content.slice(lastIndex, match.index);
    lastIndex = match.index + url.length;
    MEDIA_URL_RE.lastIndex = lastIndex;
  }
  rest += content.slice(lastIndex);

  const text = rest.replace(/\n{3,}/g, '\n\n').trim();
  return { text, urls, videoUrls };
}

const TAG_REF_RE = /#\[(\d+)\]/g;

/**
 * NIP-08 廃止形式 #[N] をノート自身の tags[N] を使って展開する。
 * e タグ → nostr:nevent1…（e タグのリレーヒント付き）、p タグ → nostr:npub1…、それ以外 → 除去。
 */
export function resolveTagRefs(content: string, tags: string[][]): string {
  return content.replace(TAG_REF_RE, (_match, indexStr: string) => {
    const idx = parseInt(indexStr, 10);
    const tag = tags[idx];
    if (!tag || tag.length < 2) return '';
    if (tag[0] === 'e' && tag[1]) {
      try {
        return `nostr:${nip19.neventEncode({ id: tag[1], relays: safeRelayHints([tag[2] ?? '']) })}`;
      } catch {
        return '';
      }
    }
    if (tag[0] === 'p' && tag[1]) {
      try {
        return `nostr:${nip19.npubEncode(tag[1])}`;
      } catch {
        return '';
      }
    }
    return '';
  });
}

// Group 1: nostr ref  Group 2: URL  Group 3: emoji shortcode
const CONTENT_RE = new RegExp(
  `nostr:((?:npub|nprofile|nevent|note|naddr)1[a-z0-9]+)|(${URL_SOURCE})|:([a-zA-Z0-9_]+):`,
  'gi'
);

// 引用のリレーヒント：nevent のヒントに、引用元の投稿の q タグ（NIP-18）のヒントを足す。
function quoteRelays(eventId: string, neventRelays: string[], tags: string[][]): string[] {
  const fromTags = tags.filter(([k, id]) => k === 'q' && id === eventId).map((t) => t[2] ?? '');
  return safeRelayHints([...neventRelays, ...fromTags]);
}

/** tags には引用元の投稿のタグを渡す（引用のリレーヒントを q タグから補うため）。 */
export function parseNostrRefs(
  text: string,
  emojiMap?: Map<string, string>,
  tags: string[][] = []
): ContentSegment[] {
  const segments: ContentSegment[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(CONTENT_RE)) {
    const start = match.index!;
    if (start > lastIndex) {
      segments.push({ type: 'text', content: text.slice(lastIndex, start) });
    }

    // URL
    if (match[2]) {
      const url = trimUrlEnd(match[2]);
      if (isSafeUrl(url)) {
        segments.push({ type: 'url', url });
      } else {
        segments.push({ type: 'text', content: url });
      }
      // 末尾から外した句読点などは、続きの文章として扱う
      lastIndex = start + url.length;
      continue;
    }

    // Emoji shortcode
    if (match[3]) {
      const shortcode = match[3];
      const url = emojiMap?.get(shortcode);
      if (url) {
        segments.push({ type: 'emoji', shortcode, url });
      } else {
        segments.push({ type: 'text', content: match[0] });
      }
      lastIndex = start + match[0].length;
      continue;
    }

    // Nostr ref
    const encoded = match[1];
    try {
      const decoded = nip19.decode(encoded);
      switch (decoded.type) {
        case 'npub':
          // npub1 も長さが確かめられないまま返ってくる
          if (HEX_64.test(decoded.data)) {
            segments.push({ type: 'mention', pubkey: decoded.data });
          } else {
            segments.push({ type: 'text', content: match[0] });
          }
          break;
        case 'nprofile':
          segments.push({ type: 'mention', pubkey: decoded.data.pubkey });
          break;
        case 'nevent':
          segments.push({
            type: 'quote',
            eventId: decoded.data.id,
            relays: quoteRelays(decoded.data.id, decoded.data.relays ?? [], tags)
          });
          break;
        case 'note':
          // note1 は中身の長さが確かめられないまま返ってくるので、ここで確かめる
          if (HEX_64.test(decoded.data)) {
            segments.push({
              type: 'quote',
              eventId: decoded.data,
              relays: quoteRelays(decoded.data, [], tags)
            });
          } else {
            segments.push({ type: 'text', content: match[0] });
          }
          break;
        case 'naddr':
          segments.push({ type: 'naddr', naddr: encoded });
          break;
        default:
          segments.push({ type: 'text', content: match[0] });
      }
    } catch {
      segments.push({ type: 'text', content: match[0] });
    }

    lastIndex = start + match[0].length;
  }

  if (lastIndex < text.length) {
    segments.push({ type: 'text', content: text.slice(lastIndex) });
  }

  return segments;
}
