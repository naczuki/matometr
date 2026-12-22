// 本文から URL を切り出すときの共通ルール。
//
// 日本語の文では「https://example.com/foo。次へ」「（https://example.com）です」のように、
// URL の直後に空白なしで句読点やかっこが続く。空白までを URL とみなすと後ろの文章まで
// リンクに巻き込まれるため、URL には使わない全角の句読点・かっこで切る。
// 日本語のパス（Wikipedia の記事名など）はそのまま通す。
const STOP_CHARS = '\\s<>"、。，．！？…「」『』【】（）〈〉《》〔〕［］｛｝“”‘’';

/** 正規表現に埋め込む、URL に使える 1 文字のパターン。 */
export const URL_CHAR = `[^${STOP_CHARS}]`;
/** 正規表現に埋め込む URL のパターン。 */
export const URL_SOURCE = `https?://${URL_CHAR}+`;

const TRAILING_PUNCTUATION = new Set(['.', ',', ';', ':', '!', '?', "'", '*', '~']);

/**
 * URL の末尾に付いた、文章側の半角の句読点・閉じかっこを外す。
 * 閉じかっこは、対になる開きかっこが URL の中に無いときだけ外す
 * （/wiki/Foo_(bar) のような URL を壊さないため）。
 */
export function trimUrlEnd(url: string): string {
  const count = (ch: string): number => url.split(ch).length - 1;
  let extraParens = count(')') - count('(');
  let extraBrackets = count(']') - count('[');
  let end = url.length;
  while (end > 0) {
    const ch = url[end - 1];
    if (ch === ')' && extraParens > 0) extraParens--;
    else if (ch === ']' && extraBrackets > 0) extraBrackets--;
    else if (!TRAILING_PUNCTUATION.has(ch)) break;
    end--;
  }
  return url.slice(0, end);
}
