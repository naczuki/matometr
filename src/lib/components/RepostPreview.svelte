<script lang="ts">
  import { onMount } from 'svelte';
  import type { Note } from '$lib/types';
  import { fetchRepostedNote } from '$lib/services/NostrClient';
  import { isEmbeddableNote, shortNpubFromPubkey } from '$lib/utils/nostr';
  import { profiles } from '$lib/stores/profiles';
  import NotePreview from '$lib/components/NotePreview.svelte';

  /**
   * タイムラインのリポスト（kind:6 / kind:16）1 件。元の投稿を解決して、
   * 「○○がリポスト」を添えた候補として出す。
   * 候補そのものを選ぶと元の投稿が、右上の「リポストとして追加」を選ぶとリポストのイベントが
   * まとめに入る（まとめでは「○○がリポスト」付きで表示される）。
   * 元の投稿が取得できない・まとめに収録できない種類なら何も出さない。
   */
  export let repost: Note;
  export let selectedIds: Set<string>;
  export let onSelect: (original: Note, relay: string) => void;
  export let onSelectRepost: (repost: Note) => void;
  export let matomePostPubkeys: Map<string, string> = new Map();

  let original: Note | null = null;
  let relay = '';

  $: repostSelected = selectedIds.has(repost.id);
  // 同じ文言のボタンが並ぶので、読み上げではどのリポストかを添える（見た目の文言は含めたまま）。
  $: reposter = $profiles.get(repost.pubkey);
  $: reposterName = reposter?.displayName ?? reposter?.name ?? shortNpubFromPubkey(repost.pubkey);

  onMount(() => {
    const sub = fetchRepostedNote(repost).subscribe(({ note, relay: r }) => {
      if (!isEmbeddableNote(note)) return;
      original = note;
      relay = r;
    });
    return () => sub.unsubscribe();
  });
</script>

{#if original}
  <div class="repost-item">
    <NotePreview
      note={original}
      repostedBy={repost.pubkey}
      repostedAt={repost.createdAt}
      selected={selectedIds.has(original.id)}
      onClick={(n) => onSelect(n, relay)}
      {matomePostPubkeys}
    />
    <!-- 候補全体が「元の投稿を選ぶ」ボタンなので、入れ子にせず重ねて置く。 -->
    <button
      type="button"
      class="repost-add"
      class:on={repostSelected}
      aria-pressed={repostSelected}
      aria-label="{reposterName}のリポストとして追加"
      on:click={() => onSelectRepost(repost)}
      >{#if repostSelected}<span aria-hidden="true">✓</span>{/if}リポストとして追加</button
    >
  </div>
{/if}

<style>
  .repost-item {
    position: relative;
  }

  /* おまけの操作なので小さく。押せる範囲は 24px 以上（WCAG 2.5.8）。 */
  .repost-add {
    position: absolute;
    top: 8px;
    right: 10px;
    min-height: 26px;
    padding: 0 9px;
    border-radius: 13px;
    border: 1px solid var(--border2);
    background: var(--surface);
    color: var(--ink2);
    font-family: var(--font-ui);
    font-size: 11px;
    font-weight: 700;
    line-height: 1;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 3px;
    /* 選択中（✓ 付き）でも幅が変わらないよう固定し、NotePreview の .repost-action-space と合わせる */
    width: 134px;
    justify-content: center;
  }

  .repost-add:hover {
    border-color: var(--accent);
  }

  .repost-add.on {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--on-accent);
  }
</style>
