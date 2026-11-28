<script lang="ts">
  import { onMount } from 'svelte';
  import { base } from '$app/paths';
  import { nip19 } from 'nostr-tools';
  import type { Matome } from '$lib/entities/Matome';
  import { timeAgo } from '$lib/utils/time';
  import Avatar from '$lib/components/Avatar.svelte';
  import { profiles, requestProfile } from '$lib/stores/profiles';
  import { favedMatomes } from '$lib/stores/favs';

  export let matome: Matome;

  onMount(() => {
    requestProfile(matome.pubkey);
  });

  $: profile = $profiles.get(matome.pubkey);

  $: displayName = profile?.displayName ?? profile?.name ?? fallbackNpub(matome.pubkey);
  $: picture = profile?.picture ?? null;

  $: preview = (() => {
    if (matome.summary) return matome.summary;
    const block = matome.blocks.find((b) => b.type === 'paragraph' || b.type === 'comment');
    return block?.content ?? '';
  })();

  $: firstTag = matome.tags[0] ?? '';
  $: elapsed = timeAgo(matome.createdAt);
  $: favKey = `30023:${matome.pubkey}:${matome.dTag}`;
  $: favDelta = $favedMatomes.get(favKey) ?? 0;
  $: displayFavCount = matome.favCount + favDelta;
  // 収録件数を、カードの後ろに重なる紙の枚数で表す（〜4件: なし / 5〜19件: 1枚 / 20件〜: 2枚）。
  $: sheets = matome.postCount >= 20 ? 2 : matome.postCount >= 5 ? 1 : 0;

  function fallbackNpub(pubkey: string): string {
    try {
      return nip19.npubEncode(pubkey).slice(0, 12) + '…';
    } catch {
      return pubkey.slice(0, 8) + '…';
    }
  }
</script>

<div class="stack" data-sheets={sheets}>
  <a href="{base}/{matome.naddr}" class="card">
    <div class="author">
      <Avatar pubkey={matome.pubkey} {picture} name={displayName} size={28} />
      <span class="author-name">{displayName}</span>
      <span class="time"><span class="time-label">更新</span>{elapsed}</span>
    </div>
    <div class="title">{matome.title}</div>
    {#if preview}
      <div class="preview">{preview}</div>
    {/if}
    <div class="footer">
      <span class="count">
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2.2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <polyline points="14 2 14 8 20 8" />
        </svg>{matome.postCount}件
      </span>
      {#if firstTag}
        <span class="tag">#{firstTag}</span>
      {/if}
      {#if matome.isNosli}
        <span class="nosli-badge">nosli</span>
      {/if}
      {#if displayFavCount > 0}
        <span class="fav-stat">
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="currentColor"
            stroke="currentColor"
            stroke-width="2"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path
              d="M12 17.75l-6.172 3.245 1.179-6.873-4.993-4.867 6.9-1.002L12 2.5l3.086 6.253 6.9 1.002-4.993 4.867 1.179 6.873z"
            />
          </svg>{displayFavCount}
        </span>
      {/if}
    </div>
  </a>
</div>

<style>
  /* まとめ＝ポストの束。件数が多いまとめほど、カードの下に紙が重なって見える。
     紙は .stack の重なりの中でカードの後ろに置く（isolation で外へ漏らさない）。 */
  .stack {
    position: relative;
    isolation: isolate;
  }

  .stack[data-sheets='1'] {
    padding-bottom: 4px;
  }

  .stack[data-sheets='2'] {
    padding-bottom: 8px;
  }

  .stack::before,
  .stack::after {
    content: '';
    position: absolute;
    height: 24px;
    border-radius: var(--radius-card);
    box-shadow: var(--shadow-tappable);
    z-index: -1;
    display: none;
    transition: transform 0.18s ease-out;
  }

  .stack::before {
    left: 7px;
    right: 7px;
    bottom: 0;
    background: var(--sheet);
  }

  .stack[data-sheets='2']::before {
    bottom: 4px;
  }

  .stack::after {
    left: 15px;
    right: 15px;
    bottom: 0;
    background: var(--sheet2);
    z-index: -2;
  }

  .stack[data-sheets='1']::before,
  .stack[data-sheets='2']::before,
  .stack[data-sheets='2']::after {
    display: block;
  }

  /* 触れると束が少しほぐれる。 */
  .stack:hover::before {
    transform: translateY(2px);
  }

  .stack:hover::after {
    transform: translateY(4px);
  }

  .card {
    display: block;
    position: relative;
    background: var(--surface);
    border: none;
    border-radius: var(--radius-card);
    padding: 16px 18px 14px;
    cursor: pointer;
    /* シャドウ = タップできる面。 */
    box-shadow: var(--shadow-tappable);
    text-decoration: none;
    color: inherit;
    transition: box-shadow 0.15s;
  }

  .card:hover {
    box-shadow: var(--shadow-tappable-hover);
  }

  .card:hover .title {
    color: var(--accent-dark);
  }

  .author {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 10px;
  }

  .author-name {
    font-size: 13px;
    font-weight: 500;
    color: var(--ink2);
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .time {
    font-size: 12px;
    color: var(--ink3);
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 3px;
    flex-shrink: 0;
    white-space: nowrap;
  }

  .time-label {
    font-size: 12px;
    font-weight: 400;
  }

  .title {
    font-family: var(--font-ui);
    font-size: 17px;
    font-weight: 800;
    color: var(--ink);
    line-height: 1.45;
    margin-bottom: 6px;
    overflow-wrap: break-word;
    transition: color 0.12s;
  }

  .preview {
    font-size: 14px;
    color: var(--ink2);
    line-height: 1.6;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    margin-bottom: 10px;
    overflow-wrap: anywhere;
    word-break: break-word;
  }

  .footer {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  /* 件数・nosli は囲みを外してテキストだけにする（.tag は分類ラベルなので囲みを残す）。 */
  .count {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 12px;
    font-weight: 500;
    color: var(--ink3);
    font-family: var(--font-ui);
  }

  .count svg {
    flex-shrink: 0;
  }

  .tag {
    font-size: 11px;
    color: var(--accent-dark);
    background: var(--accent-mid);
    padding: 3px 10px;
    border-radius: 9999px;
    font-family: var(--font-ui);
    font-weight: 500;
  }

  .nosli-badge {
    display: inline-flex;
    align-items: center;
    font-size: 11px;
    color: var(--ink3);
    font-family: var(--font-ui);
    font-style: italic;
  }

  .fav-stat {
    margin-left: auto;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
    font-size: 12px;
    font-weight: 700;
    color: var(--accent);
  }

  .fav-stat svg {
    flex-shrink: 0;
  }
</style>
