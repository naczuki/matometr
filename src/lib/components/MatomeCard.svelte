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

  // カード全体が 1 つのリンクなので、読み上げではタイトルを先頭にする
  // （見た目どおりだと作者名・時刻のあとにタイトルが来てしまう）。本文の冒頭は説明として添える。
  $: cardLabel = [
    matome.title,
    displayName,
    `更新 ${elapsed}`,
    `投稿 ${matome.postCount}件`,
    firstTag ? `#${firstTag}` : '',
    matome.isNosli ? 'nosli' : '',
    displayFavCount > 0 ? `ふぁぼ ${displayFavCount}` : ''
  ]
    .filter(Boolean)
    .join('、');
  $: previewId = `card-preview-${matome.id}`;

  function fallbackNpub(pubkey: string): string {
    try {
      return nip19.npubEncode(pubkey).slice(0, 12) + '…';
    } catch {
      return pubkey.slice(0, 8) + '…';
    }
  }
</script>

<a
  href="{base}/{matome.naddr}"
  class="card"
  aria-label={cardLabel}
  aria-describedby={preview ? previewId : undefined}
>
  <div class="author">
    <Avatar pubkey={matome.pubkey} {picture} name={displayName} size={28} />
    <span class="author-name">{displayName}</span>
    <span class="time"><span class="time-label">更新</span>{elapsed}</span>
  </div>
  <div class="title">{matome.title}</div>
  {#if preview}
    <div class="preview" id={previewId}>{preview}</div>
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

<style>
  .card {
    display: block;
    background: var(--surface);
    border: none;
    border-radius: var(--radius-card);
    padding: 18px;
    cursor: pointer;
    /* シャドウ = タップできる面。 */
    box-shadow: var(--shadow-tappable);
    text-decoration: none;
    color: inherit;
  }

  .author {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 12px;
  }

  .author-name {
    font-size: 14px;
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
    font-size: 16px;
    font-weight: 700;
    color: var(--ink);
    line-height: 1.5;
    margin-bottom: 10px;
    overflow-wrap: break-word;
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
    margin-bottom: 12px;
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
    font-size: 11px;
    color: var(--ink3);
    font-family: var(--font-ui);
  }

  .count svg {
    flex-shrink: 0;
  }

  .tag {
    font-size: 11px;
    color: var(--accent-text);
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
    color: var(--accent-text);
  }

  .fav-stat svg {
    flex-shrink: 0;
    /* 星はメインのオレンジ。件数の文字は読める濃さの --accent-text。 */
    color: var(--accent);
  }
</style>
