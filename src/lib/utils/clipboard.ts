/** クリップボードへコピーする。使えない・許可されないときは例外を投げずに false を返す。 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
