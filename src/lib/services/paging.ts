/**
 * 複数リレーに同じフィルターでページング問い合わせするときの、次ページの until を決める。
 *
 * until はリレー横断の単一カーソルなので、全リレーの最古（min）へ一気に飛ばすと、
 * 1 ページで返し切れない大量のイベントを持つリレーの中間分を取りこぼす。そこで
 * **まだ続きがある（フルページを返した）リレーの最古値のうち最も新しいもの（watermark）**
 * までしか進めない。過疎リレーには既取得分が重複再送されるが、呼び出し側がイベント id で弾く。
 *
 * @param relayCount リレーごとの今回ページの返却件数（重複排除前）
 * @param relayMin リレーごとの今回ページの最古 created_at
 * @param limit 今回ページの limit
 * @param until 今回ページの until（初回は undefined）
 * @returns 次ページの until。どのリレーもフルページ未満（＝取り切り）なら null。
 */
export function nextPageCursor(
  relayCount: ReadonlyMap<string, number>,
  relayMin: ReadonlyMap<string, number>,
  limit: number,
  until: number | undefined
): number | null {
  let watermark = -Infinity;
  let anyActive = false;
  for (const [r, c] of relayCount) {
    if (c >= limit) {
      anyActive = true;
      const m = relayMin.get(r)!;
      if (m > watermark) watermark = m;
    }
  }
  if (!anyActive) return null;
  // 進捗が無い（同一秒に limit 超が集中する病的ケース）は強制的に 1 秒戻して、
  // カーソルの単調減少＝必ず終了することを保証する。
  if (until !== undefined && watermark >= until) return until - 1;
  return watermark;
}
